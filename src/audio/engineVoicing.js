// Playback voicing of the synthesised engine, run in the audio worklet after engineSynth.js:
//  - a harmonic bass exciter, so small laptop and phone speakers that cannot move air below
//    ~200 Hz still convey the 25-150 Hz firing fundamentals through their harmonics (the ear
//    restores a missing fundamental from its harmonic series);
//  - dispersion: the chambers of a real silencer pass some frequencies on later than others, so an
//    exhaust's harmonics do not all peak at once. The ear hears no difference in a steady note, but
//    the peaks fall by 3 to 4 dB, and the mix can be that much louder before anything limits it;
//  - the listening perspective of the current camera (mixModel.perspectiveMix): path gains,
//    the body's low-pass on each path and the cabin boom.
// Works in place on the exhaust and engine-bay blocks, so the worklet keeps its two outputs.

import { Biquad } from './engineSynth.js';
import { perspectiveMix } from './mixModel.js';

// Below this the exciter takes the signal a small speaker loses...
const BASS_SPLIT_HZ = 150;
// ...and puts its harmonics back in this band, which small speakers reproduce.
const HARMONICS_LOW_HZ = 180;
const HARMONICS_HIGH_HZ = 700;
const EXCITER_AMOUNT = 1;
// Sub-bass trim: content below ~50 Hz only costs headroom on small speakers.
const SUB_TRIM_HZ = 40;
const SUB_TRIM_DB = -4;
// Level follower of the bass band: slow enough to hold through one idle firing cycle.
const FOLLOWER_SECONDS = 0.03;
// Perspective changes glide over about this long, so a camera switch never clicks.
const PERSPECTIVE_SECONDS = 0.08;
const BOOM_HZ = 110;
// Corners (Hz) of the all-pass stages that disperse the exhaust, across its strongest harmonics.
const DISPERSION_HZ = [120, 300, 700, 1600];
const DISPERSION_Q = 0.7;

/** Rational tanh approximation, exact at 0 and within 2 % up to |x| = 3, clamped beyond. */
function softSquare(x) {
  if (x > 3) return 1;
  if (x < -3) return -1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

export class EngineVoicing {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.bassSplit = new Biquad();
    this.bassSplit.lowpass(BASS_SPLIT_HZ, 0.707, sampleRate);
    this.harmonicsLow = new Biquad();
    this.harmonicsLow.highpass(HARMONICS_LOW_HZ, 0.707, sampleRate);
    this.harmonicsHigh = new Biquad();
    this.harmonicsHigh.lowpass(HARMONICS_HIGH_HZ, 0.707, sampleRate);
    this.subTrim = new Biquad();
    this.subTrim.peaking(SUB_TRIM_HZ, 0.7, SUB_TRIM_DB, sampleRate);
    this.dispersion = DISPERSION_HZ.map((frequency) => {
      const stage = new Biquad();
      stage.allpass(frequency, DISPERSION_Q, sampleRate);
      return stage;
    });
    this.follower = 0;
    this.followerCoefficient = 1 - Math.exp(-1 / (FOLLOWER_SECONDS * sampleRate));

    this.exhaustBody = new Biquad();
    this.bayBody = new Biquad();
    this.exhaustBoom = new Biquad();
    this.bayBoom = new Biquad();
    this.view = 'chase';
    this.frontEngine = false;
    this.target = perspectiveMix(this.view);
    this.mix = { ...this.target };
    this.updateFilters();
  }

  /** Camera mode name (chaseCamera.js); the change glides in over the next blocks. */
  setPerspective(view) {
    this.view = view;
    this.target = perspectiveMix(view, this.frontEngine);
  }

  /** Whether the engine sits ahead of the driver; glides in like a camera change. */
  setFrontEngine(frontEngine) {
    this.frontEngine = frontEngine;
    this.setPerspective(this.view);
  }

  updateFilters() {
    const sr = this.sampleRate;
    const mix = this.mix;
    // Butterworth low-passes; the chase mix's corner sits above anything the engine makes.
    this.exhaustBody.lowpass(Math.min(mix.exhaustCutoff, sr * 0.45), 0.707, sr);
    this.bayBody.lowpass(Math.min(mix.bayCutoff, sr * 0.45), 0.707, sr);
    this.exhaustBoom.peaking(BOOM_HZ, 1.1, mix.boomDb, sr);
    this.bayBoom.peaking(BOOM_HZ, 1.1, mix.boomDb, sr);
  }

  /** Glides the perspective towards its target by one block of `length` samples. */
  glide(length) {
    const step = 1 - Math.exp(-length / (PERSPECTIVE_SECONDS * this.sampleRate));
    let moving = false;
    for (const key in this.target) {
      const difference = this.target[key] - this.mix[key];
      if (Math.abs(difference) > 1e-4 * (1 + Math.abs(this.target[key]))) {
        this.mix[key] += difference * step;
        moving = true;
      } else this.mix[key] = this.target[key];
    }
    if (moving) this.updateFilters();
  }

  /** Voices one block in place. bay may be null. */
  process(exhaust, bay) {
    this.glide(exhaust.length);
    const { exhaust: exhaustGain, bay: bayGain } = this.mix;
    const coefficient = this.followerCoefficient;
    const [spreadA, spreadB, spreadC, spreadD] = this.dispersion;
    for (let i = 0; i < exhaust.length; i++) {
      let x = exhaust[i];
      // Bass exciter: square up the bass band at its own level (so the added harmonics scale
      // with it and stay on the engine orders), then keep only the harmonics a small speaker
      // can play.
      const low = this.bassSplit.process(x);
      this.follower += (Math.abs(low) - this.follower) * coefficient;
      const level = this.follower + 1e-6;
      const harmonics = this.harmonicsHigh.process(this.harmonicsLow.process(softSquare((2.5 * low) / level) * level));
      x = this.subTrim.process(x + EXCITER_AMOUNT * harmonics);
      x = spreadD.process(spreadC.process(spreadB.process(spreadA.process(x))));
      exhaust[i] = this.exhaustBody.process(this.exhaustBoom.process(x)) * exhaustGain;
    }
    if (!bay) return;
    for (let i = 0; i < bay.length; i++) bay[i] = this.bayBody.process(this.bayBoom.process(bay[i])) * bayGain;
  }
}

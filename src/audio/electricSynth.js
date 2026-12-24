// The sound of an electric car, sample by sample: what the motors of a layout (engineLayouts.js) sing as
// they turn with the wheels. It stands in for engineSynth.js in the audio worklet and takes the same
// parameters, but there is nothing to idle, shift, cut or crack: at a standstill it is silent.
//
// Every tone is an order of the motors' shaft: the pull of the poles, the ripple of the torque over the
// stator's slots and the meshing of the two reduction gears. They climb together with the road speed, are
// strong with the current and stay behind as a thin whine when the car coasts. The inverter, which chops
// the battery's current a few thousand times a second, sings against them from the front of the car.

import { Biquad } from './engineSynth.js';
import { createRandom } from './engineModel.js';

const TAU = 2 * Math.PI;
// Two motors never turn quite alike (the wheels they drive roll on circles of their own): the tones of a
// pair beat slowly instead of standing still like an organ's. One is nearer, or they would cancel out.
const DETUNE = 0.0025;
const PAIR = [[-1, 0.75], [1, 0.25]];
// How the pedal and the speed reach the sound: too fast to hear, too slow to click.
const LOAD_SECONDS = 0.05;
const SPEED_SECONDS = 0.02;
// Below this the tones lie under what is heard, above it they are out of its range (Hz).
const LOWEST_HZ = 25;
const HIGHEST_HZ = 9000;
// The housings of motors and gears ring at these.
const HOUSING = [[620, 1.1, 7], [2100, 1.4, 6]];
// Metres per second over which the sound rises out of the silence, and the inverter falls back again as the
// motors' own voltage takes over from its chopping.
const FADE_IN_SPEED = 5;
const INVERTER_FADE_SPEED = 45;
// Share of the full level that is left without any load.
const COASTING = 0.16;

const clamp01 = (x) => Math.min(1, Math.max(0, x));
/** 1 inside the range that is heard, fading out over an octave at either end. */
const audible = (hz) => clamp01((hz - LOWEST_HZ) / LOWEST_HZ) * clamp01((HIGHEST_HZ - hz) / (HIGHEST_HZ / 2));

export class ElectricSynth {
  constructor(sampleRate, layout, seed = 0x5eed) {
    this.sampleRate = sampleRate;
    this.motors = layout.motors;
    this.random = createRandom(seed);
    this.speed = 0;
    this.load = 0;
    this.voices = layout.motors.orders.flatMap(([order, level]) => PAIR.map(([side, share]) => ({
      order: order * (1 + side * DETUNE), level: level * share, phase: this.random(), wander: 0,
    })));
    this.levels = new Float64Array(this.voices.length);
    this.steps = new Float64Array(this.voices.length);
    this.housing = HOUSING.map(([hz, q, gain]) => {
      const mode = new Biquad();
      mode.peaking(hz, q, gain, sampleRate);
      return mode;
    });
    this.rush = new Biquad();
    this.carrier = 0;
    this.field = 0;
  }

  /** The gearshift crack of an engine: motors have none. */
  crack() {}

  /** params: { load, speed } of engineSynth.js's; exhaustOut gets the rear motors, bayOut the inverter. */
  render({ load, speed }, exhaustOut, bayOut) {
    const { sampleRate, voices, levels, steps, random, motors } = this;
    const block = exhaustOut.length / sampleRate;
    const from = { load: this.load, speed: this.speed };
    this.load += (clamp01(load) - this.load) * (1 - Math.exp(-block / LOAD_SECONDS));
    this.speed += (Math.abs(speed) - this.speed) * (1 - Math.exp(-block / SPEED_SECONDS));
    const loudness = (at) => motors.level * clamp01(at.speed / FADE_IN_SPEED) * (COASTING + (1 - COASTING) * at.load ** 0.7);
    const [quiet, loud] = [loudness(from), loudness(this)];

    const shaft = motors.hzPerSpeed * this.speed;
    voices.forEach((voice, i) => {
      // The load on the teeth and in the windings is never quite steady.
      voice.wander += (random() * 2 - 1 - voice.wander) * 0.02;
      const hz = voice.order * shaft;
      steps[i] = hz / sampleRate;
      levels[i] = voice.level * audible(hz) * (1 + 2.5 * voice.wander);
    });
    // The air in the gaps and the oil on the gears rush along with the loudest tones.
    this.rush.bandpass(Math.min(300 + 9 * shaft, 6000), 0.8, sampleRate);

    const chopping = motors.inverter.level * clamp01(1 - this.speed / INVERTER_FADE_SPEED) * clamp01(this.speed);
    const carrierStep = motors.inverter.hz / sampleRate;
    // Its tones lie twice the electrical frequency above and below the carrier.
    const fieldStep = (2 * motors.polePairs * shaft) / sampleRate;

    for (let i = 0; i < exhaustOut.length; i++) {
      const gain = quiet + (loud - quiet) * ((i + 1) / exhaustOut.length);
      let sum = 0;
      for (let v = 0; v < voices.length; v++) {
        const voice = voices[v];
        voice.phase += steps[v];
        if (voice.phase >= 1) voice.phase -= 1;
        if (levels[v] > 0) sum += levels[v] * Math.sin(TAU * voice.phase);
      }
      sum += motors.rush * this.rush.process(random() * 2 - 1);
      for (const mode of this.housing) sum = mode.process(sum);
      exhaustOut[i] = gain * sum;

      if (!bayOut) continue;
      this.carrier = (this.carrier + carrierStep) % 1;
      this.field = (this.field + fieldStep) % 1;
      bayOut[i] = gain * chopping * Math.sin(TAU * this.carrier) * Math.sin(TAU * this.field);
    }
  }
}

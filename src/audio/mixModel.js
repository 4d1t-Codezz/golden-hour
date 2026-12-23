// Pure gain and pitch curves for the non-engine layers, plus the tunnel impulse response.

import { createRandom } from './engineModel.js';

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Maps terrain grip (1 tarmac, 0.7 gravel verge, 0.45 grass) to a surface name. */
export function surfaceFromGrip(grip) {
  if (grip >= 0.9) return 'asphalt';
  if (grip >= 0.58) return 'gravel';
  return 'grass';
}

/** Per-surface rolling noise gains; only the current surface's layer is non-zero. */
export function rollingNoise(speed, surface) {
  const pace = clamp01(Math.abs(speed) / 60);
  const layers = { asphalt: 0, gravel: 0, grass: 0 };
  // Tyre roar is a gentle hum on tarmac; loose stones and turf are much louder at any speed.
  if (surface === 'asphalt') layers.asphalt = 0.55 * pace ** 1.2;
  else if (surface === 'gravel') layers.gravel = 0.9 * Math.sqrt(pace);
  else layers.grass = 0.7 * Math.sqrt(pace);
  return layers;
}

/** Rain drumming on the car and road: 0 when dry, muffled to a distant hiss under a tunnel roof. */
export function rainNoise(rain, tunnel) {
  return clamp01(rain) * (1 - 0.85 * clamp01(tunnel));
}

/** Wind rush: aerodynamic noise power grows steeply with speed. */
export function windNoise(speed) {
  const pace = clamp01(Math.abs(speed) / 75);
  return { gain: pace ** 2.2, frequency: 280 + 1400 * pace };
}

// vehicle.js reports 0 slip until a tyre passes 60 % of its peak slip angle and about 0.3 at the
// peak itself. A tyre hums as it nears its limit, which is how a driver hears the limit coming;
// the full squeal starts once it slides past it.
const HUM_SLIP_START = 0.05;
const HUM_SLIP_FULL = 0.3;
const HUM_GAIN = 0.3;
const SQUEAL_SLIP_START = 0.25;
const SQUEAL_SLIP_FULL = 0.7;

/** Tyre squeal from the worst wheel's slip (0..1). Loose surfaces scrabble rather than squeal. */
export function tyreSqueal(slip, speed, surface) {
  const hum = HUM_GAIN * smoothstep(HUM_SLIP_START, HUM_SLIP_FULL, slip);
  const sliding = smoothstep(SQUEAL_SLIP_START, SQUEAL_SLIP_FULL, slip);
  const grip = surface === 'asphalt' ? 1 : 0.15;
  return {
    gain: (hum + (1 - HUM_GAIN) * sliding) * clamp01(Math.abs(speed) / 4) * grip,
    frequency: 780 + 520 * clamp01(slip),
  };
}

// Metres between the sealed pour joints across the freeway, as road.js draws them. Its few
// centimetres of stagger from lane to lane are too short to hear.
const JOINT_SPACING = 6.1;
// A longer step along the road in one frame is a reset or the lap seam, not driving.
const MAX_STEP = 5;

/**
 * When each axle met a pour joint while the car went from `before` to `now` metres along the road
 * in `dt` seconds: times (s) from the start of that step. The front axle hits a joint first, the
 * rear one a wheelbase later: the double beat of a concrete freeway.
 */
export function jointHits(before, now, dt, wheelbase) {
  const step = Math.abs(now - before);
  if (!(step > 0 && step < MAX_STEP)) return [];
  const hits = [];
  for (const axle of [wheelbase / 2, -wheelbase / 2]) {
    const from = (before + axle) / JOINT_SPACING - 0.5;
    const to = (now + axle) / JOINT_SPACING - 0.5;
    if (Math.floor(from) === Math.floor(to)) continue;
    const joint = Math.max(Math.floor(from), Math.floor(to));
    hits.push(((joint - from) / (to - from)) * dt);
  }
  return hits;
}

/** Loudness of a tyre crossing a joint: a soft tick at town speed, a thump at freeway speed. */
export function jointThump(speed) {
  return 0.12 * clamp01(Math.abs(speed) / 60) ** 0.8;
}

/**
 * A tyre crossing a joint, peak 1: the suspension's low thump, the ring of the air inside the
 * tyre (near 210 Hz for these sizes) and the slap of the tread.
 */
export function generateJointSound(sampleRate) {
  const random = createRandom(7);
  const data = new Float32Array(Math.floor(sampleRate * 0.12));
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / sampleRate;
    const attack = 1 - Math.exp(-t / 0.0015);
    data[i] = attack * (
      Math.sin(2 * Math.PI * 78 * t) * Math.exp(-t / 0.024) +
      0.5 * Math.sin(2 * Math.PI * 210 * t) * Math.exp(-t / 0.014) +
      0.35 * (random() * 2 - 1) * Math.exp(-t / 0.004)
    );
    peak = Math.max(peak, Math.abs(data[i]));
  }
  return data.map((x) => x / peak);
}

/** Tunnel walls: a reverberant send, and a dry lift because the reflections reinforce it. */
export function tunnelMix(tunnel) {
  const t = clamp01(tunnel);
  return { wet: 0.6 * t, dry: 1 + 0.35 * t, wind: 1 - 0.5 * t };
}

/**
 * Stereo impulse response of a long concrete tube: a flutter of early wall reflections over a
 * dense noise tail whose high frequencies die faster than its lows.
 */
export function generateImpulseResponse({ sampleRate, seconds = 2.4, rt60 = 2, seed = 11 }) {
  const length = Math.max(1, Math.floor(sampleRate * seconds));
  const random = createRandom(seed);
  const channels = [new Float32Array(length), new Float32Array(length)];
  // Amplitude falls by 60 dB (a factor of 1000) after rt60 seconds.
  const decayPerSecond = Math.log(1000) / rt60;
  // A carriageway-wide tube: side walls about 10 m apart, so reflections every ~29 ms.
  const flutterSamples = Math.round(sampleRate * 0.029);

  channels.forEach((data, channel) => {
    let low = 0;
    // Each ear hears the opposite wall slightly later.
    const offset = channel === 0 ? 0 : Math.round(sampleRate * 0.0047);
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const envelope = Math.exp(-decayPerSecond * t);
      // One-pole low-pass that closes over time: the concrete eats the highs first.
      const brightness = 0.08 + 0.82 * Math.exp(-t / 0.7);
      low += brightness * ((random() * 2 - 1) - low);
      data[i] = low * envelope * 0.6;
    }
    for (let n = 1, at = offset + flutterSamples; at < length; n++, at += flutterSamples) {
      data[at] += (channel === 0 ? 1 : -1) ** n * 0.8 * Math.exp(-decayPerSecond * 1.6 * (at / sampleRate));
    }
  });
  return channels;
}

/**
 * What each camera hears. The engine sits behind the driver: the chase views sit behind the
 * tailpipes, so the exhaust leads; the onboard views sit ahead of the engine, which reaches them
 * through the cabin as a darker exhaust, a louder intake and engine bay, and the cabin's low boom;
 * the bumper view is furthest from the engine and closest to the tyres. Gains are linear, cutoffs
 * the low-pass corners (Hz) of each engine path, boomDb the cabin resonance near 110 Hz.
 */
const PERSPECTIVES = Object.freeze({
  chase: Object.freeze({ exhaust: 1, exhaustCutoff: 16000, bay: 0.45, bayCutoff: 16000, boomDb: 0, road: 1, wind: 1 }),
  far: Object.freeze({ exhaust: 0.78, exhaustCutoff: 10000, bay: 0.3, bayCutoff: 9000, boomDb: 0, road: 0.75, wind: 0.85 }),
  hood: Object.freeze({ exhaust: 0.6, exhaustCutoff: 2400, bay: 0.85, bayCutoff: 5500, boomDb: 5, road: 1.25, wind: 1.3 }),
  bumper: Object.freeze({ exhaust: 0.42, exhaustCutoff: 2000, bay: 0.5, bayCutoff: 4500, boomDb: 2, road: 1.5, wind: 1.4 }),
});

// With the engine in the nose, the onboard cameras sit on top of it and a whole car ahead of the
// tailpipes.
const FRONT_ENGINE_PERSPECTIVES = Object.freeze({
  hood: Object.freeze({ ...PERSPECTIVES.hood, exhaust: 0.45, exhaustCutoff: 1800, bay: 1.1, bayCutoff: 6500 }),
  bumper: Object.freeze({ ...PERSPECTIVES.bumper, exhaust: 0.32, exhaustCutoff: 1500, bay: 0.95, bayCutoff: 6000 }),
});

/** Mix for a camera mode name (chaseCamera.js); unknown views hear the chase mix. */
export function perspectiveMix(view, frontEngine = false) {
  return (frontEngine && FRONT_ENGINE_PERSPECTIVES[view]) || (PERSPECTIVES[view] ?? PERSPECTIVES.chase);
}

/**
 * Transfer curve for the last stage of the master bus: unity gain below `knee`, then a smooth
 * tanh shoulder that never exceeds `ceiling`, so no burst of pops can clip the output. A
 * WaveShaperNode maps its input range [-1, 1] onto the curve, so the curve spans inputs of
 * +-`inputRange` and the node needs a gain of 1 / inputRange in front of it.
 */
export function softClipCurve(samples = 2049, { knee = 0.6, ceiling = 0.97, inputRange = 2 } = {}) {
  const curve = new Float32Array(samples);
  const range = ceiling - knee;
  for (let i = 0; i < samples; i++) {
    const x = ((i / (samples - 1)) * 2 - 1) * inputRange;
    const magnitude = Math.abs(x);
    const shaped = magnitude <= knee ? magnitude : knee + range * Math.tanh((magnitude - knee) / range);
    curve[i] = Math.sign(x) * shaped;
  }
  return curve;
}

/**
 * Bodywork grinding along a barrier, from the speed (m/s) the car slides along what it touches:
 * a faint rub at walking pace, a loud bright grind at racing speed.
 */
export function scrapeNoise(slideSpeed) {
  const speed = Math.abs(slideSpeed) || 0;
  const pace = clamp01(speed / 30);
  return { gain: smoothstep(0.3, 3, speed) * (0.35 + 0.65 * Math.sqrt(pace)), frequency: 700 + 1900 * pace };
}

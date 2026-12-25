// Pure gain and pitch curves for the non-engine layers and for what each camera hears.

import { createRandom } from './engineModel.js';
import { SPEED_OF_SOUND } from './surroundings.js';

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

/**
 * Per-surface rolling noise gains; only the current surface's layer is non-zero. `cutoff` (Hz) is
 * where the roar on tarmac ends: a rolling tyre is hit by the grain of the road faster the faster it turns.
 */
export function rollingNoise(speed, surface) {
  const pace = clamp01(Math.abs(speed) / 60);
  const layers = { asphalt: 0, gravel: 0, grass: 0, cutoff: 280 + 320 * pace };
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

/** The wind tearing off the windscreen pillars, right beside the driver's ears, from about 100 mph on. */
export function pillarWind(speed) {
  const v = Math.abs(speed);
  return { gain: smoothstep(40, 85, v), frequency: 560 + 5 * v };
}

/**
 * The gusts that beat on a head in the open, or on the panes around it: how hard they push at this
 * speed and moment (s). Three beats that never line up, so that it flutters instead of pulsing.
 */
export function windBuffet(speed, seconds) {
  const flutter = 1 + 0.3 * Math.sin(seconds * 13.1) + 0.25 * Math.sin(seconds * 21.7 + 1) + 0.2 * Math.sin(seconds * 5.3 + 2);
  return clamp01(Math.abs(speed) / 75) ** 1.8 * flutter;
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

// Share of the tyres' static load that a bump has to add or take away before anything in the cabin moves.
const TRIM_MOVES = 0.1;

/**
 * How hard (0..1) the trim, belts and seats tick, from how far the load on the tyres is from resting
 * (`bump`, a share of the car's weight) and from what is under them.
 */
export function trimRattle(bump, speed, surface) {
  const loose = surface === 'asphalt' ? 0 : 0.4 * Math.sqrt(clamp01(Math.abs(speed) / 30));
  return Math.max(loose, smoothstep(TRIM_MOVES, 0.6, bump));
}

/** Plastic against plastic, peak 1: three light ticks of a panel, each softer than the last. */
export function generateTrimSound(sampleRate) {
  const random = createRandom(23);
  const data = new Float32Array(Math.floor(sampleRate * 0.13));
  for (const [at, level] of [[0, 1], [0.027, 0.55], [0.061, 0.3]]) {
    const from = Math.floor(at * sampleRate);
    for (let i = from; i < data.length; i++) {
      const t = (i - from) / sampleRate;
      const attack = 1 - Math.exp(-t / 0.0006);
      data[i] += level * attack * Math.exp(-t / 0.006) * (0.6 * Math.sin(2 * Math.PI * 870 * t) + 0.3 * Math.sin(2 * Math.PI * 1720 * t) + 0.3 * (random() * 2 - 1));
    }
  }
  const peak = data.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  return data.map((x) => x / peak);
}

// Metres between the listener and the side of a car in the next lane.
const PASSING_DISTANCE = 3;
// Beyond this many metres behind, a car that was passed is lost in the noise of one's own.
const PASSED_DISTANCE = 16;
// A car that is barely slower would take minutes to go by, and nobody listens to it for that long.
const SLOWEST_PASS = 10;
const PASSING_STEPS = 24;

/**
 * What the listener hears of a vehicle that is overtaken: it starts `ahead` metres in front, at
 * `otherSpeed`, while the listener passes at `speed` (m/s). Steps of { seconds, offset (m ahead),
 * pitch (Doppler factor), level (1 beside the listener, falling with the distance) }.
 */
export function passingPath({ speed, otherSpeed, ahead }) {
  const closing = Math.max(SLOWEST_PASS, speed - otherSpeed);
  const seconds = (ahead + PASSED_DISTANCE) / closing;
  return Array.from({ length: PASSING_STEPS + 1 }, (_, i) => {
    const t = (seconds * i) / PASSING_STEPS;
    const offset = ahead - closing * t;
    const distance = Math.hypot(offset, PASSING_DISTANCE);
    // Both move through the same still air, the listener towards the sound and the car away from it.
    const toward = offset / distance;
    const pitch = (SPEED_OF_SOUND + (otherSpeed + closing) * toward) / (SPEED_OF_SOUND + otherSpeed * toward);
    return { seconds: t, offset, pitch, level: PASSING_DISTANCE / distance };
  });
}

/**
 * What each camera hears. The engine sits behind the driver: the chase views sit behind the
 * tailpipes, so the exhaust leads; the onboard views sit ahead of the engine, which reaches them
 * through the cabin as a darker exhaust, a louder intake and engine bay, and the cabin's low boom;
 * the bumper view is furthest from the engine and closest to the tyres. In the driver's seat the
 * glass and the carpets keep out the top of everything outside, and what comes through the body
 * stays: tyres, joints, boom. 'onboard' is a car without a roof, heard from above the airbox: nothing
 * between the engine and the ear, and the full wind. In none of them may music drown an idling
 * engine (tests/musicLevel.test.js).
 *
 * Gains are linear and cutoffs low-pass corners (Hz). exhaust, exhaustCutoff, bay and bayCutoff are the
 * two engine paths, boomDb the cabin resonance near 110 Hz. road, joints, wind and buffet are the
 * layers of carAudio.js, windPitch how high the wind sounds, outsideCutoff what the body lets through
 * of everything outside. enclosed is 1 where there is a cabin with trim and glass around the listener,
 * and behind is how many metres the camera follows the car at.
 */
const OUTSIDE = Object.freeze({ joints: 1, buffet: 0, windPitch: 1, outsideCutoff: 20000, enclosed: 0, behind: 0 });
const COCKPIT = Object.freeze({
  exhaust: 0.62, exhaustCutoff: 2100, bay: 0.95, bayCutoff: 4200, boomDb: 7,
  road: 0.85, joints: 1.5, wind: 0.75, buffet: 0.12, windPitch: 0.7, outsideCutoff: 1600, enclosed: 1, behind: 0,
});
const PERSPECTIVES = Object.freeze({
  chase: Object.freeze({ ...OUTSIDE, exhaust: 1, exhaustCutoff: 16000, bay: 0.45, bayCutoff: 16000, boomDb: 0, road: 1, wind: 1, behind: 6.5 }),
  far: Object.freeze({ ...OUTSIDE, exhaust: 0.78, exhaustCutoff: 10000, bay: 0.3, bayCutoff: 9000, boomDb: 0, road: 0.75, wind: 0.85, behind: 9 }),
  cockpit: COCKPIT,
  cabin: COCKPIT,
  onboard: Object.freeze({ ...OUTSIDE, exhaust: 0.6, exhaustCutoff: 2900, bay: 0.8, bayCutoff: 7000, boomDb: 0, road: 0.8, wind: 2, buffet: 1, windPitch: 0.35 }),
  hood: Object.freeze({ ...OUTSIDE, exhaust: 0.6, exhaustCutoff: 2400, bay: 0.85, bayCutoff: 5500, boomDb: 5, road: 1.25, wind: 1.3 }),
  bumper: Object.freeze({ ...OUTSIDE, exhaust: 0.59, exhaustCutoff: 2000, bay: 0.71, bayCutoff: 4500, boomDb: 2, road: 1.5, wind: 1.4 }),
});

// With the engine in the nose, the onboard cameras sit on top of it and a whole car ahead of the
// tailpipes.
const FRONT_ENGINE_COCKPIT = Object.freeze({ ...COCKPIT, exhaust: 0.5, exhaustCutoff: 1700, bay: 1, bayCutoff: 3800 });
const FRONT_ENGINE_PERSPECTIVES = Object.freeze({
  cockpit: FRONT_ENGINE_COCKPIT,
  cabin: FRONT_ENGINE_COCKPIT,
  hood: Object.freeze({ ...PERSPECTIVES.hood, exhaust: 0.45, exhaustCutoff: 1800, bay: 1.1, bayCutoff: 6500 }),
  bumper: Object.freeze({ ...PERSPECTIVES.bumper, exhaust: 0.45, exhaustCutoff: 1500, bay: 1.34, bayCutoff: 6000 }),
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

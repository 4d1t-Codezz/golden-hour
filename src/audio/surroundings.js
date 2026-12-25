// What the car's sound comes back from: the freeway's tunnels, the bridges over it and, faintly,
// the barriers beside it. Pure: where the car is -> how enclosed it is -> how loud each kind of
// reflection plays, and the impulse responses the convolvers in carAudio.js play them through.

import { createRandom } from './engineModel.js';

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// ---- Where the car is ----------------------------------------------------------------------------

// The walls start to answer as the camera, a car length behind, follows the car through the mouth.
const MOUTH_BEFORE = 3;
const MOUTH_AFTER = 12;
// The long echo needs tunnel on both sides of the car to travel in: it builds up over this many
// metres from the mouth...
const TAIL_DEPTH = 45;
// ...and a mouth still throws a little of it back at a car this many metres away outside.
const MOUTH_ECHO = 0.3;
const MOUTH_ECHO_DISTANCE = 18;
// A street's deck: half its width along the freeway, the metres over which its echo comes and
// goes, and its share of a tunnel's reflections: it has a ceiling but no walls.
const DECK_HALF_WIDTH = 6.7;
const DECK_FADE = 6;
const DECK_WALLS = 0.6;
// The concrete barriers of the open freeway, which also keep the engine from sounding like a
// single point between the loudspeakers.
const OPEN_ROAD_WALLS = 0.15;

/**
 * tunnels: [{ start, end }] and overpasses: [station], in metres along a lap of `lapLength`.
 * at(along) returns { walls, tail }, both 0..1: how strongly nearby surfaces and the length of a
 * tunnel answer. The object is reused, so read it before the next call.
 */
export function createSurroundings({ tunnels = [], overpasses = [], lapLength = Infinity } = {}) {
  const enclosure = { walls: OPEN_ROAD_WALLS, tail: 0 };
  /** Signed metres from `from` to `to`, the short way around the lap. */
  const gap = (from, to) => (lapLength === Infinity ? to - from : to - from - lapLength * Math.round((to - from) / lapLength));
  return {
    at(along) {
      enclosure.walls = OPEN_ROAD_WALLS;
      enclosure.tail = 0;
      if (!Number.isFinite(along)) return enclosure;
      for (const { start, end } of tunnels) {
        // Metres inside the nearer mouth, negative outside.
        const depth = (end - start) / 2 - Math.abs(gap((start + end) / 2, along));
        enclosure.walls = Math.max(enclosure.walls, smoothstep(-MOUTH_BEFORE, MOUTH_AFTER, depth));
        const tail = depth > 0 ? 1 - (1 - MOUTH_ECHO) * Math.exp(-depth / TAIL_DEPTH) : MOUTH_ECHO * Math.exp(depth / MOUTH_ECHO_DISTANCE);
        if (tail > 0.01) enclosure.tail = Math.max(enclosure.tail, tail);
      }
      for (const station of overpasses) {
        const distance = Math.abs(gap(station, along));
        enclosure.walls = Math.max(enclosure.walls, DECK_WALLS * (1 - smoothstep(DECK_HALF_WIDTH - DECK_FADE / 2, DECK_HALF_WIDTH + DECK_FADE / 2, distance)));
      }
      return enclosure;
    },
  };
}

// ---- How loud it answers -------------------------------------------------------------------------

// Energy of the reflections relative to the direct sound, with a tunnel all around. A hard-walled
// tube this size returns some five times what a chase camera hears directly; published roadside
// measurements put the inside of a road tunnel about 10 dB above the open road.
const DIRECT_LIFT_DB = 2;
const EARLY_ENERGY = 2.8;
const TAIL_ENERGY = 2.4;

/**
 * Gains for an enclosure { walls, tail }: the direct sound (which the road and roof reinforce
 * within a few milliseconds), the early reflections and the long tail. The wind around the car is
 * calmer and duller in the still air of a tube.
 */
export function reflectionMix({ walls, tail }) {
  return {
    direct: 10 ** ((DIRECT_LIFT_DB * walls) / 20),
    early: Math.sqrt(EARLY_ENERGY) * walls,
    tail: Math.sqrt(TAIL_ENERGY) * tail,
    wind: 1 - 0.4 * walls,
    windPitch: 1 - 0.35 * walls,
  };
}

// ---- What the answer sounds like -----------------------------------------------------------------

export const SPEED_OF_SOUND = 343;
// Inside of the tunnels as world/freewayTunnels.js builds them (m).
const HALF_WIDTH = 11.1;
const HEIGHT = 6.9;
// Tailpipes and chase camera: heights, the distance between them, and a lane left of the middle,
// so that the two walls answer at different moments.
const SOURCE_HEIGHT = 0.4;
const LISTENER_HEIGHT = 1.8;
const LISTENER_BEHIND = 6;
const LATERAL = 1.9;
// Share of the pressure that tiled concrete gives back at each bounce.
const WALL_REFLECTION = 0.93;
const EARLY_SECONDS = 0.11;
const EARLY_FADE_FROM = 0.07;
const EAR_DELAY = 0.0003;

/** Scales a stereo response so that it passes on, averaged over both ears, the energy put in. */
function normalizeEnergy(channels) {
  let energy = 0;
  for (const data of channels) for (const x of data) energy += x * x;
  const scale = Math.sqrt(channels.length / energy);
  for (const data of channels) for (let i = 0; i < data.length; i++) data[i] *= scale;
  return channels;
}

/**
 * Stereo response of the first tenth of a second in the tube: the mirror images of the tailpipes
 * in both walls, the roof and the road, each arriving from its own side, 20 to 80 ms behind the
 * direct sound. Unit energy.
 */
export function generateEarlyReflections({ sampleRate, seed = 5 }) {
  const length = Math.floor(sampleRate * EARLY_SECONDS);
  const random = createRandom(seed);
  const channels = [new Float32Array(length), new Float32Array(length)];
  const direct = Math.hypot(LISTENER_BEHIND, LISTENER_HEIGHT - SOURCE_HEIGHT);

  const add = (channel, seconds, amplitude) => {
    const at = Math.round(seconds * sampleRate);
    if (at >= 0 && at < length) channels[channel][at] += amplitude;
  };

  for (let m = -3; m <= 3; m++) {
    const lateral = 2 * HALF_WIDTH * m + (m % 2 ? -LATERAL : LATERAL) - LATERAL;
    for (let k = -4; k <= 4; k++) {
      for (const flip of [1, -1]) {
        // The direct sound and its reflection in the road are part of the dry signal.
        if (m === 0 && k === 0) continue;
        const bounces = Math.abs(m) + (flip > 0 ? Math.abs(2 * k) : Math.abs(2 * k - 1));
        const distance = Math.hypot(LISTENER_BEHIND, lateral, 2 * HEIGHT * k + flip * SOURCE_HEIGHT - LISTENER_HEIGHT);
        const seconds = (distance - direct) / SPEED_OF_SOUND;
        const fade = 1 - smoothstep(EARLY_FADE_FROM, EARLY_SECONDS, seconds);
        const amplitude = (WALL_REFLECTION ** bounces * fade) / distance;
        const side = lateral / distance;
        for (const channel of [0, 1]) {
          const toward = channel === 0 ? -side : side;
          const arrival = seconds - EAR_DELAY * toward;
          const heard = amplitude * Math.sqrt(0.5 * (1 + toward));
          add(channel, arrival, heard);
          // Lamps, ribs and tile joints scatter part of every reflection, differently to each ear.
          for (let i = 0; i < 6; i++) add(channel, arrival + 0.0015 * bounces * random(), heard * 0.6 * (random() * 2 - 1));
        }
      }
    }
  }
  return normalizeEnergy(channels);
}

const TAIL_SECONDS = 2.8;
// Seconds for each band to die away by 60 dB: the concrete keeps the middle longest, the air takes
// the highs. Splits in Hz.
const TAIL_BANDS = [
  { rt60: 1.9, level: 0.8 },
  { rt60: 2.6, level: 1 },
  { rt60: 1.7, level: 1.25 },
];
const TAIL_SPLIT_LOW = 300;
const TAIL_SPLIT_HIGH = 2500;
// Sound bouncing straight between two parallel surfaces returns at a fixed beat: the metallic
// flutter of a tunnel. It blurs into the rest of the echo as it is scattered.
const FLUTTER = [
  { period: (2 * HALF_WIDTH) / SPEED_OF_SOUND, depth: 2 },
  { period: (2 * HEIGHT) / SPEED_OF_SOUND, depth: 1.2 },
];
const FLUTTER_WIDTH = 0.004;
const FLUTTER_BLUR = 0.5;

/** Stereo response of a long tiled tube after its first reflections: dense and bright. Unit energy. */
export function generateTunnelTail({ sampleRate, seed = 11 }) {
  const length = Math.floor(sampleRate * TAIL_SECONDS);
  const fadeIn = [0.02 * sampleRate, 0.09 * sampleRate];
  const fadeOut = [length - 0.3 * sampleRate, length];
  const random = createRandom(seed);
  const pole = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / sampleRate);
  const splitLow = pole(TAIL_SPLIT_LOW);
  const splitHigh = pole(TAIL_SPLIT_HIGH);
  // Amplitude falls by 60 dB (a factor of 1000) after rt60 seconds.
  const [lowDecay, midDecay, highDecay] = TAIL_BANDS.map(({ rt60 }) => Math.exp(-Math.log(1000) / (rt60 * sampleRate)));
  const echoDecay = Math.exp(-1 / (FLUTTER_WIDTH * sampleRate));
  const channels = [0, 1].map(() => {
    const data = new Float32Array(length);
    let [lowLevel, midLevel, highLevel] = TAIL_BANDS.map(({ level }) => level);
    let low = 0;
    let mid = 0;
    // How far the latest of the evenly spaced echoes still stands out.
    let echo = 0;
    const nextEcho = FLUTTER.map(() => 0);
    for (let i = 0; i < length; i++) {
      for (let k = 0; k < FLUTTER.length; k++) {
        if (i < nextEcho[k]) continue;
        echo += FLUTTER[k].depth * Math.exp(-i / (sampleRate * FLUTTER_BLUR));
        nextEcho[k] += FLUTTER[k].period * sampleRate;
      }
      const noise = random() * 2 - 1;
      mid += splitHigh * (noise - mid);
      low += splitLow * (mid - low);
      data[i] = (low * lowLevel + (mid - low) * midLevel + (noise - mid) * highLevel) * (1 + echo);
      echo *= echoDecay;
      lowLevel *= lowDecay;
      midLevel *= midDecay;
      highLevel *= highDecay;
    }
    // The early reflections own the first moments; the end fades so that it cannot click.
    for (let i = 0; i < fadeIn[1]; i++) data[i] *= smoothstep(...fadeIn, i);
    for (let i = Math.floor(fadeOut[0]); i < length; i++) data[i] *= 1 - smoothstep(...fadeOut, i);
    return data;
  });
  return normalizeEnergy(channels);
}

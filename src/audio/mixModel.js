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

/** Wind rush: aerodynamic noise power grows steeply with speed. */
export function windNoise(speed) {
  const pace = clamp01(Math.abs(speed) / 75);
  return { gain: pace ** 2.2, frequency: 280 + 1400 * pace };
}

/** Tyre squeal from the worst wheel's slip (0..1). Loose surfaces scrabble rather than squeal. */
export function tyreSqueal(slip, speed, surface) {
  const sliding = smoothstep(0.12, 0.6, slip) * clamp01(Math.abs(speed) / 4);
  const grip = surface === 'asphalt' ? 1 : 0.15;
  return { gain: sliding * grip, frequency: 780 + 520 * clamp01(slip) };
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

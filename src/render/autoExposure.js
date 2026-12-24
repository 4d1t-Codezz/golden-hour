import * as THREE from 'three';
import { inverseToneCurve, sharedUniforms } from './sharedLighting.js';

/**
 * Metered eye adaptation on top of the hand-set exposure (base x section x tunnel). The post
 * chain renders a small luminance image of each frame (exposureMeter.js), which is turned back into scene
 * luminance (undoing the tone curve and the exposure the frame was rendered with), so the meter
 * is open-loop: it measures the light in the scene, not its own previous correction, and cannot
 * oscillate. Compensation is deliberately partial: a forest under the canopy opens up enough to
 * show its colour but still reads darker than the open valley, the lamp-lit tunnel closes down
 * from washed-out cream without becoming as bright as daylight.
 */
export const AUTO_EXPOSURE = Object.freeze({
  // Size of the luminance image.
  meterWidth: 64,
  meterHeight: 36,
  // Display key (geometric mean scene luminance x hand-set exposure) the meter steers toward.
  targetKey: 0.16,
  // Fraction of the difference to the target that is corrected, in log space.
  strength: 0.45,
  minMultiplier: 0.6,
  maxMultiplier: 2.0,
  // At night the eye does not open up at all: the road between two lamps should be dark, and was an
  // even grey when it did.
  nightMaxMultiplier: 1,
  // Exposed value of a white card held into the sun, at most. Without this limit dark facades around
  // the road opened the eye until silver paint in the sun turned white.
  sunlitWhite: 3.6,
  // Weighted share of the darkest and brightest samples left out: black tyres and the sun disk
  // must not drive the exposure.
  lowTrim: 0.04,
  highTrim: 0.12,
  // Adaptation time constants; the eye adapts to light faster than to darkness. Big changes go
  // faster still (see update), so a tunnel entry or exit settles within a second.
  brightenSeconds: 1.4,
  darkenSeconds: 0.5,
  // A camera jump larger than this in one update (reset, teleport) snaps to the next reading.
  snapMetres: 40,
});

export const LOG_EPSILON = 1e-5;

// Centre-weighted metering, centred a little below the middle where the road and the car sit,
// with a floor so the edges of the frame still count.
export const METER_WEIGHT = Object.freeze({ center: [0.5, 0.42], spread: [0.32, 0.3], floor: 0.2 });

function meterWeight(u, v) {
  const du = (u - METER_WEIGHT.center[0]) / METER_WEIGHT.spread[0];
  const dv = (v - METER_WEIGHT.center[1]) / METER_WEIGHT.spread[1];
  return METER_WEIGHT.floor + Math.exp(-(du * du + dv * dv));
}

/**
 * Geometric-mean scene luminance (before exposure) of a meter readback: RGBA8 rows bottom-up,
 * R = display luminance gamma-encoded. Trimmed and centre-weighted.
 */
export function meterSceneKey(pixels, width, height, exposureUsed) {
  const count = width * height;
  const samples = new Array(count);
  let totalWeight = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const display = Math.pow(pixels[index * 4] / 255, 2.2);
      const scene = inverseToneCurve(display) / exposureUsed;
      const weight = meterWeight((x + 0.5) / width, (y + 0.5) / height);
      samples[index] = { log: Math.log(scene + LOG_EPSILON), weight };
      totalWeight += weight;
    }
  }
  samples.sort((p, q) => p.log - q.log);
  const low = totalWeight * AUTO_EXPOSURE.lowTrim;
  const high = totalWeight * (1 - AUTO_EXPOSURE.highTrim);
  let cumulative = 0;
  let sum = 0;
  let kept = 0;
  for (const sample of samples) {
    // The part of this sample's weight that lies inside the kept band [low, high].
    const inside = Math.min(cumulative + sample.weight, high) - Math.max(cumulative, low);
    cumulative += sample.weight;
    if (inside <= 0) continue;
    sum += sample.log * inside;
    kept += inside;
  }
  return Math.exp(sum / Math.max(kept, 1e-9));
}

/** Multiplier on the hand-set exposure `biasExposure` for a scene of geometric-mean luminance `sceneKey`. */
export function autoExposureMultiplier(sceneKey, biasExposure) {
  const ratio = AUTO_EXPOSURE.targetKey / Math.max(sceneKey * biasExposure, 1e-9);
  const multiplier = Math.pow(ratio, AUTO_EXPOSURE.strength);
  return Math.min(Math.max(multiplier, AUTO_EXPOSURE.minMultiplier), AUTO_EXPOSURE.maxMultiplier);
}

const luminance = ({ r, g, b }) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Highest exposure for a place that the share `sunlight` (0..1) of the daylight reaches. */
function sunlitExposureLimit(sunlight) {
  const daylight = luminance(sharedUniforms.uSunColor.value) + luminance(sharedUniforms.uSkyAmbient.value);
  return AUTO_EXPOSURE.sunlitWhite / Math.max(sunlight * daylight, 1e-9);
}

/** Highest multiplier at this time of day. */
function openLimit() {
  const { maxMultiplier, nightMaxMultiplier } = AUTO_EXPOSURE;
  return THREE.MathUtils.lerp(maxMultiplier, nightMaxMultiplier, THREE.MathUtils.smoothstep(sharedUniforms.uNight.value, 0.8, 1));
}

/**
 * Smoothed adaptation state. measure() and measureKey() take readings (tagged with the epoch current when they
 * were requested); update() advances the eye once per frame and returns the multiplier.
 */
export function createAutoExposure() {
  let sceneKey = null;
  let current = null;
  let snapPending = true;
  let lastPosition = null;
  const state = {
    epoch: 0,
    get sceneKey() {
      return sceneKey;
    },
    measure(pixels, width, height, exposureUsed, epoch) {
      state.measureKey(meterSceneKey(pixels, width, height, exposureUsed), epoch);
    },
    measureKey(key, epoch) {
      if (epoch === state.epoch) sceneKey = key;
    },
    /** `sunlight` is the share of the daylight that reaches the camera: 0 deep inside a tunnel. */
    update(dt, position, biasExposure, sunlight = 0) {
      if (lastPosition) {
        const dx = position.x - lastPosition.x;
        const dy = position.y - lastPosition.y;
        const dz = position.z - lastPosition.z;
        if (dx * dx + dy * dy + dz * dz > AUTO_EXPOSURE.snapMetres ** 2) {
          state.epoch++;
          sceneKey = null;
          snapPending = true;
        }
      }
      lastPosition = { x: position.x, y: position.y, z: position.z };
      if (sceneKey === null) return current ?? 1;
      const target = Math.log(
        Math.min(autoExposureMultiplier(sceneKey, biasExposure), openLimit(), sunlitExposureLimit(sunlight) / biasExposure),
      );
      if (current === null || snapPending) {
        snapPending = false;
        current = Math.exp(target);
        return current;
      }
      const now = Math.log(current);
      const seconds = target > now ? AUTO_EXPOSURE.brightenSeconds : AUTO_EXPOSURE.darkenSeconds;
      // A change of a stop or more halves the time constant and more: the eye reacts fastest
      // when the light changes most (tunnel portals), while small drifts stay calm.
      const speed = 1 + Math.abs(target - now) / Math.LN2;
      current = Math.exp(now + (target - now) * (1 - Math.exp((-Math.max(dt, 0) * speed) / seconds)));
      return current;
    },
  };
  return state;
}

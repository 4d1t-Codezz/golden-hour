import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_EXPOSURE,
  autoExposureMultiplier,
  createAutoExposure,
  meterSceneKey,
} from '../src/render/autoExposure.js';
import { inverseToneCurve, toneCurve } from '../src/render/sharedLighting.js';
import { SUNSET, houstonLight } from '../src/render/weather.js';

const WIDTH = 16;
const HEIGHT = 9;

/** A meter readback (RGBA8, R = gamma-encoded display luminance) of a frame of uniform scene luminance. */
function uniformFrame(sceneLuminance, exposure, width = WIDTH, height = HEIGHT) {
  const display = toneCurve(sceneLuminance * exposure);
  const encoded = Math.round(Math.pow(display, 1 / 2.2) * 255);
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) pixels[i * 4] = encoded;
  return pixels;
}

test('the inverse tone curve undoes the tone curve across the useful range', () => {
  for (const x of [0.01, 0.05, 0.2, 0.6, 1, 2, 4, 8]) {
    const back = inverseToneCurve(toneCurve(x));
    assert.ok(Math.abs(back - x) / x < 0.01, `${x} came back as ${back}`);
  }
  assert.equal(inverseToneCurve(0), 0);
  // Saturated white must not produce Infinity or NaN.
  assert.ok(Number.isFinite(inverseToneCurve(1)));
});

test('the meter recovers the scene luminance whatever exposure the frame was rendered at', () => {
  for (const exposure of [1.5, 3.2, 6]) {
    const key = meterSceneKey(uniformFrame(0.08, exposure), WIDTH, HEIGHT, exposure);
    assert.ok(Math.abs(key - 0.08) / 0.08 < 0.06, `exposure ${exposure}: key ${key}`);
  }
});

test('the meter ignores a small blown-out patch such as the sun or a bright sky gap', () => {
  const exposure = 3.2;
  const pixels = uniformFrame(0.05, exposure);
  // Fill the top rows (5% of the frame) with clipped white.
  for (let i = (HEIGHT - 1) * WIDTH; i < WIDTH * HEIGHT; i++) pixels[i * 4] = 255;
  const key = meterSceneKey(pixels, WIDTH, HEIGHT, exposure);
  assert.ok(Math.abs(key - 0.05) / 0.05 < 0.1, `key ${key}`);
});

test('the meter weights the middle of the frame above its corners', () => {
  const exposure = 3.2;
  const pixels = uniformFrame(0.02, exposure);
  const bright = Math.round(Math.pow(toneCurve(0.2 * exposure), 1 / 2.2) * 255);
  const centred = new Uint8Array(pixels);
  const cornered = new Uint8Array(pixels);
  // The same number of bright texels, once around the centre and once in a corner.
  for (let y = 0; y < 3; y++) {
    for (let x = 0; x < 4; x++) {
      centred[((3 + y) * WIDTH + (6 + x)) * 4] = bright;
      cornered[(y * WIDTH + x) * 4] = bright;
    }
  }
  assert.ok(meterSceneKey(centred, WIDTH, HEIGHT, exposure) > meterSceneKey(cornered, WIDTH, HEIGHT, exposure));
});

test('dark scenes open up and bright ones close down, but only partly', () => {
  const neutral = AUTO_EXPOSURE.targetKey / 3.2;
  assert.ok(Math.abs(autoExposureMultiplier(neutral, 3.2) - 1) < 1e-9);
  const dark = autoExposureMultiplier(neutral / 4, 3.2);
  const bright = autoExposureMultiplier(neutral * 4, 3.2);
  assert.ok(dark > 1 && dark < 4, `dark ${dark}`);
  assert.ok(bright < 1 && bright > 0.25, `bright ${bright}`);
  // Partial compensation keeps the mood: the dark scene still ends up darker than the bright one.
  assert.ok((neutral / 4) * dark < neutral * 4 * bright);
});

test('the multiplier stays within its clamps', () => {
  assert.equal(autoExposureMultiplier(1e-6, 3.2), AUTO_EXPOSURE.maxMultiplier);
  assert.equal(autoExposureMultiplier(1e3, 3.2), AUTO_EXPOSURE.minMultiplier);
});

test('the adaptation is 1 until the first measurement, then snaps to it', () => {
  const auto = createAutoExposure();
  const position = { x: 0, y: 0, z: 0 };
  assert.equal(auto.update(1 / 60, position, 3.2), 1);
  const dark = AUTO_EXPOSURE.targetKey / 3.2 / 4;
  auto.measure(uniformFrame(dark, 3.2), WIDTH, HEIGHT, 3.2, auto.epoch);
  const value = auto.update(1 / 60, position, 3.2);
  assert.ok(Math.abs(value - autoExposureMultiplier(dark, 3.2)) < 0.03 * value, `${value}`);
});

test('the eye eases toward a new scene and adapts to brightness faster than to darkness', () => {
  const position = { x: 0, y: 0, z: 0 };
  const neutral = AUTO_EXPOSURE.targetKey / 3.2;
  const secondsToHalfway = (fromKey, toKey) => {
    const auto = createAutoExposure();
    auto.measure(uniformFrame(fromKey, 3.2), WIDTH, HEIGHT, 3.2, auto.epoch);
    const start = auto.update(1 / 60, position, 3.2);
    auto.measure(uniformFrame(toKey, 3.2), WIDTH, HEIGHT, 3.2, auto.epoch);
    const end = autoExposureMultiplier(toKey, 3.2);
    const first = auto.update(1 / 60, position, 3.2);
    assert.ok(Math.abs(first - start) < Math.abs(end - start) * 0.5, 'does not snap');
    for (let frame = 2; frame < 600; frame++) {
      const value = auto.update(1 / 60, position, 3.2);
      if (Math.abs(Math.log(value / start)) >= 0.5 * Math.abs(Math.log(end / start))) return frame / 60;
    }
    return Infinity;
  };
  const intoLight = secondsToHalfway(neutral / 3, neutral * 3);
  const intoDark = secondsToHalfway(neutral * 3, neutral / 3);
  assert.ok(intoLight < intoDark, `into light ${intoLight}s, into dark ${intoDark}s`);
  assert.ok(intoDark < 2, `into dark ${intoDark}s`);
});

test('a jump of the camera snaps to the next measurement and drops stale readbacks', () => {
  const auto = createAutoExposure();
  const neutral = AUTO_EXPOSURE.targetKey / 3.2;
  auto.measure(uniformFrame(neutral, 3.2), WIDTH, HEIGHT, 3.2, auto.epoch);
  auto.update(1 / 60, { x: 0, y: 0, z: 0 }, 3.2);
  const staleEpoch = auto.epoch;
  auto.update(1 / 60, { x: 500, y: 0, z: 0 }, 3.2);
  // A readback requested before the jump resolves late: it must not count.
  auto.measure(uniformFrame(neutral * 10, 3.2), WIDTH, HEIGHT, 3.2, staleEpoch);
  auto.measure(uniformFrame(neutral / 4, 3.2), WIDTH, HEIGHT, 3.2, auto.epoch);
  const value = auto.update(1 / 60, { x: 500, y: 0, z: 0 }, 3.2);
  const expected = autoExposureMultiplier(neutral / 4, 3.2);
  assert.ok(Math.abs(value - expected) < 0.03 * expected, `${value} vs ${expected}`);
});

test('in full sun a car keeps its brightness whatever stands behind it', () => {
  const exposureAt = (sceneKey, sunlight) => {
    const eye = createAutoExposure();
    eye.measureKey(sceneKey, eye.epoch);
    return 2.18 * eye.update(0, { x: 0, y: 0, z: 0 }, 2.18, sunlight);
  };
  houstonLight({ hour: 13, sky: 'clear' });
  const betweenDarkFacades = exposureAt(0.11, 1);
  const onTheOpenRoad = exposureAt(0.25, 1);
  assert.ok(Math.abs(betweenDarkFacades / onTheOpenRoad - 1) < 0.05, `${betweenDarkFacades} and ${onTheOpenRoad}`);
  // No sunlight gets into a tunnel, and there is little of it at dusk: the eye opens up as before.
  const unlimited = 2.18 * autoExposureMultiplier(0.05, 2.18);
  assert.ok(Math.abs(exposureAt(0.05, 0) - unlimited) < 1e-9);
  houstonLight({ hour: SUNSET, sky: 'clear' });
  assert.ok(Math.abs(exposureAt(0.05, 1) - unlimited) < 1e-9);
});

test('at night the eye does not open up until dark road looks grey, and dusk stays as it was', (t) => {
  t.after(() => houstonLight({ hour: 13, sky: 'clear' }));
  const multiplierAt = (hour) => {
    houstonLight({ hour, sky: 'clear' });
    const eye = createAutoExposure();
    eye.measureKey(0.002, eye.epoch);
    return eye.update(0, { x: 0, y: 0, z: 0 }, 2.18, 1);
  };
  assert.equal(multiplierAt(22), AUTO_EXPOSURE.nightMaxMultiplier);
  assert.equal(multiplierAt(SUNSET), AUTO_EXPOSURE.maxMultiplier);
});

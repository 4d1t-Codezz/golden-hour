import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOUNTAIN_STRIP, buildRidgeProfiles, periodicValueNoise1D } from '../src/world/mountains.js';

test('periodic noise repeats exactly after its period', () => {
  for (const period of [3, 17, 64]) {
    for (const x of [0, 0.25, 1.7, 2.999]) {
      const difference = periodicValueNoise1D(x, period, 5) - periodicValueNoise1D(x + period, period, 5);
      assert.ok(Math.abs(difference) < 1e-9);
    }
  }
});

test('ridge profiles stay inside the painted strip', () => {
  const profiles = buildRidgeProfiles();
  assert.equal(profiles.length, 4);
  for (const profile of profiles) {
    assert.equal(profile.length, MOUNTAIN_STRIP.width);
    for (const elevation of profile) {
      assert.ok(elevation > MOUNTAIN_STRIP.elevationMinDeg && elevation < MOUNTAIN_STRIP.elevationMaxDeg);
    }
  }
});

test('ridge profiles wrap around the panorama without a seam step', () => {
  for (const profile of buildRidgeProfiles()) {
    let largestStep = 0;
    for (let x = 1; x < profile.length; x++) {
      largestStep = Math.max(largestStep, Math.abs(profile[x] - profile[x - 1]));
    }
    const seamStep = Math.abs(profile[0] - profile[profile.length - 1]);
    assert.ok(seamStep <= largestStep, `seam step ${seamStep} exceeds largest step ${largestStep}`);
  }
});

test('the farthest range holds the highest peaks and the nearest hills stay low', () => {
  const peaks = buildRidgeProfiles().map((profile) => Math.max(...profile));
  assert.equal(Math.max(...peaks), peaks[0]);
  assert.equal(Math.min(...peaks), peaks[peaks.length - 1]);
});

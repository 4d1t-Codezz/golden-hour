import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOUNTAIN_LAYER_COUNT, MOUNTAIN_STRIP, buildRidgeProfiles, buildRidgeSlopes, periodicValueNoise1D } from '../src/world/mountains.js';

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
  assert.equal(profiles.length, MOUNTAIN_LAYER_COUNT);
  assert.ok(MOUNTAIN_LAYER_COUNT >= 4, 'at least four ranges for depth layering');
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

/** 90th percentile of the crest's steepness, in degrees of elevation per degree of azimuth. */
function steepCrestSlope(profile) {
  const width = profile.length;
  const steepness = profile.map((elevation, x) => (Math.abs(profile[(x + 1) % width] - elevation) * width) / 360);
  steepness.sort((a, b) => a - b);
  return steepness[Math.floor(width * 0.9)];
}

test('the far ranges are jagged mountains while the nearest hills roll gently', () => {
  const profiles = buildRidgeProfiles();
  const nearest = steepCrestSlope(profiles[profiles.length - 1]);
  for (const far of profiles.slice(0, 2)) {
    const steep = steepCrestSlope(far);
    assert.ok(steep > 0.6, `far crest p90 slope ${steep}`);
    assert.ok(steep > nearest * 4, `far ${steep} vs nearest ${nearest}`);
  }
});

test('crest slopes follow the profile around the seam', () => {
  const profiles = buildRidgeProfiles();
  const slopes = buildRidgeSlopes(profiles);
  for (let layer = 0; layer < profiles.length; layer++) {
    const profile = profiles[layer];
    const width = profile.length;
    for (const x of [0, 1, width - 1, Math.floor(width / 3)]) {
      const rise = profile[(x + 24) % width] - profile[(x - 24 + width) % width];
      if (Math.abs(rise) > 0.2) assert.equal(Math.sign(slopes[layer][x]), Math.sign(rise), `layer ${layer} column ${x}`);
    }
  }
});

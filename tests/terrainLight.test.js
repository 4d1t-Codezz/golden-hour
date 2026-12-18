import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bakeSkyVisibility, bakeSunShadowHeights, sunVisibilityFromShadowHeight } from '../src/world/terrainLight.js';

const SEGMENTS = 100;
const EXTENT = 500; // 10 m cells
const ROW = SEGMENTS + 1;

function grid(heightAt) {
  const heights = new Float32Array(ROW * ROW);
  for (let j = 0; j < ROW; j++) {
    for (let i = 0; i < ROW; i++) heights[j * ROW + i] = heightAt(i * 10 - EXTENT, j * 10 - EXTENT);
  }
  return heights;
}

function nodeIndex(x, z) {
  return Math.round((z + EXTENT) / 10) * ROW + Math.round((x + EXTENT) / 10);
}

// Sun toward +x, 24 degrees up (the game's golden-hour elevation).
const elevation = (24 * Math.PI) / 180;
const SUN = { x: Math.cos(elevation), y: Math.sin(elevation), z: 0 };

function visibilityAt(bake, heights, x, z, above = 0) {
  const k = nodeIndex(x, z);
  return sunVisibilityFromShadowHeight(heights[k] + above, bake.shadowHeight[k], bake.penumbra[k]);
}

test('open flat ground is fully sunlit and sees the whole sky', () => {
  const heights = grid(() => 5);
  const bake = bakeSunShadowHeights(heights, SEGMENTS, EXTENT, SUN);
  const sky = bakeSkyVisibility(heights, SEGMENTS, EXTENT);
  for (const [x, z] of [[0, 0], [-300, 200], [250, -100]]) {
    assert.equal(visibilityAt(bake, heights, x, z), 1);
    assert.ok(Math.abs(sky[nodeIndex(x, z)] - 1) < 1e-6);
  }
});

test('a ridge on the sun side shades the ground behind it for about height / tan(sun)', () => {
  // A 60 m ridge along z at x = 100; the sun is beyond it (+x), so the shadow falls toward -x.
  const ridgeHeight = 60;
  const heights = grid((x) => ridgeHeight * Math.exp(-(((x - 100) / 12) ** 2)));
  const bake = bakeSunShadowHeights(heights, SEGMENTS, EXTENT, SUN);
  const shadowLength = ridgeHeight / Math.tan(elevation); // ~135 m
  assert.ok(visibilityAt(bake, heights, 100 - shadowLength * 0.5, 0) < 0.05, 'well inside the shadow');
  assert.ok(visibilityAt(bake, heights, 100 - shadowLength * 1.4, 0) > 0.95, 'beyond the shadow tip');
  assert.ok(visibilityAt(bake, heights, 200, 0) > 0.95, 'the sunny side of the ridge');
  // A treetop standing in the shadow near its tip rises back into the light.
  const nearTip = 100 - shadowLength * 0.85;
  assert.ok(visibilityAt(bake, heights, nearTip, 0) < 0.5);
  assert.ok(visibilityAt(bake, heights, nearTip, 0, 25) > 0.95);
});

test('the shade edge is soft and widens with distance from the occluder', () => {
  const heights = grid((x) => (x > 100 && x < 140 ? 80 : 0));
  const bake = bakeSunShadowHeights(heights, SEGMENTS, EXTENT, SUN);
  const near = bake.penumbra[nodeIndex(80, 0)];
  const far = bake.penumbra[nodeIndex(-60, 0)];
  assert.ok(far > near * 2, `penumbra ${far} far from the wall vs ${near} next to it`);
});

test('a valley floor sees less sky than the crest above it', () => {
  const heights = grid((x) => 0.004 * x * x); // a parabolic valley along z
  const sky = bakeSkyVisibility(heights, SEGMENTS, EXTENT);
  const floor = sky[nodeIndex(0, 0)];
  const flank = sky[nodeIndex(200, 0)];
  assert.ok(floor < 0.85, `valley floor ${floor}`);
  assert.ok(flank > floor, `flank ${flank} vs floor ${floor}`);
  for (const value of sky) assert.ok(value >= 0 && value <= 1);
});

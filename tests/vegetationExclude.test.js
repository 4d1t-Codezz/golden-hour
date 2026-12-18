import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scatterForestTrees, scatterUndergrowth, scatterVegetation } from '../src/world/vegetationScatter.js';
import { SPRITE_KINDS, UNDERGROWTH_KINDS } from '../src/world/vegetationSprites.js';

// A ring road of radius 700 m; the exclusion mask is the quarter with x > 0 and z > 0 (where a
// town, a bridge or a lake would sit), so every scatterer must leave that quarter empty.
const ROAD_RADIUS = 700;
const sampleCount = Math.round((2 * Math.PI * ROAD_RADIUS) / 2);
const roadSamplesXZ = new Float32Array(sampleCount * 2);
for (let i = 0; i < sampleCount; i++) {
  const angle = (i / sampleCount) * Math.PI * 2;
  roadSamplesXZ[i * 2] = Math.cos(angle) * ROAD_RADIUS;
  roadSamplesXZ[i * 2 + 1] = Math.sin(angle) * ROAD_RADIUS;
}
const roadDistanceAt = (x, z) => Math.abs(Math.hypot(x, z) - ROAD_RADIUS);
const heightAt = () => 0;
const exclude = (x, z) => x > 0 && z > 0;

function countInMask(positionsXZ, count) {
  let inside = 0;
  for (let i = 0; i < count; i++) if (exclude(positionsXZ[i * 2], positionsXZ[i * 2 + 1])) inside++;
  return inside;
}

test('forest trees respect the exclusion mask but still fill the rest of the corridor', () => {
  const all = scatterForestTrees({ roadSamplesXZ, heightAt, roadDistanceAt });
  const masked = scatterForestTrees({ roadSamplesXZ, heightAt, roadDistanceAt, exclude });
  assert.ok(countInMask(all.positionsXZ, all.count) > 100, 'the unmasked scatter must cover the quarter');
  assert.equal(countInMask(masked.positionsXZ, masked.count), 0);
  assert.ok(masked.count > all.count * 0.6, `only ${masked.count} of ${all.count} trees left`);
});

test('undergrowth respects the exclusion mask', () => {
  const masked = scatterUndergrowth({ roadSamplesXZ, heightAt, roadDistanceAt, kinds: UNDERGROWTH_KINDS, exclude });
  assert.ok(masked.count > 1000);
  assert.equal(countInMask(masked.positionsXZ, masked.count), 0);
});

test('billboard vegetation respects the exclusion mask and keeps its instance budget', () => {
  const masked = scatterVegetation({ heightAt, roadDistanceAt, extent: 1200, kinds: SPRITE_KINDS, targetCount: 20000, exclude });
  assert.equal(countInMask(masked.positionsXZ, masked.count), 0);
  assert.ok(Math.abs(masked.count - 20000) < 2500, `count ${masked.count}`);
});

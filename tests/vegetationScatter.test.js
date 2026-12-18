import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scatterVegetation } from '../src/world/vegetationScatter.js';
import { SPRITE_KINDS } from '../src/world/vegetationSprites.js';
import { ROAD_HALF_WIDTH } from '../src/world/terrainField.js';

// A ring road of radius 700 m on gently rolling ground.
const roadDistanceAt = (x, z) => Math.abs(Math.hypot(x, z) - 700);
const heightAt = (x, z) => (roadDistanceAt(x, z) < 18 ? -0.06 : 8 * Math.sin(x / 90) * Math.cos(z / 110) + 8);
const extent = 1200;
const scatter = scatterVegetation({ heightAt, roadDistanceAt, extent, kinds: SPRITE_KINDS, targetCount: 40000 });

test('scatter lands close to the requested instance count', () => {
  assert.ok(Math.abs(scatter.count - 40000) < 4000, `count ${scatter.count}`);
  assert.equal(scatter.positionsXZ.length, scatter.count * 2);
  assert.equal(scatter.kind.length, scatter.count);
});

test('no plant grows on or right beside the road, and none outside the terrain', () => {
  for (let i = 0; i < scatter.count; i++) {
    const x = scatter.positionsXZ[i * 2];
    const z = scatter.positionsXZ[i * 2 + 1];
    assert.ok(roadDistanceAt(x, z) >= 9, `plant ${i} at road distance ${roadDistanceAt(x, z)}`);
    assert.ok(Math.abs(x) < extent && Math.abs(z) < extent);
  }
});

test('large canopies keep clear of the road edge', () => {
  for (let i = 0; i < scatter.count; i++) {
    const distance = roadDistanceAt(scatter.positionsXZ[i * 2], scatter.positionsXZ[i * 2 + 1]);
    assert.ok(distance - scatter.width[i] / 2 > ROAD_HALF_WIDTH, `plant ${i} overhangs the road`);
  }
});

test('every kind index is valid and every kind is used', () => {
  const used = new Set(scatter.kind);
  for (const k of used) assert.ok(k < SPRITE_KINDS.length);
  assert.equal(used.size, SPRITE_KINDS.length);
});

test('plants sit on (slightly into) the ground with sizes near their kind', () => {
  for (let i = 0; i < scatter.count; i++) {
    const x = scatter.positionsXZ[i * 2];
    const z = scatter.positionsXZ[i * 2 + 1];
    const sink = heightAt(x, z) - scatter.y[i];
    assert.ok(sink > 0 && sink < 1.5, `sink ${sink}`);
    const kind = SPRITE_KINDS[scatter.kind[i]];
    assert.ok(scatter.height[i] > kind.heightM * 0.6 && scatter.height[i] < kind.heightM * 1.6);
  }
});

test('the roadside belt is denser than the landscape on average', () => {
  let nearRoad = 0;
  for (let i = 0; i < scatter.count; i++) {
    const distance = roadDistanceAt(scatter.positionsXZ[i * 2], scatter.positionsXZ[i * 2 + 1]);
    if (distance < 30) nearRoad++;
  }
  const beltArea = 2 * Math.PI * 700 * 2 * (30 - 9);
  const totalArea = (2 * extent) ** 2;
  assert.ok(nearRoad / beltArea > (1.5 * scatter.count) / totalArea, `near-road density too low (${nearRoad})`);
});

test('scatter is deterministic for a seed', () => {
  const again = scatterVegetation({ heightAt, roadDistanceAt, extent, kinds: SPRITE_KINDS, targetCount: 40000 });
  assert.deepEqual(again.positionsXZ, scatter.positionsXZ);
  assert.deepEqual(again.kind, scatter.kind);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYER } from '../src/render/sharedLighting.js';
import {
  FOREST_CORRIDOR,
  TREE_SPECIES,
  buildCanopyCards,
  scatterForestTrees,
  scatterUndergrowth,
  trunkPointAt,
} from '../src/world/vegetationScatter.js';
import { UNDERGROWTH_KINDS } from '../src/world/vegetationSprites.js';
import { createForest } from '../src/world/forest.js';

// A ring road of radius 700 m sampled every ~2 m, on gently rolling ground.
const ROAD_RADIUS = 700;
const HALF_WIDTH = 5.5;
const sampleCount = Math.round((2 * Math.PI * ROAD_RADIUS) / 2);
const roadSamplesXZ = new Float32Array(sampleCount * 2);
for (let i = 0; i < sampleCount; i++) {
  const angle = (i / sampleCount) * Math.PI * 2;
  roadSamplesXZ[i * 2] = Math.cos(angle) * ROAD_RADIUS;
  roadSamplesXZ[i * 2 + 1] = Math.sin(angle) * ROAD_RADIUS;
}
const roadDistanceAt = (x, z) => Math.abs(Math.hypot(x, z) - ROAD_RADIUS);
const heightAt = (x, z) => (roadDistanceAt(x, z) < 18 ? -0.06 : 4 * Math.sin(x / 70) + 4);
const terrain = { roadSamplesXZ, heightAt, roadDistanceAt, roadHalfWidth: HALF_WIDTH };

const trees = scatterForestTrees(terrain);
const cards = buildCanopyCards(trees);
const plants = scatterUndergrowth({ ...terrain, kinds: UNDERGROWTH_KINDS });

test('trunks stand densely in the corridor band beyond the road edge, never on the road', () => {
  const lap = 2 * Math.PI * ROAD_RADIUS;
  assert.ok(trees.count > lap * 2 * 0.3, `only ${trees.count} trees`);
  for (let i = 0; i < trees.count; i++) {
    const distance = roadDistanceAt(trees.base[i * 4], trees.base[i * 4 + 2]);
    assert.ok(distance > HALF_WIDTH + 1, `tree ${i} at road distance ${distance}`);
    assert.ok(distance < HALF_WIDTH + FOREST_CORRIDOR.outerGap + 2, `tree ${i} at road distance ${distance}`);
  }
});

test('trunks do not intersect one another', () => {
  for (let i = 0; i < trees.count; i++) {
    for (let j = i + 1; j < Math.min(trees.count, i + 200); j++) {
      const gap = Math.hypot(trees.base[i * 4] - trees.base[j * 4], trees.base[i * 4 + 2] - trees.base[j * 4 + 2]);
      assert.ok(gap > trees.trunk[i * 4] + trees.trunk[j * 4], `trees ${i} and ${j} overlap`);
    }
  }
});

test('all three species grow, and trees near the road lean over it', () => {
  const species = new Set();
  let towardRoad = 0;
  let nearTrees = 0;
  for (let i = 0; i < trees.count; i++) {
    species.add(trees.trunk[i * 4 + 1]);
    if (trees.trunk[i * 4 + 3] > 5) continue;
    nearTrees++;
    const leanX = trees.lean[i * 4];
    const leanZ = trees.lean[i * 4 + 1];
    if (leanX * trees.roadward[i * 2] + leanZ * trees.roadward[i * 2 + 1] > 0) towardRoad++;
  }
  assert.deepEqual([...species].sort(), Object.values(TREE_SPECIES).sort());
  assert.ok(towardRoad / nearTrees > 0.75, `${towardRoad} of ${nearTrees} near trees lean toward the road`);
});

test('every tree carries canopy cards high on its trunk, stored contiguously per tree', () => {
  let expectedFirst = 0;
  for (let i = 0; i < trees.count; i++) {
    assert.equal(cards.first[i], expectedFirst);
    assert.ok(cards.perTree[i] >= 6, `tree ${i} has ${cards.perTree[i]} cards`);
    expectedFirst += cards.perTree[i];
    const ground = trees.base[i * 4 + 1];
    const height = trees.base[i * 4 + 3];
    for (let c = cards.first[i]; c < cards.first[i] + cards.perTree[i]; c++) {
      const y = cards.center[c * 4 + 1];
      assert.ok(y > ground + height * 0.2 && y < ground + height * 1.3, `card ${c} at ${y - ground} m on a ${height} m tree`);
    }
  }
  assert.equal(expectedFirst, cards.count);
});

test('canopy from the nearest trees reaches out over the road', () => {
  let overRoad = 0;
  for (let c = 0; c < cards.count; c++) {
    if (roadDistanceAt(cards.center[c * 4], cards.center[c * 4 + 2]) < HALF_WIDTH) overRoad++;
  }
  assert.ok(overRoad > 200, `${overRoad} cards over the road`);
});

test('the trunk axis helper starts at the base and ends at the leaning top', () => {
  const base = trunkPointAt(trees, 0, 0);
  assert.deepEqual(base.map((v) => Math.round(v * 1000)), [0, 1, 2].map((k) => Math.round(trees.base[k] * 1000)));
  const top = trunkPointAt(trees, 0, 1);
  assert.ok(Math.abs(top[1] - (trees.base[1] + trees.base[3])) < 1e-4);
  assert.ok(Math.abs(top[0] - (trees.base[0] + trees.lean[0])) < 1e-3);
});

test('undergrowth fills both verges with every kind, off the road surface', () => {
  const kinds = new Set();
  let verge = 0;
  for (let i = 0; i < plants.count; i++) {
    const distance = roadDistanceAt(plants.base[i * 4], plants.base[i * 4 + 2]);
    assert.ok(distance >= HALF_WIDTH + 1, `plant ${i} at road distance ${distance}`);
    if (distance < HALF_WIDTH + 5) verge++;
    kinds.add(plants.params[i * 4 + 2]);
  }
  assert.equal(kinds.size, UNDERGROWTH_KINDS.length);
  assert.ok(verge > 2 * Math.PI * ROAD_RADIUS, `${verge} plants on the verges`);
});

test('createForest selects nearby instances, re-selecting only on travel or a large turn', () => {
  const forest = createForest({ heightAt, roadDistanceAt, road: { samplesXZ: roadSamplesXZ, halfWidth: HALF_WIDTH }, extent: 1200 });
  assert.equal(forest.update(ROAD_RADIUS, 0, 0, 1), true);
  const counts = forest.instanceCounts();
  assert.ok(counts.trunks > 50 && counts.trunks < trees.count, JSON.stringify(counts));
  assert.ok(counts.cards > counts.trunks * 6, JSON.stringify(counts));
  assert.ok(counts.plants > 500, JSON.stringify(counts));
  assert.equal(forest.update(ROAD_RADIUS, 3, 0, 1), false);
  assert.equal(forest.update(ROAD_RADIUS, 9, 0, 1), true);
  assert.equal(forest.update(ROAD_RADIUS, 9, 1, 0), true);
  forest.forceUpdate();
  assert.equal(forest.update(ROAD_RADIUS, 9, 1, 0), true);
});

test('the forest is three instanced draws; trunks and canopy cast shadows, undergrowth does not', () => {
  const forest = createForest({ heightAt, roadDistanceAt, road: { samplesXZ: roadSamplesXZ, halfWidth: HALF_WIDTH }, extent: 1200 });
  const meshes = forest.group.children;
  assert.equal(meshes.length, 3);
  const byName = Object.fromEntries(meshes.map((mesh) => [mesh.name, mesh]));
  for (const mesh of meshes) {
    assert.ok(mesh.layers.isEnabled(LAYER.MAIN) && mesh.layers.isEnabled(LAYER.MIRROR) && mesh.layers.isEnabled(LAYER.PROBE));
    assert.equal(mesh.frustumCulled, false);
  }
  assert.ok(byName['forest:trunks'].layers.isEnabled(LAYER.SHADOW_CASTER));
  assert.ok(byName['forest:canopy'].layers.isEnabled(LAYER.SHADOW_CASTER));
  assert.ok(!byName['forest:undergrowth'].layers.isEnabled(LAYER.SHADOW_CASTER));
});

test('every forest trunk is a solid circle for collisions, at its base and a little wider', () => {
  const forest = createForest({ heightAt, roadDistanceAt, road: { samplesXZ: roadSamplesXZ, halfWidth: HALF_WIDTH }, extent: 1200 });
  const colliders = forest.trunkColliders();
  assert.equal(colliders.length, forest.instanceCounts().totalTrees);
  for (const c of colliders.slice(0, 200)) {
    assert.ok(Number.isFinite(c.x) && Number.isFinite(c.z));
    assert.ok(c.r > 0.05 && c.r < 1, `radius ${c.r}`);
    assert.equal(c.kind, 'tree');
  }
});

test('foliage that reaches over the road leaves headroom for the car and the chase camera', () => {
  let overRoad = 0;
  for (let k = 0; k < cards.count; k++) {
    const x = cards.center[k * 4];
    const y = cards.center[k * 4 + 1];
    const z = cards.center[k * 4 + 2];
    const halfSize = cards.center[k * 4 + 3] * 0.5;
    if (roadDistanceAt(x, z) - halfSize > HALF_WIDTH + 0.5) continue;
    overRoad++;
    const headroom = y - halfSize - heightAt(x, z);
    assert.ok(headroom >= 4.5, `card ${k} hangs ${headroom.toFixed(2)} m over the road`);
  }
  // The corridor still closes overhead: plenty of cards reach over the road, just higher up.
  assert.ok(overRoad > 100, `only ${overRoad} cards over the road`);
});

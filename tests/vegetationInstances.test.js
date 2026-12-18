import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYER } from '../src/render/sharedLighting.js';
import { createVegetation } from '../src/world/vegetation.js';

const roadDistanceAt = (x, z) => Math.abs(Math.hypot(x, z) - 700);
const heightAt = (x, z) => (roadDistanceAt(x, z) < 18 ? -0.06 : 6 * Math.sin(x / 80) + 6);
const vegetation = createVegetation({ heightAt, roadDistanceAt, extent: 1200 });

test('the first update selects a visible set and fills the instanced meshes', () => {
  assert.equal(vegetation.update(700, 0, 0, 1), true);
  const counts = vegetation.instanceCounts();
  assert.ok(counts.visible > 1000 && counts.visible < counts.scattered, JSON.stringify(counts));
  assert.equal(counts.perKind.reduce((a, b) => a + b, 0), counts.visible);
  vegetation.group.children.forEach((mesh, k) => assert.equal(mesh.count, counts.perKind[k]));
});

test('instance matrices hold width, height and the ground anchor of each plant', () => {
  const mesh = vegetation.group.children.find((child) => child.count > 0);
  const e = mesh.instanceMatrix.array;
  assert.ok(Math.abs(e[0]) > 0.5 && e[5] > 0.5);
  assert.ok(Math.hypot(e[12] - 700, e[14]) <= 900);
  assert.ok(e[13] <= heightAt(e[12], e[14]));
  assert.equal(e[15], 1);
});

test('it only re-selects after 5.5 m of travel or a large turn', () => {
  assert.equal(vegetation.update(700, 3, 0, 1), false);
  assert.equal(vegetation.update(700, 6, 0, 1), true);
  assert.equal(vegetation.update(700, 6, 0.2, 1), false);
  assert.equal(vegetation.update(700, 6, 1, 0), true);
  vegetation.forceUpdate();
  assert.equal(vegetation.update(700, 6, 1, 0), true);
});

test('vegetation joins the mirror, probe and shadow caster passes and is never frustum culled', () => {
  for (const mesh of vegetation.group.children) {
    assert.ok(mesh.layers.isEnabled(LAYER.MAIN));
    assert.ok(mesh.layers.isEnabled(LAYER.MIRROR));
    assert.ok(mesh.layers.isEnabled(LAYER.PROBE));
    assert.ok(mesh.layers.isEnabled(LAYER.SHADOW_CASTER));
    assert.equal(mesh.frustumCulled, false);
  }
  assert.equal(vegetation.group.children.length, 24);
});

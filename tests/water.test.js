import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { LAYER } from '../src/render/sharedLighting.js';
import { WATER, buildLakeGeometry, buildRiverGeometry, createWater } from '../src/world/water.js';

const LEVEL = -2;
const lake = { kind: 'lake', level: LEVEL, cx: 0, cz: 0, radius: 140, nominalRadius: 100 };
// A river running in from the west (downstream = +x) to the lake centre.
const river = {
  kind: 'river',
  level: LEVEL,
  width: 38,
  channelWidth: 18,
  points: Array.from({ length: 41 }, (_, i) => [-600 + i * 15, 0]),
};
/** A round lake 100 m across the shore, and a channel cut 12 m either side of z = 0 west of x = -250. */
function heightAt(x, z) {
  if (Math.hypot(x, z) < 100) return LEVEL - 3;
  if (Math.abs(z) < 12 && x > -400) return LEVEL - 1.5;
  return LEVEL + 6;
}

/** Faces must point up: the material draws front faces only. */
function facesUp(geometry, tri) {
  const p = geometry.getAttribute('position');
  const [a, b, c] = tri.map((i) => new THREE.Vector3().fromBufferAttribute(p, i));
  return new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)).y > 0;
}

function triangles(geometry) {
  const index = geometry.getIndex();
  const out = [];
  for (let i = 0; i < index.count; i += 3) out.push([index.getX(i), index.getX(i + 1), index.getX(i + 2)]);
  return out;
}

test('the lake surface sits at the water level and only covers wet ground', () => {
  const geometry = buildLakeGeometry(lake, heightAt);
  const position = geometry.getAttribute('position');
  const depth = geometry.getAttribute('aDepth');
  const tris = triangles(geometry);
  assert.ok(tris.length > 0);
  let reachesCentre = false;
  for (const tri of tris) {
    assert.ok(tri.some((i) => depth.getX(i) > 0), 'a triangle with no wet corner');
    assert.ok(facesUp(geometry, tri));
    for (const i of tri) {
      assert.equal(position.getY(i), LEVEL);
      assert.ok(Math.hypot(position.getX(i), position.getZ(i)) < lake.radius + 2 * WATER.lakeCell);
      if (Math.hypot(position.getX(i), position.getZ(i)) < WATER.lakeCell) reachesCentre = true;
    }
  }
  assert.ok(reachesCentre);
  // Wet ground is a 100 m disc: the cells cover it and not much more.
  const area = tris.length * 0.5 * WATER.lakeCell * WATER.lakeCell;
  assert.ok(area > Math.PI * 100 ** 2 && area < Math.PI * 115 ** 2, `area ${area}`);
});

test('the river ribbon flows downstream and stops where the channel is dry', () => {
  const geometry = buildRiverGeometry(river, lake, heightAt);
  const position = geometry.getAttribute('position');
  const flow = geometry.getAttribute('aFlow');
  const depth = geometry.getAttribute('aDepth');
  const tris = triangles(geometry);
  assert.ok(tris.length > 0);
  for (const tri of tris) {
    assert.ok(tri.some((i) => depth.getX(i) > 0), 'a triangle with no wet corner');
    assert.ok(facesUp(geometry, tri));
    // The lake mesh draws everything inside the lake circle.
    assert.ok(tri.some((i) => Math.hypot(position.getX(i), position.getZ(i)) >= lake.radius));
    for (const i of tri) {
      assert.ok(position.getX(i) > -400 - 2 * WATER.riverStep, `wet water up the dry valley at x ${position.getX(i)}`);
      assert.ok(Math.abs(Math.hypot(flow.getX(i), flow.getY(i)) - 1) < 1e-5);
      assert.ok(flow.getX(i) > 0.99, 'flows toward the lake');
      assert.ok(Math.abs(position.getZ(i)) <= river.width / 2 + 1e-6);
    }
  }
});

test('the water blends over the bed but keeps the material tag in the alpha channel', () => {
  const water = createWater({ track: { water: [lake, river] }, heightAt });
  const mesh = water.group.getObjectByName('waterSurface');
  assert.ok(mesh.material.transparent);
  assert.equal(mesh.material.blending, THREE.CustomBlending);
  assert.equal(mesh.material.blendSrcAlpha, THREE.ZeroFactor);
  assert.equal(mesh.material.blendDstAlpha, THREE.OneFactor);
  // Main view only: no shadows, no mirror or probe passes.
  assert.ok(mesh.layers.isEnabled(LAYER.MAIN));
  for (const layer of [LAYER.MIRROR, LAYER.SHADOW_CASTER, LAYER.PROBE]) assert.ok(!mesh.layers.isEnabled(layer));
  assert.equal(water.isWaterAt(0, 0), true);
  assert.equal(water.isWaterAt(-300, 0), true);
  assert.equal(water.isWaterAt(-300, 60), false);
  assert.equal(water.isWaterAt(-500, 0), false);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAR_FOREST, blurGrid, createFarForest, forestCover } from '../src/world/farForest.js';

const ground = { roadDistance: 500, height: 40, slope: 0.1, open: false };
// A spot (found by search below) outside the glades, so only the tested rule changes the cover.
function wooded() {
  for (let x = 0; x < 2000; x += 37) if (forestCover(x, 0, ground) > 0.9) return x;
  throw new Error('no closed forest found');
}

test('the hills away from the road are wooded', () => {
  assert.ok(forestCover(wooded(), 0, ground) > 0.9);
});

test('no canopy near the road, on kept-open ground, on cliffs, above the treeline or in water', () => {
  const x = wooded();
  assert.equal(forestCover(x, 0, { ...ground, roadDistance: FAR_FOREST.roadClear }), 0);
  assert.equal(forestCover(x, 0, { ...ground, open: true }), 0);
  assert.equal(forestCover(x, 0, { ...ground, slope: FAR_FOREST.steepEnd }), 0);
  assert.equal(forestCover(x, 0, { ...ground, height: FAR_FOREST.treeline }), 0);
  assert.equal(forestCover(x, 0, { ...ground, height: 0, waterLevel: 0 }), 0);
});

test('the forest edge ramps in from the road', () => {
  const x = wooded();
  const mid = forestCover(x, 0, { ...ground, roadDistance: (FAR_FOREST.roadClear + FAR_FOREST.roadFull) / 2 });
  assert.ok(mid > 0 && mid < forestCover(x, 0, ground));
});

test('blurGrid keeps a uniform grid and softens a spike', () => {
  assert.deepEqual(Array.from(blurGrid(new Float32Array(9).fill(1), 3)), new Array(9).fill(1));
  const spike = new Float32Array(9);
  spike[4] = 1;
  const out = blurGrid(spike, 3);
  assert.equal(out[4], 0.25);
  assert.equal(out[0], 1 / 16);
});

test('the canopy shell covers the wooded ground and leaves the lake shore open', () => {
  const extent = 300;
  const lake = { cx: 150, cz: 150, radius: 40, level: 0 };
  const { mesh } = createFarForest({
    heightAt: () => 20,
    roadDistanceAt: (x, z) => Math.abs(z + 250),
    extent,
    lake,
  });
  const positions = mesh.geometry.getAttribute('position').array;
  const cover = mesh.geometry.getAttribute('aCover').array;
  let wooded = 0;
  for (let k = 0; k < cover.length; k++) {
    const x = positions[k * 3];
    const z = positions[k * 3 + 2];
    if (Math.hypot(x - lake.cx, z - lake.cz) < lake.radius + FAR_FOREST.shoreMeadow - FAR_FOREST.spacing * 2) {
      assert.equal(cover[k], 0, `cover on the shore at ${x}, ${z}`);
    }
    if (cover[k] > 0.5) wooded++;
  }
  assert.ok(wooded > cover.length / 4);
  assert.ok(mesh.geometry.index.count > 0);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Raycaster, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { createTyre } from '../src/world/tyre.js';

const RADIUS = 0.36;
const RIM = 0.28;
const WIDTH = 0.22;
// Front faces only, as the traffic is drawn.
const tyre = new Mesh(createTyre(RADIUS, RIM, WIDTH), new MeshBasicMaterial());
const hit = (from, direction) => new Raycaster(from, direction).intersectObject(tyre)[0];

test('a tyre has no holes in its tread or side walls, and leaves the rim open', () => {
  for (let degrees = 0.5; degrees < 360; degrees += 7) {
    const angle = (degrees * Math.PI) / 180;
    const out = new Vector3(0, Math.sin(angle), Math.cos(angle));
    for (const across of [-0.07, 0, 0.07]) {
      const tread = hit(out.clone().setX(across), new Vector3(0, -out.y, -out.z));
      assert.ok(tread, `tread at ${degrees} degrees`);
      assert.ok(Math.abs(1 - tread.distance - RADIUS) < 0.01, `tread is ${1 - tread.distance} m from the axle`);
    }
    for (const side of [-1, 1]) {
      const look = new Vector3(-side, 0, 0);
      assert.ok(hit(out.clone().multiplyScalar(0.32).setX(side), look), `side wall at ${degrees} degrees`);
      assert.equal(hit(out.clone().multiplyScalar(RIM - 0.02).setX(side), look), undefined);
    }
  }
});

test('a tyre is as wide as asked', () => {
  tyre.geometry.computeBoundingBox();
  const { min, max } = tyre.geometry.boundingBox;
  assert.ok(Math.abs(max.x - min.x - WIDTH) < 1e-6);
});

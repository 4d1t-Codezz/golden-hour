import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { REAR_VIEW } from '../src/render/rearView.js';
import { createDoorMirrors, mirrorSetting } from '../src/world/doorMirrors.js';

const eye = new THREE.Vector3(0.37, 1, 0);

test('a door mirror is set to show the road beside and behind the car, within the picture there is', () => {
  for (const side of [1, -1]) {
    const middle = new THREE.Vector3(side, 0.86, 0.6);
    const { toward, facing } = mirrorSetting(middle, eye);
    const seen = toward.clone().reflect(facing);
    assert.ok(seen.z < -0.95, 'backward');
    assert.ok(seen.x * side > 0.05, 'outward, past the flank');
    assert.ok(Math.abs(seen.x / seen.z) < REAR_VIEW.slopeAcross && Math.abs(seen.y / seen.z) < REAR_VIEW.slopeUp);
  }
});

test('only the glass of the mirrors takes the picture', () => {
  const geometry = new THREE.BufferGeometry().setIndex([0, 1, 2, 3, 4, 5]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([1, 0.8, 0.6, 1.1, 0.8, 0.6, 1, 0.9, 0.6, 0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(18), 3));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute([5, 5, 5, 1, 1, 1], 1));
  const mirrors = createDoorMirrors();
  mirrors.fit(geometry, 5, eye.toArray());
  assert.deepEqual([...mirrors.mesh.geometry.index.array], [0, 1, 2]);
  assert.ok(mirrors.mesh.visible);
  mirrors.fit(geometry, 7, eye.toArray());
  assert.ok(!mirrors.mesh.visible);
});

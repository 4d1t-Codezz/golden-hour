import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDebris, stepPiece } from '../src/render/debris.js';
import { createSmoke } from '../src/render/smoke.js';

const bumper = () => ({
  object: new THREE.Group().add(new THREE.Mesh(new THREE.BufferGeometry())),
  half: new THREE.Vector3(0.5, 0.2, 0.08),
  position: new THREE.Vector3(0, 0.5, 0),
  quaternion: new THREE.Quaternion(),
  velocity: new THREE.Vector3(1, 2, 25),
  spin: new THREE.Vector3(5, 2, -4),
});
const viewer = { x: 0, z: 0 };

test('a piece tumbles along the road, never through it, and comes to rest lying flat', () => {
  const piece = bumper();
  let lowest = Infinity;
  for (let i = 0; i < 60 * 12; i++) {
    stepPiece(piece, 1 / 60, () => 3);
    lowest = Math.min(lowest, piece.position.y);
  }
  assert.ok(lowest >= 3.079);
  assert.ok(piece.velocity.length() < 0.3, `still moving at ${piece.velocity.length()}`);
  assert.ok(piece.position.z > 15 && piece.position.z < 90);
  const flat = new THREE.Vector3(0, 0, 1).applyQuaternion(piece.quaternion);
  assert.ok(Math.abs(flat.y) > 0.98, 'rests on its broad side');
});

test('debris stays bounded and is forgotten once far behind', () => {
  const debris = createDebris({ groundAt: () => 0 });
  for (let i = 0; i < 30; i++) debris.throwPiece(bumper());
  assert.ok(debris.pieces.length < 20);
  debris.update(1 / 60, viewer, 1080);
  assert.ok(debris.pieces.length > 5);
  debris.update(1 / 60, { x: 0, z: 900 }, 1080);
  assert.equal(debris.pieces.length, 0);
});

test('splinters and smoke are drawn only while there are any', () => {
  const debris = createDebris({ groundAt: () => 0 });
  const chips = debris.group.getObjectByName('chips');
  const smoke = createSmoke();
  assert.equal(chips.visible || smoke.mesh.visible, false);
  const at = new THREE.Vector3(0, 0.5, 0);
  debris.splinter('glass', 40, at, new THREE.Vector3(0, 0, 10), 0.5);
  smoke.puff('steam', at, new THREE.Vector3());
  debris.update(1 / 60, viewer, 1080);
  smoke.update(1 / 60);
  assert.ok(chips.visible && smoke.mesh.visible);
  for (let i = 0; i < 60 * 9; i++) {
    debris.update(1 / 60, viewer, 1080);
    smoke.update(1 / 60);
  }
  assert.equal(chips.visible || smoke.mesh.visible, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { lampFill } from '../src/world/cockpitLight.js';
import { buildCockpit } from '../src/world/cockpitGeometry.js';
import { COCKPITS } from '../src/world/cockpits/index.js';

const { fit } = COCKPITS['488'];
const { panes } = buildCockpit(COCKPITS['488']);
const eye = new THREE.Vector3(...fit.eye);
const lampAt = (x, y, z, strength = 1) => ({ at: new THREE.Vector4(x, y, z, strength), color: new THREE.Vector3(1, 0.8, 0.5) });
const whence = new THREE.Vector3();
const fill = (lamps, matrix = new THREE.Matrix4()) => lampFill(lamps, matrix, eye, panes, new THREE.Color(), whence);

test('a lamp ahead lights the cabin, one straight above the roof hardly does', () => {
  const [ahead, above] = [fill([lampAt(0, 9, 10)]), fill([lampAt(eye.x, 9, -1.5)])];
  assert.ok(ahead.r > 0 && ahead.r > ahead.b, 'in its own colour');
  assert.ok(above.r < ahead.r * 0.7, `${above.r} against ${ahead.r}`);
});

test('the light comes from the side of the lamp, and from no side in the middle between two', () => {
  const [left, right] = [lampAt(eye.x + 6, 9, 8), lampAt(eye.x - 6, 9, 8)];
  fill([left]);
  assert.ok(whence.x > 0.2 && whence.y > 0.2);
  const alone = whence.length();
  fill([right]);
  assert.ok(whence.x < -0.2);
  fill([left, right]);
  assert.ok(whence.length() < alone);
});

test('without a lamp no light, and a lamp far off gives little', () => {
  assert.equal(fill([lampAt(0, 9, 10, 0)]).r, 0);
  assert.ok(fill([lampAt(0, 9, 60)]).r < fill([lampAt(0, 9, 10)]).r / 10);
});

test('the light is the same wherever on the map the car stands and however it is turned', () => {
  const body = new THREE.Matrix4().makeRotationY(1.1).setPosition(4000, 12, -900);
  const { at, color } = lampAt(2, 9, 12);
  const moved = new THREE.Vector3(at.x, at.y, at.z).applyMatrix4(body);
  const there = fill([{ at: new THREE.Vector4(...moved, 1), color }], body);
  assert.ok(Math.abs(there.r - fill([lampAt(2, 9, 12)]).r) < 1e-4);
});

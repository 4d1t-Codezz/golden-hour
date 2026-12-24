import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLean, leanTarget } from '../src/game/cameraLean.js';
import { CAMERA_MODES, createChaseCamera } from '../src/game/chaseCamera.js';

const FRAME = 1 / 60;
const bend = { speed: 50, lateralSpeed: 0, vx: 0, vz: 50, yawRate: 0.2, latG: 1, longG: 0, steerAngle: 0.04, wheelSlip: [0, 0, 0, 0], impactCount: 0 };
const straight = { ...bend, yawRate: 0, latG: 0, steerAngle: 0 };

test('the lean goes with the cornering force and the steering, and has a limit', () => {
  assert.equal(leanTarget(straight), 0);
  assert.ok(leanTarget(bend) > 0.5, 'a right-hand bend leans right');
  assert.equal(leanTarget({ ...bend, latG: -1, steerAngle: -0.04 }), -leanTarget(bend));
  assert.ok(leanTarget({ ...bend, latG: 9, steerAngle: 2 }) <= 1);
});

test('turning the wheels of a standing car does not lean the view', () => {
  assert.equal(leanTarget({ speed: 0, latG: 0, steerAngle: 0.5 }), 0);
});

test('the lean eases in, hardly passes its target and comes to rest', () => {
  const lean = createLean();
  const target = leanTarget(bend);
  const path = Array.from({ length: 180 }, () => lean.update(bend, FRAME));
  assert.ok(path[0] < target * 0.1, 'no jump');
  assert.ok(Math.max(...path) < target * 1.08);
  for (let i = 0; i < 300; i++) lean.update(straight, FRAME);
  assert.equal(lean.update(straight, FRAME), 0);
});

/** How far the camera is rolled clockwise (radians) after a second of `vehicle`. */
function rollAfter(vehicle, { mode = 0, lean = true } = {}) {
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.25, 1000);
  const chase = createChaseCamera(camera, () => 0);
  chase.setLean(lean);
  for (let i = 0; i < mode; i++) chase.cycleMode();
  for (let i = 0; i < 90; i++) chase.update({ x: 0, y: 0, z: 0, heading: 0, matrix: new THREE.Matrix4(), eye: [0.37, 1.1, -0.2], vehicle }, FRAME);
  return -Math.asin(new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).y);
}

test('every camera leans into the bend by a few degrees at most', () => {
  CAMERA_MODES.forEach((_, mode) => {
    const roll = rollAfter(bend, { mode });
    assert.ok(roll > 0.008 && roll < 0.07, `${CAMERA_MODES[mode].name}: ${roll}`);
  });
});

test('switched off, the horizon stays level', () => {
  CAMERA_MODES.forEach((_, mode) => assert.ok(Math.abs(rollAfter(bend, { mode, lean: false })) < 1e-9));
});

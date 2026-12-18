import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CAMERA_MODES, createChaseCamera, fovFor } from '../src/game/chaseCamera.js';

const flat = () => 0;
const identity = new THREE.Matrix4();

function rig() {
  const camera = new THREE.PerspectiveCamera(42, 1, 0.25, 1000);
  return { camera, chase: createChaseCamera(camera, flat) };
}

const vehicleAt = (speed, extra = {}) => ({
  speed,
  lateralSpeed: 0,
  yawRate: 0,
  vx: 0,
  vz: speed,
  latG: 0,
  longG: 0,
  wheelSlip: [0, 0, 0, 0],
  impactCount: 0,
  impactSpeed: 0,
  ...extra,
});

test('camera modes cycle through chase, far, hood and bumper', () => {
  const { chase } = rig();
  assert.deepEqual(CAMERA_MODES.map((m) => m.name), ['chase', 'far', 'hood', 'bumper']);
  assert.equal(chase.modeName(), 'chase');
  assert.equal(chase.cycleMode(), 'far');
  chase.cycleMode();
  chase.cycleMode();
  assert.equal(chase.cycleMode(), 'chase');
});

test('FOV widens with speed and hard acceleration', () => {
  const mode = CAMERA_MODES[0];
  assert.equal(fovFor(42, mode, 0), 42);
  assert.ok(fovFor(42, mode, 40) > 42);
  assert.ok(fovFor(42, mode, 85) > fovFor(42, mode, 40));
  assert.ok(fovFor(42, mode, 40, 0.8) > fovFor(42, mode, 40, 0));
});

test('a parked car gives a perfectly still camera', () => {
  const { camera, chase } = rig();
  const pose = { x: 0, y: 0, z: 0, heading: 0, matrix: identity, vehicle: vehicleAt(0) };
  chase.update(pose, 0);
  for (let i = 0; i < 120; i++) chase.update(pose, 1 / 60);
  const position = camera.position.clone();
  const quaternion = camera.quaternion.clone();
  const fov = camera.fov;
  chase.update(pose, 1 / 60);
  assert.ok(camera.position.distanceTo(position) < 1e-6);
  assert.ok(1 - Math.abs(camera.quaternion.dot(quaternion)) < 1e-12);
  assert.equal(camera.fov, fov);
});

/** Drives the pose along +z at `speed`, accelerating by `accel`, and returns the camera's distance behind. */
function trailDistance(accel, seconds) {
  const { camera, chase } = rig();
  let z = 0;
  let speed = 20;
  chase.update({ x: 0, y: 0, z, heading: 0, matrix: identity, vehicle: vehicleAt(speed) }, 0);
  for (let t = 0; t < seconds; t += 1 / 60) {
    speed += accel / 60;
    z += speed / 60;
    chase.update({ x: 0, y: 0, z, heading: 0, matrix: identity, vehicle: vehicleAt(speed) }, 1 / 60);
  }
  return z - camera.position.z;
}

test('the follow spring adds no lag at a steady speed but trails under acceleration', () => {
  const steady = trailDistance(0, 3);
  const expected = CAMERA_MODES[0].distance + CAMERA_MODES[0].speedDistance * (20 / 85) ** 2 * (3 - 2 * (20 / 85));
  assert.ok(Math.abs(steady - expected) < 0.05, `steady ${steady} vs ${expected}`);
  const accelerating = trailDistance(9, 1.5);
  assert.ok(accelerating > expected + 0.1, `accelerating ${accelerating}`);
});

test('an impact shakes the camera and the shake dies away', () => {
  const { camera, chase } = rig();
  const vehicle = vehicleAt(0);
  const pose = { x: 0, y: 0, z: 0, heading: 0, matrix: identity, vehicle };
  chase.update(pose, 0);
  for (let i = 0; i < 60; i++) chase.update(pose, 1 / 60);
  const still = camera.quaternion.clone();
  vehicle.impactCount = 1;
  vehicle.impactSpeed = 12;
  chase.update(pose, 1 / 60);
  chase.update(pose, 1 / 60);
  assert.ok(1 - Math.abs(camera.quaternion.dot(still)) > 1e-8, 'impact jolts the view');
  for (let i = 0; i < 240; i++) chase.update(pose, 1 / 60);
  assert.ok(1 - Math.abs(camera.quaternion.dot(still)) < 1e-12, 'shake has settled');
});

test('the chase view looks into a corner', () => {
  const look = (yawRate) => {
    const { camera, chase } = rig();
    const pose = { x: 0, y: 0, z: 0, heading: 0, matrix: identity, vehicle: vehicleAt(20, { yawRate }) };
    chase.update(pose, 0);
    return camera.getWorldDirection(new THREE.Vector3()).x;
  };
  // Turning right (positive yaw rate) looks toward the car's right, which is -x at heading 0.
  assert.ok(look(0.6) < look(0) - 0.01);
});

test('a new base FOV from the settings takes effect without recreating the camera', () => {
  const { camera, chase } = rig();
  const pose = { x: 0, y: 0, z: 0, heading: 0, matrix: identity, vehicle: vehicleAt(0) };
  chase.update(pose, 1 / 60);
  assert.equal(camera.fov, 42);
  chase.setBaseFov(60);
  for (let i = 0; i < 240; i++) chase.update(pose, 1 / 60);
  assert.equal(camera.fov, 60);
  chase.setBaseFov(Number.NaN);
  chase.update(pose, 1 / 60);
  assert.equal(camera.fov, 60);
});

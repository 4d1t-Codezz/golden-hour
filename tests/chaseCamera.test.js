import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CAMERA_MODES, createChaseCamera, fovFor } from '../src/game/chaseCamera.js';

const flat = () => 0;
const identity = new THREE.Matrix4();

function rig() {
  // A typical landscape window: narrow ones widen the FOV (tested separately).
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.25, 1000);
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

test('camera modes cycle through chase, far, cockpit, cabin, hood and bumper', () => {
  const { chase } = rig();
  assert.deepEqual(CAMERA_MODES.map((m) => m.name), ['chase', 'far', 'cockpit', 'cabin', 'hood', 'bumper']);
  assert.equal(chase.modeName(), 'chase');
  assert.equal(chase.cycleMode(), 'far');
  assert.equal(chase.cycleMode(), 'cockpit');
  assert.equal(chase.cycleMode(), 'cabin');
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

test('boost kicks the FOV wider', () => {
  const mode = CAMERA_MODES[0];
  assert.ok(fovFor(42, mode, 40, 0, Infinity, true) >= fovFor(42, mode, 40, 0, Infinity, false) + 5);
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

test('round a hairpin the camera trails the car by only a slight yaw lag', () => {
  const { camera, chase } = rig();
  const speed = 15;
  const yawRate = 0.6; // a ~25 m radius hairpin, turning right
  let heading = 0;
  let x = 0;
  let z = 0;
  const pose = () => ({ x, y: 0, z, heading, matrix: identity, vehicle: vehicleAt(speed, { yawRate, vx: Math.sin(heading) * speed, vz: Math.cos(heading) * speed }) });
  chase.update(pose(), 0);
  for (let i = 0; i < 180; i++) {
    heading -= yawRate / 60;
    x += (Math.sin(heading) * speed) / 60;
    z += (Math.cos(heading) * speed) / 60;
    chase.update(pose(), 1 / 60);
  }
  const cameraYaw = Math.atan2(x - camera.position.x, z - camera.position.z);
  const lag = cameraYaw - heading;
  assert.ok(lag > 0.03, `some lag for a sense of rotation (${lag.toFixed(3)} rad)`);
  assert.ok(lag < 0.16, `but the car stays framed (${lag.toFixed(3)} rad)`);
});

test('a sudden step in the road eases the camera up instead of jolting it', () => {
  const { camera, chase } = rig();
  let y = 0;
  let z = 0;
  const pose = () => ({ x: 0, y, z, heading: 0, matrix: identity, vehicle: vehicleAt(20) });
  chase.update(pose(), 0);
  for (let i = 0; i < 60; i++) {
    z += 20 / 60;
    chase.update(pose(), 1 / 60);
  }
  const before = camera.position.y;
  y = 0.3;
  z += 20 / 60;
  chase.update(pose(), 1 / 60);
  assert.ok(camera.position.y - before < 0.1, 'no jump on the frame of the step');
  for (let i = 0; i < 90; i++) {
    z += 20 / 60;
    chase.update(pose(), 1 / 60);
  }
  assert.ok(Math.abs(camera.position.y - before - 0.3) < 0.01, 'then settles at the new height');
});

test('round a hairpin the car stays near the middle of the frame, even in a narrow window', () => {
  for (const aspect of [16 / 9, 0.74]) {
    const camera = new THREE.PerspectiveCamera(42, aspect, 0.25, 1000);
    const chase = createChaseCamera(camera, flat);
    const speed = 17;
    const yawRate = 0.75; // the mountain hairpins at ~60 km/h, turning right
    let heading = 0;
    let x = 0;
    let z = 0;
    const pose = () => ({
      x,
      y: 0,
      z,
      heading,
      matrix: identity,
      vehicle: vehicleAt(speed, { yawRate, latG: 1.2, vx: Math.sin(heading) * speed, vz: Math.cos(heading) * speed }),
    });
    chase.update(pose(), 0);
    let worst = 0;
    for (let i = 0; i < 180; i++) {
      heading -= yawRate / 60;
      x += (Math.sin(heading) * speed) / 60;
      z += (Math.cos(heading) * speed) / 60;
      chase.update(pose(), 1 / 60);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      worst = Math.max(worst, Math.abs(new THREE.Vector3(x, 0.6, z).project(camera).x));
    }
    assert.ok(worst < 0.4, `aspect ${aspect.toFixed(2)}: car ${worst.toFixed(2)} of the half-width off centre`);
  }
});

test('a narrow window widens the vertical FOV so the view keeps a usable horizontal angle', () => {
  const mode = CAMERA_MODES[0];
  const horizontal = (vertical, aspect) => 2 * Math.atan(Math.tan(((vertical / 2) * Math.PI) / 180) * aspect) * (180 / Math.PI);
  // A wide window keeps the FOV from the settings untouched.
  assert.equal(fovFor(42, mode, 0, 0, 16 / 9), 42);
  // A portrait window would see only ~32 deg across at 42 deg vertical.
  const portrait = fovFor(42, mode, 0, 0, 0.74);
  assert.ok(horizontal(portrait, 0.74) >= 54.9, `${horizontal(portrait, 0.74).toFixed(1)} deg across`);
  assert.ok(fovFor(42, mode, 60, 0, 0.74) > portrait, 'and still widens with speed');

  const camera = new THREE.PerspectiveCamera(42, 0.74, 0.25, 1000);
  const chase = createChaseCamera(camera, flat);
  chase.update({ x: 0, y: 0, z: 0, heading: 0, matrix: identity, vehicle: vehicleAt(0) }, 0);
  assert.ok(Math.abs(camera.fov - portrait) < 1e-9, 'the camera uses the aspect it is given');
});

/** A chase camera switched to the driver's seat, and a pose of a car standing at the origin. */
function cockpitRig(extra = {}) {
  const { camera, chase } = rig();
  chase.cycleMode();
  chase.cycleMode();
  const pose = { x: 0, y: 0, z: 0, heading: 0, matrix: identity, eye: [0.37, 1.1, -0.2], vehicle: vehicleAt(0), ...extra };
  return { camera, chase, pose };
}

test('the cockpit view sits at the driver\'s eyes and looks along the car, a little down', () => {
  const turn = new THREE.Matrix4().makeRotationY(0.8).setPosition(5000, 20, -3000);
  const { camera, chase, pose } = cockpitRig({ x: 5000, y: 20, z: -3000, heading: 0.8, matrix: turn });
  chase.update(pose, 0);
  assert.ok(camera.position.distanceTo(new THREE.Vector3(...pose.eye).applyMatrix4(turn)) < 1e-6);
  const looking = camera.getWorldDirection(new THREE.Vector3());
  assert.ok(Math.abs(Math.atan2(looking.x, looking.z) - 0.8) < 1e-6);
  assert.ok(looking.y < -0.05 && looking.y > -0.15);
});

test('the driver\'s seat takes less of the boost and of a crash than the bumper does', () => {
  const [cockpit, bumper] = ['cockpit', 'bumper'].map((name) => CAMERA_MODES.find((mode) => mode.name === name));
  const widening = (mode) => fovFor(42, mode, 60, 0, 16 / 9, true) - fovFor(42, mode, 60, 0, 16 / 9, false);
  assert.ok(widening(cockpit) < widening(bumper) / 2);
  assert.ok(fovFor(75, cockpit, 85, 1, 16 / 9, true) < 62, 'never a fish-eye');

  const { camera, chase, pose } = cockpitRig();
  chase.update(pose, 0);
  const still = camera.quaternion.clone();
  chase.jolt(1);
  let swing = 0;
  for (let i = 0; i < 30; i++) {
    chase.update(pose, 1 / 60);
    swing = Math.max(swing, still.angleTo(camera.quaternion));
  }
  assert.ok(swing > 0 && swing < 0.01);
});

test('the parked cockpit view is perfectly still', () => {
  const { camera, chase, pose } = cockpitRig();
  for (let i = 0; i < 200; i++) chase.update(pose, 1 / 60);
  const [position, quaternion] = [camera.position.clone(), camera.quaternion.clone()];
  chase.update(pose, 1 / 60);
  assert.ok(position.equals(camera.position) && quaternion.equals(camera.quaternion));
});

test('the camera in the cabin is held out behind the dashboard, on the side of the passenger', () => {
  const { camera, chase, pose } = cockpitRig();
  chase.cycleMode();
  chase.update(pose, 0);
  assert.equal(chase.modeName(), 'cabin');
  assert.ok(camera.position.x * pose.eye[0] < 0 && camera.position.z > pose.eye[2] + 0.2);
  const looking = camera.getWorldDirection(new THREE.Vector3());
  assert.ok(looking.x > 0.08 && looking.x < 0.2, 'turned a little to the driver, for the gauges to be in the picture');
  const [cabin, cockpit] = ['cabin', 'cockpit'].map((name) => CAMERA_MODES.find((mode) => mode.name === name));
  assert.ok(cabin.restingFov(42) > cockpit.restingFov(42) + 8, 'it takes in more than the driver does');
});

test('in an open racing car that view is the one over the airbox, above and behind the helmet', () => {
  const { camera, chase, pose } = cockpitRig({ eye: [0, 0.83, 0.2], open: true });
  chase.update(pose, 0);
  assert.equal(chase.modeName(), 'cockpit');
  assert.equal(chase.cycleMode(), 'onboard');
  chase.update(pose, 0);
  assert.ok(camera.position.y > pose.eye[1] + 0.2 && camera.position.z < pose.eye[2] - 0.3);
  // Changing to a road car in the garage must not leave the camera outside its roof.
  chase.update({ ...pose, eye: [0.37, 1.1, -0.2], open: false }, 1 / 60);
  assert.equal(chase.modeName(), 'cabin');
  assert.ok(camera.position.y < 1.2);
});

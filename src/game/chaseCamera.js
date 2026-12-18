import * as THREE from 'three';

// Follow modes trail the car on a spring; rigid modes are bolted to the body (positions in the
// car's local frame: +z forward, +y up). fovBoost is the extra vertical FOV (degrees) at top speed.
export const CAMERA_MODES = [
  {
    name: 'chase',
    distance: 5.6,
    height: 1.5,
    lookAhead: 6,
    lookHeight: 1.0,
    stiffness: 6,
    headingStiffness: 5,
    speedDistance: 1.3,
    fovBoost: 12,
    bank: 0.012,
    shake: 1,
  },
  {
    name: 'far',
    distance: 10.5,
    height: 3.4,
    lookAhead: 6,
    lookHeight: 1.0,
    stiffness: 4.5,
    headingStiffness: 3,
    speedDistance: 1.6,
    fovBoost: 8,
    bank: 0.006,
    shake: 0.7,
  },
  { name: 'hood', rigid: true, local: [0, 1.12, 0.8], lookLocal: [0, 0.95, 20.8], fovBoost: 10, shake: 0.6 },
  { name: 'bumper', rigid: true, local: [0, 0.62, 2.45], lookLocal: [0, 0.62, 22.45], fovBoost: 10, shake: 1 },
];

// Keeps the camera clear of the ground; the near plane is 0.25 m so this needs a margin.
const MIN_GROUND_CLEARANCE = 0.5;
// How far ahead in time (s) the chase view aims into a corner, and the most it may turn.
const LOOK_INTO_CORNER = 0.35;
const MAX_LOOK_YAW = 0.3;
// The camera's own inertia: the car's acceleration pulls it back, braking lets it close in.
const FOLLOW_INERTIA = 1;
const MAX_OFFSET_ERROR = 2.5;
const SPRING_SUBSTEP = 1 / 120;
const TOP_SPEED = 85;
const FOV_RESPONSE = 3;
const ACCEL_FILTER = 8;
// Shake amplitudes in radians: a fine road buzz at top speed, a hard jolt for a big impact.
const ROAD_SHAKE = 0.0016;
const SLIP_SHAKE = 0.0012;
const IMPACT_SHAKE = 0.022;
const IMPACT_DECAY = 5;
const IMPACT_FULL_SPEED = 15;

function wrapAngle(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function smoothstep(edge0, edge1, value) {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Pure: deterministic, zero-mean wobble from a few incommensurate sines (no per-frame randomness). */
export function shakeNoise(time, seed) {
  return (
    Math.sin(time * 71.3 + seed * 1.7) * 0.5 +
    Math.sin(time * 113.9 + seed * 4.1) * 0.3 +
    Math.sin(time * 161.1 + seed * 2.3) * 0.2
  );
}

/** Pure: vertical FOV in degrees for a mode at `speed` m/s with longitudinal acceleration `longG`. */
export function fovFor(baseFov, mode, speed, longG = 0) {
  return baseFov + mode.fovBoost * smoothstep(12, TOP_SPEED, Math.abs(speed)) + 2.5 * Math.min(1, Math.max(0, longG));
}

/**
 * Camera for the car: spring-damped follow views that lag a little under acceleration and look into
 * corners, plus hood and bumper views. Pass the vehicle state as `carPose.vehicle` for speed-based
 * FOV, distance and shake; without it the camera still follows the pose.
 */
export function createChaseCamera(camera, heightAt) {
  let modeIndex = 0;
  let followHeading = 0;
  let initialised = false;
  let baseFov = camera.fov;
  let fov = baseFov;
  let shakeTime = 0;
  let impactShake = 0;
  let lastImpactCount = 0;

  const offset = new THREE.Vector3();
  const offsetVelocity = new THREE.Vector3();
  const desiredOffset = new THREE.Vector3();
  const carPosition = new THREE.Vector3();
  const previousCarPosition = new THREE.Vector3();
  const carVelocity = new THREE.Vector3();
  const previousCarVelocity = new THREE.Vector3();
  const carAcceleration = new THREE.Vector3();
  const scratch = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const up = new THREE.Vector3();

  function snap() {
    initialised = false;
  }

  /** The resting FOV (degrees) from the settings; speed effects widen it from there. */
  function setBaseFov(degrees) {
    if (Number.isFinite(degrees) && degrees > 0) baseFov = degrees;
  }

  function cycleMode() {
    modeIndex = (modeIndex + 1) % CAMERA_MODES.length;
    snap();
    return CAMERA_MODES[modeIndex].name;
  }

  function trackCarMotion(carPose, vehicle, dt) {
    carPosition.set(carPose.x, carPose.y, carPose.z);
    if (!initialised) {
      // Start from the car's own velocity so switching view at speed does not jolt the spring.
      carVelocity.set(vehicle?.vx || 0, 0, vehicle?.vz || 0);
      carAcceleration.set(0, 0, 0);
    } else if (dt > 0) {
      carVelocity.subVectors(carPosition, previousCarPosition).divideScalar(dt);
      scratch.subVectors(carVelocity, previousCarVelocity).divideScalar(dt);
      carAcceleration.lerp(scratch, 1 - Math.exp(-ACCEL_FILTER * dt));
    }
    previousCarPosition.copy(carPosition);
    previousCarVelocity.copy(carVelocity);
  }

  function updateFollow(mode, carPose, vehicle, speed, dt) {
    const headingBlend = initialised ? 1 - Math.exp(-mode.headingStiffness * dt) : 1;
    followHeading += wrapAngle(carPose.heading - followHeading) * headingBlend;
    const distance = mode.distance + mode.speedDistance * smoothstep(0, TOP_SPEED, speed);
    desiredOffset.set(-Math.sin(followHeading) * distance, mode.height, -Math.cos(followHeading) * distance);

    if (!initialised) {
      offset.copy(desiredOffset);
      offsetVelocity.set(0, 0, 0);
    } else {
      // Critically damped spring on the offset from the car, so a steady cruise adds no lag but
      // acceleration, braking and bumps swing the camera a little.
      const omega = mode.stiffness;
      const steps = Math.max(1, Math.ceil(dt / SPRING_SUBSTEP));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        scratch
          .subVectors(desiredOffset, offset)
          .multiplyScalar(omega * omega)
          .addScaledVector(offsetVelocity, -2 * omega)
          .addScaledVector(carAcceleration, -FOLLOW_INERTIA);
        offsetVelocity.addScaledVector(scratch, h);
        offset.addScaledVector(offsetVelocity, h);
      }
      scratch.subVectors(offset, desiredOffset);
      if (scratch.length() > MAX_OFFSET_ERROR) offset.copy(desiredOffset).addScaledVector(scratch.normalize(), MAX_OFFSET_ERROR);
    }

    camera.position.copy(carPosition).add(offset);
    const ground = heightAt(camera.position.x, camera.position.z) + MIN_GROUND_CLEARANCE;
    if (camera.position.y < ground) {
      offset.y += ground - camera.position.y;
      offsetVelocity.y = Math.max(0, offsetVelocity.y);
      camera.position.y = ground;
    }

    // Aim where the car is about to be heading: positive yaw rate turns right (heading decreases).
    const yawRate = vehicle ? vehicle.yawRate || 0 : 0;
    const lookYaw = carPose.heading - Math.max(-MAX_LOOK_YAW, Math.min(MAX_LOOK_YAW, yawRate * LOOK_INTO_CORNER));
    lookTarget.set(
      carPose.x + Math.sin(lookYaw) * mode.lookAhead,
      carPose.y + mode.lookHeight,
      carPose.z + Math.cos(lookYaw) * mode.lookAhead,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(lookTarget);
    // Lean slightly with the cornering load, as a camera car's body would.
    const latG = vehicle ? vehicle.latG || 0 : 0;
    camera.rotateZ(-Math.max(-1.5, Math.min(1.5, latG)) * mode.bank);
  }

  function updateRigid(mode, carPose) {
    const matrix = carPose.matrix;
    camera.position.fromArray(mode.local).applyMatrix4(matrix);
    lookTarget.fromArray(mode.lookLocal).applyMatrix4(matrix);
    // Bolted to the body, the view rolls and pitches with it.
    up.setFromMatrixColumn(matrix, 1).normalize();
    camera.up.copy(up);
    camera.lookAt(lookTarget);
  }

  function applyShake(mode, vehicle, speed, dt) {
    if (vehicle && vehicle.impactCount !== lastImpactCount) {
      if (initialised) impactShake += Math.min(1, (vehicle.impactSpeed || 0) / IMPACT_FULL_SPEED);
      lastImpactCount = vehicle.impactCount;
    }
    impactShake = Math.min(1.5, impactShake * Math.exp(-IMPACT_DECAY * dt));
    if (impactShake < 1e-4) impactShake = 0;

    const slip = vehicle?.wheelSlip ? Math.max(...vehicle.wheelSlip) : 0;
    const speedFactor = Math.min(1, speed / TOP_SPEED);
    const amplitude =
      mode.shake * (ROAD_SHAKE * speedFactor * speedFactor + SLIP_SHAKE * slip * Math.min(1, speed / 10)) +
      IMPACT_SHAKE * impactShake;
    // No shake at a standstill: the parked view must be perfectly still to accumulate.
    if (amplitude < 1e-6) return;
    shakeTime += dt;
    camera.rotateX(shakeNoise(shakeTime, 1) * amplitude);
    camera.rotateY(shakeNoise(shakeTime, 2) * amplitude * 0.5);
    camera.rotateZ(shakeNoise(shakeTime, 3) * amplitude * 0.6);
  }

  /**
   * `carPose` holds x, y, z, heading, the car group's world matrix (for the rigid views) and
   * optionally `vehicle`, the vehicle.js state. Sets camera.fov: call updateProjectionMatrix after.
   */
  function update(carPose, dt) {
    const mode = CAMERA_MODES[modeIndex];
    const vehicle = carPose.vehicle || null;
    trackCarMotion(carPose, vehicle, dt);
    const speed = vehicle ? Math.hypot(vehicle.speed || 0, vehicle.lateralSpeed || 0) : Math.hypot(carVelocity.x, carVelocity.z);

    if (mode.rigid) updateRigid(mode, carPose);
    else updateFollow(mode, carPose, vehicle, speed, dt);
    applyShake(mode, vehicle, speed, dt);

    const targetFov = fovFor(baseFov, mode, speed, vehicle ? vehicle.longG : 0);
    fov = initialised ? fov + (targetFov - fov) * (1 - Math.exp(-FOV_RESPONSE * dt)) : targetFov;
    // Land exactly on the target so a parked view stops changing and can accumulate.
    if (Math.abs(targetFov - fov) < 0.01) fov = targetFov;
    if (Math.abs(fov - camera.fov) > 1e-6) camera.fov = fov;
    initialised = true;
  }

  return { update, cycleMode, snap, setBaseFov, modeName: () => CAMERA_MODES[modeIndex].name };
}

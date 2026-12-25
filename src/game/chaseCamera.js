import * as THREE from 'three';
import { createLean } from './cameraLean.js';
import { MOUNTS, cabinFov, createDriverHead, driverFov, onboardFov } from './driverView.js';

/** Where the camera of the cabin view rests: held out just behind the dashboard, on the passenger's side of the middle. */
export const cabinSeat = ([x, y, z]) => [-0.4 * x - 0.04, y + 0.03, z + 0.24];

// Follow modes trail the car on a spring; rigid modes are bolted to the body (positions in the
// car's local frame: +z forward, +y up). fovBoost is the extra vertical FOV (degrees) at top speed,
// lean how far the view may tip into a bend (radians). The cockpit view sits where the car's driver
// does (carPose.eye), the cabin view between the seats, and in an open racing car (carPose.open) that one
// gives way to the camera over the airbox, behind the driver's helmet; seat() tells where from the driver's
// eyes. restingFov turns the player's FOV setting into the mode's own, and calm is the share of the jolts
// and the boost's effects that reaches a driver strapped into the seat.
export const CAMERA_MODES = [
  {
    name: 'chase',
    distance: 6.46,
    height: 1.91,
    lookAhead: 6,
    lookHeight: 0.42,
    stiffness: 6,
    headingStiffness: 14,
    speedDistance: 0.58,
    fovBoost: 6,
    shake: 0.15,
    lean: 0.05,
  },
  {
    name: 'far',
    distance: 10.5,
    height: 3.4,
    lookAhead: 6,
    lookHeight: 1.0,
    stiffness: 4.5,
    headingStiffness: 14,
    speedDistance: 1.6,
    fovBoost: 8,
    shake: 0.15,
    lean: 0.035,
  },
  { name: 'cockpit', mount: MOUNTS.wheel, seat: (eye) => eye, restingFov: driverFov, fovBoost: 2, shake: 0.12, calm: 0.3, lean: 0.018 },
  {
    name: 'cabin',
    mount: MOUNTS.cabin,
    seat: cabinSeat,
    restingFov: cabinFov,
    fovBoost: 3,
    shake: 0.3,
    calm: 0.5,
    lean: 0.018,
    inOpenCar: {
      name: 'onboard',
      mount: MOUNTS.mast,
      seat: ([, y, z]) => [0, y + 0.33, z - 0.34],
      restingFov: onboardFov,
      fovBoost: 5,
      shake: 0.7,
      calm: 0.6,
      lean: 0,
    },
  },
  { name: 'hood', rigid: true, local: [0, 1.12, 0.8], lookLocal: [0, 0.95, 20.8], fovBoost: 10, shake: 0.6, lean: 0.045 },
  { name: 'bumper', rigid: true, local: [0, 0.62, 2.45], lookLocal: [0, 0.62, 22.45], fovBoost: 10, shake: 1, lean: 0.045 },
];

// Keeps the camera clear of the ground; the near plane is 0.25 m so this needs a margin.
const MIN_GROUND_CLEARANCE = 0.5;
// How far ahead in time (s) the chase view aims into a corner, and the most it may turn.
const LOOK_INTO_CORNER = 0.045;
const MAX_LOOK_YAW = 0.033;
// The heading lag and the look into the corner both push the car toward the outside of the frame;
// together they may not move it further off centre than this share of the horizontal half-FOV,
// which in a narrow (portrait) window is only a few degrees.
const MAX_CAR_FRAME_OFFSET = 0.032;
// The camera's own inertia: the car's acceleration pulls it back, braking lets it close in.
const FOLLOW_INERTIA = 0.24;
const MAX_OFFSET_ERROR = 0.18;
const UP = new THREE.Vector3(0, 1, 0);
const SPRING_SUBSTEP = 1 / 120;
const TOP_SPEED = 85;
const FOV_RESPONSE = 3;
// Boost widens the view by this many degrees and adds a high-speed shudder.
const BOOST_FOV = 7;
const BOOST_SHAKE = 0.0016;
const MIN_HORIZONTAL_FOV = 55;
const ACCEL_FILTER = 8;
// The camera rides its own vertical spring, so crests, dips and bumps reach it smoothly instead of
// bolting the view to every ripple in the road.
const HEIGHT_FOLLOW = 9;
// In a slide the view swings part of the way toward where the car is travelling, as a camera
// car following it would, so a drift stays framed.
const TRAVEL_FOLLOW = 0.035;
const MAX_TRAVEL_OFFSET = 0.6;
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

/** Vertical FOV (degrees) that shows `horizontal` degrees across a view of the given aspect. */
function verticalFovFor(horizontal, aspect) {
  return 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(horizontal) / 2) / aspect));
}

/**
 * Pure: vertical FOV in degrees for a mode at `speed` m/s with longitudinal acceleration `longG`.
 * A narrow (portrait) view widens the base FOV so it still shows MIN_HORIZONTAL_FOV across;
 * otherwise the car would fill the frame and the road ahead would be cut off at the sides.
 */
export function fovFor(baseFov, mode, speed, longG = 0, aspect = Infinity, boosting = false) {
  const resting = mode.restingFov ? mode.restingFov(baseFov) : baseFov;
  const base = aspect > 0 ? Math.max(resting, verticalFovFor(MIN_HORIZONTAL_FOV, aspect)) : resting;
  return base + mode.fovBoost * smoothstep(12, TOP_SPEED, Math.abs(speed)) + 0.35 * Math.min(1, Math.max(0, longG)) +
    (boosting ? BOOST_FOV * (mode.calm ?? 1) : 0);
}

/**
 * Camera for the car: spring-damped follow views that lag a little under acceleration and look into
 * corners, plus views from the driver's seat, the hood and the bumper. Pass the vehicle state as
 * `carPose.vehicle` for speed-based FOV, distance and shake; without it the camera still follows the
 * pose.
 */
export function createChaseCamera(camera, heightAt) {
  let modeIndex = 0;
  let inOpenCar = false;
  let followHeading = 0;
  let initialised = false;
  let baseFov = camera.fov;
  let fov = baseFov;
  let shakeTime = 0;
  let impactShake = 0;
  let lastImpactCount = 0;
  let leans = false;
  let steady = false;
  const lean = createLean();
  const heads = new Map(Object.values(MOUNTS).map((mount) => [mount, createDriverHead(mount)]));
  const driverTurn = new THREE.Euler(0, 0, 0, 'YXZ');

  let followY = 0;
  let followYVelocity = 0;
  const offset = new THREE.Vector3();
  // How far the spring has let the camera drift from its ideal offset, kept in the camera's own
  // turning frame: rotating with the car is the heading follow's job, so the spring adds no extra
  // swing-out in a hairpin and only reacts to acceleration, braking and bumps.
  const offsetError = new THREE.Vector3();
  const offsetErrorVelocity = new THREE.Vector3();
  const desiredOffset = new THREE.Vector3();
  const carPosition = new THREE.Vector3();
  const previousCarPosition = new THREE.Vector3();
  const carVelocity = new THREE.Vector3();
  const previousCarVelocity = new THREE.Vector3();
  const carAcceleration = new THREE.Vector3();
  const scratch = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();

  function snap() {
    initialised = false;
  }

  /** The resting FOV (degrees) from the settings; speed effects widen it from there. */
  function setBaseFov(degrees) {
    if (Number.isFinite(degrees) && degrees > 0) baseFov = degrees;
  }

  /** Whether the view leans into bends. */
  function setLean(on) {
    if (on !== leans) lean.reset();
    leans = on;
  }

  /** Whether the driver's head is spared the shaking and swaying of the drive. */
  function setSteady(on) {
    steady = on;
  }

  function currentMode() {
    const mode = CAMERA_MODES[modeIndex];
    return (inOpenCar && mode.inOpenCar) || mode;
  }

  function cycleMode() {
    modeIndex = (modeIndex + 1) % CAMERA_MODES.length;
    snap();
    return currentMode().name;
  }

  function trackCarMotion(carPose, vehicle, dt) {
    carPosition.set(carPose.x, carPose.y, carPose.z);
    if (!initialised) {
      // Start from the car's own velocity so switching view at speed does not jolt the spring.
      carVelocity.set(vehicle?.vx || 0, 0, vehicle?.vz || 0);
      carAcceleration.set(0, 0, 0);
      followY = carPose.y;
      followYVelocity = 0;
    } else if (dt > 0) {
      carVelocity.subVectors(carPosition, previousCarPosition).divideScalar(dt);
      if (vehicle && Number.isFinite(vehicle.accelX) && Number.isFinite(vehicle.accelY)) {
        // The simulation's own (filtered) acceleration: differentiating positions twice would
        // turn every collision push-out and road ripple into a camera jolt.
        const forwardX = Math.sin(carPose.heading);
        const forwardZ = Math.cos(carPose.heading);
        scratch.set(vehicle.accelX * forwardX - vehicle.accelY * forwardZ, 0, vehicle.accelX * forwardZ + vehicle.accelY * forwardX);
      } else {
        scratch.subVectors(carVelocity, previousCarVelocity).divideScalar(dt);
        scratch.y = 0;
      }
      carAcceleration.lerp(scratch, 1 - Math.exp(-ACCEL_FILTER * dt));
      // Critically damped follow of the car's height.
      const steps = Math.max(1, Math.ceil(dt / SPRING_SUBSTEP));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        followYVelocity += (HEIGHT_FOLLOW * HEIGHT_FOLLOW * (carPose.y - followY) - 2 * HEIGHT_FOLLOW * followYVelocity) * h;
        followY += followYVelocity * h;
      }
      if (Math.abs(carPose.y - followY) < 1e-7 && Math.abs(followYVelocity) < 1e-7) followY = carPose.y;
    }
    previousCarPosition.copy(carPosition);
    previousCarVelocity.copy(carVelocity);
  }

  function updateFollow(mode, carPose, vehicle, speed, dt) {
    const headingBlend = initialised ? 1 - Math.exp(-mode.headingStiffness * dt) : 1;
    const previousFollowHeading = followHeading;
    let targetHeading = carPose.heading;
    if (vehicle && speed > 3) {
      const travel = Math.atan2(vehicle.vx || 0, vehicle.vz || 0);
      const slide = Math.max(-MAX_TRAVEL_OFFSET, Math.min(MAX_TRAVEL_OFFSET, wrapAngle(travel - carPose.heading)));
      targetHeading += slide * TRAVEL_FOLLOW * smoothstep(3, 10, speed);
    }
    followHeading += wrapAngle(targetHeading - followHeading) * headingBlend;
    const distance = mode.distance + mode.speedDistance * smoothstep(0, TOP_SPEED, speed);
    desiredOffset.set(-Math.sin(followHeading) * distance, mode.height, -Math.cos(followHeading) * distance);

    if (!initialised) {
      offsetError.set(0, 0, 0);
      offsetErrorVelocity.set(0, 0, 0);
    } else {
      const turned = wrapAngle(followHeading - previousFollowHeading);
      offsetError.applyAxisAngle(UP, turned);
      offsetErrorVelocity.applyAxisAngle(UP, turned);
      // Critically damped spring, so a steady cruise adds no lag but acceleration, braking and
      // bumps swing the camera a little.
      const omega = mode.stiffness;
      const steps = Math.max(1, Math.ceil(dt / SPRING_SUBSTEP));
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        scratch
          .copy(offsetError)
          .multiplyScalar(-omega * omega)
          .addScaledVector(offsetErrorVelocity, -2 * omega)
          .addScaledVector(carAcceleration, -FOLLOW_INERTIA);
        offsetErrorVelocity.addScaledVector(scratch, h);
        offsetError.addScaledVector(offsetErrorVelocity, h);
      }
      if (offsetError.length() > MAX_OFFSET_ERROR) offsetError.setLength(MAX_OFFSET_ERROR);
    }
    // Only longitudinal inertia changes the boom length. A lateral spring swings
    // across the car when countersteering and makes the driver chase the picture.
    const along = offsetError.x * Math.sin(followHeading) + offsetError.z * Math.cos(followHeading);
    offset.copy(desiredOffset);
    offset.x += along * Math.sin(followHeading);
    offset.z += along * Math.cos(followHeading);

    camera.position.copy(carPosition).add(offset);
    // Height from the smoothed follow, so the view glides over crests and road ripples.
    camera.position.y += followY - carPosition.y;
    const ground = heightAt(camera.position.x, camera.position.z) + MIN_GROUND_CLEARANCE;
    if (camera.position.y < ground) {
      offsetError.y += ground - camera.position.y;
      offsetErrorVelocity.y = Math.max(0, offsetErrorVelocity.y);
      camera.position.y = ground;
    }

    // Aim where the car is about to be heading: positive yaw rate turns right (heading decreases).
    const yawRate = vehicle ? vehicle.yawRate || 0 : 0;
    const lookYaw = followHeading - Math.max(-MAX_LOOK_YAW, Math.min(MAX_LOOK_YAW, yawRate * LOOK_INTO_CORNER));
    lookTarget.set(
      carPose.x + Math.sin(lookYaw) * mode.lookAhead,
      followY + mode.lookHeight,
      carPose.z + Math.cos(lookYaw) * mode.lookAhead,
    );
    keepCarFramed(carPose);
    camera.up.set(0, 1, 0);
    camera.lookAt(lookTarget);
  }

  /** Swings the look target about the camera so the car sits within MAX_CAR_FRAME_OFFSET of centre. */
  function keepCarFramed(carPose) {
    const toCarYaw = Math.atan2(carPose.x - camera.position.x, carPose.z - camera.position.z);
    const targetX = lookTarget.x - camera.position.x;
    const targetZ = lookTarget.z - camera.position.z;
    const offset = wrapAngle(Math.atan2(targetX, targetZ) - toCarYaw);
    const halfHorizontalFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * (camera.aspect || 1));
    const limit = MAX_CAR_FRAME_OFFSET * halfHorizontalFov;
    if (Math.abs(offset) <= limit) return;
    const yaw = toCarYaw + Math.sign(offset) * limit;
    const reach = Math.hypot(targetX, targetZ);
    lookTarget.x = camera.position.x + Math.sin(yaw) * reach;
    lookTarget.z = camera.position.z + Math.cos(yaw) * reach;
  }

  function updateRigid(mode, carPose) {
    const matrix = carPose.matrix;
    camera.position.fromArray(mode.local).applyMatrix4(matrix);
    lookTarget.fromArray(mode.lookLocal).applyMatrix4(matrix);
    // Follow the road grade while keeping the horizon independent of body roll.
    camera.up.copy(UP);
    camera.lookAt(lookTarget);
  }

  function updateSeated(mode, carPose, vehicle, dt) {
    const { matrix, heading } = carPose;
    const seat = mode.seat(carPose.eye);
    const head = heads.get(mode.mount);
    // How far the body's nose and its left side point up.
    const [, leftY, , , , , , , , noseY] = matrix.elements;
    if (!initialised) head.reset();
    const view = head.update(vehicle ?? {}, Math.asin(noseY), Math.asin(leftY), dt, steady);
    camera.position.set(seat[0] + view.x, seat[1] + view.y, seat[2] + view.z).applyMatrix4(matrix);
    // The car looks along +z, a camera along -z.
    camera.quaternion.setFromEuler(driverTurn.set(view.pitch, heading + view.yaw + Math.PI, -view.roll));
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
    const calm = mode.calm ?? 1;
    const impact = IMPACT_SHAKE * impactShake * calm;
    const amplitude =
      mode.shake * (ROAD_SHAKE * speedFactor * speedFactor + SLIP_SHAKE * slip * Math.min(1, speed / 10)) +
      impact +
      (vehicle?.boostActive ? BOOST_SHAKE * calm : 0);
    // No shake at a standstill: the parked view must be perfectly still to accumulate.
    if (amplitude < 1e-6) return;
    shakeTime += dt;
    camera.rotateX(shakeNoise(shakeTime, 1) * amplitude);
    camera.rotateOnWorldAxis(UP, shakeNoise(shakeTime, 2) * amplitude * 0.5);
    if (impactShake > 0) camera.rotateZ(shakeNoise(shakeTime, 3) * impact * 0.6);
  }

  /**
   * `carPose` holds x, y, z, heading, the car body's world matrix (for the views from the car), the
   * driver's eye in it (for the views from inside), whether the car is an open racing car, and
   * optionally `vehicle`, the vehicle.js state. Sets camera.fov: call updateProjectionMatrix after.
   */
  function update(carPose, dt) {
    if (inOpenCar !== Boolean(carPose.open)) {
      inOpenCar = !inOpenCar;
      if (CAMERA_MODES[modeIndex].inOpenCar) snap();
    }
    const mode = currentMode();
    const vehicle = carPose.vehicle || null;
    trackCarMotion(carPose, vehicle, dt);
    const speed = vehicle ? Math.hypot(vehicle.speed || 0, vehicle.lateralSpeed || 0) : Math.hypot(carVelocity.x, carVelocity.z);

    if (mode.seat) updateSeated(mode, carPose, vehicle, dt);
    else if (mode.rigid) updateRigid(mode, carPose);
    else updateFollow(mode, carPose, vehicle, speed, dt);
    if (leans && vehicle) camera.rotateZ(-lean.update(vehicle, dt) * mode.lean);
    applyShake(mode, vehicle, speed, dt);

    const targetFov = fovFor(baseFov, mode, speed, vehicle ? vehicle.longG : 0, camera.aspect, Boolean(vehicle?.boostActive));
    fov = initialised ? fov + (targetFov - fov) * (1 - Math.exp(-FOV_RESPONSE * dt)) : targetFov;
    // Land exactly on the target so a parked view stops changing and can accumulate.
    if (Math.abs(targetFov - fov) < 0.01) fov = targetFov;
    if (Math.abs(fov - camera.fov) > 1e-6) camera.fov = fov;
    initialised = true;
  }

  /** A brief shudder, e.g. the air of a car passed at arm's length. `amount` is 0..1 of a crash. */
  const jolt = (amount) => {
    impactShake = Math.min(1.5, impactShake + amount);
  };
  return { update, jolt, cycleMode, snap, setBaseFov, setLean, setSteady, modeName: () => currentMode().name };
}

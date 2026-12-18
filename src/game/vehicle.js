// Planar vehicle model of a ~1450 kg rear-engined, naturally aspirated sports car with an
// automatic seven-speed dual-clutch gearbox. Units: metres, seconds, newtons, radians.
//
// World frame: heading 0 drives toward +z; forward is (sin h, cos h) and the car's right is
// (-cos h, sin h). Body frame: x forward, y right. yawRate > 0 turns right, so heading decreases.
// Positive steerAngle turns right.

const GRAVITY = 9.81;
const MASS = 1450;
const YAW_INERTIA = 2250;
// Matches the glTF model (car.js WHEELBASE_HALF / TRACK_HALF) so tyre forces act where the wheels are.
const WHEELBASE = 2.456;
const TRACK = 1.56;
// A rear-engined car carries ~61 % of its weight on the rear axle.
const CG_TO_FRONT = 0.61 * WHEELBASE;
const CG_TO_REAR = WHEELBASE - CG_TO_FRONT;
const CG_HEIGHT = 0.46;
const WHEEL_RADIUS = 0.352;
// Front anti-roll bar takes slightly more of the lateral load transfer: mild, predictable understeer.
const FRONT_ROLL_SHARE = 0.6;

const STATIC_FRONT_AXLE = (MASS * GRAVITY * CG_TO_REAR) / WHEELBASE;
const STATIC_REAR_AXLE = (MASS * GRAVITY * CG_TO_FRONT) / WHEELBASE;
const NOMINAL_WHEEL_LOAD = (MASS * GRAVITY) / 4;

// Aerodynamics: 0.5 * rho * Cd * A with CdA ~0.95 m^2, and a big rear wing's downforce.
const DRAG_COEFFICIENT = 0.5 * 1.225 * 0.95;
const DOWNFORCE_COEFFICIENT = 1.1;
// Rear-biased aero balance (the static weight is 39 % front) keeps the car stable at speed.
const DOWNFORCE_FRONT_SHARE = 0.33;
const ROLLING_RESISTANCE = 0.013;
// Off-road surfaces (grip < 1) add bog-down resistance on top of their lower friction.
const SURFACE_RESISTANCE = 0.25;
const SURFACE_RESISTANCE_PER_SPEED = 0.04;

// Tyres: Pacejka-style lateral curve sin(C * atan(B * slip)), peak near 8 deg, ~15 % fall-off
// once fully sliding. Wider rear tyres grip a little more; grip per unit load falls as load rises.
const TYRE_B = 16;
const TYRE_C = 1.35;
const TYRE_PEAK_SLIP = Math.tan(Math.PI / (2 * TYRE_C)) / TYRE_B;
const TYRE_MU = 1.25;
const REAR_GRIP = 1.1;
const LOAD_SENSITIVITY = 0.12;
const SLIDING_FRICTION = 0.85;
const SPINNING_LATERAL = 0.55;
// Below this contact-patch speed slip angles would blow up; the tyre behaves like a damper instead.
const LOW_SPEED_SLIP_REFERENCE = 2.5;

// Engine: 4.0 l flat-six, ~465 Nm at 6300 rpm and ~520 hp at 8500 rpm.
const TORQUE_CURVE = [
  [0, 200],
  [1000, 250],
  [2000, 330],
  [3000, 380],
  [4000, 410],
  [5000, 435],
  [6300, 465],
  [7000, 462],
  [8000, 450],
  [8500, 435],
  [9000, 405],
  [9500, 300],
];
const IDLE_RPM = 950;
const REDLINE = 9000;
const MAX_RPM = 9500;
const LIMITER_HYSTERESIS = 250;
// Revs the clutch holds while slipping off the line at full throttle.
const LAUNCH_RPM = 4300;
const RPM_RESPONSE = 28;
const FREE_REV_RESPONSE = 6;

export const GEAR_RATIOS = [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84];
const TOP_GEAR = GEAR_RATIOS.length;
const REVERSE_RATIO = 3.4;
const FINAL_DRIVE = 4.47;
const DRIVETRAIN_EFFICIENCY = 0.9;
const RPM_PER_METRE_PER_SECOND = 60 / (2 * Math.PI * WHEEL_RADIUS);
// Never reached at full power on the flat; the damage system lowers it with maxSpeedScale.
const TOP_SPEED_GOVERNOR = 88;
const REVERSE_MAX_SPEED = 10;
const REVERSE_MAX_ACCEL = 4.5;

// Gearbox behaviour.
const UPSHIFT_RPM_LIGHT = 2700;
const UPSHIFT_RPM_FULL = REDLINE - 250;
const DOWNSHIFT_RPM_LIGHT = 1500;
const DOWNSHIFT_RPM_FULL = 3800;
// Braking downshifts early so the engine is in its power band on corner exit.
const DOWNSHIFT_RPM_BRAKING = 3300;
const KICKDOWN_BELOW_RPM = 5000;
const KICKDOWN_TARGET_RPM = 7300;
const UPSHIFT_TIME_LIGHT = 0.15;
const UPSHIFT_TIME_FULL = 0.085;
const DOWNSHIFT_TIME = 0.12;
const UPSHIFT_TORQUE_FLOOR = 0.1;
const DOWNSHIFT_TORQUE_FLOOR = 0.3;
const SHIFT_COOLDOWN = 0.35;
const THROTTLE_MEMORY_RISE = 3;
const THROTTLE_MEMORY_FALL = 0.6;

// Brakes: more force than the tyres can take, so the ABS (axle grip limit) decides.
const MAX_BRAKE_FORCE = MASS * GRAVITY * 1.6;
const BRAKE_FRONT_BIAS = 0.62;
const ABS_EFFICIENCY = 0.95;
// Brake and handbrake force fade in over this contact speed so a stop never chatters.
const BRAKE_SMOOTH_SPEED = 0.4;
const STOP_SPEED = 0.15;

// Steering: road-wheel lock shrinks with speed so a full keyboard input stays usable at 250 km/h.
const MAX_STEER = 0.55;
const STEER_SPEED_REFERENCE = 15;
const STEER_RESPONSE = 14;
// The assist keeps the front tyres near peak slip and lets go below walking pace.
const ASSIST_MIN_SPEED = 6;
const ASSIST_STRENGTH = 0.85;
const ASSIST_SLIP_WINDOW = TYRE_PEAK_SLIP * 1.05;
// Stability control: once the rear axle slides past this fraction of peak slip it cuts torque and
// brakes the outside front wheel, which yaws the car back toward its path.
const ESC_THRESHOLD = 0.8;
const ESC_GAIN = 2.5;
const ESC_TORQUE_CUT = 0.85;
const ESC_BRAKE = 0.7;

// Body motion for the visuals: spring-dampers driven by the measured accelerations.
const PITCH_PER_G = 0.02;
const ROLL_PER_G = 0.028;
const BODY_FREQUENCY = 2 * Math.PI * 1.6;
const BODY_DAMPING = 0.42;
const HEAVE_STIFFNESS = 180000;
const WHEEL_RATE = 120000;
// An upshift under power nods the body: the torque cut unloads the rear, which rises, and the
// clutch re-engaging squats it again. The cut is too short for the 1.6 Hz body to follow the
// acceleration alone, so both ends of the nod are given as velocity kicks.
const UPSHIFT_UNLOAD_KICK = 0.22;
const UPSHIFT_PITCH_KICK = 0.42;
const UPSHIFT_HEAVE_KICK = 0.1;
const ACCEL_FILTER = 25;

const MAX_FRAME_DT = 0.1;
const MAX_SUBSTEP = 1 / 240;
const MAX_YAW_RATE = 8;

// FL, FR, RL, RR in the body frame (x forward, y right).
const WHEELS = [
  { x: CG_TO_FRONT, y: -TRACK / 2, front: true },
  { x: CG_TO_FRONT, y: TRACK / 2, front: true },
  { x: -CG_TO_REAR, y: -TRACK / 2, front: false },
  { x: -CG_TO_REAR, y: TRACK / 2, front: false },
];
const STATIC_LOADS = [STATIC_FRONT_AXLE / 2, STATIC_FRONT_AXLE / 2, STATIC_REAR_AXLE / 2, STATIC_REAR_AXLE / 2];

export const VEHICLE_SPEC = Object.freeze({
  mass: MASS,
  wheelbase: WHEELBASE,
  track: TRACK,
  wheelRadius: WHEEL_RADIUS,
  idleRpm: IDLE_RPM,
  redline: REDLINE,
  maxRpm: MAX_RPM,
  gears: TOP_GEAR,
  cgToFront: CG_TO_FRONT,
  cgToRear: CG_TO_REAR,
});

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);
function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function torqueAt(rpm) {
  if (rpm <= TORQUE_CURVE[0][0]) return TORQUE_CURVE[0][1];
  for (let i = 1; i < TORQUE_CURVE.length; i++) {
    const [r1, t1] = TORQUE_CURVE[i];
    if (rpm <= r1) {
      const [r0, t0] = TORQUE_CURVE[i - 1];
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return TORQUE_CURVE[TORQUE_CURVE.length - 1][1];
}

/** Pumping and friction losses felt as engine braking when the throttle is closed. */
function engineBrakeTorque(rpm) {
  return 25 + 0.006 * rpm;
}

function gearRatio(gear) {
  if (gear === -1) return REVERSE_RATIO;
  if (gear >= 1) return GEAR_RATIOS[gear - 1];
  return 0;
}

/** Engine speed that a fully engaged clutch would give in `gear` at road speed `speed`. */
export function engineRpmForGear(speed, gear) {
  return Math.abs(speed) * RPM_PER_METRE_PER_SECOND * gearRatio(gear) * FINAL_DRIVE;
}

/** Upshift point for a remembered throttle 0..1: short shifts when cruising, near redline when flat out. */
export function upshiftRpm(throttle) {
  return UPSHIFT_RPM_LIGHT + (UPSHIFT_RPM_FULL - UPSHIFT_RPM_LIGHT) * smoothstep(0.05, 0.95, throttle);
}

export function downshiftRpm(throttle, brake) {
  const base = DOWNSHIFT_RPM_LIGHT + (DOWNSHIFT_RPM_FULL - DOWNSHIFT_RPM_LIGHT) * smoothstep(0.2, 1, throttle);
  return brake > 0.1 ? Math.max(base, DOWNSHIFT_RPM_BRAKING) : base;
}

export function gearLabel(gear) {
  if (gear === -1) return 'R';
  if (gear === 0) return 'N';
  return String(gear);
}

/**
 * Neutral damage modifiers. powerScale, maxSpeedScale and brakeScale multiply engine torque, the
 * top-speed governor and brake force; gripScale[FL, FR, RL, RR] multiplies each tyre's friction;
 * steerPull is added to the steering input (-1..1 scale, positive pulls right).
 */
export function defaultModifiers() {
  return { powerScale: 1, gripScale: [1, 1, 1, 1], steerPull: 0, maxSpeedScale: 1, brakeScale: 1 };
}

export function createVehicle(x, z, heading) {
  const car = {
    x,
    z,
    heading,
    speed: 0,
    lateralSpeed: 0,
    yawRate: 0,
    vx: 0,
    vz: 0,
    steerAngle: 0,
    reverseLock: false,
    rpm: IDLE_RPM,
    gear: 0,
    shifting: false,
    shiftEvent: 0,
    throttle: 0,
    brake: 0,
    handbrake: false,
    engineLoad: 0,
    redline: REDLINE,
    maxRpm: MAX_RPM,
    idleRpm: IDLE_RPM,
    body: { pitch: 0, roll: 0, heave: 0 },
    wheelCompression: [0, 0, 0, 0],
    wheelSlip: [0, 0, 0, 0],
    wheelLoad: [...STATIC_LOADS],
    longG: 0,
    latG: 0,
    modifiers: defaultModifiers(),
    assists: { traction: true, stability: true },
    stabilityActive: false,
    impactCount: 0,
    impactSpeed: 0,
    // Internal state below: gearbox timing, filters and spring velocities.
    shiftTimer: 0,
    shiftDuration: 0,
    shiftTarget: 0,
    shiftEngaged: false,
    shiftCooldown: 0,
    throttleMemory: 0,
    limiterCut: false,
    spinRpm: 0,
    accelX: 0,
    accelY: 0,
    bodyVelocity: { pitch: 0, roll: 0, heave: 0 },
  };
  return car;
}

/** Puts the car at rest at a new pose, keeping its modifiers (damage) and counters. */
export function resetVehicle(car, x, z, heading) {
  const fresh = createVehicle(x, z, heading);
  for (const key of ['modifiers', 'assists', 'shiftEvent', 'impactCount']) fresh[key] = car[key];
  Object.assign(car, fresh);
  return car;
}

function readModifiers(car) {
  const m = car.modifiers || {};
  const grip = Array.isArray(m.gripScale) ? m.gripScale : [];
  return {
    powerScale: clamp(finiteOr(m.powerScale, 1), 0, 2),
    gripScale: [0, 1, 2, 3].map((i) => clamp(finiteOr(grip[i], 1), 0, 2)),
    steerPull: clamp(finiteOr(m.steerPull, 0), -0.5, 0.5),
    maxSpeedScale: clamp(finiteOr(m.maxSpeedScale, 1), 0, 2),
    brakeScale: clamp(finiteOr(m.brakeScale, 1), 0, 2),
  };
}

/** How hard an upshift nods the body: lower gears hand back a bigger torque step. */
function upshiftStrength(throttle, gear) {
  return throttle * (0.5 + (0.5 * gearRatio(gear)) / GEAR_RATIOS[0]);
}

function beginShift(car, target, throttle = 0) {
  const up = target > car.gear;
  if (up && throttle > 0.2 && car.speed > 1) car.bodyVelocity.pitch -= UPSHIFT_UNLOAD_KICK * upshiftStrength(throttle, car.gear);
  car.shifting = true;
  car.shiftTimer = 0;
  car.shiftTarget = target;
  car.shiftEngaged = false;
  car.shiftUp = up;
  car.shiftDuration = up
    ? UPSHIFT_TIME_LIGHT + (UPSHIFT_TIME_FULL - UPSHIFT_TIME_LIGHT) * clamp(car.throttleMemory, 0, 1)
    : DOWNSHIFT_TIME;
}

function shiftTorqueFactor(car) {
  if (!car.shifting) return 1;
  const progress = clamp(car.shiftTimer / car.shiftDuration, 0, 1);
  const floor = car.shiftUp ? UPSHIFT_TORQUE_FLOOR : DOWNSHIFT_TORQUE_FLOOR;
  return 1 - (1 - floor) * Math.sin(Math.PI * progress);
}

function updateGearbox(car, pedals, h) {
  car.shiftCooldown = Math.max(0, car.shiftCooldown - h);
  if (car.shifting) {
    car.shiftTimer += h;
    const progress = car.shiftTimer / car.shiftDuration;
    if (!car.shiftEngaged && progress >= 0.5) {
      car.gear = car.shiftTarget;
      car.shiftEngaged = true;
      car.shiftEvent++;
    }
    if (progress >= 1) {
      car.shifting = false;
      car.shiftCooldown = SHIFT_COOLDOWN;
      if (car.shiftUp && pedals.throttle > 0.2 && car.speed > 1) {
        const strength = upshiftStrength(pedals.throttle, car.gear);
        car.bodyVelocity.pitch += UPSHIFT_PITCH_KICK * strength;
        car.bodyVelocity.heave -= UPSHIFT_HEAVE_KICK * strength;
      }
    }
    return;
  }
  if (car.gear < 1 || pedals.handbrake) return;

  const speed = car.speed;
  const wheelRpm = engineRpmForGear(speed, car.gear);
  const memory = car.throttleMemory;

  // Kickdown: a stab of throttle at low revs skips straight to the lowest gear that stays under redline.
  if (pedals.throttle >= 0.85 && wheelRpm < KICKDOWN_BELOW_RPM && car.gear > 1) {
    let target = car.gear;
    while (target > 1 && engineRpmForGear(speed, target - 1) <= KICKDOWN_TARGET_RPM) target--;
    if (target < car.gear) {
      beginShift(car, target);
      return;
    }
  }
  if (car.shiftCooldown > 0) return;

  const up = upshiftRpm(memory);
  // Coasting and braking hold the gear (engine braking) unless the revs are near the limiter.
  const wantsPower = pedals.throttle > 0.05 && pedals.brake < 0.1;
  if (car.gear < TOP_GEAR && speed > 0 && (wheelRpm >= REDLINE - 150 || (wantsPower && wheelRpm >= up))) {
    beginShift(car, car.gear + 1, pedals.throttle);
    return;
  }
  if (car.gear > 1) {
    const lowerRpm = engineRpmForGear(speed, car.gear - 1);
    if (wheelRpm < downshiftRpm(memory, pedals.brake) && lowerRpm < Math.min(up - 700, REDLINE - 700)) {
      beginShift(car, car.gear - 1);
    }
  }
}

/** Gear to engage from neutral while already rolling forward. */
function gearForSpeed(speed) {
  let gear = 1;
  while (gear < TOP_GEAR && engineRpmForGear(speed, gear) > 6500) gear++;
  return gear;
}

/**
 * Maps the pedals onto drive direction. Like an automatic: brake held at a standstill selects
 * reverse, where the brake pedal drives and the throttle brakes.
 */
function selectDirection(car, input) {
  const throttleInput = clamp(finiteOr(input.throttle, 0), 0, 1);
  const brakeInput = clamp(finiteOr(input.brake, 0), 0, 1);
  const handbrake = Boolean(input.handbrake);

  if (brakeInput === 0) car.reverseLock = false;
  const stopped = Math.abs(car.speed) < 0.01;

  if (car.gear === -1) {
    if (throttleInput > 0 && car.speed > -0.3) car.gear = 1;
  } else if (stopped && brakeInput > 0 && throttleInput === 0 && !car.reverseLock) {
    car.gear = -1;
    car.shifting = false;
  } else if (car.gear === 0 && throttleInput > 0) {
    car.gear = car.speed > 1 ? gearForSpeed(car.speed) : 1;
  }

  if (car.gear === -1) return { throttle: brakeInput, brake: throttleInput, handbrake };
  return { throttle: throttleInput, brake: brakeInput, handbrake };
}

function updateEngine(car, pedals, h) {
  const gear = car.gear;
  const clutchOpen = gear === 0 || pedals.handbrake;
  let target;
  let response = RPM_RESPONSE;
  if (clutchOpen) {
    target = IDLE_RPM + pedals.throttle * (REDLINE - IDLE_RPM) * 0.9;
    response = FREE_REV_RESPONSE;
  } else {
    const wheelRpm = engineRpmForGear(car.speed, gear);
    // The clutch slips off the line (first and reverse) and opens below idle in any gear.
    const slipRpm = gear === 1 || gear === -1 ? IDLE_RPM + pedals.throttle * (LAUNCH_RPM - IDLE_RPM) : IDLE_RPM;
    target = Math.max(wheelRpm, slipRpm) + car.spinRpm;
  }
  car.rpm += (target - car.rpm) * (1 - Math.exp(-response * h));
  car.rpm = clamp(car.rpm, IDLE_RPM * 0.8, MAX_RPM);
  if (car.rpm >= REDLINE) car.limiterCut = true;
  else if (car.rpm < REDLINE - LIMITER_HYSTERESIS) car.limiterCut = false;
}

/** Longitudinal force the drivetrain asks of the driven (rear) axle, before tyre limits. */
function driveForce(car, pedals, mods) {
  const gear = car.gear;
  if (gear === 0 || pedals.handbrake) {
    car.engineLoad = 0;
    return 0;
  }
  // Progressive pedal map: the first part of the travel opens the throttle quickest, as in a road car.
  const throttle = car.limiterCut ? 0 : 1 - (1 - pedals.throttle) * (1 - pedals.throttle);
  const engaged = engineRpmForGear(car.speed, gear) >= IDLE_RPM;
  const brakeTorque = engaged ? engineBrakeTorque(car.rpm) : 0;
  let torque = throttle * torqueAt(car.rpm) * mods.powerScale - (1 - throttle) * brakeTorque;
  car.engineLoad = clamp(torque / TORQUE_CURVE[6][1], -1, 1);
  torque *= shiftTorqueFactor(car);

  const ratio = gearRatio(gear) * FINAL_DRIVE * DRIVETRAIN_EFFICIENCY;
  let force = (torque * ratio) / WHEEL_RADIUS;

  if (gear === -1) {
    force = Math.min(force, MASS * REVERSE_MAX_ACCEL);
    if (car.speed < -REVERSE_MAX_SPEED) force = Math.min(force, 0);
    return -force;
  }
  const limit = TOP_SPEED_GOVERNOR * mods.maxSpeedScale;
  if (force > 0 && car.speed > limit) force *= clamp(1 - (car.speed - limit) / 2, 0, 1);
  return force;
}

function springTo(body, velocity, key, target, h) {
  const accel = BODY_FREQUENCY * BODY_FREQUENCY * (target - body[key]) - 2 * BODY_DAMPING * BODY_FREQUENCY * velocity[key];
  velocity[key] += accel * h;
  body[key] += velocity[key] * h;
}

const scratchLoads = [0, 0, 0, 0];

function substep(car, pedals, mods, grip, env, h) {
  const u = car.speed;
  const v = car.lateralSpeed;
  const r = car.yawRate;

  // ---- Steering ----
  // Damage pull is an offset on the steering input, so it scales with the speed-sensitive lock.
  let steerTarget = (pedals.steer + mods.steerPull) * (MAX_STEER / (1 + Math.abs(u) / STEER_SPEED_REFERENCE));
  if (car.assists.stability && u > ASSIST_MIN_SPEED) {
    // Direction the front axle is actually travelling, relative to the car's nose.
    const frontDirection = Math.atan2(v + CG_TO_FRONT * r, u);
    const limited = clamp(steerTarget, frontDirection - ASSIST_SLIP_WINDOW, frontDirection + ASSIST_SLIP_WINDOW);
    steerTarget += (limited - steerTarget) * ASSIST_STRENGTH * smoothstep(ASSIST_MIN_SPEED, ASSIST_MIN_SPEED + 6, u);
  }
  steerTarget = clamp(steerTarget, -MAX_STEER, MAX_STEER);
  car.steerAngle += (steerTarget - car.steerAngle) * (1 - Math.exp(-STEER_RESPONSE * h));

  // ---- Powertrain ----
  car.throttleMemory += clamp(pedals.throttle - car.throttleMemory, -THROTTLE_MEMORY_FALL * h, THROTTLE_MEMORY_RISE * h);
  updateGearbox(car, pedals, h);
  updateEngine(car, pedals, h);
  let drive = driveForce(car, pedals, mods);

  let escWheel = -1;
  let escStrength = 0;
  if (car.assists.stability && u > 5 && !pedals.handbrake) {
    const rearSlip = Math.atan((v - CG_TO_REAR * r) / u);
    // Only a rear sliding out of the direction the car is rotating is an oversteer to catch.
    if (rearSlip * r < 0) {
      escStrength = clamp(((Math.abs(rearSlip) / TYRE_PEAK_SLIP - ESC_THRESHOLD) * ESC_GAIN), 0, 1);
      if (escStrength > 0) {
        escWheel = r > 0 ? 0 : 1;
        if (drive > 0) drive *= 1 - ESC_TORQUE_CUT * escStrength;
      }
    }
  }
  car.stabilityActive = escStrength > 0;

  // ---- Wheel loads: static + aero + load transfer from the (filtered) accelerations ----
  const downforce = DOWNFORCE_COEFFICIENT * u * u;
  const longTransfer = (MASS * car.accelX * CG_HEIGHT) / WHEELBASE;
  // On a slope or steep bank only the component of gravity into the ground presses the tyres down.
  const normalGravity = env ? Math.cos(finiteOr(env.slope, 0)) * Math.cos(finiteOr(env.bank, 0)) : 1;
  const frontAxle = STATIC_FRONT_AXLE * normalGravity + downforce * DOWNFORCE_FRONT_SHARE - longTransfer;
  const rearAxle = STATIC_REAR_AXLE * normalGravity + downforce * (1 - DOWNFORCE_FRONT_SHARE) + longTransfer;
  // Rightward acceleration (a right turn) loads the left-hand, outside wheels.
  const latTransfer = (MASS * car.accelY * CG_HEIGHT) / TRACK;
  const frontLat = latTransfer * FRONT_ROLL_SHARE;
  const rearLat = latTransfer - frontLat;
  scratchLoads[0] = Math.max(0, frontAxle / 2 + frontLat);
  scratchLoads[1] = Math.max(0, frontAxle / 2 - frontLat);
  scratchLoads[2] = Math.max(0, rearAxle / 2 + rearLat);
  scratchLoads[3] = Math.max(0, rearAxle / 2 - rearLat);

  // Off-road surfaces keep a fraction of the tarmac friction.
  const surfaceMu = TYRE_MU * (0.25 + 0.75 * grip);
  const brakeForce = pedals.brake * MAX_BRAKE_FORCE * mods.brakeScale;

  let forceX = 0;
  let forceY = 0;
  let moment = 0;
  let maxSpin = 0;
  for (let i = 0; i < 4; i++) {
    const wheel = WHEELS[i];
    const load = scratchLoads[i];
    car.wheelLoad[i] = load;
    const vxBody = u - r * wheel.y;
    const vyBody = v + r * wheel.x;
    const delta = wheel.front ? car.steerAngle : 0;
    const cosD = Math.cos(delta);
    const sinD = Math.sin(delta);
    const vxWheel = vxBody * cosD + vyBody * sinD;
    const vyWheel = -vxBody * sinD + vyBody * cosD;
    const mu =
      surfaceMu *
      mods.gripScale[i] *
      (wheel.front ? 1 : REAR_GRIP) *
      Math.max(0.5, 1 - LOAD_SENSITIVITY * (load / NOMINAL_WHEEL_LOAD - 1));
    const capacity = mu * load;

    let fx;
    let fy;
    let slip;
    if (!wheel.front && pedals.handbrake) {
      // Locked wheel: sliding friction straight against the contact patch's motion.
      const patchSpeed = Math.hypot(vxWheel, vyWheel);
      const scale = (capacity * SLIDING_FRICTION) / Math.max(patchSpeed, BRAKE_SMOOTH_SPEED);
      fx = -vxWheel * scale;
      fy = -vyWheel * scale;
      slip = clamp(patchSpeed / 3, 0, 1);
    } else {
      const slipAngle = Math.atan(vyWheel / Math.max(Math.abs(vxWheel), LOW_SPEED_SLIP_REFERENCE));
      const lateralPure = -capacity * Math.sin(TYRE_C * Math.atan(TYRE_B * slipAngle));
      const lateralSlip = clamp((Math.abs(slipAngle) - TYRE_PEAK_SLIP * 0.6) / (TYRE_PEAK_SLIP * 1.4), 0, 1);

      const brakeShare = (wheel.front ? BRAKE_FRONT_BIAS : 1 - BRAKE_FRONT_BIAS) / 2;
      const wheelBrake = brakeForce * brakeShare + (i === escWheel ? escStrength * ESC_BRAKE * capacity : 0);
      const braking = wheelBrake * clamp(vxWheel / BRAKE_SMOOTH_SPEED, -1, 1);
      let driving = wheel.front ? 0 : drive / 2;
      if (car.assists.traction && driving * Math.sign(u || driving) > 0) {
        // Traction control keeps the grip the corner needs, so power cannot snap the rear away.
        const spare = Math.sqrt(Math.max(0, capacity * capacity - lateralPure * lateralPure));
        const allowed = Math.max(spare, capacity * 0.25);
        driving = clamp(driving, -allowed, allowed);
      }
      const demand = driving - braking;

      let longSlip = 0;
      let lateralScale = 1;
      if (Math.abs(demand) <= capacity) {
        fx = demand;
      } else if (Math.abs(braking) > Math.abs(driving)) {
        // ABS: the wheel is held just short of locking and keeps most of its steering grip.
        fx = Math.sign(demand) * capacity * ABS_EFFICIENCY;
        longSlip = 0.35;
      } else {
        // Wheelspin: a spinning tyre drives at sliding friction and loses much of its side grip.
        fx = Math.sign(demand) * capacity * SLIDING_FRICTION;
        const excess = Math.abs(demand) / capacity - 1;
        longSlip = clamp(0.4 + excess, 0, 1);
        lateralScale = SPINNING_LATERAL;
        maxSpin = Math.max(maxSpin, excess);
      }
      const lateralLimit = Math.sqrt(Math.max(0, capacity * capacity - fx * fx)) * lateralScale;
      fy = clamp(lateralPure, -lateralLimit, lateralLimit);
      slip = Math.max(lateralSlip, longSlip);
    }
    car.wheelSlip[i] = slip * smoothstep(0.5, 3, Math.hypot(vxWheel, vyWheel));

    const fxBody = fx * cosD - fy * sinD;
    const fyBody = fx * sinD + fy * cosD;
    forceX += fxBody;
    forceY += fyBody;
    moment += wheel.x * fyBody - wheel.y * fxBody;
  }
  car.spinRpm = car.gear !== 0 ? clamp(maxSpin, 0, 1) * 2500 : 0;

  // ---- Resistances and gravity ----
  const offRoad = 1 - grip;
  forceX -= DRAG_COEFFICIENT * u * Math.abs(u);
  const rollingCoefficient = ROLLING_RESISTANCE + offRoad * SURFACE_RESISTANCE;
  forceX -= rollingCoefficient * MASS * GRAVITY * clamp(u / BRAKE_SMOOTH_SPEED, -1, 1);
  forceX -= offRoad * SURFACE_RESISTANCE_PER_SPEED * MASS * u;
  forceY -= offRoad * SURFACE_RESISTANCE_PER_SPEED * MASS * v;
  if (env) {
    // Static friction holds a car that is barely moving; gravity only acts once it rolls.
    const rolling = smoothstep(0.3, 2, Math.hypot(u, v));
    forceX -= MASS * GRAVITY * Math.sin(finiteOr(env.slope, 0)) * rolling;
    forceY += MASS * GRAVITY * Math.sin(finiteOr(env.bank, 0)) * rolling;
  }

  // ---- Integrate (body frame rotates with the car: u' = Fx/m + v r, v' = Fy/m - u r) ----
  const accelX = forceX / MASS;
  const accelY = forceY / MASS;
  let newU = u + (accelX + v * r) * h;
  let newV = v + (accelY - u * r) * h;
  let newR = clamp(r + (moment / YAW_INERTIA) * h, -MAX_YAW_RATE, MAX_YAW_RATE);

  // Brakes hold a stopped car still instead of rocking it about zero.
  const serviceBraking = pedals.brake > 0 && pedals.throttle === 0;
  if (serviceBraking && Math.abs(newU) < STOP_SPEED) {
    // A car braked to a stop waits for the pedal to be released before it may reverse.
    if (car.gear !== -1) car.reverseLock = true;
    newU = 0;
  }
  if ((serviceBraking || pedals.handbrake || pedals.throttle === 0) && Math.abs(newU) < STOP_SPEED) {
    if (Math.abs(newV) < 0.05) newV = 0;
    if (Math.abs(newR) < 0.02) newR = 0;
    if (pedals.throttle === 0 && !serviceBraking && Math.abs(newU) < 0.02) newU = 0;
  }

  car.speed = newU;
  car.lateralSpeed = newV;
  car.yawRate = newR;
  car.heading -= newR * h;
  const sinH = Math.sin(car.heading);
  const cosH = Math.cos(car.heading);
  car.vx = newU * sinH - newV * cosH;
  car.vz = newU * cosH + newV * sinH;
  car.x += car.vx * h;
  car.z += car.vz * h;

  // Suspension takes a moment to transfer load: filtering also breaks the force/load feedback loop.
  const filter = 1 - Math.exp(-ACCEL_FILTER * h);
  car.accelX += (accelX - car.accelX) * filter;
  car.accelY += (accelY - car.accelY) * filter;

  // ---- Body motion for the visuals ----
  const body = car.body;
  const velocity = car.bodyVelocity;
  springTo(body, velocity, 'pitch', (car.accelX / GRAVITY) * PITCH_PER_G, h);
  springTo(body, velocity, 'roll', (-car.accelY / GRAVITY) * ROLL_PER_G, h);
  springTo(body, velocity, 'heave', -downforce / HEAVE_STIFFNESS, h);
  for (let i = 0; i < 4; i++) car.wheelCompression[i] = (scratchLoads[i] - STATIC_LOADS[i]) / WHEEL_RATE;
}

/**
 * Advances the car by `dt` seconds. `input` = { throttle 0..1, brake 0..1, steer -1..1, handbrake }.
 * `surfaceGrip` is 1 on tarmac and lower off road. Optional `env` = { slope, bank } in radians:
 * slope > 0 climbs along the heading, bank > 0 has the right side lower.
 */
export function stepVehicle(car, input, dt, surfaceGrip = 1, env = null) {
  if (!(dt > 0)) return car;
  const total = Math.min(dt, MAX_FRAME_DT);
  const steps = Math.ceil(total / MAX_SUBSTEP - 1e-9);
  const h = total / steps;
  const grip = clamp(finiteOr(surfaceGrip, 1), 0, 1);
  const mods = readModifiers(car);
  const pedals = selectDirection(car, input || {});
  pedals.steer = clamp(finiteOr(input?.steer, 0), -1, 1);
  car.throttle = pedals.throttle;
  car.brake = pedals.brake;
  car.handbrake = pedals.handbrake;

  for (let i = 0; i < steps; i++) substep(car, pedals, mods, grip, env, h);

  car.longG = car.accelX / GRAVITY;
  car.latG = car.accelY / GRAVITY;
  return car;
}

/**
 * Collision response against a barrier whose outward normal (pointing back toward the car) is
 * (normalX, normalZ). Optional contactX/contactZ: world-space offset of the contact point from the
 * car's centre, so corner hits also spin the car. Returns the closing speed along the normal (m/s),
 * 0 when the car is already moving away.
 */
export function applyImpulse(car, { normalX, normalZ, restitution = 0.2, friction = 0.3, contactX = 0, contactZ = 0 }) {
  const length = Math.hypot(normalX, normalZ);
  if (!(length > 1e-9)) return 0;
  const sinH = Math.sin(car.heading);
  const cosH = Math.cos(car.heading);
  // Into the body frame: x along (sin h, cos h), y along (-cos h, sin h).
  const nx = (normalX * sinH + normalZ * cosH) / length;
  const ny = (-normalX * cosH + normalZ * sinH) / length;
  const cx = finiteOr(contactX, 0) * sinH + finiteOr(contactZ, 0) * cosH;
  const cy = -finiteOr(contactX, 0) * cosH + finiteOr(contactZ, 0) * sinH;

  const pointVx = car.speed - car.yawRate * cy;
  const pointVy = car.lateralSpeed + car.yawRate * cx;
  const closing = pointVx * nx + pointVy * ny;
  if (closing >= 0) return 0;

  const e = clamp(finiteOr(restitution, 0.2), 0, 1);
  const mu = Math.max(0, finiteOr(friction, 0.3));
  const armN = cx * ny - cy * nx;
  const normalImpulse = (-(1 + e) * closing) / (1 / MASS + (armN * armN) / YAW_INERTIA);
  const tx = -ny;
  const ty = nx;
  const armT = cx * ty - cy * tx;
  const sliding = pointVx * tx + pointVy * ty;
  const tangentImpulse = clamp(
    -sliding / (1 / MASS + (armT * armT) / YAW_INERTIA),
    -mu * normalImpulse,
    mu * normalImpulse,
  );

  const px = normalImpulse * nx + tangentImpulse * tx;
  const py = normalImpulse * ny + tangentImpulse * ty;
  car.speed += px / MASS;
  car.lateralSpeed += py / MASS;
  car.yawRate = clamp(car.yawRate + (cx * py - cy * px) / YAW_INERTIA, -MAX_YAW_RATE, MAX_YAW_RATE);
  car.vx = car.speed * sinH - car.lateralSpeed * cosH;
  car.vz = car.speed * cosH + car.lateralSpeed * sinH;
  car.impactCount++;
  car.impactSpeed = -closing;
  return -closing;
}

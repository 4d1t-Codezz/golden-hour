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
const FRONT_ROLL_SHARE = 0.55;
// Share of the load transfer that goes straight through the suspension links (roll centres,
// anti-dive/anti-squat geometry). The rest is elastic: it follows the body as it rolls and pitches
// on its springs, so a quick steering input loads the outside tyres over a fraction of a second.
const GEOMETRIC_LATERAL_SHARE = 0.3;
const GEOMETRIC_LONGITUDINAL_SHARE = 0.35;

const STATIC_FRONT_AXLE = (MASS * GRAVITY * CG_TO_REAR) / WHEELBASE;
const STATIC_REAR_AXLE = (MASS * GRAVITY * CG_TO_FRONT) / WHEELBASE;
const NOMINAL_WHEEL_LOAD = (MASS * GRAVITY) / 4;

// Aerodynamics: 0.5 * rho * Cd * A with CdA ~0.95 m^2, and a big rear wing's downforce
// (~0.55 of the car's weight at 300 km/h).
const DRAG_COEFFICIENT = 0.5 * 1.225 * 0.95;
const DOWNFORCE_COEFFICIENT = 1.1;
// Rear-biased aero balance (the static weight is 39 % front) keeps the car stable at speed.
const DOWNFORCE_FRONT_SHARE = 0.33;
const ROLLING_RESISTANCE = 0.013;
// Off-road surfaces (grip < 1) add bog-down resistance on top of their lower friction.
const SURFACE_RESISTANCE = 0.25;
const SURFACE_RESISTANCE_PER_SPEED = 0.04;

// Tyres: Pacejka-style lateral curve sin(C * atan(B * slip)). The wider rear tyres are stiffer and
// grip a little more, which gives the car a small understeer gradient and a well-damped yaw
// response; past the peak (~6 deg front, ~5 deg rear) grip falls away gently (~6-11 % at 15 deg),
// so the limit is progressive rather than a cliff. Grip per unit load falls as the load rises.
const TYRES = {
  front: { B: 15, C: 1.55, mu: 1.26 },
  rear: { B: 26, C: 1.35, mu: 1.42 },
};
const peakSlip = ({ B, C }) => Math.tan(Math.PI / (2 * C)) / B;
const FRONT_PEAK_SLIP = peakSlip(TYRES.front);
const REAR_PEAK_SLIP = peakSlip(TYRES.rear);
const LOAD_SENSITIVITY = 0.12;
const SLIDING_FRICTION = 0.85;
const SPINNING_LATERAL = 0.55;
const TRACTION_CONTROL_MARGIN = 0.9;
// Below this contact-patch speed slip angles would blow up; the tyre behaves like a damper instead.
const LOW_SPEED_SLIP_REFERENCE = 2.5;
// The carcass needs to roll this far before a change of slip angle builds its full force. Faded
// out at walking pace, where the lag would turn the tyre's damping into a lateral buzz.
const RELAXATION_LENGTH = 0.3;
const RELAXATION_FADE_LOW = 4;
const RELAXATION_FADE_HIGH = 9;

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
const LAUNCH_RPM = 3900;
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
const REVERSE_MAX_SPEED = 6.5;
// Braking to a stop never drops straight into reverse; keeping the pedal down this long afterwards
// does, so backing out of a wall needs no release-and-press.
const REVERSE_HOLD_DELAY = 1;
const REVERSE_MAX_ACCEL = 3.5;

// Gearbox behaviour: a dual-clutch in its sport mapping. Even gentle driving keeps the flat-six
// above ~2300 rpm, where it sounds like what it is; lugging at 1500-2700 through corners made
// the engine note drone and sound unrelated to the driving.
const UPSHIFT_RPM_LIGHT = 3600;
const UPSHIFT_RPM_FULL = REDLINE - 250;
const DOWNSHIFT_RPM_LIGHT = 2300;
const DOWNSHIFT_RPM_FULL = 3800;
// Braking downshifts early, one gear at a time with a rev-matching blip, so the engine is in its
// power band on corner exit and the extra engine braking helps rotate the car on turn-in.
const DOWNSHIFT_RPM_BRAKING = 5000;
const BRAKING_DOWNSHIFT_CEILING = 7600;
// First is kept for the slowest hairpins (braking or kicking down into it): a 55 km/h bend sits in
// the torque of second instead of screaming at 7000 rpm in first, where every throttle tap is a
// jolt and the exit needs another shift a second later.
const FIRST_GEAR_CEILING = 6000;
const BRAKING_SHIFT_COOLDOWN = 0.18;
const KICKDOWN_BELOW_RPM = 5000;
const KICKDOWN_TARGET_RPM = 7300;
const UPSHIFT_TIME_LIGHT = 0.15;
const UPSHIFT_TIME_FULL = 0.085;
const DOWNSHIFT_TIME = 0.12;
const UPSHIFT_TORQUE_FLOOR = 0.1;
const DOWNSHIFT_TORQUE_FLOOR = 0.3;
const SHIFT_COOLDOWN = 0.35;
// Engine speed response while the clutch is open for a downshift: a fast throttle blip.
const BLIP_RESPONSE = 45;
const THROTTLE_MEMORY_RISE = 3;
const THROTTLE_MEMORY_FALL = 0.6;
// Corner hold: above this lateral acceleration the gearbox only upshifts at the limiter, so
// feathering the throttle through a hairpin never short-shifts the car out of its power band
// (and then has to kick down again on the exit).
const CORNER_HOLD_ACCEL = 0.45 * 9.81;

// Brakes: more force than the tyres can take, so the ABS (axle grip limit) decides.
const MAX_BRAKE_FORCE = MASS * GRAVITY * 1.6;
const BRAKE_FRONT_BIAS = 0.62;
const ABS_EFFICIENCY = 0.88;
// Brake and handbrake force fade in over this contact speed so a stop never chatters.
const BRAKE_SMOOTH_SPEED = 0.4;
const STOP_SPEED = 0.15;

// Steering: road-wheel lock shrinks with speed so a full keyboard input stays usable at 250 km/h.
const MAX_STEER = 0.59;
const STEER_SPEED_REFERENCE = 15;
const STEER_RESPONSE = 24;
// The assist keeps the front tyres near peak slip and lets go below walking pace.
const ASSIST_MIN_SPEED = 6;
const ASSIST_STRENGTH = 0.94;
const ASSIST_SLIP_WINDOW = FRONT_PEAK_SLIP * 0.98;
// Stability control: once the rear axle slides past this fraction of peak slip it cuts torque and
// brakes the outside front wheel, which yaws the car back toward its path. The threshold leaves
// room for a lift-off or trail-braking slide before it steps in.
const ESC_THRESHOLD = 1.6;
const ESC_GAIN = 1.2;
// Sideslip growth (rad/s) the driver is allowed before stability control steps in, and the range
// over which it reaches full strength.
const ESC_SIDESLIP_RATE = 0.12;
const ESC_SIDESLIP_RANGE = 0.25;
const ESC_TORQUE_CUT = 0.85;
const ESC_BRAKE = 0.7;

// Sprung mass: the body rolls ~2.3 deg per g of cornering and pitches ~1.1 deg per g of braking or
// acceleration, on firm, well-damped springs (a stiff track car, not a limousine).
const PITCH_PER_G = 0.019;
const ROLL_PER_G = 0.04;
const ROLL_FREQUENCY = 2 * Math.PI * 1.9;
const ROLL_DAMPING = 0.7;
const PITCH_FREQUENCY = 2 * Math.PI * 1.8;
const PITCH_DAMPING = 0.6;
const HEAVE_FREQUENCY = 2 * Math.PI * 2;
const HEAVE_DAMPING = 0.5;
const HEAVE_STIFFNESS = 180000;
const WHEEL_RATE = 120000;
// An upshift under power nods the body: the torque cut unloads the rear, which rises, and the
// clutch re-engaging squats it again. The cut is too short for the body to follow the
// acceleration alone, so both ends of the nod are given as velocity kicks.
const UPSHIFT_UNLOAD_KICK = 0.24;
const UPSHIFT_PITCH_KICK = 0.6;
const UPSHIFT_HEAVE_KICK = 0.16;
// Fast enough to follow the tyres, slow enough to break the force -> load -> force loop.
const ACCEL_FILTER = 40;

// Vertical dynamics from the road profile: over a crest the road drops away under the car and the
// tyres lose load; in a compression they gain it. Measured from the ground height under the car.
const GROUND_ACCEL_FILTER = 10;
const MAX_GROUND_ACCEL = 0.8 * GRAVITY;
const GROUND_HEAVE_SHARE = 0.6;
// A jump in ground height bigger than this between frames is a teleport, not a road profile.
const GROUND_JUMP = 1.5;

// Impacts: a barrier gives over a few hundredths of a second while the tyres resist the spin, so
// an off-centre hit turns the car less than a rigid point impulse would. Effective yaw inertia
// during the hit, and the largest yaw-rate change one contact may cause.
const IMPACT_YAW_INERTIA = YAW_INERTIA * 2.5;
const MAX_IMPACT_YAW_KICK = 1.6;
// Below this closing speed a contact is the car resting or sliding against a wall, not a hit.
const RESTING_CONTACT_SPEED = 0.5;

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
    reverseHold: 0,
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
    // Engine revs being raised to match a lower gear (0/1), for the sound.
    blip: 0,
    // Tyre load relative to static from the road profile: < 1 over a crest, > 1 in a compression.
    verticalLoad: 1,
    // Internal state below: gearbox timing, filters and spring velocities.
    shiftTimer: 0,
    shiftDuration: 0,
    shiftTarget: 0,
    shiftEngaged: false,
    shiftCooldown: 0,
    throttleMemory: 0,
    limiterCut: false,
    boostCharge: 1,
    boostActive: false,
    spinRpm: 0,
    accelX: 0,
    accelY: 0,
    bodyVelocity: { pitch: 0, roll: 0, heave: 0 },
    // Lateral slip angle each tyre has built up (relaxation length lag).
    tyreSlip: [0, 0, 0, 0],
    ground: null,
  };
  return car;
}

/** Puts the car at rest at a new pose, keeping its modifiers (damage) and counters. */
export const RECOVERY_SPEED = 20 * .44704;
export function resetVehicle(car, x, z, heading, speed = 0) {
  const fresh = createVehicle(x, z, heading);
  for (const key of ['modifiers', 'assists', 'shiftEvent', 'impactCount']) fresh[key] = car[key];
  // Recovery keeps a rolling start while teleports and a new run remain stationary.
  fresh.speed = speed;
  fresh.vx = Math.sin(heading)*speed;
  fresh.vz = Math.cos(heading)*speed;
  fresh.gear = speed > 0 ? 1 : 0;
  fresh.boostCharge = car.boostCharge ?? 1;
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
      car.shiftCooldown = car.shiftBraking ? BRAKING_SHIFT_COOLDOWN : SHIFT_COOLDOWN;
      car.shiftBraking = false;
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
    const targetCeiling = (gear) => (gear === 1 ? FIRST_GEAR_CEILING : KICKDOWN_TARGET_RPM);
    while (target > 1 && engineRpmForGear(speed, target - 1) <= targetCeiling(target - 1)) target--;
    if (target < car.gear) {
      beginShift(car, target);
      return;
    }
  }
  if (car.shiftCooldown > 0) return;

  const up = upshiftRpm(memory);
  // Coasting, braking and cornering hold the gear unless the revs are near the limiter.
  const wantsPower = pedals.throttle > 0.05 && pedals.brake < 0.1 && Math.abs(car.accelY) < CORNER_HOLD_ACCEL;
  if (car.gear < TOP_GEAR && speed > 0 && (wheelRpm >= REDLINE - 150 || (wantsPower && wheelRpm >= up))) {
    beginShift(car, car.gear + 1, pedals.throttle);
    return;
  }
  if (car.gear > 1) {
    const lowerRpm = engineRpmForGear(speed, car.gear - 1);
    const braking = pedals.brake > 0.1;
    const brakingCeiling = car.gear === 2 ? FIRST_GEAR_CEILING : BRAKING_DOWNSHIFT_CEILING;
    const ceiling = braking ? brakingCeiling : Math.min(up - 700, REDLINE - 700);
    if (wheelRpm < downshiftRpm(memory, pedals.brake) && lowerRpm < ceiling) {
      beginShift(car, car.gear - 1);
      if (braking) car.shiftBraking = true;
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
function selectDirection(car, input, dt) {
  const throttleInput = clamp(finiteOr(input.throttle, 0), 0, 1);
  const brakeInput = clamp(finiteOr(input.brake, 0), 0, 1);
  const handbrake = Boolean(input.handbrake);

  const stopped = Math.abs(car.speed) < 0.01;
  car.reverseHold = stopped && car.reverseLock && brakeInput > 0 ? (car.reverseHold || 0) + dt : 0;
  if (brakeInput === 0 || car.reverseHold >= REVERSE_HOLD_DELAY) car.reverseLock = false;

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
  // Downshift: the gearbox blips the throttle so the revs meet the lower gear before it engages.
  car.blip = car.shifting && !car.shiftUp && !car.shiftEngaged ? 1 : 0;
  if (car.blip) {
    target = Math.max(target, Math.min(engineRpmForGear(car.speed, car.shiftTarget), REDLINE - 100));
    response = BLIP_RESPONSE;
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

/** Semi-implicit step of a damped spring pulling body[key] toward target, plus an external acceleration. */
function springTo(body, velocity, key, target, frequency, damping, h, extraAccel = 0) {
  const accel = frequency * frequency * (target - body[key]) - 2 * damping * frequency * velocity[key] + extraAccel;
  velocity[key] += accel * h;
  body[key] += velocity[key] * h;
}

/** Lateral tyre force fraction for a slip angle: Pacejka's sin(C atan(B slip)). */
function lateralCurve(tyre, slipAngle) {
  return Math.sin(tyre.C * Math.atan(tyre.B * slipAngle));
}

const scratchLoads = [0, 0, 0, 0];

/**
 * Wheel loads: static weight (less on slopes, scaled by the road profile), aero downforce, and the
 * load transfer of the sprung mass. The geometric part follows the (filtered) accelerations at
 * once; the elastic part comes from the body's actual roll and pitch on its springs.
 */
function computeWheelLoads(car, downforce, normalGravity) {
  const body = car.body;
  const elasticAccelX = (body.pitch / PITCH_PER_G) * GRAVITY;
  const elasticAccelY = (-body.roll / ROLL_PER_G) * GRAVITY;
  const effectiveAccelX = GEOMETRIC_LONGITUDINAL_SHARE * car.accelX + (1 - GEOMETRIC_LONGITUDINAL_SHARE) * elasticAccelX;
  const effectiveAccelY = GEOMETRIC_LATERAL_SHARE * car.accelY + (1 - GEOMETRIC_LATERAL_SHARE) * elasticAccelY;
  const longTransfer = (MASS * effectiveAccelX * CG_HEIGHT) / WHEELBASE;
  const frontAxle = STATIC_FRONT_AXLE * normalGravity + downforce * DOWNFORCE_FRONT_SHARE - longTransfer;
  const rearAxle = STATIC_REAR_AXLE * normalGravity + downforce * (1 - DOWNFORCE_FRONT_SHARE) + longTransfer;
  // Rightward acceleration (a right turn) loads the left-hand, outside wheels.
  const latTransfer = (MASS * effectiveAccelY * CG_HEIGHT) / TRACK;
  const frontLat = latTransfer * FRONT_ROLL_SHARE;
  const rearLat = latTransfer - frontLat;
  scratchLoads[0] = Math.max(0, frontAxle / 2 + frontLat);
  scratchLoads[1] = Math.max(0, frontAxle / 2 - frontLat);
  scratchLoads[2] = Math.max(0, rearAxle / 2 + rearLat);
  scratchLoads[3] = Math.max(0, rearAxle / 2 - rearLat);
  return scratchLoads;
}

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
  // Hard braking is as much a sign of hurried driving as full throttle: the memory holds while the
  // brake is on, so the exit of a corner still gets the sporty shift points.
  const memoryFall = pedals.brake > 0.1 ? 0 : THROTTLE_MEMORY_FALL;
  car.throttleMemory += clamp(pedals.throttle - car.throttleMemory, -memoryFall * h, THROTTLE_MEMORY_RISE * h);
  updateGearbox(car, pedals, h);
  updateEngine(car, pedals, h);
  let drive = driveForce(car, pedals, mods);
  if (car.boostActive && !car.limiterCut && car.gear > 0) {
    drive += 3200 * mods.powerScale * (1 - smoothstep(63, 88, u));
  }

  let escWheel = -1;
  let escStrength = 0;
  if (car.assists.stability && u > 5 && !pedals.handbrake) {
    const rearSlip = Math.atan((v - CG_TO_REAR * r) / u);
    // Only a rear sliding out of the direction the car is rotating is an oversteer to catch:
    // either the rear is already well past its peak, or the body is yawing faster than its path
    // turns (the sideslip is growing, the first sign of a snap).
    if (rearSlip * r < 0) {
      const slide = (Math.abs(rearSlip) / REAR_PEAK_SLIP - ESC_THRESHOLD) * ESC_GAIN;
      const sideslipGrowth = -Math.sign(r) * (car.accelY / u - r);
      const rotation = (sideslipGrowth - ESC_SIDESLIP_RATE) / ESC_SIDESLIP_RANGE;
      escStrength = clamp(Math.max(slide, rotation), 0, 1);
      if (escStrength > 0) {
        escWheel = r > 0 ? 0 : 1;
        if (drive > 0) drive *= 1 - ESC_TORQUE_CUT * escStrength;
      }
    }
  }
  car.stabilityActive = escStrength > 0;

  // ---- Wheel loads ----
  const downforce = DOWNFORCE_COEFFICIENT * u * u;
  // On a slope or steep bank only the component of gravity into the ground presses the tyres down.
  const normalGravity =
    (env ? Math.cos(finiteOr(env.slope, 0)) * Math.cos(finiteOr(env.bank, 0)) : 1) * car.verticalLoad;
  const loads = computeWheelLoads(car, downforce, normalGravity);

  // Off-road surfaces keep a fraction of the tarmac friction.
  const tarmacGrip = clamp(finiteOr(env?.tarmacGrip, 1), 1, 1.15);
  const surfaceScale = (0.25 + 0.75 * grip) * (1 + (tarmacGrip - 1) * grip ** 3);
  const brakeForce = pedals.brake * MAX_BRAKE_FORCE * mods.brakeScale;
  const relaxationFade = smoothstep(RELAXATION_FADE_LOW, RELAXATION_FADE_HIGH, Math.abs(u));

  let forceX = 0;
  let forceY = 0;
  let moment = 0;
  let maxSpin = 0;
  for (let i = 0; i < 4; i++) {
    const wheel = WHEELS[i];
    const tyre = wheel.front ? TYRES.front : TYRES.rear;
    const peak = wheel.front ? FRONT_PEAK_SLIP : REAR_PEAK_SLIP;
    const load = loads[i];
    car.wheelLoad[i] = load;
    const vxBody = u - r * wheel.y;
    const vyBody = v + r * wheel.x;
    const delta = wheel.front ? car.steerAngle : 0;
    const cosD = Math.cos(delta);
    const sinD = Math.sin(delta);
    const vxWheel = vxBody * cosD + vyBody * sinD;
    const vyWheel = -vxBody * sinD + vyBody * cosD;
    const mu =
      tyre.mu * surfaceScale * mods.gripScale[i] * Math.max(0.5, 1 - LOAD_SENSITIVITY * (load / NOMINAL_WHEEL_LOAD - 1));
    const capacity = mu * load;

    // Slip angle the tyre would settle at, and the one its carcass has built up so far.
    const steadySlip = Math.atan(vyWheel / Math.max(Math.abs(vxWheel), LOW_SPEED_SLIP_REFERENCE));
    let slipAngle = steadySlip;
    if (relaxationFade > 0) {
      const rate = Math.abs(vxWheel) / (RELAXATION_LENGTH * relaxationFade);
      slipAngle = car.tyreSlip[i] + (steadySlip - car.tyreSlip[i]) * (1 - Math.exp(-rate * h));
    }
    car.tyreSlip[i] = slipAngle;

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
      const lateralPure = -capacity * lateralCurve(tyre, slipAngle);
      const lateralSlip = clamp((Math.abs(slipAngle) - peak * 0.6) / (peak * 1.4), 0, 1);

      const brakeShare = (wheel.front ? BRAKE_FRONT_BIAS : 1 - BRAKE_FRONT_BIAS) / 2;
      const wheelBrake = brakeForce * brakeShare + (i === escWheel ? escStrength * ESC_BRAKE * capacity : 0);
      const braking = wheelBrake * clamp(vxWheel / BRAKE_SMOOTH_SPEED, -1, 1);
      let driving = wheel.front ? 0 : drive / 2;
      if (car.assists.traction && driving * Math.sign(u || driving) > 0) {
        // Traction control keeps the grip the corner needs, so power cannot snap the rear away.
        // It works on measured wheel slip, so it keeps a margin below the very peak.
        const spare = Math.sqrt(Math.max(0, capacity * capacity - lateralPure * lateralPure)) * TRACTION_CONTROL_MARGIN;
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
      // Friction circle: whatever the tyre spends on driving or braking it cannot use to corner.
      const lateralLimit = Math.sqrt(Math.max(0, capacity * capacity - fx * fx)) * lateralScale;
      // A track compound carries more cornering force on pavement. Keep
      // braking distances, the combined-slip budget and loose surfaces intact.
      const lateralGain = 1 + (wheel.front ? 0.075 : 0.145) * smoothstep(0.72, 1, grip);
      fy = lateralGain * clamp(lateralPure, -lateralLimit, lateralLimit);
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

  // Tyre forces reach the chassis through the links in a few milliseconds; filtering also breaks
  // the force -> load -> force loop of the geometric load transfer.
  const filter = 1 - Math.exp(-ACCEL_FILTER * h);
  car.accelX += (accelX - car.accelX) * filter;
  car.accelY += (accelY - car.accelY) * filter;

  // ---- Sprung mass: roll, pitch and heave on the springs ----
  const body = car.body;
  const velocity = car.bodyVelocity;
  springTo(body, velocity, 'pitch', (car.accelX / GRAVITY) * PITCH_PER_G, PITCH_FREQUENCY, PITCH_DAMPING, h);
  springTo(body, velocity, 'roll', (-car.accelY / GRAVITY) * ROLL_PER_G, ROLL_FREQUENCY, ROLL_DAMPING, h);
  // The road heaving the wheels up (a compression) presses the body down on its springs, and a
  // crest lets it rise.
  const groundAccel = car.ground ? car.ground.accel : 0;
  springTo(body, velocity, 'heave', -downforce / HEAVE_STIFFNESS, HEAVE_FREQUENCY, HEAVE_DAMPING, h, -GROUND_HEAVE_SHARE * groundAccel);
  for (let i = 0; i < 4; i++) car.wheelCompression[i] = (loads[i] - STATIC_LOADS[i]) / WHEEL_RATE;
}

/**
 * Follows the ground height under the car from frame to frame: its second derivative is the
 * vertical acceleration the road imposes, which loads or unloads the tyres.
 */
function updateGround(car, height, dt) {
  if (!Number.isFinite(height)) {
    car.ground = null;
    car.verticalLoad = 1;
    return;
  }
  const ground = car.ground;
  if (!ground || Math.abs(height - ground.height) > GROUND_JUMP) {
    car.ground = { height, velocity: 0, accel: 0 };
    car.verticalLoad = 1;
    return;
  }
  const velocity = (height - ground.height) / dt;
  const rawAccel = clamp((velocity - ground.velocity) / dt, -MAX_GROUND_ACCEL * 4, MAX_GROUND_ACCEL * 4);
  ground.accel += (rawAccel - ground.accel) * (1 - Math.exp(-GROUND_ACCEL_FILTER * dt));
  ground.accel = clamp(ground.accel, -MAX_GROUND_ACCEL, MAX_GROUND_ACCEL);
  ground.velocity = velocity;
  ground.height = height;
  car.verticalLoad = 1 + ground.accel / GRAVITY;
}

/**
 * Advances the car by `dt` seconds. `input` = { throttle 0..1, brake 0..1, steer -1..1, handbrake }.
 * `surfaceGrip` is 1 on tarmac and lower off road. Optional `env` = { slope, bank, height }: slope
 * and bank in radians (slope > 0 climbs along the heading, bank > 0 has the right side lower) and
 * height, the ground height under the car in metres, whose curvature over time loads the tyres in
 * compressions and lightens them over crests.
 */
export function stepVehicle(car, input, dt, surfaceGrip = 1, env = null) {
  if (!(dt > 0)) return car;
  const total = Math.min(dt, MAX_FRAME_DT);
  const steps = Math.ceil(total / MAX_SUBSTEP - 1e-9);
  const h = total / steps;
  const grip = clamp(finiteOr(surfaceGrip, 1), 0, 1);
  const mods = readModifiers(car);
  const useBoost = Boolean(input?.boost) && (input.brake || 0) < .15 && !input.handbrake && car.speed >= 0;
  car.boostActive = useBoost && car.boostCharge > .005;
  car.boostCharge = clamp(car.boostCharge + (car.boostActive ? -total / 4.5 : useBoost ? 0 : total / 10), 0, 1);
  const controls = car.boostActive ? { ...input, throttle: Math.max(input.throttle || 0, .78) } : input;
  const pedals = selectDirection(car, controls || {}, total);
  pedals.steer = clamp(finiteOr(input?.steer, 0), -1, 1);
  car.throttle = pedals.throttle;
  car.brake = pedals.brake;
  car.handbrake = pedals.handbrake;
  updateGround(car, env ? env.height : undefined, total);

  for (let i = 0; i < steps; i++) substep(car, pedals, mods, grip, env, h);

  car.longG = car.accelX / GRAVITY;
  car.latG = car.accelY / GRAVITY;
  return car;
}

/**
 * Collision response against a barrier whose outward normal (pointing back toward the car) is
 * (normalX, normalZ). Optional contactX/contactZ: world-space offset of the contact point from the
 * car's centre, so corner hits also spin the car. The normal impulse removes the closing speed
 * (plus `restitution` of it as a bounce); Coulomb friction (`friction` times the normal impulse)
 * scrubs the sliding speed along the barrier, so a glancing hit keeps most of the car's speed.
 * Returns the closing speed along the normal (m/s), 0 when the car is already moving away.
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

  // A resting contact (the car leaning on a wall it slides along) only cancels the approach.
  const e = -closing < RESTING_CONTACT_SPEED ? 0 : clamp(finiteOr(restitution, 0.2), 0, 1);
  const mu = Math.max(0, finiteOr(friction, 0.3));
  const armN = cx * ny - cy * nx;
  const normalImpulse = (-(1 + e) * closing) / (1 / MASS + (armN * armN) / IMPACT_YAW_INERTIA);
  const tx = -ny;
  const ty = nx;
  const armT = cx * ty - cy * tx;
  const sliding = pointVx * tx + pointVy * ty;
  const tangentImpulse = clamp(
    -sliding / (1 / MASS + (armT * armT) / IMPACT_YAW_INERTIA),
    -mu * normalImpulse,
    mu * normalImpulse,
  );

  const px = normalImpulse * nx + tangentImpulse * tx;
  const py = normalImpulse * ny + tangentImpulse * ty;
  car.speed += px / MASS;
  car.lateralSpeed += py / MASS;
  const yawKick = clamp((cx * py - cy * px) / IMPACT_YAW_INERTIA, -MAX_IMPACT_YAW_KICK, MAX_IMPACT_YAW_KICK);
  car.yawRate = clamp(car.yawRate + yawKick, -MAX_YAW_RATE, MAX_YAW_RATE);
  car.vx = car.speed * sinH - car.lateralSpeed * cosH;
  car.vz = car.speed * cosH + car.lateralSpeed * sinH;
  // The tyres were dragged sideways: their carcass deflection no longer matches, start afresh.
  car.tyreSlip?.fill(0);
  if (-closing >= RESTING_CONTACT_SPEED) {
    car.impactCount++;
    car.impactSpeed = -closing;
  }
  return -closing;
}

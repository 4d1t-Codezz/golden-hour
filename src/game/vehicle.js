// Planar vehicle model of a rear- or all-wheel-drive sports car with an automatic gearbox. What the
// car is made of (mass, engine, gears, tyres...) comes from its specification in carSpecs.js; the
// constants here are the physics and the driver aids every car shares.
// Units: metres, seconds, newtons, radians.
//
// World frame: heading 0 drives toward +z; forward is (sin h, cos h) and the car's right is
// (-cos h, sin h). Body frame: x forward, y right. yawRate > 0 turns right, so heading decreases.
// Positive steerAngle turns right.

import { DEFAULT_SPEC } from './carSpecs.js';

const GRAVITY = 9.81;
// Share of the load transfer that goes straight through the suspension links (roll centres,
// anti-dive/anti-squat geometry). The rest is elastic: it follows the body as it rolls and pitches
// on its springs, so a quick steering input loads the outside tyres over a fraction of a second.
const GEOMETRIC_LATERAL_SHARE = 0.3;
const GEOMETRIC_LONGITUDINAL_SHARE = 0.35;

const HALF_AIR_DENSITY = 0.5 * 1.225;
const ROLLING_RESISTANCE = 0.013;
// Off-road surfaces (grip < 1) add bog-down resistance on top of their lower friction.
const SURFACE_RESISTANCE = 0.25;
const SURFACE_RESISTANCE_PER_SPEED = 0.04;

// Grip per unit load falls as the load rises.
const LOAD_SENSITIVITY = 0.12;
const SLIDING_FRICTION = 0.85;
const SPINNING_LATERAL = 0.55;
// Below this contact-patch speed slip angles would blow up; the tyre behaves like a damper instead.
const LOW_SPEED_SLIP_REFERENCE = 2.5;
// The carcass needs to roll this far before a change of slip angle builds its full force. Faded
// out at walking pace, where the lag would turn the tyre's damping into a lateral buzz.
const RELAXATION_LENGTH = 0.3;
const RELAXATION_FADE_LOW = 4;
const RELAXATION_FADE_HIGH = 9;

const LIMITER_HYSTERESIS = 250;
const RPM_RESPONSE = 28;
const FREE_REV_RESPONSE = 6;
const REVERSE_MAX_SPEED = 6.5;
// Braking to a stop never drops straight into reverse; keeping the pedal down this long afterwards
// does, so backing out of a wall needs no release-and-press.
const REVERSE_HOLD_DELAY = 1;
const REVERSE_MAX_ACCEL = 3.5;

const BRAKING_SHIFT_COOLDOWN = 0.18;
const SHIFT_COOLDOWN = 0.35;
// Engine speed response while the clutch is open for a downshift: a fast throttle blip.
const BLIP_RESPONSE = 45;
const THROTTLE_MEMORY_RISE = 3;
const THROTTLE_MEMORY_FALL = 0.6;
// Corner hold: above this lateral acceleration the gearbox only upshifts at the limiter, so
// feathering the throttle through a hairpin never short-shifts the car out of its power band
// (and then has to kick down again on the exit).
const CORNER_HOLD_ACCEL = 0.45 * 9.81;

// Turbochargers: this much pedal already asks for full boost, and once spinning they coast down
// slowly, so a gear change or a short lift costs little of it.
const FULL_BOOST_PEDAL = 0.6;
const SPOOL_DOWN_SECONDS = 0.7;

// Brakes: more force than the tyres can take, so the ABS (axle grip limit) decides.
const BRAKE_FORCE_PER_WEIGHT = 1.6;
// A tyre that is also asked to steer keeps up to this share of its grip for that, so the car can
// still be aimed past an obstacle with the brake pedal on the floor.
const ABS_STEERING_RESERVE = 0.45;
// Share of the braking grip a soaked road takes away.
const WET_BRAKING_LOSS = 0.1;
// Brake and handbrake force fade in over this contact speed so a stop never chatters.
const BRAKE_SMOOTH_SPEED = 0.4;
const STOP_SPEED = 0.15;

// Steering: road-wheel lock shrinks with speed so a full keyboard input stays usable at 250 km/h.
const MAX_STEER = 0.59;
const STEER_SPEED_REFERENCE = 15;
// The assist keeps the front tyres near peak slip and lets go below walking pace.
const ASSIST_MIN_SPEED = 6;
const ASSIST_STRENGTH = 0.94;
const ASSIST_PEAK_SHARE = 0.98;
// Stability control: a rear axle sliding past the car's slide allowance has its torque cut and the
// outside front wheel braked, which yaws the car back toward its path.
const ESC_GAIN = 1.2;
// Sideslip growth (rad/s) the driver is allowed before stability control steps in, and the range
// over which it reaches full strength.
const ESC_SIDESLIP_RATE = 0.12;
const ESC_SIDESLIP_RANGE = 0.25;
const ESC_TORQUE_CUT = 0.85;
const ESC_BRAKE = 0.7;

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

// Nitrous boost: this much extra push, gone by the car's top speed.
const BOOST_ACCEL = 3200 / 1450;
const BOOST_FADE_BAND = 25;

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
const IMPACT_YAW_INERTIA_SCALE = 2.5;
const MAX_IMPACT_YAW_KICK = 1.6;
// Below this closing speed a contact is the car resting or sliding against a wall, not a hit.
const RESTING_CONTACT_SPEED = 0.5;

const MAX_FRAME_DT = 0.1;
const MAX_SUBSTEP = 1 / 240;
const MAX_YAW_RATE = 8;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finiteOr = (value, fallback) => (Number.isFinite(value) ? value : fallback);
function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function torqueAt(rpm, { torque } = DEFAULT_SPEC) {
  if (rpm <= torque[0][0]) return torque[0][1];
  for (let i = 1; i < torque.length; i++) {
    const [r1, t1] = torque[i];
    if (rpm <= r1) {
      const [r0, t0] = torque[i - 1];
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return torque[torque.length - 1][1];
}

/**
 * What holds the car back when the throttle is closed: pumping and friction losses in an engine; in an
 * electric car the motors charging the battery, which fades out at walking pace.
 */
function engineBrakeTorque(rpm, { displacement, electric }) {
  if (electric) return Math.min(electric.regen.torque * Math.min(1, rpm / electric.regen.fadeRpm), electric.regen.power / ((Math.max(rpm, 1) * 2 * Math.PI) / 60));
  return (25 + 0.006 * rpm) * (displacement / 4);
}

function gearRatio(gear, { ratios, reverseRatio }) {
  if (gear === -1) return reverseRatio;
  if (gear >= 1) return ratios[gear - 1];
  return 0;
}

/** Engine speed that a fully engaged clutch would give in `gear` at road speed `speed`. */
export function engineRpmForGear(speed, gear, spec = DEFAULT_SPEC) {
  return Math.abs(speed) * spec.rpmPerMetrePerSecond * gearRatio(gear, spec) * spec.finalDrive;
}

/** Upshift point for a remembered throttle 0..1: short shifts when cruising, near redline when flat out. */
export function upshiftRpm(throttle, { redline, shift } = DEFAULT_SPEC) {
  return shift.upLight + (redline - shift.upMargin - shift.upLight) * smoothstep(0.05, 0.95, throttle);
}

export function downshiftRpm(throttle, brake, { shift } = DEFAULT_SPEC) {
  const base = shift.downLight + (shift.downFull - shift.downLight) * smoothstep(0.2, 1, throttle);
  return brake > 0.1 ? Math.max(base, shift.downBraking) : base;
}

/**
 * Neutral damage modifiers. powerScale, maxSpeedScale and brakeScale multiply engine torque, the
 * top-speed governor and brake force; gripScale[FL, FR, RL, RR] multiplies each tyre's friction;
 * steerPull is added to the steering input (-1..1 scale, positive pulls right).
 */
export function defaultModifiers() {
  return { powerScale: 1, gripScale: [1, 1, 1, 1], steerPull: 0, maxSpeedScale: 1, brakeScale: 1 };
}

export function createVehicle(x, z, heading, spec = DEFAULT_SPEC) {
  const car = {
    spec,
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
    rpm: spec.idleRpm,
    gear: 0,
    shifting: false,
    shiftEvent: 0,
    throttle: 0,
    brake: 0,
    handbrake: false,
    engineLoad: 0,
    redline: spec.redline,
    maxRpm: spec.maxRpm,
    idleRpm: spec.idleRpm,
    body: { pitch: 0, roll: 0, heave: 0 },
    wheelCompression: [0, 0, 0, 0],
    wheelSlip: [0, 0, 0, 0],
    wheelLoad: [...spec.staticLoads],
    longG: 0,
    latG: 0,
    modifiers: defaultModifiers(),
    assists: { traction: true, stability: true },
    stabilityActive: false,
    // True while traction control is holding back more torque than the driven tyres can use.
    tractionActive: false,
    impactCount: 0,
    impactSpeed: 0,
    // Engine revs being raised to match a lower gear (0/1), for the sound.
    blip: 0,
    // How far the turbochargers have spun up (0..1); stays 0 in a car without any.
    turboSpool: 0,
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
    misfireClock: 0,
    misfireCut: false,
    accelX: 0,
    accelY: 0,
    bodyVelocity: { pitch: 0, roll: 0, heave: 0 },
    // Lateral slip angle each tyre has built up (relaxation length lag).
    tyreSlip: [0, 0, 0, 0],
    ground: null,
  };
  return car;
}

/** Turns the car into another one where it stands: same pose and damage, new machinery. */
export function setVehicleSpec(car, spec) {
  if (car.spec === spec) return car;
  return resetVehicle(Object.assign(car, { spec }), car.x, car.z, car.heading, Math.max(0, car.speed));
}

export const RECOVERY_SPEED = 20 * .44704;
/** Puts the car at rest at a new pose, keeping its modifiers (damage) and counters. */
export function resetVehicle(car, x, z, heading, speed = 0) {
  const fresh = createVehicle(x, z, heading, car.spec);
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
    misfire: Boolean(m.misfire),
    engineDead: Boolean(m.engineDead),
  };
}

/** How hard an upshift nods the body: lower gears hand back a bigger torque step. */
function upshiftStrength(throttle, gear, spec) {
  return throttle * (0.5 + (0.5 * gearRatio(gear, spec)) / spec.ratios[0]) * spec.shift.kick;
}

function beginShift(car, target, throttle = 0) {
  const { shift } = car.spec;
  const up = target > car.gear;
  if (up && throttle > 0.2 && car.speed > 1) car.bodyVelocity.pitch -= UPSHIFT_UNLOAD_KICK * upshiftStrength(throttle, car.gear, car.spec);
  car.shifting = true;
  car.shiftTimer = 0;
  car.shiftTarget = target;
  car.shiftEngaged = false;
  car.shiftUp = up;
  car.shiftDuration = up
    ? shift.upTimeLight + (shift.upTimeFull - shift.upTimeLight) * clamp(car.throttleMemory, 0, 1)
    : shift.downTime;
}

function shiftTorqueFactor(car) {
  if (!car.shifting) return 1;
  const progress = clamp(car.shiftTimer / car.shiftDuration, 0, 1);
  const { upTorqueFloor, downTorqueFloor } = car.spec.shift;
  const floor = car.shiftUp ? upTorqueFloor : downTorqueFloor;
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
        const strength = upshiftStrength(pedals.throttle, car.gear, car.spec);
        car.bodyVelocity.pitch += UPSHIFT_PITCH_KICK * strength;
        car.bodyVelocity.heave -= UPSHIFT_HEAVE_KICK * strength;
      }
    }
    return;
  }
  if (car.gear < 1 || pedals.handbrake) return;

  const { spec, speed } = car;
  const { shift, redline } = spec;
  const wheelRpm = engineRpmForGear(speed, car.gear, spec);
  const memory = car.throttleMemory;

  // Kickdown: a stab of throttle at low revs skips straight to the lowest gear that stays under redline.
  if (pedals.throttle >= 0.85 && wheelRpm < shift.kickdownBelow && car.gear > 1) {
    let target = car.gear;
    const targetCeiling = (gear) => (gear === 1 ? shift.firstCeiling : shift.kickdownTarget);
    while (target > 1 && engineRpmForGear(speed, target - 1, spec) <= targetCeiling(target - 1)) target--;
    if (target < car.gear) {
      beginShift(car, target);
      return;
    }
  }
  if (car.shiftCooldown > 0) return;

  const up = upshiftRpm(memory, spec);
  // Coasting, braking and cornering hold the gear unless the revs are near the limiter.
  const wantsPower = pedals.throttle > 0.05 && pedals.brake < 0.1 && Math.abs(car.accelY) < CORNER_HOLD_ACCEL;
  if (car.gear < spec.gears && speed > 0 && (wheelRpm >= redline - shift.upMargin + 100 || (wantsPower && wheelRpm >= up))) {
    beginShift(car, car.gear + 1, pedals.throttle);
    return;
  }
  if (car.gear > 1) {
    const lowerRpm = engineRpmForGear(speed, car.gear - 1, spec);
    const braking = pedals.brake > 0.1;
    const brakingCeiling = car.gear === 2 ? shift.firstCeiling : shift.brakingCeiling;
    const ceiling = braking ? brakingCeiling : Math.min(up - 700, redline - 700);
    if (wheelRpm < downshiftRpm(memory, pedals.brake, spec) && lowerRpm < ceiling) {
      beginShift(car, car.gear - 1);
      if (braking) car.shiftBraking = true;
    }
  }
}

/** Gear to engage from neutral while already rolling forward. */
function gearForSpeed(speed, spec) {
  let gear = 1;
  while (gear < spec.gears && engineRpmForGear(speed, gear, spec) > spec.shift.rollingCeiling) gear++;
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
    car.gear = car.speed > 1 ? gearForSpeed(car.speed, car.spec) : 1;
  }

  // The brake overrides the throttle, as in every modern car: a driver who keeps W down while
  // stabbing the brake wants to slow down, and the engine must not push against that.
  const driven = (throttle, brake) => ({ throttle: throttle * (1 - brake), brake, handbrake });
  return car.gear === -1 ? driven(brakeInput, throttleInput) : driven(throttleInput, brakeInput);
}

function updateEngine(car, pedals, mods, h) {
  const { gear, spec } = car;
  const { idleRpm, redline, launchRpm } = spec;
  // Electric motors have no clutch: they always turn with the wheels.
  const clutchOpen = !spec.electric && (gear === 0 || pedals.handbrake);
  let target;
  let response = RPM_RESPONSE;
  if (clutchOpen) {
    target = idleRpm + pedals.throttle * (redline - idleRpm) * 0.9;
    response = FREE_REV_RESPONSE;
  } else {
    const wheelRpm = engineRpmForGear(car.speed, gear, spec);
    // The clutch slips off the line (first and reverse) and opens below idle in any gear.
    const slipRpm = gear === 1 || gear === -1 ? idleRpm + pedals.throttle * (launchRpm - idleRpm) : idleRpm;
    target = Math.max(wheelRpm, slipRpm) + car.spinRpm;
  }
  // Downshift: the gearbox blips the throttle so the revs meet the lower gear before it engages.
  car.blip = car.shifting && !car.shiftUp && !car.shiftEngaged ? 1 : 0;
  if (car.blip) {
    target = Math.max(target, Math.min(engineRpmForGear(car.speed, car.shiftTarget, spec), redline - 100));
    response = BLIP_RESPONSE;
  }
  if (mods.engineDead) target = 0;
  car.rpm += (target - car.rpm) * (1 - Math.exp(-response * h));
  car.rpm = clamp(car.rpm, mods.engineDead ? 0 : idleRpm * 0.8, spec.maxRpm);
  if (car.rpm >= redline) car.limiterCut = true;
  else if (car.rpm < redline - LIMITER_HYSTERESIS) car.limiterCut = false;
  if (spec.turbo) updateTurbo(car, pedals.throttle, spec, h);
}

/** Exhaust flow spins the turbochargers up: quickly near the redline, reluctantly at low revs. */
function updateTurbo(car, throttle, { turbo, redline }, h) {
  const target = car.limiterCut ? 0 : clamp(throttle / FULL_BOOST_PEDAL, 0, 1);
  const seconds = target > car.turboSpool ? turbo.lag * (1.6 - car.rpm / redline) : SPOOL_DOWN_SECONDS;
  car.turboSpool += (target - car.turboSpool) * (1 - Math.exp(-h / seconds));
}

/** Longitudinal force the engine asks of the driven wheels, before tyre limits. */
function engineForce(car, pedals, mods) {
  const { gear, spec } = car;
  if (gear === 0 || pedals.handbrake) {
    car.engineLoad = 0;
    return 0;
  }
  // Progressive pedal map: the first part of the travel opens the throttle quickest, as in a road car.
  const throttle = car.limiterCut || car.misfireCut ? 0 : 1 - (1 - pedals.throttle) * (1 - pedals.throttle);
  const engaged = engineRpmForGear(car.speed, gear, spec) >= spec.idleRpm;
  const brakeTorque = engaged ? engineBrakeTorque(car.rpm, spec) : 0;
  const turboPush = spec.turbo ? spec.turbo.offBoost + (1 - spec.turbo.offBoost) * car.turboSpool : 1;
  let torque = throttle * turboPush * torqueAt(car.rpm, spec) * mods.powerScale - (1 - throttle) * brakeTorque;
  car.engineLoad = clamp(torque / spec.peakTorque, -1, 1);
  torque *= shiftTorqueFactor(car);

  const ratio = gearRatio(gear, spec) * spec.finalDrive * spec.drivetrainEfficiency;
  let force = (torque * ratio) / spec.wheelRadius;

  if (gear === -1) {
    force = Math.min(force, spec.mass * REVERSE_MAX_ACCEL);
    if (car.speed < -REVERSE_MAX_SPEED) force = Math.min(force, 0);
    return -force;
  }
  return force > 0 ? force * governor(car, mods) : force;
}

/** 1 below the car's top speed (lowered by damage), falling to 0 just above it. */
function governor(car, mods) {
  return clamp(1 - (car.speed - car.spec.topSpeed * mods.maxSpeedScale) / 2, 0, 1);
}

/** Force of electric motors on the front axle: full from rest, then falling as their power runs out. */
function frontMotorForce(car, pedals, mods) {
  const motors = car.spec.frontMotors;
  if (!motors || car.gear < 1 || pedals.handbrake) return 0;
  const force = Math.min(motors.force, motors.power / Math.max(car.speed, 1));
  return pedals.throttle * force * mods.powerScale * governor(car, mods);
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
  const { body, spec } = car;
  const { mass, cgHeight, downforceFrontShare } = spec;
  const elasticAccelX = (body.pitch / spec.body.pitchPerG) * GRAVITY;
  const elasticAccelY = (-body.roll / spec.body.rollPerG) * GRAVITY;
  const effectiveAccelX = GEOMETRIC_LONGITUDINAL_SHARE * car.accelX + (1 - GEOMETRIC_LONGITUDINAL_SHARE) * elasticAccelX;
  const effectiveAccelY = GEOMETRIC_LATERAL_SHARE * car.accelY + (1 - GEOMETRIC_LATERAL_SHARE) * elasticAccelY;
  const longTransfer = (mass * effectiveAccelX * cgHeight) / spec.wheelbase;
  const frontAxle = spec.staticFrontAxle * normalGravity + downforce * downforceFrontShare - longTransfer;
  const rearAxle = spec.staticRearAxle * normalGravity + downforce * (1 - downforceFrontShare) + longTransfer;
  // Rightward acceleration (a right turn) loads the left-hand, outside wheels.
  const latTransfer = (mass * effectiveAccelY * cgHeight) / spec.track;
  const frontLat = latTransfer * spec.frontRollShare;
  const rearLat = latTransfer - frontLat;
  scratchLoads[0] = Math.max(0, frontAxle / 2 + frontLat);
  scratchLoads[1] = Math.max(0, frontAxle / 2 - frontLat);
  scratchLoads[2] = Math.max(0, rearAxle / 2 + rearLat);
  scratchLoads[3] = Math.max(0, rearAxle / 2 - rearLat);
  return scratchLoads;
}

function substep(car, pedals, mods, grip, env, h) {
  const { spec } = car;
  const { mass, tyres } = spec;
  const u = car.speed;
  const v = car.lateralSpeed;
  const r = car.yawRate;

  // ---- Steering ----
  // Damage pull is an offset on the steering input, so it scales with the speed-sensitive lock.
  let steerTarget = (pedals.steer + mods.steerPull) * (MAX_STEER / (1 + Math.abs(u) / STEER_SPEED_REFERENCE));
  if (car.assists.stability && u > ASSIST_MIN_SPEED) {
    // Direction the front axle is actually travelling, relative to the car's nose.
    const frontDirection = Math.atan2(v + spec.cgToFront * r, u);
    const window = tyres.front.peakSlip * ASSIST_PEAK_SHARE;
    const limited = clamp(steerTarget, frontDirection - window, frontDirection + window);
    steerTarget += (limited - steerTarget) * ASSIST_STRENGTH * smoothstep(ASSIST_MIN_SPEED, ASSIST_MIN_SPEED + 6, u);
  }
  steerTarget = clamp(steerTarget, -MAX_STEER, MAX_STEER);
  car.steerAngle += (steerTarget - car.steerAngle) * (1 - Math.exp(-spec.steerResponse * h));

  // ---- Powertrain ----
  // Hard braking is as much a sign of hurried driving as full throttle: the memory holds while the
  // brake is on, so the exit of a corner still gets the sporty shift points.
  const memoryFall = pedals.brake > 0.1 ? 0 : THROTTLE_MEMORY_FALL;
  car.throttleMemory += clamp(pedals.throttle - car.throttleMemory, -memoryFall * h, THROTTLE_MEMORY_RISE * h);
  updateGearbox(car, pedals, h);
  updateEngine(car, pedals, mods, h);
  let drive = engineForce(car, pedals, mods);
  let motorDrive = frontMotorForce(car, pedals, mods);
  if (car.boostActive && !car.limiterCut && car.gear > 0) {
    drive += BOOST_ACCEL * mass * mods.powerScale * (1 - smoothstep(spec.topSpeed - BOOST_FADE_BAND, spec.topSpeed, u));
  }

  let escWheel = -1;
  let escStrength = 0;
  if (car.assists.stability && u > 5 && !pedals.handbrake) {
    const rearSlip = Math.atan((v - spec.cgToRear * r) / u);
    // Only a rear sliding out of the direction the car is rotating is an oversteer to catch:
    // either the rear is already well past its peak, or the body is yawing faster than its path
    // turns (the sideslip is growing, the first sign of a snap).
    if (rearSlip * r < 0) {
      const slide = (Math.abs(rearSlip) / tyres.rear.peakSlip - spec.slideAllowance) * ESC_GAIN;
      const sideslipGrowth = -Math.sign(r) * (car.accelY / u - r);
      const rotation = (sideslipGrowth - ESC_SIDESLIP_RATE) / ESC_SIDESLIP_RANGE;
      escStrength = clamp(Math.max(slide, rotation), 0, 1);
      if (escStrength > 0) {
        escWheel = r > 0 ? 0 : 1;
        const torqueLeft = 1 - ESC_TORQUE_CUT * escStrength;
        if (drive > 0) drive *= torqueLeft;
        motorDrive *= torqueLeft;
      }
    }
  }
  car.stabilityActive = escStrength > 0;

  // ---- Wheel loads ----
  const downforce = spec.downforce * u * u;
  // On a slope or steep bank only the component of gravity into the ground presses the tyres down.
  const normalGravity =
    (env ? Math.cos(finiteOr(env.slope, 0)) * Math.cos(finiteOr(env.bank, 0)) : 1) * car.verticalLoad;
  const loads = computeWheelLoads(car, downforce, normalGravity);

  // Off-road surfaces keep a fraction of the tarmac friction.
  const tarmacGrip = clamp(finiteOr(env?.tarmacGrip, 1), 1, 1.15);
  const wetBraking = 1 - WET_BRAKING_LOSS * clamp(finiteOr(env?.wetness, 0), 0, 1);
  const surfaceScale = (0.25 + 0.75 * grip) * (1 + (tarmacGrip - 1) * grip ** 3);
  const brakeForce = pedals.brake * (mass * GRAVITY * BRAKE_FORCE_PER_WEIGHT) * mods.brakeScale;
  const relaxationFade = smoothstep(RELAXATION_FADE_LOW, RELAXATION_FADE_HIGH, Math.abs(u));

  let forceX = 0;
  let forceY = 0;
  let moment = 0;
  let maxSpin = 0;
  car.tractionActive = false;
  for (let i = 0; i < 4; i++) {
    const wheel = spec.wheels[i];
    const tyre = wheel.front ? tyres.front : tyres.rear;
    const peak = tyre.peakSlip;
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
      tyre.mu * surfaceScale * mods.gripScale[i] * Math.max(0.5, 1 - LOAD_SENSITIVITY * (load / spec.nominalWheelLoad - 1));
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

      const brakeShare = (wheel.front ? spec.brakeFrontBias : 1 - spec.brakeFrontBias) / 2;
      const wheelBrake = brakeForce * brakeShare + (i === escWheel ? escStrength * ESC_BRAKE * capacity : 0);
      const braking = wheelBrake * clamp(vxWheel / BRAKE_SMOOTH_SPEED, -1, 1);
      let driving = wheel.front ? (drive * spec.frontDrive + motorDrive) / 2 : (drive * (1 - spec.frontDrive)) / 2;
      if (car.assists.traction && driving * Math.sign(u || driving) > 0) {
        // Traction control keeps the grip the corner needs, so power cannot snap the rear away.
        // It works on measured wheel slip, so it stays below the very peak.
        const spare = Math.sqrt(Math.max(0, capacity * capacity - lateralPure * lateralPure)) * spec.tractionEfficiency;
        const allowed = Math.max(spare, capacity * 0.25);
        if (Math.abs(driving) > allowed) car.tractionActive = true;
        driving = clamp(driving, -allowed, allowed);
      }
      const demand = driving - braking;

      const steering = Math.min(Math.abs(lateralPure), ABS_STEERING_RESERVE * capacity);
      const absLimit = Math.min(capacity * spec.absEfficiency, Math.sqrt(capacity * capacity - steering * steering)) * wetBraking;

      let longSlip = 0;
      let lateralScale = 1;
      if (Math.abs(braking) > Math.abs(driving) && Math.abs(demand) > absLimit) {
        // ABS: the wheel is held just short of locking and keeps most of its steering grip.
        fx = Math.sign(demand) * absLimit;
        longSlip = 0.35;
      } else if (Math.abs(demand) <= capacity) {
        fx = demand;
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
      const lateralGain = 1 + tyre.cornering * smoothstep(0.72, 1, grip);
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
  forceX -= HALF_AIR_DENSITY * spec.dragArea * u * Math.abs(u);
  const rollingCoefficient = ROLLING_RESISTANCE + offRoad * SURFACE_RESISTANCE;
  forceX -= rollingCoefficient * mass * GRAVITY * clamp(u / BRAKE_SMOOTH_SPEED, -1, 1);
  forceX -= offRoad * SURFACE_RESISTANCE_PER_SPEED * mass * u;
  forceY -= offRoad * SURFACE_RESISTANCE_PER_SPEED * mass * v;
  if (env) {
    // Static friction holds a car that is barely moving; gravity only acts once it rolls.
    const rolling = smoothstep(0.3, 2, Math.hypot(u, v));
    forceX -= mass * GRAVITY * Math.sin(finiteOr(env.slope, 0)) * rolling;
    forceY += mass * GRAVITY * Math.sin(finiteOr(env.bank, 0)) * rolling;
  }

  // ---- Integrate (body frame rotates with the car: u' = Fx/m + v r, v' = Fy/m - u r) ----
  const accelX = forceX / mass;
  const accelY = forceY / mass;
  let newU = u + (accelX + v * r) * h;
  let newV = v + (accelY - u * r) * h;
  let newR = clamp(r + (moment / spec.yawInertia) * h, -MAX_YAW_RATE, MAX_YAW_RATE);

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
  const suspension = spec.body;
  springTo(body, velocity, 'pitch', (car.accelX / GRAVITY) * suspension.pitchPerG, 2 * Math.PI * suspension.pitchHz, suspension.pitchDamping, h);
  springTo(body, velocity, 'roll', (-car.accelY / GRAVITY) * suspension.rollPerG, 2 * Math.PI * suspension.rollHz, suspension.rollDamping, h);
  // The road heaving the wheels up (a compression) presses the body down on its springs, and a
  // crest lets it rise.
  const groundAccel = car.ground ? car.ground.accel : 0;
  springTo(body, velocity, 'heave', -downforce / HEAVE_STIFFNESS, HEAVE_FREQUENCY, HEAVE_DAMPING, h, -GROUND_HEAVE_SHARE * groundAccel);
  for (let i = 0; i < 4; i++) car.wheelCompression[i] = (loads[i] - spec.staticLoads[i]) / WHEEL_RATE;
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
 * `surfaceGrip` is 1 on tarmac and lower off road. Optional `env` = { slope, bank, height, wetness }: slope
 * and bank in radians (slope > 0 climbs along the heading, bank > 0 has the right side lower),
 * wetness 0..1 for how much water lies on the road, and height, the ground height under the car in metres, whose curvature over time loads the tyres in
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

  // A damaged ignition drops out for a moment, again and again, without a regular beat.
  car.misfireClock = mods.misfire ? car.misfireClock + total : 0;
  car.misfireCut = Math.sin(car.misfireClock * 11) + Math.sin(car.misfireClock * 17.3) > 0.9;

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
  const { mass } = car.spec;
  const yawInertia = car.spec.yawInertia * IMPACT_YAW_INERTIA_SCALE;
  const armN = cx * ny - cy * nx;
  const normalImpulse = (-(1 + e) * closing) / (1 / mass + (armN * armN) / yawInertia);
  const tx = -ny;
  const ty = nx;
  const armT = cx * ty - cy * tx;
  const sliding = pointVx * tx + pointVy * ty;
  const tangentImpulse = clamp(
    -sliding / (1 / mass + (armT * armT) / yawInertia),
    -mu * normalImpulse,
    mu * normalImpulse,
  );

  const px = normalImpulse * nx + tangentImpulse * tx;
  const py = normalImpulse * ny + tangentImpulse * ty;
  car.speed += px / mass;
  car.lateralSpeed += py / mass;
  const yawKick = clamp((cx * py - cy * px) / yawInertia, -MAX_IMPACT_YAW_KICK, MAX_IMPACT_YAW_KICK);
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

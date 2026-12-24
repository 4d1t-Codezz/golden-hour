// The pure parts of sitting at the wheel: how wide the driver sees, how the head moves against the
// car, how far the steering wheel turns and what the instruments read.
import { speedInUnits } from '../ui/format.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const RESTING_FOV = 53;
const DEFAULT_SETTING = 42;
const SETTING_SHARE = 0.25;

/**
 * Vertical field of view (degrees) at the wheel for the player's setting, which is meant for the view
 * from behind the car. Much wider bends the pillars like a fish-eye; much narrower hides the dashboard.
 */
export const driverFov = (setting) => clamp(RESTING_FOV + (setting - DEFAULT_SETTING) * SETTING_SHARE, 50, 56);

// Radians: the eyes rest on the road a little below the horizon, so that the instruments stay in view.
const LOOK_DOWN = 0.122;
// The eyes go where the car will be in so many seconds, no farther than MAX_LOOK (radians).
const LOOK_AHEAD = 0.22;
const MAX_LOOK = 0.11;
// The neck evens out what the springs do to the body: how fast the view follows the body's pitch and
// roll (1/s), and how much of its roll. The rest shows as the cabin moving around the view.
const FOLLOW = 9;
const ROLL_SHARE = 0.6;
// Metres per g that the head sways against the car, and the most it may.
const SWAY = 0.013;
const SURGE = 0.018;
const MAX_SWAY = 0.03;
// Radians per g that the head nods forward as the car brakes.
const NOD = 0.007;
const LOOK_FOLLOW = 4;
const REST = 1e-6;

// The driver on the seat is a weight on a stiff spring (rad/s): the road shakes it a millimetre or two.
const SEAT_FREQUENCY = 2 * Math.PI * 7;
const SEAT_DAMPING = 0.32;
const SEAT_STEP = 1 / 240;
// The slabs of a concrete freeway: metres between two joints, and how fast (m/s) one kicks the seat at
// FAST. Between them the surface is never quite even.
const SLAB = 6.1;
const JOINT_KICK = 0.03;
const UNEVEN = Object.freeze({ every: 1.3, kick: 0.02 });
const FAST = 60;
// How much of the body's own bouncing the seat gives way to.
const GIVES_WAY = 0.35;
const MAX_BOUNCE = 0.012;
// Metres that the engine shakes the seat at its redline.
const ENGINE_SHAKE = 0.00022;

/** An even spread of values from -1 to 1 for whole numbers, always the same for each. */
const unevenness = (n) => 2 * ((Math.abs(Math.sin(n * 12.9898) * 43758.5453)) % 1) - 1;

/** How the seat bounces under the driver: update() returns how far up it is from its place (metres). */
export function createSeat() {
  let y = 0;
  let velocity = 0;
  let travelled = 0;
  let heaveBefore = null;
  let engine = 0;
  return {
    reset() {
      y = velocity = 0;
      heaveBefore = null;
    },
    update({ speed = 0, rpm = 0, redline = 1, body }, dt) {
      if (dt <= 0) return y;
      const pace = Math.min(1.3, Math.abs(speed) / FAST);
      const from = travelled;
      travelled += Math.abs(speed) * dt;
      if (Math.floor(travelled / SLAB) !== Math.floor(from / SLAB)) velocity += JOINT_KICK * pace * (0.7 + 0.3 * unevenness(Math.floor(travelled / SLAB)));
      const bump = Math.floor(travelled / UNEVEN.every);
      if (bump !== Math.floor(from / UNEVEN.every)) velocity += UNEVEN.kick * pace * unevenness(bump + 0.5);
      const heave = body?.heave ?? 0;
      velocity -= heaveBefore === null ? 0 : (heave - heaveBefore) * GIVES_WAY * SEAT_FREQUENCY;
      heaveBefore = heave;
      const steps = Math.ceil(dt / SEAT_STEP);
      for (let i = 0; i < steps; i++) {
        velocity += (-SEAT_FREQUENCY * SEAT_FREQUENCY * y - 2 * SEAT_DAMPING * SEAT_FREQUENCY * velocity) * (dt / steps);
        y += velocity * (dt / steps);
      }
      y = clamp(y, -MAX_BOUNCE, MAX_BOUNCE);
      if (Math.abs(y) < REST && Math.abs(velocity) < 1e-5) y = velocity = 0;
      // A buzz faster than frames can show would only flicker, so it is slowed to what they can. A
      // stationary car stands perfectly still, for its picture to settle.
      engine += dt * (38 + 30 * clamp(rpm / redline, 0, 1));
      const shake = Math.abs(speed) > 0.5 ? ENGINE_SHAKE * clamp(rpm / redline, 0, 1) ** 2 * Math.sin(engine) : 0;
      return y + shake;
    },
  };
}

/**
 * The driver's head. update() takes the vehicle.js state and the body's pitch (+ nose up) and roll
 * (+ left side up) on the road, radians, and returns the view: yaw to the left of the car's heading,
 * pitch, roll, and how far the head has moved to the left (x), up (y) and forward (z), metres. A steady
 * head, for players who asked their system for less motion, only stays level with the car.
 */
export function createDriverHead() {
  const view = { yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, z: 0 };
  const seat = createSeat();
  let settled = false;
  return {
    /** The next update starts at rest, for a new car, place or camera. */
    reset() {
      settled = false;
      seat.reset();
    },
    update(vehicle, bodyPitch, bodyRoll, dt, steady = false) {
      const { yawRate = 0, latG = 0, longG = 0 } = steady ? {} : vehicle;
      const target = {
        // A positive yaw rate and lateral g are to the right; the head sways the other way.
        yaw: clamp(-yawRate * LOOK_AHEAD, -MAX_LOOK, MAX_LOOK),
        pitch: bodyPitch - LOOK_DOWN + clamp(longG * NOD, -NOD, NOD),
        roll: bodyRoll * ROLL_SHARE,
        x: clamp(latG * SWAY, -MAX_SWAY, MAX_SWAY),
        z: clamp(-longG * SURGE, -MAX_SWAY, MAX_SWAY),
      };
      for (const key of Object.keys(target)) {
        const step = target[key] - view[key];
        const share = settled ? 1 - Math.exp(-(key === 'yaw' ? LOOK_FOLLOW : FOLLOW) * dt) : 1;
        view[key] = Math.abs(step) < REST ? target[key] : view[key] + step * share;
      }
      settled = true;
      view.y = steady ? 0 : seat.update(vehicle, dt);
      return view;
    },
  };
}

const STEERING_RATIO = 13;
// A turn and a quarter each way.
const LOCK = 2.5 * Math.PI;

/** How far the steering wheel is turned (radians, + right) for the front wheels' angle. */
export const steeringWheelAngle = (steerAngle) => clamp(steerAngle * STEERING_RATIO, -LOCK, LOCK);

// At this speed (m/s) the driver turns the wheel half as far for the same angle of the front wheels: keys
// know only full lock, which on a freeway would throw the wheel a third of a turn at every lane change.
const CALM_SPEED = 45;
// The wheel follows like a weight on a spring that does not swing (rad/s), as fast as hands can turn it.
const WHEEL_FOLLOW = 13;
const MAX_WHEEL_RATE = 5.5;
const WHEEL_STEP = 1 / 120;

/** The steering wheel in the driver's hands: update() returns how far it is turned (radians, + right). */
export function createSteeringWheel() {
  let angle = 0;
  let rate = 0;
  return {
    /** Lets go of the wheel, for a new car or place. */
    reset() {
      angle = rate = 0;
    },
    update({ steerAngle, speed = 0 }, dt) {
      const target = steeringWheelAngle(steerAngle) / (1 + Math.abs(speed) / CALM_SPEED);
      const steps = Math.ceil(dt / WHEEL_STEP);
      for (let i = 0; i < steps; i++) {
        const step = dt / steps;
        rate = clamp(rate + (WHEEL_FOLLOW ** 2 * (target - angle) - 2 * WHEEL_FOLLOW * rate) * step, -MAX_WHEEL_RATE, MAX_WHEEL_RATE);
        angle += rate * step;
      }
      if (Math.abs(target - angle) < REST && Math.abs(rate) < 1e-5) {
        angle = target;
        rate = 0;
      }
      return angle;
    },
  };
}

/** A car with a single forward gear has nothing to count: it drives in D. */
export const gearLabel = (gear, gears) => (gear === -1 ? 'R' : gear === 0 ? 'N' : gears === 1 ? 'D' : String(gear));

/** Share of the motors' greatest power that an electric car is using. */
export const powerShare = ({ engineLoad, rpm, spec }) => clamp((engineLoad * spec.peakTorque * rpm * Math.PI) / 30 / spec.peakPower, 0, 1);

/**
 * What the instruments show: whole mph, the gear, and the revs as a share of the dial. Nobody watches the
 * revs of electric motors, so those cars show the power they use instead.
 */
export const instrumentReading = (vehicle, dialRpm) => ({
  speed: String(Math.round(speedInUnits(vehicle.speed, 'mph'))),
  gear: gearLabel(vehicle.gear, vehicle.spec?.gears),
  revs: vehicle.spec?.electric ? powerShare(vehicle) : clamp(vehicle.rpm / dialRpm, 0, 1),
});

/** Where a rev counter ends: a whole thousand with some room above the redline. */
export const dialRpmFor = (redline) => Math.ceil((redline + 600) / 1000) * 1000;

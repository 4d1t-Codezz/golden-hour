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
const LOOK_AHEAD = 0.16;
const MAX_LOOK = 0.11;
// The neck evens out what the springs do to the body: how fast the view follows the body's pitch and
// roll (1/s), and how much of its roll. The rest shows as the cabin moving around the view.
const FOLLOW = 9;
const ROLL_SHARE = 0.6;
// Metres per g that the head sways against the car, and the most it may.
const SWAY = 0.013;
const SURGE = 0.018;
const MAX_SWAY = 0.03;
const LOOK_FOLLOW = 4;
const REST = 1e-6;

/**
 * The driver's head. update() takes the vehicle.js state and the body's pitch (+ nose up) and roll
 * (+ left side up) on the road, radians, and returns the view: yaw to the left of the car's heading,
 * pitch, roll, and how far the head has moved to the left (x) and forward (z), metres.
 */
export function createDriverHead() {
  const view = { yaw: 0, pitch: 0, roll: 0, x: 0, z: 0 };
  let settled = false;
  return {
    /** The next update starts at rest, for a new car, place or camera. */
    reset() {
      settled = false;
    },
    update({ yawRate = 0, latG = 0, longG = 0 }, bodyPitch, bodyRoll, dt) {
      const target = {
        // A positive yaw rate and lateral g are to the right; the head sways the other way.
        yaw: clamp(-yawRate * LOOK_AHEAD, -MAX_LOOK, MAX_LOOK),
        pitch: bodyPitch - LOOK_DOWN,
        roll: bodyRoll * ROLL_SHARE,
        x: clamp(latG * SWAY, -MAX_SWAY, MAX_SWAY),
        z: clamp(-longG * SURGE, -MAX_SWAY, MAX_SWAY),
      };
      for (const key of Object.keys(view)) {
        const step = target[key] - view[key];
        const share = settled ? 1 - Math.exp(-(key === 'yaw' ? LOOK_FOLLOW : FOLLOW) * dt) : 1;
        view[key] = Math.abs(step) < REST ? target[key] : view[key] + step * share;
      }
      settled = true;
      return view;
    },
  };
}

const STEERING_RATIO = 13;
// A turn and a quarter each way.
const LOCK = 2.5 * Math.PI;

/** How far the steering wheel is turned (radians, + right) for the front wheels' angle. */
export const steeringWheelAngle = (steerAngle) => clamp(steerAngle * STEERING_RATIO, -LOCK, LOCK);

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

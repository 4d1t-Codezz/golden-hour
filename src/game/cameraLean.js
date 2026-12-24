// The view tipping into a bend, like a rider's: as a share (-1 to 1, positive in a right-hand bend) of
// how far each camera mode may lean (chaseCamera.js).

const FULL_LATERAL_G = 1.1;
const FULL_STEER = 0.1;
// The wheel is turned before the car corners, so a share of it lets the lean begin with the driver's hand.
const STEER_SHARE = 0.35;
// m/s over which steering starts to count: turning the wheels of a crawling car moves nothing sideways.
const STEER_FADE = [4, 18];
// A soft spring that passes its target by a few per cent.
const FREQUENCY = 6.5;
const DAMPING = 0.75;
const SUBSTEP = 1 / 120;

const clampUnit = (value) => Math.min(1, Math.max(-1, value));

/** Where the lean is headed for the vehicle.js state given. */
export function leanTarget({ latG = 0, steerAngle = 0, speed = 0 }) {
  const moving = Math.min(1, Math.max(0, (Math.abs(speed) - STEER_FADE[0]) / (STEER_FADE[1] - STEER_FADE[0])));
  return (1 - STEER_SHARE) * clampUnit(latG / FULL_LATERAL_G) + STEER_SHARE * clampUnit(steerAngle / FULL_STEER) * moving;
}

export function createLean() {
  let lean = 0;
  let velocity = 0;
  return {
    reset() {
      lean = 0;
      velocity = 0;
    },
    /** Follows the vehicle for dt seconds and returns the lean. */
    update(vehicle, dt) {
      const target = leanTarget(vehicle);
      const steps = Math.ceil(dt / SUBSTEP);
      for (let i = 0; i < steps; i++) {
        velocity += (FREQUENCY * FREQUENCY * (target - lean) - 2 * DAMPING * FREQUENCY * velocity) * (dt / steps);
        lean += velocity * (dt / steps);
      }
      // Comes to a full stop, so that a parked view stays still.
      if (Math.abs(target - lean) < 1e-5 && Math.abs(velocity) < 1e-5) {
        lean = target;
        velocity = 0;
      }
      return lean;
    },
  };
}

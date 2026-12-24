// How the driver's hands go with the steering wheel. Angles in radians, + to the right.

// The hands hold on up to HOLD; past it they turn less and less, and the rim slips through them.
const HOLD = 0.9;
const FARTHEST = 1.35;
// Seconds a finger takes to pull a paddle and to come back.
const PULL = Object.freeze({ in: 0.07, out: 0.24 });

/** How far the hands have gone round for a wheel turned by `angle`. */
export function handAngle(angle) {
  const beyond = Math.abs(angle) - HOLD;
  if (beyond <= 0) return angle;
  const give = FARTHEST - HOLD;
  return Math.sign(angle) * (HOLD + give * (1 - Math.exp(-beyond / give)));
}

/**
 * The fingers at the paddles: update() takes the vehicle.js state and returns how far each has pulled,
 * 0..1. The right hand shifts up, the left one down.
 */
export function createPaddleFingers() {
  const pulled = { left: 0, right: 0 };
  let since = Infinity;
  let hand = 'right';
  let wasShifting = false;
  return {
    update({ shifting = false, shiftUp = true }, dt) {
      since += dt;
      if (shifting && !wasShifting) {
        since = 0;
        pulled[hand] = 0;
        hand = shiftUp ? 'right' : 'left';
      }
      wasShifting = shifting;
      const share = since < PULL.in ? since / PULL.in : Math.max(0, 1 - (since - PULL.in) / PULL.out);
      pulled[hand] = share * share * (3 - 2 * share);
      return pulled;
    },
  };
}

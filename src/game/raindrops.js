import { armAngle } from './wipers.js';

// Rain on a windscreen: drops land, sit, grow together, run once they are heavy enough or the wind is
// strong enough, leave beads behind them and are swept off by the wipers. In metres on the glass
// (world/windscreenShape.js); nothing here draws.

// Drops that land on a square metre each second, at rest and at speed, when the car runs into the rain.
const LANDING = Object.freeze([1100, 3000]);
const FULL_RUSH = 36;
// Radii of drops as they spread on the glass: most are small.
const SMALLEST = 0.001;
const LARGEST_LANDING = 0.0044;
const LARGEST = 0.0052;
// Radius at which gravity alone pulls a drop off its place on the slanting glass, and the speed (m/s) at
// which the wind up the glass just holds it.
const HEAVY = 0.0024;
const BALANCE_SPEED = 17;
const FASTEST = 1.5;
// How much of the wind goes to the side at the edge of the glass.
const OUTWARD = 0.75;
// Beads that a running drop leaves: metres between them and their size.
const BEAD_EVERY = 0.007;
const BEAD_SHARE = [0.2, 0.42];
// Seconds a drop lasts that nothing touches: the wind dries the small ones first.
const LIFE = Object.freeze([5, 14]);
const CELL = 0.012;
// The most drops a wiper lets go of where it turns.
const LET_GO = 9;

const lerp = (from, to, share) => from + (to - from) * share;

/** How fast a drop of a radius runs up the glass (m/s, negative: down) at a car's speed; 0 while it sticks. */
export function runningSpeed(radius, speed) {
  const lift = (speed / BALANCE_SPEED) ** 2 - 1;
  const pull = Math.abs(lift) * (radius / HEAVY) ** 2;
  if (pull <= 1) return 0;
  return Math.sign(lift) * Math.min(FASTEST, 0.4 * (Math.sqrt(pull) - 0.75));
}

/**
 * shape: windscreenShape(); most: how many drops there may be. The drops are the arrays x, y, radius, fade
 * (1 whole, 0 gone), vx and vy (m/s) and seed, of which those with a radius above 0 count.
 * `moved` marks those whose place changed since the last update().
 */
export function createRaindrops(shape, most, random = Math.random) {
  const field = () => new Float32Array(most);
  const drops = { x: field(), y: field(), radius: field(), fade: field(), vx: field(), vy: field(), seed: field(), moved: new Uint8Array(most) };
  const { x, y, radius, fade, vx, vy, seed, moved } = drops;
  const life = field();
  const sinceBead = field();
  const free = Array.from({ length: most }, (_, i) => most - 1 - i);
  const next = new Int32Array(most);
  const columns = Math.ceil((2 * shape.half(0)) / CELL) + 1;
  const rows = Math.ceil(shape.height / CELL) + 1;
  const first = new Int32Array(columns * rows);
  const area = shape.height * (shape.half(0) + shape.half(shape.height));
  let toLand = 0;
  let carried = [];

  const columnOf = (at) => Math.min(columns - 1, Math.max(0, Math.floor((at + shape.half(0)) / CELL)));
  const rowOf = (at) => Math.min(rows - 1, Math.max(0, Math.floor(at / CELL)));

  function remove(i) {
    radius[i] = 0;
    free.push(i);
  }

  function add(atX, atY, size) {
    // With no room left one of the others makes way.
    const i = free.length ? free.pop() : Math.floor(random() * most);
    x[i] = atX;
    y[i] = atY;
    radius[i] = size;
    vx[i] = vy[i] = 0;
    seed[i] = random();
    life[i] = fade[i] = 1;
    sinceBead[i] = 0;
    moved[i] = 1;
    // It joins its cell at the next step: the slot may still be listed in that of the drop before it.
    return i;
  }

  function sortIntoCells() {
    first.fill(-1);
    for (let i = 0; i < most; i++) {
      if (radius[i] <= 0) continue;
      const cell = rowOf(y[i]) * columns + columnOf(x[i]);
      next[i] = first[cell];
      first[cell] = i;
    }
  }

  /** Takes in the drops that one touches: the water adds up, so the radius grows with its cube root. */
  function absorb(i) {
    const column = columnOf(x[i]);
    const row = rowOf(y[i]);
    for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
      for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++) {
        for (let j = first[r * columns + c]; j >= 0; j = next[j]) {
          if (j === i || radius[j] <= 0 || radius[j] > radius[i]) continue;
          const reach = (radius[i] + radius[j]) * 0.85;
          if ((x[j] - x[i]) ** 2 + (y[j] - y[i]) ** 2 > reach * reach) continue;
          radius[i] = Math.min(LARGEST, Math.cbrt(radius[i] ** 3 + radius[j] ** 3));
          life[i] = 1;
          remove(j);
        }
      }
    }
  }

  function land(dt, rain, speed) {
    toLand += dt * rain * area * lerp(...LANDING, Math.min(1, speed / FULL_RUSH));
    for (; toLand >= 1; toLand--) {
      const atY = random() * shape.height;
      const i = add((2 * random() - 1) * shape.half(atY), atY, lerp(SMALLEST, LARGEST_LANDING, random() ** 3.2));
      absorb(i);
    }
  }

  function run(i, dt, speed, time) {
    const pace = runningSpeed(radius[i], speed);
    if (pace === 0) {
      vx[i] = vy[i] = 0;
      return;
    }
    // It creeps, stops and slips on by turns, and wanders to either side.
    const beat = time * (2.2 + 2 * seed[i]) + seed[i] * 40;
    const slip = 0.55 + 0.45 * Math.sin(beat) * Math.sin(beat * 2.3 + 1);
    const wander = 0.3 * Math.sin(beat * 1.7 + 2) + 0.12 * Math.sin(beat * 5.1);
    const outward = speed > BALANCE_SPEED ? (OUTWARD * x[i]) / shape.half(0) : 0;
    const ease = 1 - Math.exp(-10 * dt);
    vy[i] += (pace * slip - vy[i]) * ease;
    vx[i] += (Math.abs(pace) * slip * (outward + wander) - vx[i]) * ease;
    x[i] += vx[i] * dt;
    y[i] += vy[i] * dt;
    moved[i] = 1;
    life[i] = 1;
    if (y[i] < 0 || y[i] > shape.height || Math.abs(x[i]) > shape.half(y[i])) {
      remove(i);
      return;
    }
    absorb(i);
    sinceBead[i] += Math.hypot(vx[i], vy[i]) * dt;
    if (sinceBead[i] > BEAD_EVERY * (0.6 + seed[i])) {
      sinceBead[i] = 0;
      const bead = radius[i] * lerp(...BEAD_SHARE, random());
      radius[i] = Math.cbrt(radius[i] ** 3 - bead ** 3);
      // Behind it, clear of its edge, or it would be taken in again.
      const away = (radius[i] + bead) / Math.max(1e-6, Math.hypot(vx[i], vy[i]));
      add(x[i] - vx[i] * away, y[i] - vy[i] * away, bead);
    }
  }

  function wipe(arms, travel, previous) {
    arms.forEach((arm, k) => {
      const [now, before] = [armAngle(arm, travel), armAngle(arm, previous)];
      const [low, high] = [Math.min(now, before), Math.max(now, before)];
      for (let i = 0; i < most; i++) {
        if (radius[i] <= 0) continue;
        const across = arm.pivot[0] - x[i];
        const up = y[i] - arm.pivot[1];
        const away = Math.hypot(across, up);
        if (away < arm.from || away > arm.to) continue;
        const angle = Math.atan2(up, across);
        // As wide as the drop itself: the blade takes all that it touches.
        const wide = radius[i] / away;
        if (angle < low - wide || angle > high + wide) continue;
        carried[k] = (carried[k] ?? 0) + 1;
        remove(i);
      }
      // Where it turns at the top, the blade leaves some of the water it pushed there.
      if (travel < previous && carried[k] > 0) {
        for (let left = Math.min(LET_GO, Math.floor(carried[k] / 12)); left > 0; left--) {
          const reach = lerp(arm.from, arm.to, Math.sqrt(random()));
          const angle = arm.end + 0.012 + 0.02 * random();
          const at = [arm.pivot[0] - Math.cos(angle) * reach, arm.pivot[1] + Math.sin(angle) * reach];
          if (at[1] > 0 && at[1] < shape.height && Math.abs(at[0]) < shape.half(at[1])) add(...at, lerp(0.0012, 0.0024, random()));
        }
        carried[k] = 0;
      }
    });
  }

  let time = 0;
  return {
    drops,
    clear() {
      for (let i = 0; i < most; i++) if (radius[i] > 0) remove(i);
      carried = [];
      toLand = 0;
    },
    /** arms: wiperLayout(); travel and previous: how far the wipers are and were (createWipers().state). */
    update(dt, { rain, speed, arms, travel, previous }) {
      time += dt;
      moved.fill(0);
      sortIntoCells();
      for (let i = 0; i < most; i++) {
        if (radius[i] <= 0) continue;
        run(i, dt, speed, time);
        life[i] -= dt / lerp(...LIFE, Math.min(1, radius[i] / HEAVY));
        fade[i] = Math.min(1, life[i] * 5);
        if (radius[i] > 0 && life[i] <= 0) remove(i);
      }
      land(dt, rain, speed);
      if (travel !== previous) wipe(arms, travel, previous);
    },
  };
}

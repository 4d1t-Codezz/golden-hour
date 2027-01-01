// Lane changes of the traffic in a room. Every player's game works them out for itself from the shared
// clock, so nothing is sent and yet all see the same. Each car keeps the steady speed of its own lane;
// in some windows of time it crosses to the next lane and back, where the gap there lasts for all of it.

export const WINDOW = 11;
const SIGNAL = 1.1;
const CROSSING = 2.6;
const KEEPS_LANE = 0.35;
// Metres between the centres of two ordinary cars side by side in the plan, at the least.
export const CLEARANCE = 13;

/** A number from 0 to 1 that is the same on every computer. */
function chance(a, b) {
  let h = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
}

const ease = (t) => t * t * (3 - 2 * t);

/**
 * lanes: the lateral place of each lane. speedOf(lane): m/s. gap(d): the signed way along the loop.
 * mayCross(car): whether its kind changes lanes. extraLength(a, b): see traffic.js.
 */
export function createRoomTraffic({ cars, lanes, speedOf, gap, mayCross, extraLength }) {
  const byLane = lanes.map((_, lane) => cars.filter((car) => car.homeLane === lane));
  const plans = new Map();

  function isClear(car, lane, from) {
    const drift = (speedOf(lane) - speedOf(car.homeLane)) * WINDOW;
    return byLane[lane].every((other) => {
      const start = gap(other.initial + speedOf(lane) * from - car.initial - speedOf(car.homeLane) * from);
      const end = start + drift;
      const needed = CLEARANCE + extraLength(car, other);
      return Math.min(start, end) > needed || Math.max(start, end) < -needed;
    });
  }

  function laneInWindow(car, index) {
    const plan = plans.get(car.id);
    if (plan?.index === index) return plan.lane;
    // All who cross in one window go the same way, so no two lanes empty into the same one.
    const lane = car.homeLane + (chance(index, 7) < 0.5 ? -1 : 1);
    const crosses = lanes[lane] !== undefined && mayCross(car) && chance(car.id, index) > KEEPS_LANE && isClear(car, lane, index * WINDOW);
    plans.set(car.id, { index, lane: crosses ? lane : null });
    return crosses ? lane : null;
  }

  /** Puts `car` where it is `seconds` after the room opened. */
  function place(car, seconds) {
    const home = car.homeLane;
    car.speed = speedOf(home);
    car.s = car.initial + car.speed * seconds;
    const index = Math.floor(seconds / WINDOW);
    const away = laneInWindow(car, index);
    Object.assign(car, { lane: home, lateral: lanes[home], merge: null, crossSpeed: 0 });
    if (away === null) return;
    const time = seconds - index * WINDOW;
    const returning = time >= WINDOW - SIGNAL - CROSSING;
    const since = returning ? time - (WINDOW - SIGNAL - CROSSING) : time;
    const [from, to] = returning ? [away, home] : [home, away];
    const t = Math.min(1, Math.max(0, (since - SIGNAL) / CROSSING));
    const shift = lanes[to] - lanes[from];
    car.lateral = lanes[from] + shift * ease(t);
    car.lane = t < 1 ? from : to;
    if (t >= 1) return;
    car.merge = { lane: to, time: since };
    car.crossSpeed = (shift * 6 * t * (1 - t)) / CROSSING;
  }
  return { place };
}

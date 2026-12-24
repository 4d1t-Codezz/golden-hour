// What each traffic vehicle is, decided by its stable id so every client in a room agrees. The
// simulation needs the size (spacing, contact) and the renderer needs the model.
const CAR = { halfX: 0.91, halfZ: 2.23, wheelRadius: 0.34 };
const SEDAN = { halfX: 0.915, halfZ: 2.4, wheelRadius: 0.33 };
/** `share` weighs how often a kind is met; `heavy` vehicles stay in their lane, out of the fast ones. */
export const TRAFFIC_TYPES = Object.freeze({
  suv: { ...CAR, share: 13 },
  electric: { ...CAR, share: 9 },
  'm4-coupe': { ...CAR, share: 2 },
  sedan: { ...SEDAN, share: 14 },
  taxi: { ...SEDAN, share: 3 },
  hatchback: { halfX: 0.895, halfZ: 2.1, wheelRadius: 0.315, share: 9 },
  pickup: { halfX: 1.02, halfZ: 2.93, wheelRadius: 0.405, share: 13 },
  'large-suv': { halfX: 1.02, halfZ: 2.68, wheelRadius: 0.4, share: 9 },
  minivan: { halfX: 0.995, halfZ: 2.58, wheelRadius: 0.345, share: 7 },
  classic: { halfX: 0.94, halfZ: 2.37, wheelRadius: 0.32, share: 1.5 },
  van: { halfX: 1.0, halfZ: 2.95, wheelRadius: 0.36, share: 9 },
  truck: { halfX: 1.22, halfZ: 3.9, wheelRadius: 0.46, share: 9, heavy: true },
  bus: { halfX: 1.27, halfZ: 6.1, wheelRadius: 0.455, share: 2, heavy: true },
  semi: { halfX: 1.28, halfZ: 9.5, wheelRadius: 0.5, share: 6, heavy: true },
});
export const CAR_HALF_LENGTH = CAR.halfZ;

/** Lanes left of this one are the fast lanes, where heavy vehicles do not drive. */
export const FIRST_HEAVY_LANE = 2;

/** Scrambles the id so neighbouring slots do not repeat the same vehicle or colour. */
export function trafficSeed(id) {
  const hash = Math.imul(id + 1, 0x9e3779b1);
  return Math.imul(hash ^ (hash >>> 16), 0x85ebca6b) >>> 0;
}

/** Vehicles in the order they follow each other in a lane, before the order repeats. */
const ROW = 240;
/** This many vehicles in front and behind are all of other kinds. */
const APART = 3;

/**
 * Deals out one lane's vehicles. Each place goes to the kind that is furthest behind its share, give or
 * take some chance, so that the mix is right on every stretch of road and never repeats itself nearby.
 */
function dealRow(lane) {
  const kinds = Object.keys(TRAFFIC_TYPES).filter((kind) => lane >= FIRST_HEAVY_LANE || !TRAFFIC_TYPES[kind].heavy);
  const total = kinds.reduce((sum, kind) => sum + TRAFFIC_TYPES[kind].share, 0);
  const owed = new Map(kinds.map((kind) => [kind, 0]));
  const row = [];
  for (let place = 0; place < ROW; place++) {
    const isNear = (kind) => row.slice(-APART).includes(kind) || (place >= ROW - APART && row.slice(0, place + APART + 1 - ROW).includes(kind));
    let next = null;
    let most = -Infinity;
    for (const [index, kind] of kinds.entries()) {
      owed.set(kind, owed.get(kind) + TRAFFIC_TYPES[kind].share / total);
      const chance = trafficSeed((lane * ROW + place) * kinds.length + index) / 2 ** 32;
      const claim = owed.get(kind) + 0.8 * chance;
      if (claim > most && !isNear(kind)) [next, most] = [kind, claim];
    }
    owed.set(next, owed.get(next) - 1);
    row.push(next);
  }
  return row;
}
const rows = new Map();

export function trafficModel(id, lane) {
  if (!rows.has(lane)) rows.set(lane, dealRow(lane));
  return rows.get(lane)[id % ROW];
}

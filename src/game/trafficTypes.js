// What each traffic vehicle is, decided by its stable id so every client in a room agrees. The
// simulation needs the size (spacing, contact) and the renderer needs the model.
const CAR = { halfX: 0.91, halfZ: 2.23, wheelRadius: 0.34 };
export const TRAFFIC_TYPES = Object.freeze({
  suv: CAR,
  electric: CAR,
  'm4-coupe': CAR,
  van: { halfX: 1.0, halfZ: 2.95, wheelRadius: 0.36 },
  truck: { halfX: 1.22, halfZ: 3.9, wheelRadius: 0.46 },
});
export const CAR_HALF_LENGTH = CAR.halfZ;

/** Lanes left of this one are the fast lanes, where box trucks do not drive. */
const FIRST_TRUCK_LANE = 2;

/** Scrambles the id so neighbouring slots do not repeat the same vehicle or colour. */
export function trafficSeed(id) {
  const hash = Math.imul(id + 1, 0x9e3779b1);
  return Math.imul(hash ^ (hash >>> 16), 0x85ebca6b) >>> 0;
}

export function trafficModel(id, lane) {
  if (id % 11 === 0) return 'm4-coupe';
  const roll = (trafficSeed(id) >>> 24) % 100;
  if (roll < 14) return lane >= FIRST_TRUCK_LANE ? 'truck' : 'suv';
  if (roll < 32) return 'van';
  return roll < 66 ? 'suv' : 'electric';
}

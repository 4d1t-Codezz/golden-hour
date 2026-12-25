import { BILLBOARD_SIGNS, PYLON_SIGNS } from './citySigns.js';
import { ASPHALT_LOT, CONCRETE_APRON, LAWN, METAL_TRIM, STEEL } from './facadeLooks.js';
import { FINISH } from './facadeRecords.js';
import { LOT_LAMP_SPACING, STALL_WIDTH } from './facadeMaterial.js';
import { SURFACE } from './facadeSurfaces.js';
import { LOT_LAMP_HEIGHT, parkCar } from './parkedCars.js';
import { contains, oriented, rectangle, widened } from './planShapes.js';
import { sceneryRandom } from './random.js';

/** Two rows of stalls and the aisle between them. */
const PARKING_MODULE = 17.5;
// The verge rolls a few centimetres; lots lie just above it.
const LOT_Y = 0.08;
const WALK_Y = 0.13;
/** Stalls from one planted island to the next: as far apart as the lamps, and midway between them. */
const ISLAND_EVERY = LOT_LAMP_SPACING / STALL_WIDTH;
/** Metres between trees on a lawn. */
const LAWN_TREES = 11;
const ISLAND = Object.freeze({ width: STALL_WIDTH - 0.5, depth: 4.9, kerb: 0.15 });
/** Plots, as cityPlan.js names them, with shop windows along the front. */
const SHOPS = ['stripMall', 'bigBox', 'diner'];

/** Records every lot shares. */
export function lotRecords(add) {
  return {
    walk: add({ ...CONCRETE_APRON }),
    shopWalk: add({ ...CONCRETE_APRON, glow: 0.42, warmth: 0.45 }),
    apron: add({ ...CONCRETE_APRON, wall: [0.2, 0.195, 0.185], surface: SURFACE.STAINED }),
    lawn: add({ ...LAWN }),
    steel: add({ ...STEEL }),
    trim: add({ ...METAL_TRIM }),
    lamp: add({ finish: FINISH.GLOW, wall: [1, 0.86, 0.66], scale: 5 }),
    pylon: add({ finish: FINISH.SIGN, wall: [0.3, 0.3, 0.3], scale: 1.6 }),
    billboard: add({ finish: FINISH.SIGN, wall: [0.3, 0.3, 0.3], scale: 0.85 }),
  };
}

/**
 * Metres along the freeway (u) and away from it (v), both from the middle of a lot's kerb, to [x, z];
 * with the direction of v.
 */
function lotPlan({ side, station, along, kerb }, track) {
  const origin = track.lanePose(station, side * kerb);
  const away = [-along[1] * side, along[0] * side];
  return { away, at: (u, v) => [origin.x + along[0] * u + away[0] * v, origin.z + along[1] * u + away[1] * v] };
}

/** The car park in front of a building: how many modules deep, each how deep, and the middle of each row of stalls. */
function lotRows({ set }) {
  const paved = set - 1.8 - 1.9;
  const modules = Math.max(1, Math.round(paved / PARKING_MODULE));
  const module = paved / modules;
  // Rows sit against the two long sides of each module, nose to the edge.
  const rows = Array.from({ length: modules * 2 }, (_, row) => 1.9 + Math.floor(row / 2) * module + (row % 2 ? module * 0.845 : module * 0.155));
  return { modules, module, rows };
}

/**
 * Planted islands that take the place of a stall here and there in a car park, or a row of beds where a
 * lawn lies in front of the building: { row, stall, centre }.
 * `isTaken(x, z)` marks ground that must stay open, such as a driveway.
 */
export function planLotIslands(lot, track, isTaken) {
  const { at } = lotPlan(lot, track);
  const half = lot.width / 2;
  if (!lot.cars) {
    const beds = Math.floor(lot.width / LAWN_TREES);
    return Array.from({ length: beds }, (_, stall) => ({ row: 0, stall, centre: at(-half + ((stall + 0.5) * lot.width) / beds, lot.set * 0.45) }))
      .filter(({ centre }) => !isTaken(...centre));
  }
  const islands = [];
  lotRows(lot).rows.forEach((v, row) => {
    for (let stall = 0; stall < Math.floor(lot.width / STALL_WIDTH); stall += ISLAND_EVERY) {
      const u = -half + (stall + 0.5) * STALL_WIDTH;
      // The tall sign stands among the first row, near one end.
      if (row === 0 && lot.pylon && Math.abs(Math.abs(u) - (half - 5)) < 3) continue;
      const centre = at(u, v);
      const ends = [-1, 0, 1].map((end) => at(u, v + (end * ISLAND.depth) / 2));
      if (!ends.some((end) => isTaken(...end))) islands.push({ row, stall, centre });
    }
  });
  return islands;
}

/**
 * Paves one plot in `geometry` and adds the cars that stand on it to `cars`. Tall signs go into
 * `signs`, since those show in the wet road as well. `lot.islands` are planLotIslands()'s.
 */
export function layLot(lot, track, { geometry, signs, add, cars }, shared) {
  const random = sceneryRandom(lot.seed * 13 + 1);
  const { kind, side, along, width, set, depth, islands = [] } = lot;
  const { at, away } = lotPlan(lot, track);
  const flat = (u0, u1, v0, v1, y, record, cell = [1, 1]) => {
    const corners = [[u0, v0], [u1, v0], [u0, v1], [u1, v1]].map(([u, v]) => {
      const [x, z] = at(u, v);
      return [x, y, z, (u + width / 2) / cell[0], (v - 1.9) / cell[1]];
    });
    // Seen from above the lot runs the other way round on each side of the freeway.
    const seen = side < 0 ? corners : [corners[1], corners[0], corners[3], corners[2]];
    geometry.quad(seen, [0, 1, 0], ...cell, record);
  };
  const half = width / 2;
  flat(-half - 1, half + 1, 0, 1.9, WALK_Y, shared.walk);
  flat(-half - 1, half + 1, set - 1.8, set + depth + 3, WALK_Y, depth ? shared.walk : shared.apron);
  // Light from the shop windows and from under the canopy lies on the pavement in front of them.
  if (SHOPS.includes(kind)) flat(-half, half, set - 1.8, set, WALK_Y + 0.02, shared.shopWalk);
  if (!lot.cars) {
    // Apartments and garages keep their cars behind; a lawn lies in front.
    flat(-half - 1, half + 1, 1.9, set - 1.8, LOT_Y, shared.lawn);
    return;
  }
  const { modules, module, rows } = lotRows(lot);
  const age = random.between(0.75, 1.5);
  const asphalt = add({ ...ASPHALT_LOT, scale: module, seed: lot.seed % 997, wall: ASPHALT_LOT.wall.map((share) => share * age) });
  flat(-half - 1, half + 1, 1.9, set - 1.8, LOT_Y, asphalt);

  const stalls = Math.floor(width / STALL_WIDTH);
  for (const [row, v] of rows.entries()) {
    for (let stall = 0; stall < stalls; stall++) {
      // The rows behind the first two are hidden by them from the freeway.
      if (!random.chance(row < 2 ? lot.cars : lot.cars * 0.16)) continue;
      if (islands.some((island) => island.row === row && island.stall === stall)) continue;
      const u = -half + (stall + 0.5) * STALL_WIDTH + random.between(-0.12, 0.12);
      const spot = at(u, v + random.between(-0.3, 0.3));
      const nose = random.chance(0.5) ? away : away.map((c) => -c);
      cars.push(inBay(spot, LOT_Y, nose, at(...nearestLamp(u, v, module, [-half, 1.9])), random));
    }
  }
  for (const { centre } of islands) raiseIsland(geometry, centre, along, shared);
  const lampRow = 1.9 + Math.floor(modules / 2) * module;
  for (let u = LOT_LAMP_SPACING / 2; u < width; u += LOT_LAMP_SPACING) raiseLotLamp(geometry, at(u - half, lampRow), along, shared);
  if (lot.pylon) raisePylon(signs, at((random.chance(0.5) ? -1 : 1) * (half - 5), 4), along, random, shared);
  if (lot.billboard) raiseBillboard(signs, at(random.between(-0.3, 0.3) * width, 6), along, side, random, shared);
}

/** Middle of the pool of light that the lot's shader draws nearest to a place; `corner` is where it starts to count. */
function nearestLamp(u, v, module, [left, front]) {
  return [left + (Math.floor((u - left) / LOT_LAMP_SPACING) + 0.5) * LOT_LAMP_SPACING, front + Math.round((v - front) / module) * module];
}

function inBay([x, z], y, nose, lamp, random) {
  return parkCar({ x, y, z, heading: Math.atan2(...nose), lamp }, [random.next(), random.next()]);
}

/** The pavement along a surveyed building's walls, and the outer edge of the planting beside it, metres from the wall. */
const YARD_WALK = 1.7;
const YARD_PLANTING = 3.7;
/** A yard needs this margin, all told, to hold a row of stalls outside the planting. */
const YARD_WITH_STALLS = 18;
const YARD_CARS = 4;

/**
 * The ground round a surveyed building: a pavement along its walls, planting, and marked stalls with
 * a few cars, added to `cars`, on the side toward the freeway where there is room. `isFree` is
 * planCity()'s.
 */
export function layYard({ ring, seed, front, yard, height }, { geometry, add, isFree, cars }, shared) {
  const { centre, along, width, depth, margin } = yard;
  // Yards of neighbours overlap, so each lies a hair lower than the next.
  const y = LOT_Y - 0.012 * (1 + (seed % 6));
  const outline = rectangle(centre, along, width, depth);
  if (height > 48) {
    // The plaza of a tower.
    geometry.cap(outline, y, shared.walk);
    return;
  }
  const hasStalls = isPavedYard({ yard, height });
  if (hasStalls) parkOn(outline);
  else geometry.cap(outline, y, shared.lawn);
  if (hasStalls) geometry.cap(widened(ring, YARD_PLANTING), y + 0.045, shared.lawn);
  geometry.cap(widened(ring, Math.min(YARD_WALK, margin * 0.3)), y + 0.07, shared.walk);

  function parkOn([a, b, c, d]) {
    const random = sceneryRandom(seed * 17 + 3);
    const across = [-along[1], along[0]];
    // Metres along and across the yard from one corner, on which the shader draws its stalls.
    const local = ([x, z]) => [along, across].map(([ax, az], i) => (x - centre[0]) * ax + (z - centre[1]) * az + [width, depth][i] / 2);
    const modules = Math.max(1, Math.round(depth / PARKING_MODULE));
    const module = depth / modules;
    const age = random.between(0.85, 1.6);
    const asphalt = add({ ...ASPHALT_LOT, scale: module, seed: seed % 997, wall: ASPHALT_LOT.wall.map((share) => share * age) });
    geometry.quad([a, b, d, c].map((corner) => [corner[0], y, corner[1], ...local(corner)]), [0, 1, 0], 1, 1, asphalt);

    const at = (u, v) => [0, 1].map((axis) => centre[axis] + along[axis] * u + across[axis] * v);
    const kept = widened(ring, YARD_PLANTING + 2.4);
    const stalls = [];
    for (let row = 0; row < modules * 2; row++) {
      const v = Math.floor(row / 2) * module + (row % 2 ? module * 0.845 : module * 0.155) - depth / 2;
      for (let stall = 1; stall < Math.floor(width / STALL_WIDTH) - 1; stall++) {
        const u = (stall + 0.5) * STALL_WIDTH - width / 2;
        const spot = at(u, v);
        const isInFront = (spot[0] - centre[0]) * front[0] + (spot[1] - centre[1]) * front[1] > 0;
        // Room for the longest car and some air round it.
        if (isInFront && !contains(kept, ...spot) && isFree(rectangle(spot, across, 6.6, 2.7))) stalls.push({ spot, lamp: at(...nearestLamp(u, v, module, [-width / 2, -depth / 2])) });
      }
    }
    for (let car = 0; car < YARD_CARS && stalls.length; car++) {
      const [{ spot, lamp }] = stalls.splice(Math.floor(random.next() * stalls.length), 1);
      cars.push(inBay(spot, y, random.chance(0.5) ? across : across.map((share) => -share), lamp, random));
    }
  }
}

/** A bed of grass inside a concrete kerb. */
function raiseIsland(geometry, centre, along, { walk, lawn }) {
  const outside = rectangle(centre, along, ISLAND.width, ISLAND.depth);
  outside.forEach((a, i) => geometry.band(a, outside[(i + 1) % 4], LOT_Y, LOT_Y + ISLAND.kerb, walk));
  geometry.cap(outside, LOT_Y + ISLAND.kerb, walk);
  geometry.cap(rectangle(centre, along, ISLAND.width - 0.34, ISLAND.depth - 0.34), LOT_Y + ISLAND.kerb + 0.02, lawn);
}

/** Whether the ground round a surveyed building is paved for cars. */
export const isPavedYard = ({ yard, height }) => Boolean(yard) && height <= 48 && yard.margin >= YARD_WITH_STALLS;

/** A lamp over the stalls, where the lot shader puts its pools of light. */
function raiseLotLamp(geometry, centre, along, { steel, lamp }) {
  post(geometry, centre, along, 0.16, LOT_Y, LOT_LAMP_HEIGHT, steel);
  const head = rectangle(centre, along, 1.5, 0.4);
  head.forEach((a, i) => geometry.band(a, head[(i + 1) % 4], LOT_LAMP_HEIGHT, LOT_LAMP_HEIGHT + 0.16, steel));
  geometry.cap(head, LOT_LAMP_HEIGHT, lamp, false);
}

function post(geometry, centre, along, width, bottom, top, record) {
  const ring = rectangle(centre, along, width, width);
  ring.forEach((a, i) => geometry.band(a, ring[(i + 1) % 4], bottom, top, record));
}

/** A lit face on each side of a thin cabinet, square to `facing`. */
function cabinet(geometry, centre, facing, width, bottom, height, thick, sign, face, casing) {
  const across = [-facing[1], facing[0]];
  const ring = rectangle(centre, across, width, thick);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % 4];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) > thick * 1.5;
    if (!long) {
      geometry.band(a, b, bottom, bottom + height, casing);
      return;
    }
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    geometry.quad(
      [
        [a[0], bottom, a[1], sign.left, sign.bottom], [b[0], bottom, b[1], sign.right, sign.bottom],
        [a[0], bottom + height, a[1], sign.left, sign.top], [b[0], bottom + height, b[1], sign.right, sign.top],
      ],
      [-(b[1] - a[1]) / span, 0, (b[0] - a[0]) / span], 1, 1, face,
    );
  });
  geometry.cap(ring, bottom, casing, false);
}

function raisePylon(geometry, centre, along, random, { steel, pylon }) {
  const size = random.between(3.4, 4.8);
  const bottom = random.pick([4.5, 7, 11, 14]);
  post(geometry, centre, along, 0.5, LOT_Y, bottom, steel);
  cabinet(geometry, centre, along, size, bottom, size, 0.7, random.pick(PYLON_SIGNS), pylon, steel);
}

function raiseBillboard(geometry, centre, along, side, random, { steel, trim, billboard }) {
  const bottom = random.between(9, 13);
  const width = 14.6;
  const height = width / 3.2;
  post(geometry, centre, along, 1.1, LOT_Y, bottom + height * 0.6, steel);
  // Turned a little toward the traffic.
  const turn = side * 0.22;
  const facing = [along[0] * Math.cos(turn) - along[1] * Math.sin(turn), along[1] * Math.cos(turn) + along[0] * Math.sin(turn)];
  cabinet(geometry, centre, facing, width, bottom, height, 1.3, random.pick(BILLBOARD_SIGNS), billboard, trim);
  const deck = oriented(rectangle(centre, [-facing[1], facing[0]], width, 3));
  geometry.cap(deck, bottom - 0.1, steel, false);
}

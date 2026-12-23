import { BILLBOARD_SIGNS, PYLON_SIGNS } from './citySigns.js';
import { ASPHALT_LOT, CONCRETE_APRON, LAWN, METAL_TRIM, STEEL } from './facadeLooks.js';
import { CAR_PART, CAR_PART_SPAN, FINISH } from './facadeRecords.js';
import { LOT_LAMP_SPACING, STALL_WIDTH } from './facadeMaterial.js';
import { SURFACE } from './facadeSurfaces.js';
import { contains, oriented, rectangle, widened } from './planShapes.js';
import { sceneryRandom } from './random.js';

/** Two rows of stalls and the aisle between them. */
const PARKING_MODULE = 17.5;
// The verge rolls a few centimetres; lots lie just above it.
const LOT_Y = 0.08;
const WALK_Y = 0.13;

/** Paints as common as they are on the road: mostly white, silver, grey and black. */
const CAR_PAINTS = [
  [0.62, 0.62, 0.6], [0.6, 0.59, 0.55], [0.46, 0.47, 0.48], [0.4, 0.4, 0.4], [0.27, 0.28, 0.3], [0.14, 0.145, 0.155],
  [0.03, 0.031, 0.035], [0.2, 0.025, 0.02], [0.03, 0.055, 0.12], [0.1, 0.13, 0.17], [0.3, 0.26, 0.19], [0.075, 0.09, 0.075],
];
// Lamps on the lot light the cars from above; the city's own street glow is far weaker.
const LOT_LIGHT = 0.42;

/** Records every lot shares. */
export function lotRecords(add) {
  return {
    walk: add({ ...CONCRETE_APRON }),
    apron: add({ ...CONCRETE_APRON, wall: [0.2, 0.195, 0.185], surface: SURFACE.STAINED }),
    lawn: add({ ...LAWN }),
    steel: add({ ...STEEL }),
    trim: add({ ...METAL_TRIM }),
    lamp: add({ finish: FINISH.GLOW, wall: [1, 0.86, 0.66], scale: 5 }),
    pylon: add({ finish: FINISH.SIGN, wall: [0.3, 0.3, 0.3], scale: 1.6 }),
    billboard: add({ finish: FINISH.SIGN, wall: [0.3, 0.3, 0.3], scale: 0.85 }),
    paints: CAR_PAINTS.map((wall) => add({ finish: FINISH.PLAIN, wall, surface: SURFACE.STUCCO, gloss: 0.8, soil: 0, glow: LOT_LIGHT })),
    bodies: CAR_PAINTS.map((wall) => add({ finish: FINISH.CAR, wall, surface: SURFACE.STUCCO, gloss: 0.8, soil: 0, glow: LOT_LIGHT })),
    shade: add({ finish: FINISH.PLAIN, wall: [0.022, 0.022, 0.022], surface: SURFACE.STUCCO, soil: 0 }),
  };
}

/**
 * Paves one plot and stands its cars on it, in `geometry`. Tall signs go into `signs`, since those
 * show in the wet road as well.
 */
export function layLot(lot, track, { geometry, signs, add }, shared) {
  const random = sceneryRandom(lot.seed * 13 + 1);
  const { side, station, along, width, set, depth, kerb } = lot;
  // Local plan: u runs along the freeway, v away from it, both in metres from the kerb's middle.
  const origin = track.lanePose(station, side * kerb);
  const away = [-along[1] * side, along[0] * side];
  const at = (u, v) => [origin.x + along[0] * u + away[0] * v, origin.z + along[1] * u + away[1] * v];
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
  const paved = set - 1.8 - 1.9;
  if (!lot.cars) {
    // Apartments and garages keep their cars behind; a lawn lies in front.
    flat(-half - 1, half + 1, 1.9, set - 1.8, LOT_Y, shared.lawn);
    return;
  }
  const modules = Math.max(1, Math.round(paved / PARKING_MODULE));
  const module = paved / modules;
  const age = random.between(0.75, 1.5);
  const asphalt = add({ ...ASPHALT_LOT, scale: module, seed: lot.seed % 997, wall: ASPHALT_LOT.wall.map((share) => share * age) });
  flat(-half - 1, half + 1, 1.9, set - 1.8, LOT_Y, asphalt);

  const stalls = Math.floor(width / STALL_WIDTH);
  for (let row = 0; row < modules * 2; row++) {
    // Rows sit against the two long sides of each module, nose to the edge.
    const v = 1.9 + Math.floor(row / 2) * module + (row % 2 ? module * 0.845 : module * 0.155);
    for (let stall = 0; stall < stalls; stall++) {
      // The rows behind the first two are hidden by them from the freeway.
      if (!random.chance(row < 2 ? lot.cars : lot.cars * 0.16)) continue;
      const u = -half + (stall + 0.5) * STALL_WIDTH + random.between(-0.12, 0.12);
      parkCar(geometry, at(u, v + random.between(-0.3, 0.3)), random.chance(0.5) ? away : away.map((c) => -c), random, shared);
    }
  }
  const lampRow = 1.9 + Math.floor(modules / 2) * module;
  for (let u = LOT_LAMP_SPACING / 2; u < width; u += LOT_LAMP_SPACING) raiseLotLamp(geometry, at(u - half, lampRow), along, shared);
  if (lot.pylon) raisePylon(signs, at((random.chance(0.5) ? -1 : 1) * (half - 5), 4), along, random, shared);
  if (lot.billboard) raiseBillboard(signs, at(random.between(-0.3, 0.3) * width, 6), along, side, random, shared);
}

/** The pavement along a surveyed building's walls, and the outer edge of the planting beside it, metres from the wall. */
const YARD_WALK = 1.7;
const YARD_PLANTING = 3.7;
/** A yard needs this margin, all told, to hold a row of stalls outside the planting. */
const YARD_WITH_STALLS = 18;
const YARD_CARS = 4;

/**
 * The ground round a surveyed building: a pavement along its walls, planting, and marked stalls with
 * a few cars on the side toward the freeway where there is room. `isFree` is planCity()'s.
 */
export function layYard({ ring, seed, front, yard, height }, { geometry, add, isFree }, shared) {
  const { centre, along, width, depth, margin } = yard;
  // Yards of neighbours overlap, so each lies a hair lower than the next.
  const y = LOT_Y - 0.012 * (1 + (seed % 6));
  const outline = rectangle(centre, along, width, depth);
  if (height > 48) {
    // The plaza of a tower.
    geometry.cap(outline, y, shared.walk);
    return;
  }
  const hasStalls = margin >= YARD_WITH_STALLS;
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

    const kept = widened(ring, YARD_PLANTING + 2.4);
    const stalls = [];
    for (let row = 0; row < modules * 2; row++) {
      const v = Math.floor(row / 2) * module + (row % 2 ? module * 0.845 : module * 0.155) - depth / 2;
      for (let stall = 1; stall < Math.floor(width / STALL_WIDTH) - 1; stall++) {
        const u = (stall + 0.5) * STALL_WIDTH - width / 2;
        const spot = [centre[0] + along[0] * u + across[0] * v, centre[1] + along[1] * u + across[1] * v];
        const isInFront = (spot[0] - centre[0]) * front[0] + (spot[1] - centre[1]) * front[1] > 0;
        // Room for the longest car and some air round it.
        if (isInFront && !contains(kept, ...spot) && isFree(rectangle(spot, across, 6.6, 2.7))) stalls.push(spot);
      }
    }
    for (let car = 0; car < YARD_CARS && stalls.length; car++) {
      const [spot] = stalls.splice(Math.floor(random.next() * stalls.length), 1);
      parkCar(geometry, spot, random.chance(0.5) ? across : across.map((share) => -share), random, shared);
    }
  }
}

/** Side views, metres: where the cabin starts and ends (share of the length, nose at .5) at its foot and its roof. */
const CAR_SHAPES = [
  { length: 4.75, width: 1.84, belt: 0.82, roof: 1.44, foot: [-0.42, 0.23], top: [-0.24, 0.05] },
  { length: 4.7, width: 1.92, belt: 1, roof: 1.72, foot: [-0.49, 0.25], top: [-0.42, 0.1] },
  { length: 5.8, width: 2, belt: 1.08, roof: 1.9, foot: [-0.08, 0.27], top: [-0.05, 0.14] },
];

/** A car seen from across a lot. The shader draws the wheels, doors, lamps and windows on its faces. */
function parkCar(geometry, centre, heading, random, { paints, bodies, shade }) {
  const { length, width, belt, roof, foot, top } = random.pick(CAR_SHAPES);
  const colour = Math.floor(random.next() * paints.length);
  const [paint, body] = [paints[colour], bodies[colour]];
  const outline = ([from, to], wide) => {
    const middle = ((from + to) / 2) * length;
    return rectangle([centre[0] + heading[0] * middle, centre[1] + heading[1] * middle], heading, (to - from) * length, wide);
  };
  const ahead = ([nx, nz]) => nx * heading[0] + nz * heading[1];
  const sides = outline([-0.5, 0.5], width);
  geometry.cap(outline([-0.51, 0.51], width + 0.1), LOT_Y + 0.02, shade);
  const shoulder = belt * 0.72;
  const deck = outline([-0.475, 0.465], width - 0.2);
  slopeTo(geometry, sides, LOT_Y, sides, shoulder, body, (normal) => (Math.abs(ahead(normal)) < 0.5 ? CAR_PART.SIDE : ahead(normal) > 0 ? CAR_PART.FRONT : CAR_PART.REAR));
  slopeTo(geometry, sides, shoulder, deck, belt, paint);
  geometry.cap(deck, belt, paint);
  const [base, crown] = [outline(foot, width - 0.24), outline(top, width - 0.5)];
  slopeTo(geometry, base, belt, crown, roof, body, (normal) => (Math.abs(ahead(normal)) < 0.5 ? CAR_PART.WINDOWS : CAR_PART.WINDSCREEN));
  geometry.cap(crown, roof, paint);
}

/**
 * Four faces from one outline to another above it, upright or leaning in. Each is one cell, and
 * `partOf(outward)` says which part of a car it is.
 */
function slopeTo(geometry, foot, bottom, head, top, record, partOf = () => 0) {
  for (let i = 0; i < 4; i++) {
    const [a, b] = [foot[i], foot[(i + 1) % 4]];
    const [c, d] = [head[i], head[(i + 1) % 4]];
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const rise = top - bottom;
    const run = ((a[0] + b[0] - c[0] - d[0]) * -(b[1] - a[1]) + (a[1] + b[1] - c[1] - d[1]) * (b[0] - a[0])) / (2 * span);
    const lean = Math.hypot(run, rise);
    const outward = [-(b[1] - a[1]) / span, (b[0] - a[0]) / span];
    const normal = [outward[0] * (rise / lean), run / lean, outward[1] * (rise / lean)];
    const [low, high] = CAR_PART_SPAN.map((share) => partOf(outward) + share);
    geometry.quad([[a[0], bottom, a[1], 0, low], [b[0], bottom, b[1], 1, low], [c[0], top, c[1], 0, high], [d[0], top, d[1], 1, high]], normal, span, lean, record);
  }
}

/** A lamp over the stalls, where the lot shader puts its pools of light. */
function raiseLotLamp(geometry, centre, along, { steel, lamp }) {
  post(geometry, centre, along, 0.16, LOT_Y, 8.6, steel);
  const head = rectangle(centre, along, 1.5, 0.4);
  head.forEach((a, i) => geometry.band(a, head[(i + 1) % 4], 8.6, 8.76, steel));
  geometry.cap(head, 8.6, lamp, false);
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

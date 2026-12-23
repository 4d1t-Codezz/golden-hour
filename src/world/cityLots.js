import { BILLBOARD_SIGNS, PYLON_SIGNS } from './citySigns.js';
import { ASPHALT_LOT, CONCRETE_APRON, METAL_TRIM, STEEL } from './facadeLooks.js';
import { FINISH } from './facadeRecords.js';
import { LOT_LAMP_SPACING, STALL_WIDTH } from './facadeMaterial.js';
import { SURFACE } from './facadeSurfaces.js';
import { oriented, rectangle } from './planShapes.js';
import { sceneryRandom } from './random.js';

/** Two rows of stalls and the aisle between them. */
const PARKING_MODULE = 17.5;
const LOT_Y = 0.02;
const WALK_Y = 0.07;

const CAR_PAINTS = [
  [0.55, 0.55, 0.54], [0.5, 0.5, 0.5], [0.3, 0.31, 0.32], [0.16, 0.165, 0.17], [0.035, 0.036, 0.04],
  [0.05, 0.05, 0.055], [0.3, 0.025, 0.02], [0.03, 0.075, 0.2], [0.22, 0.2, 0.165], [0.05, 0.09, 0.075],
];

/** Records every lot shares. */
export function lotRecords(add) {
  return {
    walk: add({ ...CONCRETE_APRON }),
    apron: add({ ...CONCRETE_APRON, wall: [0.2, 0.195, 0.185], surface: SURFACE.STAINED }),
    steel: add({ ...STEEL }),
    trim: add({ ...METAL_TRIM }),
    lamp: add({ finish: FINISH.GLOW, wall: [1, 0.86, 0.66], scale: 5 }),
    pylon: add({ finish: FINISH.SIGN, wall: [0.3, 0.3, 0.3], scale: 1.6 }),
    billboard: add({ finish: FINISH.SIGN, wall: [0.3, 0.3, 0.3], scale: 0.85 }),
    paints: CAR_PAINTS.map((wall) => add({ finish: FINISH.PLAIN, wall, surface: SURFACE.STUCCO, gloss: 0.8, soil: 0 })),
    carGlass: add({ finish: FINISH.PLAIN, wall: [0.02, 0.022, 0.025], surface: SURFACE.STUCCO, gloss: 1, soil: 0 }),
    tyres: add({ finish: FINISH.PLAIN, wall: [0.022, 0.022, 0.022], surface: SURFACE.STUCCO, soil: 0 }),
  };
}

/** Paves one plot and stands its cars and signs on it. */
export function layLot(lot, track, { geometry, add }, shared) {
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
  if (paved < 4) return;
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
      if (!random.chance(row < 2 ? lot.cars : lot.cars * 0.3)) continue;
      const u = -half + (stall + 0.5) * STALL_WIDTH + random.between(-0.12, 0.12);
      parkCar(geometry, at(u, v + random.between(-0.3, 0.3)), random.chance(0.5) ? away : away.map((c) => -c), random, shared);
    }
  }
  if (lot.cars) {
    const row = 1.9 + Math.floor(modules / 2) * module;
    for (let u = LOT_LAMP_SPACING / 2; u < width; u += LOT_LAMP_SPACING) raiseLotLamp(geometry, at(u - half, row), along, shared);
  }
  if (lot.pylon) raisePylon(geometry, at((random.chance(0.5) ? -1 : 1) * (half - 5), 4), along, random, shared);
  if (lot.billboard) raiseBillboard(geometry, at(random.between(-0.3, 0.3) * width, 6), along, side, random, shared);
}

/** Side views, metres: where the cabin starts and ends (share of the length, nose at .5) at its foot and its roof. */
const CAR_SHAPES = [
  { length: 4.75, width: 1.84, belt: 0.82, roof: 1.44, foot: [-0.42, 0.23], top: [-0.24, 0.05] },
  { length: 4.7, width: 1.92, belt: 1, roof: 1.72, foot: [-0.49, 0.25], top: [-0.42, 0.1] },
  { length: 5.8, width: 2, belt: 1.08, roof: 1.9, foot: [-0.08, 0.27], top: [-0.05, 0.14] },
];
const WHEEL = 0.68;

/** A car seen from across a lot: body, sloped cabin, wheels and the shade under it. */
function parkCar(geometry, centre, heading, random, { paints, carGlass, tyres }) {
  const { length, width, belt, roof, foot, top } = random.pick(CAR_SHAPES);
  const paint = random.pick(paints);
  const outline = ([from, to], wide) => {
    const middle = ((from + to) / 2) * length;
    return rectangle([centre[0] + heading[0] * middle, centre[1] + heading[1] * middle], heading, (to - from) * length, wide);
  };
  const body = outline([-0.5, 0.5], width);
  geometry.cap(outline([-0.51, 0.51], width + 0.1), LOT_Y + 0.02, tyres);
  body.forEach((a, i) => geometry.band(a, body[(i + 1) % 4], 0.27, belt, paint));
  geometry.cap(body, belt, paint);
  const [base, crown] = [outline(foot, width - 0.1), outline(top, width - 0.46)];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [base[i], base[(i + 1) % 4]];
    const [c, d] = [crown[i], crown[(i + 1) % 4]];
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const normal = [(-(b[1] - a[1]) / span) * 0.86, 0.5, ((b[0] - a[0]) / span) * 0.86];
    geometry.quad([[a[0], belt, a[1], 0, 0], [b[0], belt, b[1], span, 0], [c[0], roof, c[1], 0, 0.7], [d[0], roof, d[1], span, 0.7]], normal, 1, 1, carGlass);
  }
  geometry.cap(crown, roof, paint);
  for (const axle of [-0.3, 0.3]) {
    const wheels = outline([axle - WHEEL / 2 / length, axle + WHEEL / 2 / length], width + 0.03);
    // The two faces along the car; the others are inside it.
    wheels.forEach((a, i) => {
      const next = wheels[(i + 1) % 4];
      if (Math.hypot(next[0] - a[0], next[1] - a[1]) < 1) geometry.band(a, next, LOT_Y, WHEEL, tyres);
    });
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

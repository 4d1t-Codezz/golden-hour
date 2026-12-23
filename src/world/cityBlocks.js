import { PICKETS, lobbyRecord, plainRecord, secondCladding } from './facadeLooks.js';
import { SURFACE } from './facadeSurfaces.js';
import { HOTEL_SIGNS } from './citySigns.js';
import { oriented, widened } from './planShapes.js';
import { GROUND, alongEdge, box, course, directionOf, edges, facesAway, lengthOf, longestFront, slab, wall, wallSign } from './wallParts.js';

/** The stair and lift tower of a hotel: about how wide, how far off the wall, and how deep where it stands above the roof. */
const CORE = { width: 10, out: 0.9, depth: 6 };
/** A longer wall is divided into sections of about `length` metres, and every second one stands forward. */
const LONGEST_WALL = 40;
const SECTION = { length: 21, depth: 4 };

/**
 * Divides a wall into stretches of whole bays, so that no window is cut or left behind another
 * wall: [{ from, to, kind }], metres along the edge. A 'core' is a hotel's stair tower; 'forward'
 * and 'middle' sections stand off the wall and above the roof; 'flush' is the wall itself.
 */
function divide({ site, look, random }, edge, isFront) {
  const length = lengthOf(edge);
  const bays = Math.max(1, Math.round(length / look.bay));
  const stretches = (kinds, ends) => kinds.map((kind, i) => ({ kind, from: (ends[i] * length) / bays, to: (ends[i + 1] * length) / bays }));
  if (site.near && look.core && isFront) {
    const across = Math.round((CORE.width * bays) / length);
    const starts = [0.2, 0.5, 0.8].map((share) => Math.round((bays - across) * share));
    const start = random.pick(starts.filter((first) => Math.max(first, bays - across - first) * length <= LONGEST_WALL * bays));
    if (start > 0 && start + across < bays) return stretches(['flush', 'core', 'flush'], [0, start, start + across, bays]);
  }
  if (!site.near || length <= LONGEST_WALL || facesAway(edge, site.front)) return stretches(['flush'], [0, bays]);
  const count = 2 * Math.max(1, Math.round((length / SECTION.length - 1) / 2)) + 1;
  // The forward ones are the narrower.
  const weights = Array.from({ length: count }, (_, i) => (i % 2 ? 0.8 : 1.15));
  const whole = weights.reduce((sum, weight) => sum + weight);
  let passed = 0;
  const ends = [0, ...weights.map((weight) => Math.round(((passed += weight) * bays) / whole))];
  const middle = 2 * Math.floor(count / 4) + 1;
  return stretches(weights.map((_, i) => (i % 2 === 0 ? 'flush' : isFront && i === middle ? 'middle' : 'forward')), ends);
}

/**
 * The sides, back and lid of a stretch that stands `out` metres off its wall and rises to `top`,
 * where it is `depth` metres deep. Returns its front edge, for the caller to fill.
 */
function standForward(build, edge, { from, to }, { out, depth }, top, record) {
  const { site, geometry, roof } = build;
  const [a, b, wallA, wallB, backA, backB] = [[from, out], [to, out], [from, 0], [to, 0], [from, out - depth], [to, out - depth]].map(([metres, off]) => alongEdge(edge, metres, off));
  for (const [start, end, bottom] of [[wallA, a, GROUND], [b, wallB, GROUND], [backA, wallA, site.height], [wallB, backB, site.height], [backB, backA, site.height]]) {
    geometry.band(start, end, bottom, top, record);
  }
  geometry.cap([a, b, backB, backA], top, roof);
  return [a, b];
}

/** A blank tower of another tone, with the hotel's name at its head. */
function raiseCore(build, edge, stretch, top) {
  const { look, record, geometry, add, trim } = build;
  const face = add(plainRecord({ ...record, ...look.core }));
  const front = standForward(build, edge, stretch, CORE, top, face);
  geometry.band(...front, GROUND, top, face);
  course(build.small, front, top - 0.3, top + 0.08, 0.15, trim);
  const width = lengthOf(front) * 0.88;
  wallSign(build, front, lengthOf(front) / 2, width, top - 0.9 - width / HOTEL_SIGNS[0].aspect, HOTEL_SIGNS, look.core.wall, 3);
}

/** Homes, offices, hotels and garages: a glazed ground floor where the look has one, and storeys of windows over it. */
export function blockWalls(build, top, parapet) {
  const { site, look, random, record } = build;
  const base = top > look.base + look.storey * 1.6 ? look.base : 0;
  const front = longestFront(build);
  const walls = edges(site.ring).map((edge) => {
    const isFront = front !== undefined && edge.every((corner, i) => corner === front[i]);
    return { edge, isFront, stretches: divide(build, edge, isFront) };
  });
  const flush = claddingRecords(build, base, { ...record, ...look.foot }, record);
  const isStepped = walls.some(({ stretches }) => stretches.some(({ kind }) => kind === 'forward' || kind === 'middle'));
  const second = isStepped && { ...record, ...secondCladding(random, record) };
  const stepped = second && claddingRecords(build, base, second, second);
  const step = { out: random.between(0.8, 1.2), depth: SECTION.depth };
  const rise = parapet + random.between(0.5, 1.3);
  const storeys = (edge, { lobby, facade }) => {
    if (base) wall(build, edge, GROUND, base, lobby, { bay: Math.max(4, look.bay), storey: 40, base: 0 });
    wall(build, edge, base || GROUND, top, facade, { base });
  };
  let way = front;
  const beds = [];
  for (const { edge, isFront, stretches } of walls) {
    for (const stretch of stretches) {
      if (stretch.kind === 'core') {
        raiseCore(build, edge, stretch, top + parapet + random.between(1.3, 2.2));
        // The way in is beside the tower, in the longer part.
        way = stretch.from > lengthOf(edge) - stretch.to ? [edge[0], alongEdge(edge, stretch.from)] : [alongEdge(edge, stretch.to), edge[1]];
      } else if (stretch.kind === 'flush') {
        const face = [alongEdge(edge, stretch.from), alongEdge(edge, stretch.to)];
        storeys(face, flush);
        if (isFront && isStepped) beds.push(face);
      } else {
        const isMiddle = stretch.kind === 'middle';
        const head = top + rise + (isMiddle ? 0.8 : 0);
        const face = standForward(build, edge, stretch, step, head, stepped.plain);
        storeys(face, stepped);
        build.geometry.band(...face, top, head, stepped.plain);
        course(build.small, face, head - 0.14, head + 0.06, 0.06, build.trim);
        if (isMiddle) way = face;
      }
    }
  }
  if (!site.near) return;
  if (base) slab(build.small, widened(site.ring, 0.3), base - 0.35, base + 0.1, build.plain, true);
  if (look.balconies) balconies(build.small, walls, base, top);
  if (way && site.look !== 'garage') entrance(build.small, way);
  for (const face of beds) plantHedge(build.small, face);
}

/** A clipped hedge at the foot of a wall. */
function plantHedge(build, face) {
  const length = lengthOf(face);
  const [a, b, c, d] = [[0.8, 0.35], [0.8, 1.15], [length - 0.8, 1.15], [length - 0.8, 0.35]].map(([metres, out]) => alongEdge(face, metres, out));
  const height = build.random.between(0.7, 1.1);
  for (const [start, end] of [[a, b], [b, c], [c, d]]) build.geometry.band(start, end, GROUND, height, build.hedge);
  build.geometry.cap(oriented([a, b, c, d]), height, build.hedge);
}

/** The records of one kind of wall: with windows, glazed at the ground, and blank. */
function claddingRecords({ add, random, record, facade, plain }, base, foot, walls) {
  const isOwn = walls === record;
  return {
    lobby: base && add(lobbyRecord(random, foot)),
    facade: isOwn ? facade : add(walls),
    plain: isOwn ? plain : add(plainRecord(walls)),
  };
}

/** A glazed door under a canopy, in the middle of a stretch of wall. */
function entrance(build, edge) {
  const { site, random, geometry, add, record, trim } = build;
  const length = lengthOf(edge);
  if (length < 9) return;
  const middle = length * (length > 24 ? random.pick([0.5, 0.5, 0.25]) : 0.5);
  const half = Math.min(random.between(2.2, 3.6), length / 2 - 1.5);
  const [a, b] = [middle - half, middle + half].map((at) => alongEdge(edge, at, 0.12));
  const head = 3.1;
  geometry.wall(a, b, GROUND, head, add({ ...lobbyRecord(random, record), opening: [0.03, 0.97, 0.02, 0.97], recess: 0.1 }), { bays: 1, storeys: 1, base: 0 });
  const reach = Math.min(random.between(1.8, 4.5), (site.room ?? Infinity) - 1.4);
  if (reach < 1.2) return;
  slab(build, oriented([a, b, alongEdge(edge, middle + half + 0.4, reach), alongEdge(edge, middle - half - 0.4, reach)]), head, head + 0.4, random.chance(0.5) ? trim : build.plain);
  for (const end of [-1, 1]) box(build, alongEdge(edge, middle + end * half, reach - 0.4), directionOf(edge), 0.3, 0.3, GROUND, head, build.plain);
}

function balconies(build, walls, base, top) {
  const { site, look, random, geometry, add } = build;
  const slabs = add({ ...plainRecord(build.record), surface: SURFACE.STUCCO, wall: [0.46, 0.45, 0.43] });
  const rails = add(PICKETS);
  const storeys = Math.max(1, Math.round((top - base) / look.storey));
  const storey = (top - base) / storeys;
  const every = random.pick([2, 2, 3]);
  for (const { edge, stretches } of walls) {
    const length = lengthOf(edge);
    const bays = Math.round(length / look.bay);
    if (length < look.bay * 2 || bays < 2 || facesAway(edge, site.front)) continue;
    const bay = length / bays;
    for (let column = Math.floor(random.next() * 2); column < bays; column += every) {
      const [from, to] = [column * bay + 0.25, (column + 1) * bay - 0.25];
      if (!stretches.some((stretch) => stretch.kind === 'flush' && stretch.from < from && stretch.to > to)) continue;
      const [a, b, c, d] = [alongEdge(edge, from), alongEdge(edge, to), alongEdge(edge, to, 1.5), alongEdge(edge, from, 1.5)];
      for (let level = 1; level < storeys; level++) {
        const y = base + level * storey;
        geometry.band(d, c, y - 0.16, y + 0.06, slabs);
        for (const [from, to] of [[d, c], [a, d], [c, b]]) geometry.band(from, to, y + 0.06, y + 1.08, rails);
        geometry.cap(oriented([a, b, c, d]), y - 0.16, slabs, false);
      }
    }
  }
}

import { PICKETS, lobbyRecord, plainRecord } from './facadeLooks.js';
import { SURFACE } from './facadeSurfaces.js';
import { HOTEL_SIGNS } from './citySigns.js';
import { oriented, widened } from './planShapes.js';
import { GROUND, alongEdge, box, directionOf, edges, facesAway, lengthOf, longestFront, slab, wall, wallSign } from './wallParts.js';

/** The stair and lift tower of a hotel: about how wide, how far off the wall, and how deep where it stands above the roof. */
const CORE = { width: 10, out: 0.9, depth: 6 };

/** Whole bays of the longest wall toward the freeway that the tower takes the place of, so that no window is cut or left behind it. */
function placeCore({ site, look, random }, edge) {
  if (!site.near || !look.core || !edge) return null;
  const length = lengthOf(edge);
  const bays = Math.round(length / look.bay);
  const across = Math.round((CORE.width * bays) / length);
  if (bays < across + 3) return null;
  const first = Math.round((bays - across) * random.pick([0.2, 0.5, 0.8]));
  return { from: (first * length) / bays, to: ((first + across) * length) / bays };
}

/** A blank tower of another tone, with the hotel's name at its head. */
function raiseCore(build, edge, { from, to }, top) {
  const { site, look, record, geometry, add } = build;
  const face = add(plainRecord({ ...record, ...look.core }));
  const at = (metres, out) => alongEdge(edge, metres, out);
  const [a, b] = [at(from, CORE.out), at(to, CORE.out)];
  const [backA, backB] = [at(from, CORE.out - CORE.depth), at(to, CORE.out - CORE.depth)];
  for (const [start, end, bottom] of [[a, b, GROUND], [at(from, 0), a, GROUND], [b, at(to, 0), GROUND], [backA, at(from, 0), site.height], [at(to, 0), backB, site.height], [backB, backA, site.height]]) {
    geometry.band(start, end, bottom, top, face);
  }
  geometry.cap(oriented([a, b, backB, backA]), top, build.roof);
  slab(build.small, widened(oriented([a, b, backB, backA]), 0.2), top - 0.3, top + 0.08, build.trim);
  const width = (to - from) * 0.88;
  wallSign(build, [a, b], (to - from) / 2, width, top - 0.9 - width / HOTEL_SIGNS[0].aspect, HOTEL_SIGNS, look.core.wall, 3);
}

/** Homes, offices, hotels and garages: a glazed ground floor where the look has one, and storeys of windows over it. */
export function blockWalls(build, top, parapet) {
  const { site, look, add, random, record } = build;
  const base = top > look.base + look.storey * 1.6 ? look.base : 0;
  const lobby = base && add(lobbyRecord(random, { ...record, ...look.foot }));
  const front = longestFront(build);
  const core = placeCore(build, front);
  for (const edge of edges(site.ring)) {
    const isFront = core && lengthOf(edge) === lengthOf(front) && edge[0] === front[0];
    const stretches = isFront ? [[edge[0], alongEdge(edge, core.from)], [alongEdge(edge, core.to), edge[1]]] : [edge];
    for (const stretch of stretches) {
      if (base) wall(build, stretch, GROUND, base, lobby, { bay: Math.max(4, look.bay), storey: 40, base: 0 });
      wall(build, stretch, base || GROUND, top, build.facade, { base });
    }
  }
  if (core) raiseCore(build, front, core, top + parapet + random.between(1.3, 2.2));
  if (base && site.near) slab(build.small, widened(site.ring, 0.3), base - 0.35, base + 0.1, build.plain, true);
  if (look.balconies && site.near) balconies(build.small, base, top);
  if (site.near && !base && site.look !== 'garage') entrance(build.small);
}

/** A glazed door under a canopy, in the middle of the longest wall that looks toward the freeway. */
function entrance(build) {
  const { random, geometry, add, record, trim } = build;
  const edge = longestFront(build);
  if (!edge || lengthOf(edge) < 12) return;
  const middle = lengthOf(edge) * random.pick([0.5, 0.5, 0.25]);
  const half = random.between(2.2, 3.6);
  const [a, b] = [middle - half, middle + half].map((at) => alongEdge(edge, at, 0.12));
  const head = 3.1;
  geometry.wall(a, b, GROUND, head, add({ ...lobbyRecord(random, record), opening: [0.03, 0.97, 0.02, 0.97], recess: 0.1 }), { bays: 1, storeys: 1, base: 0 });
  const reach = random.between(1.8, 4.5);
  slab(build, oriented([a, b, alongEdge(edge, middle + half + 0.4, reach), alongEdge(edge, middle - half - 0.4, reach)]), head, head + 0.4, random.chance(0.5) ? trim : build.plain);
  for (const end of [-1, 1]) box(build, alongEdge(edge, middle + end * half, reach - 0.4), directionOf(edge), 0.3, 0.3, GROUND, head, build.plain);
}

function balconies(build, base, top) {
  const { site, look, random, geometry, add } = build;
  const slabs = add({ ...plainRecord(build.record), surface: SURFACE.STUCCO, wall: [0.46, 0.45, 0.43] });
  const rails = add(PICKETS);
  const storeys = Math.max(1, Math.round((top - base) / look.storey));
  const storey = (top - base) / storeys;
  const every = random.pick([2, 2, 3]);
  for (const edge of edges(site.ring)) {
    const length = lengthOf(edge);
    const bays = Math.round(length / look.bay);
    if (length < look.bay * 2 || bays < 2 || facesAway(edge, site.front)) continue;
    const bay = length / bays;
    for (let column = Math.floor(random.next() * 2); column < bays; column += every) {
      const [from, to] = [column * bay + 0.25, (column + 1) * bay - 0.25];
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

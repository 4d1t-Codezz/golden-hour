import { signOn } from './citySigns.js';
import { FINISH } from './facadeRecords.js';
import { rectangle } from './planShapes.js';

/**
 * The pieces every building is put together from. `build` is what cityMassing.js hands round: the
 * site, its look and records, and the geometry they go into. An edge is a wall in plan, [a, b],
 * with its outside to the right of travel.
 */

export const GROUND = -0.4;
/** What dirt and shade leave of a wall's colour on average. The patch between loose letters has to match it. */
const WEATHERED = 0.93;
/** A wall shorter than this share of a bay stays blank instead of holding a squeezed window. */
const SHORTEST_BAY = 0.62;

export const edges = (ring) => ring.map((a, i) => [a, ring[(i + 1) % ring.length]]);
export const lengthOf = ([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const outward = ([a, b]) => {
  const length = lengthOf([a, b]);
  return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
};

/** Something that shines at night. */
export const lit = (colour, scale) => ({ finish: FINISH.GLOW, wall: colour, scale });

/** One wall between two heights, divided into whole bays and storeys counted from `base`. */
export function wall(build, edge, bottom, top, facade, { storey = build.look.storey, bay = build.look.bay, base = bottom, topAt } = {}) {
  const length = lengthOf(edge);
  if (length < 0.05) return;
  const [topA, topB] = topAt ? edge.map((corner) => topAt(...corner)) : [top, top];
  if (length < bay * SHORTEST_BAY) {
    build.geometry.band(...edge, bottom, topA, build.plain, topB);
    return;
  }
  const bays = Math.max(1, Math.round(length / bay));
  // A sloped top cuts through the storeys, so they are laid out from the nominal height.
  const cell = (top - base) / Math.max(1, Math.round((top - base) / storey));
  build.geometry.wall(...edge, bottom, topA, facade, { bays, storeys: (topA - base) / cell, topB, base });
}

export function shell(build, ring, bottom, top, facade, options) {
  for (const edge of edges(ring)) wall(build, edge, bottom, top, facade, options);
}

export function plainShell(build, ring, bottom, top, record) {
  for (const edge of edges(ring)) if (lengthOf(edge) > 0.05) build.geometry.band(...edge, bottom, top, record);
}

/** A band that stands `out` metres off a wall and laps round its corners. */
export function course(build, edge, bottom, top, out, record) {
  build.geometry.band(alongEdge(edge, -out, out), alongEdge(edge, lengthOf(edge) + out, out), bottom, top, record);
}

/** A level slab standing proud of the wall: fascia, underside and top. */
export function slab(build, ring, bottom, top, record, openTop = false) {
  plainShell(build, ring, bottom, top, record);
  build.geometry.cap(ring, bottom, record, false);
  if (!openTop) build.geometry.cap(ring, top, record);
}

export function box(build, centre, along, width, depth, bottom, top, record, roof = record) {
  const ring = rectangle(centre, along, width, depth);
  plainShell(build, ring, bottom, top, record);
  build.geometry.cap(ring, top, roof);
  return ring;
}

export function facesRoad(edge, front) {
  if (!front) return false;
  const [nx, nz] = outward(edge);
  return nx * front[0] + nz * front[1] > 0.7;
}

/** The back of a building, which nobody on the freeway sees. */
export const facesAway = (edge, front) => facesRoad(edge, front?.map((c) => -c));

/** Edges of the outline that look toward the freeway. */
export const frontEdges = ({ site }) => edges(site.ring).filter((edge) => lengthOf(edge) > 6 && facesRoad(edge, site.front));
export const longestFront = (build) => frontEdges(build).sort((a, b) => lengthOf(b) - lengthOf(a))[0];

export const alongEdge = ([a, b], metres, out = 0) => {
  const length = lengthOf([a, b]);
  const [nx, nz] = outward([a, b]);
  return [a[0] + ((b[0] - a[0]) * metres) / length + nx * out, a[1] + ((b[1] - a[1]) * metres) / length + nz * out];
};

/** One of `signs` just off a wall of the colour `behind`, centred at `middle` metres along the edge. `glow` is its brightness at night. Returns the sign. */
export function wallSign(build, edge, middle, width, y, signs, behind, glow) {
  const { sign, board } = signOn(behind.map((share) => share * WEATHERED), signs, build.random);
  const record = build.add({ finish: FINISH.SIGN, wall: board, scale: glow });
  const height = width / sign.aspect;
  const a = alongEdge(edge, middle - width / 2, 0.18);
  const b = alongEdge(edge, middle + width / 2, 0.18);
  const [nx, nz] = outward(edge);
  build.geometry.quad(
    [[...lift(a, y), sign.left, sign.bottom], [...lift(b, y), sign.right, sign.bottom], [...lift(a, y + height), sign.left, sign.top], [...lift(b, y + height), sign.right, sign.top]],
    [nx, 0, nz], 1, 1, record,
  );
  return sign;
}
export const lift = ([x, z], y) => [x, y, z];

export const directionOf = (edge) => {
  const length = lengthOf(edge);
  return [(edge[1][0] - edge[0][0]) / length, (edge[1][1] - edge[0][1]) / length];
};

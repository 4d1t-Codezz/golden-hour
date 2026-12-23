import { GROUND, alongEdge, facesAway, lengthOf } from './wallParts.js';

/** The stair and lift tower of a hotel: about how wide, how far off the wall, and how deep where it stands above the roof. */
export const CORE = { width: 10, out: 0.9, depth: 6 };
/** A longer wall is divided into sections of about `length` metres, and every second one stands forward. */
const LONGEST_WALL = 40;
export const SECTION = { length: 21, depth: 4 };

/**
 * Divides a wall into stretches of whole bays, so that no window is cut or left behind another
 * wall: [{ from, to, kind }], metres along the edge. A 'core' is a hotel's stair tower; 'forward'
 * and 'middle' sections stand off the wall and above the roof; 'flush' is the wall itself.
 */
export function divide({ site, look, random }, edge, isFront) {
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
export function standForward(build, edge, { from, to }, { out, depth }, top, record) {
  const { site, geometry, roof } = build;
  const [a, b, wallA, wallB, backA, backB] = [[from, out], [to, out], [from, 0], [to, 0], [from, out - depth], [to, out - depth]].map(([metres, off]) => alongEdge(edge, metres, off));
  for (const [start, end, bottom] of [[wallA, a, GROUND], [b, wallB, GROUND], [backA, wallA, site.height], [wallB, backB, site.height], [backB, backA, site.height]]) {
    geometry.band(start, end, bottom, top, record);
  }
  geometry.cap([a, b, backB, backA], top, roof);
  return [a, b];
}

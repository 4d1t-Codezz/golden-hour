import { signedArea } from './facadeGeometry.js';

/** Plan outlines are lists of [x, z]; "oriented" ones have their outside to the right of travel. */

export function oriented(ring) {
  return signedArea(ring) < 0 ? ring : [...ring].reverse();
}

export function centroid(ring) {
  const area = signedArea(ring);
  let x = 0;
  let z = 0;
  for (const [i, [ax, az]] of ring.entries()) {
    const [bx, bz] = ring[(i + 1) % ring.length];
    const cross = ax * bz - bx * az;
    x += (ax + bx) * cross;
    z += (az + bz) * cross;
  }
  return [x / (6 * area), z / (6 * area)];
}

export const scaled = (ring, [cx, cz], share) => ring.map(([x, z]) => [cx + (x - cx) * share, cz + (z - cz) * share]);

/** The outline moved outward by `out` metres along every wall. */
export function widened(ring, out) {
  const outwardFrom = ([ax, az], [bx, bz]) => {
    const length = Math.hypot(bx - ax, bz - az);
    return [(az - bz) / length, (bx - ax) / length];
  };
  return ring.map((corner, i) => {
    const [ux, uz] = outwardFrom(ring[(i + ring.length - 1) % ring.length], corner);
    const [vx, vz] = outwardFrom(corner, ring[(i + 1) % ring.length]);
    // A very sharp corner would throw its point far out, so the mitre is capped.
    const share = out / Math.max(0.4, 1 + ux * vx + uz * vz);
    return [corner[0] + (ux + vx) * share, corner[1] + (uz + vz) * share];
  });
}

/** Rectangle of `width` along the unit vector `along` and `depth` across it, oriented. */
export function rectangle([cx, cz], [alongX, alongZ], width, depth) {
  const corner = (u, v) => [cx + alongX * u * width * 0.5 - alongZ * v * depth * 0.5, cz + alongZ * u * width * 0.5 + alongX * v * depth * 0.5];
  return oriented([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]);
}

/** Smallest rectangle round the outline that shares a direction with one of its walls. */
export function boundingRectangle(ring) {
  let best = null;
  for (const [i, [ax, az]] of ring.entries()) {
    const [bx, bz] = ring[(i + 1) % ring.length];
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 1) continue;
    const along = [(bx - ax) / length, (bz - az) / length];
    const us = ring.map(([x, z]) => x * along[0] + z * along[1]);
    const vs = ring.map(([x, z]) => -x * along[1] + z * along[0]);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    const area = (u1 - u0) * (v1 - v0);
    if (best && area >= best.area) continue;
    const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
    best = { area, along, width: u1 - u0, depth: v1 - v0, centre: [u * along[0] - v * along[1], u * along[1] + v * along[0]] };
  }
  return best;
}

/** Every outside corner is cut: `notch` false slices it off, true steps it back inward. */
export function cutCorners(ring, size, notch = false) {
  const out = [];
  for (const [i, corner] of ring.entries()) {
    const before = ring[(i + ring.length - 1) % ring.length];
    const after = ring[(i + 1) % ring.length];
    const back = [before[0] - corner[0], before[1] - corner[1]];
    const on = [after[0] - corner[0], after[1] - corner[1]];
    const [backLength, onLength] = [Math.hypot(...back), Math.hypot(...on)];
    const turn = (corner[0] - before[0]) * (after[1] - corner[1]) - (corner[1] - before[1]) * (after[0] - corner[0]);
    if (turn > -0.35 * backLength * onLength || Math.min(backLength, onLength) < size * 3) {
      out.push(corner);
      continue;
    }
    const [bx, bz] = [(back[0] / backLength) * size, (back[1] / backLength) * size];
    const [nx, nz] = [(on[0] / onLength) * size, (on[1] / onLength) * size];
    out.push([corner[0] + bx, corner[1] + bz]);
    if (notch) out.push([corner[0] + bx + nx, corner[1] + bz + nz]);
    out.push([corner[0] + nx, corner[1] + nz]);
  }
  return out;
}

export function contains(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[j];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

/** Whether `inner` lies wholly on `outer`, which matters on roofs with a corner missing. */
export const encloses = (outer, inner) => inner.every((point) => contains(outer, ...point)) && !outer.some((point) => contains(inner, ...point));

function crosses(a, b, c, d) {
  const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0;
}

export function overlap(first, second) {
  if (contains(first, ...second[0]) || contains(second, ...first[0])) return true;
  return first.some((a, i) => {
    const b = first[(i + 1) % first.length];
    return second.some((c, j) => crosses(a, b, c, second[(j + 1) % second.length]));
  });
}

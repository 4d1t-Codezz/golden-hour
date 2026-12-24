import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The few ways the cockpit's parts are made: smooth sheets through rows of points, profiles swept along
// a line, and plates with rounded edges. All return geometries with position, normal, uv (metres along
// the sheet) and aPart, ready to be merged.

const from = (array, at) => new THREE.Vector3().fromArray(array, at * 3);

/** Marks a geometry's vertices with the material cockpit.js draws them in. */
const setPart = (geometry, part) =>
  geometry.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(part), 1));

function signedVolume(position, index) {
  let volume = 0;
  for (let i = 0; i < index.length; i += 3) {
    volume += from(position, index[i]).dot(from(position, index[i + 1]).cross(from(position, index[i + 2])));
  }
  return volume;
}

function areaFacing(position, index, viewer) {
  let facing = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = from(position, index[i]);
    const normal = from(position, index[i + 1]).sub(a).cross(from(position, index[i + 2]).sub(a));
    facing += normal.dot(a.sub(viewer).negate().normalize());
  }
  return facing;
}

/**
 * A smooth sheet through `rows` of points [x, y, z], all rows equally long. closed: each row is a loop.
 * The sheet's front looks at `viewer`; without one it is taken for a body and looks outward.
 */
export function sheet(rows, part, { closed = false, viewer = null } = {}) {
  const across = rows[0].length + (closed ? 1 : 0);
  const count = rows.length * across;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const at = (i, j) => rows[i][closed ? (j + rows[i].length) % rows[i].length : Math.min(Math.max(j, 0), rows[i].length - 1)];
  rows.forEach((row, i) => {
    let along = 0;
    for (let j = 0; j < across; j++) {
      const k = i * across + j;
      const point = at(i, j);
      position.set(point, k * 3);
      if (j > 0) along += Math.hypot(...point.map((value, axis) => value - at(i, j - 1)[axis]));
      const before = at(Math.max(i - 1, 0), j);
      uv.set([along, i > 0 ? uv[(k - across) * 2 + 1] + Math.hypot(...point.map((value, axis) => value - before[axis])) : 0], k * 2);
    }
  });
  const index = [];
  for (let i = 0; i + 1 < rows.length; i++) {
    for (let j = 0; j + 1 < across; j++) {
      const k = i * across + j;
      index.push(k, k + 1, k + across + 1, k, k + across + 1, k + across);
    }
  }
  const outside = viewer ? areaFacing(position, index, viewer) : signedVolume(position, index);
  if (outside < 0) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];

  // Every corner takes the mean of the triangles around it, on both sides of a loop's seam.
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]];
    const corner = from(position, a);
    const face = from(position, b).sub(corner).cross(from(position, c).sub(corner));
    for (const vertex of [a, b, c]) for (let axis = 0; axis < 3; axis++) normal[vertex * 3 + axis] += face.getComponent(axis);
  }
  if (closed) {
    for (let i = 0; i < rows.length; i++) {
      const first = i * across * 3;
      const last = first + (across - 1) * 3;
      for (let axis = 0; axis < 3; axis++) normal[first + axis] = normal[last + axis] = normal[first + axis] + normal[last + axis];
    }
  }
  // Where a whole edge has shrunk to a point, as in the middle of a plate, no triangle has a face.
  for (let k = across; k < count; k++) {
    if (from(normal, k).lengthSq() === 0) normal.copyWithin(k * 3, (k - across) * 3, (k - across) * 3 + 3);
  }
  const geometry = new THREE.BufferGeometry().setIndex(index);
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.normalizeNormals();
  return setPart(geometry, part);
}

/**
 * A closed profile swept along `path` (Vector3s). section(t) gives the profile at the share t of the
 * way as [a, b] pairs: a runs toward `hint`, b across both that and the path. ring: the path is a loop.
 */
export function sweep(path, section, part, hint, { ring = false } = {}) {
  const last = path.length - 1;
  const rows = path.map((point, i) => {
    const before = path[ring ? (i + last) % (last + 1) : Math.max(i - 1, 0)];
    const after = path[ring ? (i + 1) % (last + 1) : Math.min(i + 1, last)];
    const along = after.clone().sub(before).normalize();
    const toward = (typeof hint === 'function' ? hint(point) : hint).clone();
    const a = toward.addScaledVector(along, -toward.dot(along)).normalize();
    const b = along.cross(a);
    return section(i / last).map(([u, v]) => point.clone().addScaledVector(a, u).addScaledVector(b, v).toArray());
  });
  if (ring) rows.push(rows[0]);
  return sheet(rows, part, { closed: true });
}

/** An ellipse as a profile, half as wide as `a` and `b`. */
export const oval = (a, b, steps = 12) =>
  Array.from({ length: steps }, (_, i) => [a * Math.cos((i / steps) * Math.PI * 2), b * Math.sin((i / steps) * Math.PI * 2)]);

/** A rectangle with round corners, as [x, y] pairs around its middle. */
export function roundedRectangle(width, height, radius, cornerSteps = 5) {
  const r = Math.min(radius, width / 2, height / 2);
  const corners = [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]];
  return corners.flatMap(([sx, sy, quarter]) =>
    Array.from({ length: cornerSteps + 1 }, (_, i) => {
      const angle = (quarter + i / cornerSteps) * (Math.PI / 2);
      return [sx * (width / 2 - r) + r * Math.cos(angle), sy * (height / 2 - r) + r * Math.sin(angle)];
    }),
  );
}

/** Outline for plate(): a rounded rectangle that keeps its corners round as it is inset. */
export const rectangle = (width, height, radius) => (inset) =>
  roundedRectangle(Math.max(width - 2 * inset, 0), Math.max(height - 2 * inset, 0), Math.max(radius - inset, 0));
export const disc = (radius, steps = 28) => (inset) => oval(Math.max(radius - inset, 0), Math.max(radius - inset, 0), steps);

/**
 * A plate in its own frame: x to the right, y up, its face at z 0 looking along +z. outline(inset) is
 * its edge, moved inward by `inset`. bevel rounds the edge, crown lifts the middle of the face, reach
 * is the distance from the edge to the middle. hole: how wide its rim is, if it is open in the middle.
 */
export function plate(outline, { depth, bevel, crown = 0, reach, hole = null }, part, place) {
  const loops = [[0, -depth], [0, -bevel]];
  for (let i = 1; i <= 4; i++) {
    const turn = (i / 4) * (Math.PI / 2);
    loops.push([bevel * (1 - Math.cos(turn)), bevel * (Math.sin(turn) - 1)]);
  }
  if (hole === null) for (const t of [0.25, 0.5, 0.75, 1]) loops.push([bevel + (reach - bevel) * t, crown * (1 - (1 - t) ** 2)]);
  else loops.push([hole - bevel, 0], [hole - bevel * 0.3, -bevel * 0.3], [hole, -bevel], [hole, -depth]);
  const rows = loops.map(([inset, z]) => outline(inset).map(([x, y]) => [x, y, z]));
  const geometry = sheet(rows, part, { closed: true, viewer: new THREE.Vector3(0, 0, 10) });
  // Grain and weave run straight across the face instead of around it.
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i), position.getY(i));
  return geometry.applyMatrix4(place);
}

/** A line of stitches along `path`, lying on a surface that faces `up`. */
export const stitches = (path, part, up) => sweep(path, () => oval(0.0009, 0.0015, 6), part, up);

export function merge(geometries) {
  const merged = mergeGeometries(geometries);
  if (!merged) throw new Error('Could not merge the cockpit');
  return merged;
}

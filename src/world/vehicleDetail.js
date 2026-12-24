import * as THREE from 'three';

/**
 * Simpler copies of the traffic models for cars farther away. The models have some 30 000 triangles,
 * far more than a car a hundred metres ahead has pixels, and each is drawn again in the road's
 * reflection.
 */

// Distance from the player (m) at which each copy takes over from the one before.
const DETAIL_FROM = [0, 35, 120];
// Coming closer, a car keeps the simpler copy until it is this share nearer than where it got it, so
// a car that stays around a switch distance does not flicker.
const OVERLAP = 0.06;
// The camera is never closer to another car than this, so the first copy is made for it.
const NEAREST = 5;
// What a pixel covers (m) at one metre, through the chase camera on a display 1550 pixels high.
const PIXEL = 0.0005;
// A model with fewer triangles than this costs next to nothing: it keeps its details at any distance.
const LIGHT = 6000;

/** Copies of a vehicle geometry, finest first, each without what is smaller than a pixel from there. */
export function detailLevels(geometry) {
  const levels = [];
  for (const from of DETAIL_FROM) {
    const finer = levels.at(-1);
    if (finer && finer.index.count / 3 < LIGHT) break;
    levels.push(coarsen(finer ?? geometry, Math.max(from, NEAREST) * PIXEL));
  }
  return levels;
}

/**
 * Which copy to draw a car with that is `distance` metres before or behind the player. `current` is
 * the one it was drawn with last.
 */
export function levelAt(distance, current = 0) {
  const beyond = (share) => DETAIL_FROM.findLastIndex((from) => Math.abs(distance) >= from * share);
  return Math.max(beyond(1), Math.min(current, beyond(1 - OVERLAP)));
}

// Vertices whose normals differ by more than about 30 degrees are the two sides of an edge.
const SAME_FACING = 0.86;

/** One number for each cell and part (below 256); good for 8000 cells either way, or 20 m of the finest copy. */
function cellKey(x, y, z, part) {
  return ((Math.round(x) + 8192) * 16384 + Math.round(y) + 8192) * 16384 * 256 + (Math.round(z) + 8192) * 256 + part;
}

/**
 * An indexed copy in which the vertices inside a cell (`cell` metres wide) have become one, and the
 * triangles that collapsed are gone. Nothing moves farther than across a cell.
 *
 * Vertices of different parts (`role`), or of a wheel, the body and optional parts (`axle`), are never joined, so
 * colours stay apart and wheels still turn. Both sides of an edge move together and keep their own
 * normals: no gaps, and hard edges stay hard.
 */
export function coarsen(geometry, cell) {
  const { position, normal, role, axle } = geometry.attributes;

  // Places: one for each cell and part, at the mean of its vertices (x, y, z, count).
  const placeByKey = new Map();
  const placeOf = new Uint32Array(position.count);
  const places = new Float64Array(position.count * 4);
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const key = cellKey(x / cell, y / cell, z / cell, role.getX(i) * 16 + axle.getZ(i));
    let place = placeByKey.get(key);
    if (place === undefined) placeByKey.set(key, (place = placeByKey.size));
    placeOf[i] = place;
    places[place * 4] += x;
    places[place * 4 + 1] += y;
    places[place * 4 + 2] += z;
    places[place * 4 + 3]++;
  }

  // Vertices: one for each place and facing. Those of one place are chained through `other`.
  const vertices = [];
  const newestAt = new Array(placeByKey.size);
  function vertexFor(corner) {
    const [x, y, z] = [normal.getX(corner), normal.getY(corner), normal.getZ(corner)];
    let vertex = newestAt[placeOf[corner]];
    while (vertex && vertex.x * x + vertex.y * y + vertex.z * z <= SAME_FACING) vertex = vertex.other;
    if (!vertex) {
      vertex = { index: vertices.length, corner, x, y, z, normal: new THREE.Vector3(), other: newestAt[placeOf[corner]] };
      newestAt[placeOf[corner]] = vertex;
      vertices.push(vertex);
    }
    vertex.normal.x += x;
    vertex.normal.y += y;
    vertex.normal.z += z;
    return vertex.index;
  }

  const index = [];
  const cornerCount = geometry.index?.count ?? position.count;
  const cornerAt = (i) => geometry.index?.getX(i) ?? i;
  for (let i = 0; i < cornerCount; i += 3) {
    const [a, b, c] = [cornerAt(i), cornerAt(i + 1), cornerAt(i + 2)];
    if (placeOf[a] === placeOf[b] || placeOf[b] === placeOf[c] || placeOf[c] === placeOf[a]) continue;
    index.push(vertexFor(a), vertexFor(b), vertexFor(c));
  }

  const result = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['role', 1], ['axle', 3]]) {
    result.setAttribute(name, new THREE.BufferAttribute(new Float32Array(vertices.length * size), size));
  }
  const to = result.attributes;
  vertices.forEach(({ corner, normal: sum }, i) => {
    const place = placeOf[corner] * 4;
    const count = places[place + 3];
    to.position.setXYZ(i, places[place] / count, places[place + 1] / count, places[place + 2] / count);
    to.normal.setXYZ(i, ...sum.normalize());
    to.role.setX(i, role.getX(corner));
    to.axle.setXYZ(i, axle.getX(corner), axle.getY(corner), axle.getZ(corner));
  });
  result.setIndex(index);
  return result;
}

/** The geometry without its optional parts (see `option` in coachwork.js); its vertices are shared. */
export function withoutOptions(geometry) {
  const { position, axle } = geometry.attributes;
  const result = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) result.setAttribute(name, attribute);
  const corners = geometry.index?.array ?? Array.from({ length: position.count }, (_, i) => i);
  result.setIndex(Array.from(corners).filter((_, i) => axle.getZ(corners[i - (i % 3)]) < 1.5));
  return result;
}

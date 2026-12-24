import * as THREE from 'three';

/** Bays and storeys are stored as 16-bit shares of this many metres. */
export const CELL_RANGE = 64;
/** Steps a metre in which a wall's corners store how far below its top they are. */
export const DROP_STEPS = 100;

/** Quads of the city's surfaces, packed into 32 bytes a vertex. */
export class FacadeGeometry {
  constructor(capacity = 1024) {
    this.quads = 0;
    this.allocate(capacity);
  }

  allocate(capacity) {
    const grown = {
      position: new Float32Array(capacity * 12),
      facing: new Int8Array(capacity * 16),
      cell: new Float32Array(capacity * 8),
      cellSize: new Uint16Array(capacity * 8),
      record: new Uint16Array(capacity * 8),
    };
    if (this.arrays) for (const name of Object.keys(grown)) grown[name].set(this.arrays[name]);
    this.arrays = grown;
    this.capacity = capacity;
  }

  /**
   * Corners in the order bottom left, bottom right, top left, top right as seen from outside, each
   * [x, y, z, across, up]. `across` and `up` count cells of cellWidth by cellHeight metres.
   */
  quad(corners, normal, cellWidth, cellHeight, record) {
    if (this.quads === this.capacity) this.allocate(this.capacity * 2);
    const { position, facing, cell, cellSize, record: records } = this.arrays;
    const width = Math.round((Math.min(cellWidth, CELL_RANGE) / CELL_RANGE) * 65535);
    const height = Math.round((Math.min(cellHeight, CELL_RANGE) / CELL_RANGE) * 65535);
    const isUpright = Math.abs(normal[1]) < 0.5;
    for (let i = 0; i < 4; i++) {
      const vertex = this.quads * 4 + i;
      const [x, y, z, across, up] = corners[i];
      position[vertex * 3] = x;
      position[vertex * 3 + 1] = y;
      position[vertex * 3 + 2] = z;
      for (let axis = 0; axis < 3; axis++) facing[vertex * 4 + axis] = Math.round(normal[axis] * 127);
      cell[vertex * 2] = across;
      cell[vertex * 2 + 1] = up;
      cellSize[vertex * 2] = width;
      cellSize[vertex * 2 + 1] = height;
      records[vertex * 2] = record;
      // Rain and dirt run down from the top edge, which stands over the bottom corner two places on.
      if (isUpright) records[vertex * 2 + 1] = Math.min(65535, Math.round(Math.max(0, corners[i % 2 + 2][1] - y) * DROP_STEPS));
    }
    this.quads++;
  }

  /** Upright wall over the plan segment a to b ([x, z]), its outside to the right of travel. */
  wall(a, b, bottom, top, record, { bays, storeys, topB = top, base = bottom }) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-3) return;
    const normal = [-(b[1] - a[1]) / length, 0, (b[0] - a[0]) / length];
    const storey = (top - base) / storeys;
    const up = (y) => (y - base) / storey;
    this.quad(
      [
        [a[0], bottom, a[1], 0, up(bottom)],
        [b[0], bottom, b[1], bays, up(bottom)],
        [a[0], top, a[1], 0, up(top)],
        [b[0], topB, b[1], bays, up(topB)],
      ],
      normal,
      length / bays,
      storey,
      record,
    );
  }

  /** A plain upright band measured in metres, for finishes that have no bays. */
  band(a, b, bottom, top, record, topB = top) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.wall(a, b, bottom, top, record, { bays: length, storeys: Math.max(top - bottom, 1e-3), topB });
  }

  /** Level polygon at height y, facing up or down. Its cells are world metres. */
  cap(ring, y, record, up = true, heightAt = () => y) {
    const plan = ring.map(([x, z]) => new THREE.Vector2(x, z));
    const corner = (i) => [ring[i][0], heightAt(ring[i][0], ring[i][1]), ring[i][1], ring[i][0], ring[i][1]];
    const normal = [0, up ? 1 : -1, 0];
    if (ring.length === 4 && isConvex(ring)) {
      const order = signedArea(ring) < 0 === up ? [0, 1, 3, 2] : [1, 0, 2, 3];
      this.quad(order.map(corner), normal, 1, 1, record);
      return;
    }
    for (const triangle of THREE.ShapeUtils.triangulateShape(plan, [])) {
      const clockwise = signedArea(triangle.map((i) => ring[i])) < 0;
      const [i, j, k] = clockwise === up ? triangle : [...triangle].reverse();
      this.quad([corner(i), corner(j), corner(k), corner(k)], normal, 1, 1, record);
    }
  }

  build() {
    const { position, facing, cell, cellSize, record } = this.arrays;
    const vertices = this.quads * 4;
    const index = new Uint32Array(this.quads * 6);
    for (let quad = 0; quad < this.quads; quad++) {
      const first = quad * 4;
      index.set([first, first + 1, first + 3, first, first + 3, first + 2], quad * 6);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position.slice(0, vertices * 3), 3));
    geometry.setAttribute('facing', new THREE.BufferAttribute(facing.slice(0, vertices * 4), 4, true));
    geometry.setAttribute('cell', new THREE.BufferAttribute(cell.slice(0, vertices * 2), 2));
    geometry.setAttribute('cellSize', new THREE.BufferAttribute(cellSize.slice(0, vertices * 2), 2, true));
    geometry.setAttribute('record', new THREE.BufferAttribute(record.slice(0, vertices * 2), 2));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Shoelace area in the x/z plan. Rings in this file run with it negative, which puts the outside right of travel. */
export function signedArea(ring) {
  let sum = 0;
  for (const [i, [x, z]] of ring.entries()) {
    const [nextX, nextZ] = ring[(i + 1) % ring.length];
    sum += x * nextZ - nextX * z;
  }
  return sum / 2;
}

function isConvex(ring) {
  let turn = 0;
  for (let i = 0; i < ring.length; i++) {
    const [a, b, c] = [ring[i], ring[(i + 1) % ring.length], ring[(i + 2) % ring.length]];
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) < 1e-6) continue;
    if (turn && Math.sign(cross) !== turn) return false;
    turn = Math.sign(cross);
  }
  return true;
}

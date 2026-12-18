import * as THREE from 'three';

/**
 * Geometry helpers for the built structures (bridge, tunnel). Every vertex carries a material
 * part id (aPart) and surface coordinates in metres (uv), so one shader draws a whole structure
 * in a single call and can lay out formwork lines and panel joints at true scale.
 */

/** Surface parts understood by createStructureMaterial(). */
export const PART = Object.freeze({
  CONCRETE: 0, // weathered, board-formed exterior concrete
  SOOT: 1, // tunnel vault: dark, sooty concrete
  PANEL: 2, // pale enamelled wall cladding with joints
  WALKWAY: 3, // darker concrete curbs, walkways, gutters
  STEEL: 4, // galvanised steel
  LAMP: 5, // emissive lamp lens
  DARK_METAL: 6, // lamp housings, fans
  PAINT: 7, // painted steel (bridge railings and arch bracing)
  SIGN: 8, // emissive green emergency sign
});

const scratchVector = new THREE.Vector3();
const scratchNormal = new THREE.Vector3();
const normalMatrix = new THREE.Matrix3();

export class PartGeometryBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
    this.parts = [];
  }

  vertex(position, normal, u, v, part) {
    this.positions.push(position[0], position[1], position[2]);
    this.normals.push(normal[0], normal[1], normal[2]);
    this.uvs.push(u, v);
    this.parts.push(part);
  }

  /** Quad a-b-c-d (counter-clockwise seen from the front); uv metres from the quad's edges. */
  quad(a, b, c, d, normal, part, uvs = null) {
    const width = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const height = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const uv = uvs ?? [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ];
    for (const k of [0, 1, 2, 0, 2, 3]) this.vertex([a, b, c, d][k], normal, uv[k][0], uv[k][1], part);
  }

  /**
   * Quad a-b-c-d with its winding put round to face `normal`, for faces built from computed
   * corners (e.g. along a curving rib) where the order is easy to get backwards.
   */
  facingQuad(a, b, c, d, normal, part) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const facing =
      (e1[1] * e2[2] - e1[2] * e2[1]) * normal[0] +
      (e1[2] * e2[0] - e1[0] * e2[2]) * normal[1] +
      (e1[0] * e2[1] - e1[1] * e2[0]) * normal[2];
    if (facing >= 0) this.quad(a, b, c, d, normal, part);
    else this.quad(a, d, c, b, normal, part);
  }

  /** Axis-aligned box, optionally transformed by `matrix`. */
  box(min, max, part, matrix = null) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const start = this.positions.length;
    const startNormals = this.normals.length;
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0], part);
    this.quad([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], [-1, 0, 0], part);
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0], part);
    this.quad([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [0, -1, 0], part);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], part);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], part);
    if (matrix) this.transformRange(start, startNormals, matrix);
  }

  /**
   * Box whose bottom (at y0) and top (at y1) rectangles may differ in size: a tapered pier or
   * pole. half = [half x, half z] at each end; optionally transformed by `matrix`.
   */
  taperedBox(halfBottom, halfTop, y0, y1, part, matrix = null) {
    const start = this.positions.length;
    const startNormals = this.normals.length;
    const corner = (half, y, sx, sz) => [half[0] * sx, y, half[1] * sz];
    // Counter-clockwise from above: (-,-), (+,-), (+,+), (-,+).
    const signs = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    const bottom = signs.map(([sx, sz]) => corner(halfBottom, y0, sx, sz));
    const top = signs.map(([sx, sz]) => corner(halfTop, y1, sx, sz));
    const faceNormal = (a, b, c) => {
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const length = Math.hypot(n[0], n[1], n[2]) || 1;
      return n.map((v) => v / length);
    };
    for (let k = 0; k < 4; k++) {
      const next = (k + 1) % 4;
      // Seen from outside, bottom k -> top k -> top next -> bottom next runs counter-clockwise.
      const quad = [bottom[next], top[next], top[k], bottom[k]];
      this.quad(...quad, faceNormal(quad[0], quad[1], quad[2]), part);
    }
    this.quad(top[0], top[3], top[2], top[1], [0, 1, 0], part);
    this.quad(bottom[0], bottom[1], bottom[2], bottom[3], [0, -1, 0], part);
    if (matrix) this.transformRange(start, startNormals, matrix);
  }

  transformRange(start, startNormals, matrix) {
    normalMatrix.getNormalMatrix(matrix);
    for (let i = start; i < this.positions.length; i += 3) {
      scratchVector.fromArray(this.positions, i).applyMatrix4(matrix).toArray(this.positions, i);
    }
    for (let i = startNormals; i < this.normals.length; i += 3) {
      scratchNormal.fromArray(this.normals, i).applyMatrix3(normalMatrix).normalize().toArray(this.normals, i);
    }
  }

  /** Appends any BufferGeometry (indexed or not) as one part, transformed by `matrix`. */
  geometry(source, part, matrix = null) {
    const flat = source.index ? source.toNonIndexed() : source;
    const position = flat.getAttribute('position');
    if (!flat.getAttribute('normal')) flat.computeVertexNormals();
    const normal = flat.getAttribute('normal');
    const uv = flat.getAttribute('uv');
    const start = this.positions.length;
    const startNormals = this.normals.length;
    for (let i = 0; i < position.count; i++) {
      this.positions.push(position.getX(i), position.getY(i), position.getZ(i));
      this.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      this.uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      this.parts.push(part);
    }
    if (matrix) this.transformRange(start, startNormals, matrix);
  }

  /**
   * Sweeps a cross-section along a path. `frames` are { origin: Vector3, right: Vector3, along }
   * (up is world up, `along` the distance in metres for the uv). `profile` is a list of
   * segments { a: [lateral, height], b: [lateral, height], part, na?, nb?, v0? }; each segment is its
   * own strip with flat normals unless na / nb ([lateral, up]) give smooth ones. Segments must
   * run so that their front side is on the left of a -> b in the (lateral, height) plane, i.e.
   * the normal is (-dh, dl) normalised; pass `flip` to turn every face around.
   */
  sweep(frames, profile, { flip = false } = {}) {
    let arc = 0;
    for (const segment of profile) {
      const [la, ha] = segment.a;
      const [lb, hb] = segment.b;
      const segmentLength = Math.hypot(lb - la, hb - ha);
      const sign = flip ? -1 : 1;
      const flat = [(-(hb - ha) / segmentLength) * sign, ((lb - la) / segmentLength) * sign];
      const na = segment.na ?? flat;
      const nb = segment.nb ?? flat;
      // v0 pins the segment's v to a chosen start (e.g. height above the road for the shader).
      const v0 = segment.v0 ?? arc;
      for (let i = 0; i < frames.length - 1; i++) {
        const f0 = frames[i];
        const f1 = frames[i + 1];
        const point = (f, l, h) => [f.origin.x + f.right.x * l, f.origin.y + h, f.origin.z + f.right.z * l];
        const normal = (f, n) => [f.right.x * n[0], n[1], f.right.z * n[0]];
        const p00 = point(f0, la, ha);
        const p01 = point(f0, lb, hb);
        const p10 = point(f1, la, ha);
        const p11 = point(f1, lb, hb);
        const n00 = normal(f0, na);
        const n01 = normal(f0, nb);
        const n10 = normal(f1, na);
        const n11 = normal(f1, nb);
        const corners = [
          [p00, n00, f0.along, v0],
          [p10, n10, f1.along, v0],
          [p11, n11, f1.along, v0 + segmentLength],
          [p01, n01, f0.along, v0 + segmentLength],
        ];
        // right = forward x up, so the triangle a0, a1, b1 faces -(-dh, dl): the unflipped
        // order runs the other way round.
        const order = flip ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
        for (const k of order) {
          const [p, n, u, v] = corners[k];
          this.vertex(p, n, u, v, segment.part);
        }
      }
      arc += segmentLength;
    }
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  toGeometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(this.parts, 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }
}

/**
 * Elliptical vault from the springing (lateral `halfWidth`, height `springing`) to the crown
 * (0, `crown`), split into `steps` segments with smooth normals facing into the tube.
 * Returns segments for PartGeometryBuilder.sweep, ordered from the right springing to the crown.
 */
export function vaultSegments(halfWidth, springing, crown, steps, part) {
  const rise = crown - springing;
  const segments = [];
  const point = (t) => [halfWidth * Math.cos(t), springing + rise * Math.sin(t)];
  // Inward normal of the ellipse (x/a)^2 + (y/b)^2 = 1 at angle t is -(cos t / a, sin t / b).
  const inward = (t) => {
    const nx = -Math.cos(t) / halfWidth;
    const ny = -Math.sin(t) / rise;
    const length = Math.hypot(nx, ny);
    return [nx / length, ny / length];
  };
  for (let k = 0; k < steps; k++) {
    const t0 = (k / steps) * Math.PI * 0.5;
    const t1 = ((k + 1) / steps) * Math.PI * 0.5;
    segments.push({ a: point(t0), b: point(t1), na: inward(t0), nb: inward(t1), part });
  }
  return segments;
}

/** Mirrors profile segments to the other side (lateral -> -lateral), keeping faces in front. */
export function mirrorSegments(segments) {
  return segments.map((segment) => ({
    ...segment,
    a: [-segment.b[0], segment.b[1]],
    b: [-segment.a[0], segment.a[1]],
    na: segment.nb ? [-segment.nb[0], segment.nb[1]] : undefined,
    nb: segment.na ? [-segment.na[0], segment.na[1]] : undefined,
  }));
}

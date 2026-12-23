import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/** What a surface is made of; the kit's shader (roadsideKit.js) reads it from every vertex. */
export const FINISH = Object.freeze({ CONCRETE: 0, STEEL: 1, REFLECTOR: 2, LENS: 3, PANELS: 4, BLOCKS: 5, BARRIER: 6, PIPE: 7 });

/** Edges flatter than this are rounded, sharper ones stay creased. */
const CREASE = 0.7;

function finished(geometry, finish, smooth = false) {
  let g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  if (smooth) g = toCreasedNormals(g, CREASE);
  g.setAttribute('finish', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(finish), 1));
  return g;
}

/**
 * A straight run with the cross-section `outline` ([x, y] pairs, anticlockwise seen from +z),
 * `length` metres long and centred on z = 0. Open outlines make a sheet with a front and a back.
 */
export function run(outline, length, finish, { open = false, caps = !open, smooth = false } = {}) {
  const positions = [];
  const half = length / 2;
  const count = open ? outline.length - 1 : outline.length;
  const quad = (a, b, c, d) => positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < count; i++) {
    const [ax, ay] = outline[i];
    const [bx, by] = outline[(i + 1) % outline.length];
    quad([ax, ay, half], [ax, ay, -half], [bx, by, -half], [bx, by, half]);
    if (open) quad([bx, by, half], [bx, by, -half], [ax, ay, -half], [ax, ay, half]);
  }
  if (caps) {
    const shape = outline.map(([x, y]) => new THREE.Vector2(x, y));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(shape, [])) {
      const at = (i, z) => [...outline[i], z];
      positions.push(...at(a, half), ...at(b, half), ...at(c, half));
      positions.push(...at(c, -half), ...at(b, -half), ...at(a, -half));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return finished(geometry, finish, smooth);
}

function box([w, h, d], [x, y, z], finish) {
  return finished(new THREE.BoxGeometry(w, h, d).translate(x, y, z), finish);
}

/** Mirrors half a section, listed from the foot up on the +x side, about x = 0. */
function symmetric(half) {
  return [...half, ...half.map(([x, y]) => [-x, y]).reverse()];
}

/** Half widths at heights of the F-shape safety profile: toe, 55-degree slope, then a steep face. */
const F_SHAPE = [[0.3, -0.12], [0.3, 0], [0.265, 0.075], [0.175, 0.255]];

/** Concrete safety barrier with a bevelled top. */
function barrier(height, length) {
  return run(symmetric([...F_SHAPE, [0.105, height - 0.025], [0.08, height]]), length, FINISH.BARRIER);
}

/** W-beam guardrail: two waves of steel on posts, `length` long, traffic on the -x side. */
function guardrail(length) {
  const wave = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    wave.push([-0.045 * Math.cos(t * Math.PI * 4) - 0.02, 0.44 + 0.31 * t]);
  }
  const parts = [run(wave, length, FINISH.STEEL, { open: true, smooth: true })];
  for (let z = -length / 2 + 1; z < length / 2; z += 2) {
    parts.push(box([0.12, 0.98, 0.08], [0.17, 0.27, z], FINISH.STEEL), box([0.1, 0.34, 0.1], [0.06, 0.59, z], FINISH.STEEL));
  }
  return mergeGeometries(parts);
}

/** Tapered pole with a sweeping arm and a flat luminaire, 12 m tall; the arm reaches toward -x. */
function lampPost(reach) {
  const path = new THREE.CatmullRomCurve3([[0, 10.6, 0], [-0.12, 11.3, 0], [-reach * 0.45, 11.85, 0], [-reach + 0.3, 11.98, 0]].map((p) => new THREE.Vector3(...p)));
  const head = run([[-0.44, 0.02], [-0.4, -0.05], [0.36, -0.06], [0.44, 0], [0.4, 0.07], [-0.36, 0.09]], 0.32, FINISH.STEEL);
  return mergeGeometries([
    finished(new THREE.CylinderGeometry(0.07, 0.125, 10.9, 10, 1, true).translate(0, 5.45, 0), FINISH.PIPE, true),
    finished(new THREE.TubeGeometry(path, 9, 0.048, 7), FINISH.PIPE, true),
    head.translate(-reach, 11.95, 0),
    box([0.62, 0.03, 0.24], [-reach - 0.02, 11.885, 0], FINISH.LENS),
    box([0.34, 0.5, 0.34], [0, 0.25, 0], FINISH.STEEL),
    finished(new THREE.CylinderGeometry(0.33, 0.33, 0.7, 12).translate(0, -0.3, 0), FINISH.CONCRETE, true),
  ]);
}

/** Prestressed girder, one metre long: the road's own weight sits on a wide bottom flange. */
function girder() {
  return run(symmetric([[0.4, 0], [0.4, 0.18], [0.1, 0.36], [0.1, 0.98], [0.45, 1.08], [0.45, 1.2]]), 1, FINISH.CONCRETE);
}

/** Bridge deck with its overhangs and sloped parapets, 14 m wide and one metre long. */
function deck() {
  return run(symmetric([[7, 0], [7, 1.06], [6.78, 1.06], [6.72, 0.42], [6.62, 0.24]]), 1, FINISH.CONCRETE);
}

/** Flyover box girder with parapets, 13 m wide and one metre long. */
function flyover() {
  return run(symmetric([[2.6, -1.9], [3.4, -0.45], [6.3, -0.12], [6.5, -0.1], [6.5, 0.95], [6.26, 0.95], [6.1, 0.1]]), 1, FINISH.CONCRETE);
}

/** Bent cap: a beam across the columns that slims toward its ends; one metre long along x. */
function cap() {
  return run([[-0.5, 0.45], [-0.34, 0], [0.34, 0], [0.5, 0.45], [0.5, 1], [-0.5, 1]], 1, FINISH.CONCRETE).rotateY(Math.PI / 2);
}

/** Wall of stacked concrete panels, or of tall textured planks, one metre long. */
const wall = (finish) => run([[-0.13, 0], [0.13, 0], [0.13, 1], [-0.13, 1]], 1, finish);

/** Side of a ramp: a triangular wall falling from height 1 at z = -0.5 to nothing at z = 0.5. */
function wedge() {
  return run([[-0.5, 0], [0.5, 0], [-0.5, 1]], 1, FINISH.PANELS).rotateY(-Math.PI / 2);
}

export const BARRIER_LENGTH = 8;
export const LAMP_REACH = 3.04;

/**
 * Every part. `reach` is how far away it is still worth drawing, in metres; `small` parts are left out
 * of reflections and shadows. Guardrails and lamp posts have the traffic on their -x side.
 */
export const PARTS = Object.freeze({
  medianBarrier: { create: () => barrier(1.06, BARRIER_LENGTH - 0.025), reach: 2400 },
  barrier: { create: () => barrier(0.86, BARRIER_LENGTH - 0.025), reach: 2400 },
  guardrail: { create: () => guardrail(BARRIER_LENGTH), reach: 900 },
  lampPost: { create: () => lampPost(LAMP_REACH), reach: 2000 },
  reflector: { create: () => box([0.02, 0.1, 0.1], [0, 0, 0], FINISH.REFLECTOR), reach: 420, small: true },
  lens: { create: () => box([1, 1, 1], [0, 0, 0], FINISH.LENS), reach: 1200 },
  tube: { create: () => finished(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2), FINISH.PIPE, true), reach: 1600 },
  plate: { create: () => box([1, 1, 1], [0, 0, 0], FINISH.STEEL), reach: 1600 },
  column: { create: () => finished(new THREE.CylinderGeometry(0.5, 0.5, 1, 18, 1, true).translate(0, 0.5, 0), FINISH.CONCRETE, true), reach: 3000 },
  girder: { create: girder, reach: 3000 },
  deck: { create: deck },
  flyover: { create: flyover },
  cap: { create: cap, reach: 3000 },
  panelWall: { create: () => wall(FINISH.PANELS) },
  soundWall: { create: () => wall(FINISH.BLOCKS) },
  wedge: { create: wedge },
});

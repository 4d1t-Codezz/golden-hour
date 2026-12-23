import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { STREET_LAMPS } from '../render/nightLights.js';

/** What a surface is made of; the kit's shader (roadsideKit.js) reads it from every vertex. */
export const FINISH = Object.freeze({ CONCRETE: 0, STEEL: 1, REFLECTOR: 2, LENS: 3, PANELS: 4, BLOCKS: 5, BARRIER: 6, PIPE: 7, PARAPET: 8, RAIL: 9, TIMBER: 10, COLUMN: 11, CAP: 12 });

/** Edges flatter than this are rounded, sharper ones stay creased. */
const CREASE = 0.7;

/** `size` is what the shader must know of the whole part: the radius of a pipe or the height of a barrier. */
function finished(geometry, finish, smooth = false, size = 0) {
  let g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  if (smooth) g = toCreasedNormals(g, CREASE);
  const { count } = g.attributes.position;
  g.setAttribute('finish', new THREE.Float32BufferAttribute(new Float32Array(count).fill(finish), 1));
  g.setAttribute('size', new THREE.Float32BufferAttribute(new Float32Array(count).fill(size), 1));
  return g;
}

/**
 * A straight run with the cross-section `outline` ([x, y] pairs, anticlockwise seen from +z),
 * `length` metres long and centred on z = 0. Open outlines make a sheet with a front and a back.
 */
export function run(outline, length, finish, { open = false, caps = !open, smooth = false, size = 0 } = {}) {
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
  return finished(geometry, finish, smooth, size);
}

/** Round part of the given radius, with normals pointing straight out: far away the shader widens it along them. */
const pipe = (geometry, radius) => finished(geometry, FINISH.PIPE, false, radius);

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
  return run(symmetric([...F_SHAPE, [0.105, height - 0.025], [0.08, height]]), length, FINISH.BARRIER, { size: height });
}

/** W-beam guardrail: two waves of steel on timber posts, `length` long, traffic on the -x side. */
function guardrail(length) {
  const wave = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14;
    wave.push([-0.045 * Math.cos(t * Math.PI * 4) - 0.02, 0.44 + 0.31 * t]);
  }
  const parts = [run(wave, length, FINISH.RAIL, { open: true, smooth: true })];
  for (let z = -length / 2 + 1; z < length / 2; z += 2) {
    parts.push(box([0.18, 0.98, 0.17], [0.21, 0.27, z], FINISH.TIMBER), box([0.14, 0.34, 0.15], [0.05, 0.59, z], FINISH.TIMBER));
  }
  return mergeGeometries(parts);
}

/**
 * Tapered pole with a sweeping arm and a flat luminaire, 12 m tall; the arm reaches toward -x. With
 * `twin` a second one reaches the other way.
 */
function lampPost(reach, twin) {
  const path = new THREE.CatmullRomCurve3([[0, 10.6, 0], [-0.12, 11.3, 0], [-reach * 0.45, 11.85, 0], [-reach + 0.3, 11.98, 0]].map((p) => new THREE.Vector3(...p)));
  const head = run([[-0.44, 0.02], [-0.4, -0.05], [0.36, -0.06], [0.44, 0], [0.4, 0.07], [-0.36, 0.09]], 0.32, FINISH.STEEL);
  const arm = () => [
    pipe(new THREE.TubeGeometry(path, 9, 0.048, 7), 0.048),
    head.clone().translate(-reach, 11.95, 0),
    box([0.62, 0.03, 0.24], [-reach - 0.02, 11.885, 0], FINISH.LENS),
  ];
  return mergeGeometries([
    pipe(new THREE.CylinderGeometry(0.07, 0.125, 10.9, 10, 1, true).translate(0, 5.45, 0), 0.1),
    ...arm(),
    ...(twin ? arm().map((part) => part.rotateY(Math.PI)) : []),
    box([0.34, 0.5, 0.34], [0, 0.25, 0], FINISH.STEEL),
    finished(new THREE.CylinderGeometry(0.33, 0.33, 0.7, 12).translate(0, -0.3, 0), FINISH.CONCRETE, true),
  ]);
}

/** Wooden pole with a crossarm for three wires, 11 m tall; the arm lies along x. */
function utilityPole() {
  const insulator = (x) => finished(new THREE.CylinderGeometry(0.035, 0.055, 0.2, 6).translate(x, 10.87, 0.1), FINISH.CONCRETE, true);
  return mergeGeometries([
    finished(new THREE.CylinderGeometry(0.11, 0.17, 11.6, 8).translate(0, 5.3, 0), FINISH.CONCRETE, true),
    box([2.5, 0.13, 0.1], [0, 10.7, 0.15], FINISH.CONCRETE),
    ...[-1.1, 0.35, 1.1].map(insulator),
  ]);
}

/** Transformer hanging on a utility pole. */
function transformer() {
  const can = (radius, height, y, x = 0.42) => finished(new THREE.CylinderGeometry(radius, radius, height, 12).translate(x, y, 0), FINISH.STEEL, true);
  return mergeGeometries([can(0.25, 0.85, 8.6), can(0.28, 0.05, 9.04), can(0.035, 0.24, 9.18, 0.32), can(0.035, 0.24, 9.18, 0.52)]);
}

/** Lighting mast of an interchange: a 36 m pole with a ring of eight floodlights at its top. */
export const HIGH_MAST_HEIGHT = 36;
function highMast() {
  const parts = [
    pipe(new THREE.CylinderGeometry(0.13, 0.36, HIGH_MAST_HEIGHT, 12, 1, true).translate(0, HIGH_MAST_HEIGHT / 2, 0), 0.24),
    pipe(new THREE.TorusGeometry(1.05, 0.05, 6, 20).rotateX(Math.PI / 2).translate(0, HIGH_MAST_HEIGHT - 0.5, 0), 0.05),
    finished(new THREE.CylinderGeometry(0.5, 0.55, 0.9, 12).translate(0, 0, 0), FINISH.CONCRETE, true),
  ];
  for (let i = 0; i < 8; i++) {
    const place = (geometry) => geometry.rotateY((i * Math.PI) / 4);
    parts.push(place(box([0.62, 0.3, 0.42], [1.35, HIGH_MAST_HEIGHT - 0.62, 0], FINISH.STEEL)), place(box([0.5, 0.03, 0.34], [1.35, HIGH_MAST_HEIGHT - 0.79, 0], FINISH.LENS)));
  }
  return mergeGeometries(parts);
}

/** Mobile phone tower: a 33 m pole with three faces of antennas around a triangular platform. */
function cellTower() {
  const parts = [finished(new THREE.CylinderGeometry(0.28, 0.6, 33.5, 14).translate(0, 16.45, 0), FINISH.STEEL, true)];
  for (const height of [32, 28.6]) {
    for (let side = 0; side < 3; side++) {
      const place = (geometry) => geometry.rotateY((side * Math.PI * 2) / 3);
      parts.push(place(box([0.12, 0.14, 3.7], [1.35, height - 0.9, 0], FINISH.STEEL)), place(box([1.3, 0.1, 0.12], [0.75, height - 0.9, 0], FINISH.STEEL)));
      for (const z of [-1.6, -0.55, 0.55, 1.6]) parts.push(place(box([0.16, 2.2, 0.34], [1.5, height, z], FINISH.STEEL)));
    }
  }
  return mergeGeometries(parts);
}

/** Bar one metre long along z and one in radius; `sides` around it. */
const bar = (sides) => pipe(new THREE.CylinderGeometry(1, 1, 1, sides, 1, true).rotateX(Math.PI / 2), 1);

/** Prestressed girder, one metre long: the road's own weight sits on a wide bottom flange. */
function girder() {
  return run(symmetric([[0.4, 0], [0.4, 0.18], [0.1, 0.36], [0.1, 0.98], [0.45, 1.08], [0.45, 1.2]]), 1, FINISH.CONCRETE);
}

/** Turns the upright sides of a bridge deck into parapets, which weather like the barriers beside the road. */
function withParapets(deck, height) {
  const { normal, finish, size } = deck.attributes;
  for (let i = 0; i < normal.count; i++) {
    if (Math.abs(normal.getX(i)) < 0.8) continue;
    finish.setX(i, FINISH.PARAPET);
    size.setX(i, height);
  }
  return deck;
}

/** Bridge deck with its overhangs and sloped parapets, 14 m wide and one metre long. */
function deck() {
  return withParapets(run(symmetric([[7, 0], [7, 1.06], [6.78, 1.06], [6.72, 0.42], [6.62, 0.24]]), 1, FINISH.CONCRETE), 1.06);
}

/** Flyover box girder with parapets, 13 m wide and one metre long. */
function flyover() {
  return withParapets(run(symmetric([[2.6, -1.9], [3.4, -0.45], [6.3, -0.12], [6.5, -0.1], [6.5, 0.95], [6.26, 0.95], [6.1, 0.1]]), 1, FINISH.CONCRETE), 0.95);
}

/** Bent cap: a beam across the columns that slims toward its ends; one metre long along x. */
function cap() {
  return run([[-0.5, 0.45], [-0.34, 0], [0.34, 0], [0.5, 0.45], [0.5, 1], [-0.5, 1]], 1, FINISH.CAP).rotateY(Math.PI / 2);
}

/** Wall of stacked concrete panels, or of tall textured planks, one metre long. */
const wall = (finish) => run([[-0.13, 0], [0.13, 0], [0.13, 1], [-0.13, 1]], 1, finish);

/** Side of a ramp: a triangular wall falling from height 1 at z = -0.5 to nothing at z = 0.5. */
function wedge() {
  return run([[-0.5, 0], [0.5, 0], [-0.5, 1]], 1, FINISH.PANELS).rotateY(-Math.PI / 2);
}

export const BARRIER_LENGTH = 8;

/**
 * Every part. `reach` is how far away it is still worth drawing, in metres; `small` parts are left out
 * of reflections and shadows. Guardrails and lamp posts have the traffic on their -x side.
 */
export const PARTS = Object.freeze({
  medianBarrier: { create: () => barrier(1.06, BARRIER_LENGTH - 0.025), reach: 2400 },
  barrier: { create: () => barrier(0.86, BARRIER_LENGTH - 0.025), reach: 2400 },
  guardrail: { create: () => guardrail(BARRIER_LENGTH), reach: 900 },
  lampPost: { create: () => lampPost(STREET_LAMPS.arm), reach: 2000 },
  medianLampPost: { create: () => lampPost(STREET_LAMPS.arm, true), reach: 2000 },
  reflector: { create: () => box([0.02, 0.1, 0.1], [0, 0, 0], FINISH.REFLECTOR), reach: 420, small: true },
  lens: { create: () => box([1, 1, 1], [0, 0, 0], FINISH.LENS), reach: 1200 },
  tube: { create: () => bar(8), reach: 1600 },
  wire: { create: () => bar(4), reach: 520, small: true },
  utilityPole: { create: utilityPole, reach: 1100 },
  transformer: { create: transformer, reach: 600, small: true },
  highMast: { create: highMast, reach: 2600 },
  cellTower: { create: cellTower, reach: 2600 },
  plate: { create: () => box([1, 1, 1], [0, 0, 0], FINISH.STEEL), reach: 1600 },
  rib: { create: () => box([1, 1, 1], [0, 0, 0], FINISH.STEEL) },
  column: { create: () => finished(new THREE.CylinderGeometry(0.5, 0.5, 1, 18, 1, true).translate(0, 0.5, 0), FINISH.COLUMN, true), reach: 3000 },
  girder: { create: girder, reach: 3000 },
  deck: { create: deck },
  flyover: { create: flyover },
  cap: { create: cap, reach: 3000 },
  panelWall: { create: () => wall(FINISH.PANELS) },
  soundWall: { create: () => wall(FINISH.BLOCKS) },
  wedge: { create: wedge },
});

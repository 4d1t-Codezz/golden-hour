import * as T from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { TRAFFIC_TYPES } from '../game/trafficTypes.js';

/**
 * Cargo van and box truck for the traffic, modelled in code: rounded body shells cut from side
 * profiles, with glass, lamps and fittings standing just proud of them. Metres, +z forward, wheels
 * on y = 0. Geometry carries the fleet shader's `role` and `axle` attributes (see fleet.js).
 */
export const ROLE = Object.freeze({
  PAINT: 0, GLASS: 1, TRIM: 2, RUBBER: 3, ALLOY: 4, RED: 5, WHITE: 6, AMBER: 7, PANEL: 9, PLATE: 10,
  // Red and white reflective tape. The stripes come from the shader.
  TAPE: 11,
  MIRROR: 12,
});
/** Below this angle between faces an edge is a rounded bevel; above it, a real crease. */
const CREASE = 0.65;

function builder() {
  const parts = [];
  /** Adds a geometry with one role; `deform(point)` moves vertices, `axle` = [y, z] makes it roll. */
  function add(source, role, { deform, axle, smooth = false } = {}) {
    let g = source.index ? source.toNonIndexed() : source;
    g.deleteAttribute('uv');
    const position = g.attributes.position;
    if (deform) {
      const point = new T.Vector3();
      for (let i = 0; i < position.count; i++) {
        deform(point.fromBufferAttribute(position, i));
        position.setXYZ(i, point.x, point.y, point.z);
      }
    }
    if (smooth) g = toCreasedNormals(g, CREASE);
    else if (deform) g.computeVertexNormals();
    const count = g.attributes.position.count;
    const axles = new Float32Array(count * 3);
    if (axle) for (let i = 0; i < count; i++) axles.set([...axle, 1], i * 3);
    g.setAttribute('role', new T.Float32BufferAttribute(new Float32Array(count).fill(role), 1));
    g.setAttribute('axle', new T.BufferAttribute(axles, 3));
    parts.push(g);
  }

  function box(role, [w, h, d], [x, y, z], options) {
    add(new T.BoxGeometry(w, h, d).translate(x, y, z), role, options);
  }
  /** The same box on both sides of the vehicle. */
  function pair(role, size, [x, y, z], options) {
    for (const side of [-1, 1]) box(role, size, [side * x, y, z], options);
  }

  /** Door mirrors: a housing on each side with glass in its back. */
  function mirrors([w, h, d], [x, y, z]) {
    pair(ROLE.TRIM, [w, h, d], [x, y, z]);
    pair(ROLE.MIRROR, [w - 0.03, h - 0.04, 0.006], [x, y, z - d / 2 - 0.002]);
  }

  /** Round bar along the x or y axis, on both sides of the vehicle. */
  function rods(role, radius, length, axis, [x, y, z]) {
    for (const side of [-1, 1]) {
      const rod = new T.CylinderGeometry(radius, radius, length, 8);
      if (axis === 'x') rod.rotateZ(Math.PI / 2);
      add(rod.translate(side * x, y, z), role, { smooth: true });
    }
  }

  /** Solid whose side view is `shape` (x = along the vehicle, y = up), centred on x = `at`. */
  function slab(role, shape, width, { at = 0, bevel = 0, ...options } = {}) {
    const g = new T.ExtrudeGeometry(shape, {
      depth: width - 2 * bevel,
      curveSegments: 10,
      bevelEnabled: bevel > 0,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelOffset: -bevel,
      bevelSegments: 4,
    });
    g.translate(0, 0, -(width - 2 * bevel) / 2).rotateY(-Math.PI / 2).translate(at, 0, 0);
    add(g, role, { ...options, smooth: bevel > 0 });
  }

  function wheels(radius, z, x, width) {
    const axle = [radius, z];
    const disc = (r, w, at) => new T.CylinderGeometry(r, r, w, 28).rotateZ(Math.PI / 2).translate(at, radius, z);
    for (const side of [-1, 1]) {
      add(disc(radius, width, side * x), ROLE.RUBBER, { axle, smooth: true });
      const face = side * (x + width / 2);
      add(disc(radius * 0.63, 0.03, face), ROLE.ALLOY, { axle, smooth: true });
      add(disc(radius * 0.2, 0.09, face), ROLE.TRIM, { axle, smooth: true });
      // Dark hand holes round a steel wheel make its rotation visible.
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const hole = new T.CylinderGeometry(radius * 0.09, radius * 0.09, 0.04, 8).rotateZ(Math.PI / 2);
        hole.translate(face, radius + Math.sin(a) * radius * 0.43, z + Math.cos(a) * radius * 0.43);
        add(hole, ROLE.TRIM, { axle });
      }
    }
  }
  return { add, box, pair, mirrors, rods, slab, wheels, merge: () => mergeGeometries(parts) };
}

function outline(points) {
  return new T.Shape(points.map(([z, y]) => new T.Vector2(z, y)));
}

/** Side profile with round wheel arches cut out of its lower edge at height `sill`. */
function bodyShape(top, sill, arches) {
  const shape = new T.Shape();
  shape.moveTo(...top[0]);
  for (const point of top.slice(1)) shape.lineTo(...point);
  shape.lineTo(top.at(-1)[0], sill);
  for (const { z, y, r } of arches) {
    const half = Math.sqrt(r * r - (sill - y) ** 2);
    const angle = Math.atan2(sill - y, half);
    shape.lineTo(z + half, sill);
    shape.absarc(z, y, r, angle, Math.PI - angle, false);
  }
  shape.lineTo(top[0][0], sill);
  shape.closePath();
  return shape;
}

const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Sheet of glass from [z, y] up to [z, y], `bottom` and `top` metres wide, facing +z or -z. */
function pane(from, to, bottom, top) {
  const g = new T.BufferGeometry();
  const quad = [[-bottom / 2, from], [bottom / 2, from], [top / 2, to], [-top / 2, to]].map(([x, [z, y]]) => [x, y, z]);
  const facing = to[0] <= from[0] ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
  g.setAttribute('position', new T.Float32BufferAttribute(facing.flatMap((i) => quad[i]), 3));
  g.computeVertexNormals();
  return g;
}

export function createVanGeometry() {
  const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES.van;
  const { add, box, pair, mirrors, slab, wheels, merge } = builder();
  const front = 1.92;
  const rear = -1.72;
  // The sides lean in above the waistline and the nose narrows in plan.
  const deform = (p) => {
    p.x *= (1 - 0.11 * smoothstep(1.15, 2.6, p.y)) * (1 - 0.1 * smoothstep(1.9, halfZ, p.z));
  };
  const arches = [front, rear].map((z) => ({ z, y: wheelRadius, r: 0.46 }));
  slab(
    ROLE.PAINT,
    bodyShape(
      [[-halfZ, 0.6], [-2.94, 1.5], [-2.88, 2.36], [-2.76, 2.5], [-2.5, 2.56], [0.7, 2.56], [1.08, 2.5], [1.36, 2.34],
        [2.2, 1.5], [2.62, 1.3], [2.84, 1.14], [2.93, 0.9], [halfZ, 0.6]],
      0.38,
      arches,
    ),
    halfX * 2,
    { bevel: 0.1, deform },
  );
  box(ROLE.TRIM, [1.56, 0.62, 5.5], [0, 0.62, 0]);

  // Glass: windscreen, front door windows and the two rear door windows.
  add(pane([2.235, 1.51], [1.42, 2.325], 1.72, 1.5), ROLE.GLASS, { deform });
  const doorWindow = outline([[0.3, 1.5], [0.3, 2.16], [1.16, 2.16], [1.74, 1.5]]);
  for (const side of [-1, 1]) {
    slab(ROLE.GLASS, doorWindow, 0.03, { at: side * (halfX - 0.002), deform });
    add(pane([-2.965, 1.52], [-2.925, 2.12], 0.7, 0.68).translate(side * 0.42, 0, 0), ROLE.GLASS, { deform });
  }
  // Rear doors: rubber round the windows, outside hinges and a recess for the number plate.
  for (const side of [-1, 1]) add(pane([-2.962, 1.47], [-2.918, 2.17], 0.8, 0.77).translate(side * 0.42, 0, 0), ROLE.TRIM, { deform });
  for (const y of [0.92, 1.74]) pair(ROLE.TRIM, [0.07, 0.11, 0.05], [0.86, y, -2.94], { deform });
  box(ROLE.TRIM, [0.62, 0.24, 0.03], [-0.42, 0.98, -halfZ + 0.008], { deform });
  // Panel gaps: front door, sliding door with its rail, and the split between the rear doors.
  for (const z of [0.2, 1.86, -1.02]) pair(ROLE.TRIM, [0.016, z > 1 ? 0.9 : 1.7, 0.014], [halfX, z > 1 ? 1.02 : 1.32, z], { deform });
  pair(ROLE.TRIM, [0.03, 0.03, 1.5], [halfX, 1.34, -1.85], { deform });
  pair(ROLE.TRIM, [0.05, 0.05, 0.18], [halfX, 1.26, 0.34], { deform });
  box(ROLE.TRIM, [0.014, 1.75, 0.02], [0, 1.4, -halfZ + 0.005], { deform });
  box(ROLE.TRIM, [0.24, 0.05, 0.05], [0.2, 1.2, -halfZ], { deform });

  // Plastic: bumpers, grille, side strips and mirrors.
  box(ROLE.TRIM, [1.92, 0.24, 0.22], [0, 0.48, -halfZ + 0.04]);
  // The bumper doubles as a step, with a chequered tread and a reflector at each end.
  for (let i = 0; i < 5; i++) box(ROLE.ALLOY, [0.86, 0.006, 0.012], [0, 0.603, -halfZ - 0.05 + i * 0.035]);
  pair(ROLE.RED, [0.2, 0.045, 0.02], [0.78, 0.47, -halfZ - 0.07]);
  pair(ROLE.TRIM, [0.26, 0.34, 0.02], [0.84, 0.36, rear - 0.5]);
  add(new T.CylinderGeometry(0.035, 0.035, 0.3, 12).rotateX(Math.PI / 2).translate(0.5, 0.3, -halfZ + 0.12), ROLE.ALLOY, { smooth: true });
  box(ROLE.TRIM, [1.76, 0.26, 0.2], [0, 0.47, halfZ - 0.06]);
  box(ROLE.TRIM, [1.06, 0.2, 0.08], [0, 0.86, halfZ - 0.05]);
  for (const y of [0.82, 0.9]) box(ROLE.ALLOY, [0.98, 0.014, 0.03], [0, y, halfZ]);
  pair(ROLE.TRIM, [0.03, 0.12, 2.5], [halfX, 0.72, 0.1], { deform });
  mirrors([0.2, 0.32, 0.12], [1.06, 1.66, 1.7]);
  pair(ROLE.TRIM, [0.16, 0.05, 0.07], [0.94, 1.52, 1.7]);

  // Lamps: headlamps wrap the nose, tall stop lamps stand on the rear pillars.
  pair(ROLE.WHITE, [0.32, 0.17, 0.12], [0.72, 0.98, halfZ - 0.07]);
  pair(ROLE.AMBER, [0.07, 0.15, 0.13], [0.9, 0.98, halfZ - 0.13]);
  pair(ROLE.RED, [0.13, 0.46, 0.06], [0.9, 1.2, -halfZ + 0.01]);
  pair(ROLE.AMBER, [0.13, 0.12, 0.06], [0.9, 0.88, -halfZ + 0.01]);
  box(ROLE.RED, [0.36, 0.035, 0.04], [0, 2.4, -2.88]);
  box(ROLE.PLATE, [0.32, 0.16, 0.02], [-0.42, 0.98, -halfZ - 0.008]);

  wheels(wheelRadius, front, 0.84, 0.24);
  wheels(wheelRadius, rear, 0.84, 0.24);
  return merge();
}

/** The back of the cargo box: a steel frame and two swing doors with their hinges and lock rods. */
function truckDoors({ box, pair, rods }, { halfX, halfZ, floor, roof }) {
  const back = -halfZ;
  const bottom = floor + 0.07;
  const top = roof - 0.17;
  const height = top - bottom;
  const middle = (top + bottom) / 2;
  const leaf = halfX - 0.11;
  // Frame, with a dark seal showing in the gaps between it and the doors.
  box(ROLE.TRIM, [leaf * 2 + 0.03, height + 0.03, 0.02], [0, middle, back - 0.004]);
  box(ROLE.ALLOY, [halfX * 2, 0.16, 0.06], [0, roof - 0.07, back - 0.02]);
  pair(ROLE.ALLOY, [0.1, roof - floor, 0.06], [halfX - 0.05, (roof + floor) / 2, back - 0.02]);
  box(ROLE.ALLOY, [halfX * 2, 0.13, 0.1], [0, floor - 0.01, back - 0.01]);
  box(ROLE.TAPE, [halfX * 2 - 0.02, 0.05, 0.006], [0, floor - 0.01, back - 0.062]);
  // White corners outline the box at night.
  pair(ROLE.PLATE, [0.3, 0.05, 0.006], [halfX - 0.17, roof - 0.12, back - 0.052]);
  pair(ROLE.PLATE, [0.05, 0.3, 0.006], [halfX - 0.045, roof - 0.27, back - 0.052]);

  pair(ROLE.PANEL, [leaf - 0.03, height - 0.03, 0.03], [leaf / 2 - 0.004, middle, back - 0.024]);
  // Edge trim and a kick plate stiffen each door.
  for (const x of [0.03, leaf - 0.035]) pair(ROLE.ALLOY, [0.045, height - 0.03, 0.008], [x, middle, back - 0.042]);
  for (const y of [bottom + 0.16, top - 0.04]) pair(ROLE.ALLOY, [leaf - 0.1, y < middle ? 0.27 : 0.05, 0.006], [leaf / 2, y, back - 0.041]);
  for (let i = 0; i < 4; i++) {
    const y = bottom + 0.22 + (i * (height - 0.4)) / 3;
    pair(ROLE.ALLOY, [0.2, 0.06, 0.016], [leaf - 0.06, y, back - 0.05]);
    rods(ROLE.ALLOY, 0.017, 0.1, 'y', [leaf + 0.005, y, back - 0.062]);
  }
  for (const x of [0.2, 0.74]) {
    rods(ROLE.ALLOY, 0.015, height + 0.1, 'y', [x, middle, back - 0.082]);
    for (const y of [bottom - 0.03, top + 0.03]) pair(ROLE.ALLOY, [0.11, 0.06, 0.05], [x, y, back - 0.075]);
    for (const t of [0.14, 0.38, 0.62, 0.86]) pair(ROLE.ALLOY, [0.075, 0.045, 0.03], [x, bottom + height * t, back - 0.066]);
    // Handles lie flat across the door, held by a catch.
    const y = bottom + 0.62 + (x > 0.5 ? 0.1 : 0);
    rods(ROLE.ALLOY, 0.012, 0.36, 'x', [x + 0.17, y, back - 0.094]);
    pair(ROLE.TRIM, [0.05, 0.09, 0.035], [x + 0.31, y, back - 0.075]);
  }
}

export function createTruckGeometry() {
  const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES.truck;
  const { add, box, pair, mirrors, rods, slab, wheels, merge } = builder();
  const front = 2.72;
  const rear = -2.2;
  const boxFront = 1.62;
  const floor = 1.02;
  const roof = 3.42;
  const middle = (boxFront - halfZ) / 2;
  const cabHalf = 1.06;
  const deform = (p) => {
    p.x *= (1 - 0.09 * smoothstep(1.5, 2.6, p.y)) * (1 - 0.07 * smoothstep(3.1, halfZ, p.z));
  };

  // Cargo body on its frame, with corner posts and a coloured band down each side.
  box(ROLE.PANEL, [halfX * 2, roof - floor, boxFront + halfZ], [0, (roof + floor) / 2, middle]);
  for (const y of [floor, roof]) pair(ROLE.ALLOY, [0.05, 0.09, boxFront + halfZ + 0.02], [halfX, y, middle]);
  for (const z of [-halfZ, boxFront]) pair(ROLE.ALLOY, [0.09, roof - floor, 0.09], [halfX - 0.03, (roof + floor) / 2, z]);
  const band = outline([[-3.2, 1.35], [-1.9, 3.1], [-1.15, 3.1], [-2.45, 1.35]]);
  const pinstripe = outline([[-2.25, 1.35], [-0.95, 3.1], [-0.75, 3.1], [-2.05, 1.35]]);
  for (const shape of [band, pinstripe])
    for (const side of [-1, 1]) slab(ROLE.PAINT, shape, 0.02, { at: side * halfX });
  box(ROLE.TRIM, [0.9, 0.24, 6.4], [0, 0.82, -0.6]);

  truckDoors({ box, pair, rods }, { halfX, halfZ, floor, roof });

  // Cab: a cab-over body with a deep windscreen.
  slab(
    ROLE.PAINT,
    bodyShape(
      [[1.7, 0.9], [1.7, 2.5], [1.8, 2.62], [2.9, 2.62], [3.14, 2.54], [3.62, 1.62], [3.8, 1.4], [3.86, 1.1], [3.86, 0.8]],
      0.56,
      [{ z: front, y: wheelRadius, r: 0.58 }],
    ),
    cabHalf * 2,
    { bevel: 0.09, deform },
  );
  box(ROLE.TRIM, [1.5, 0.7, 1.9], [0, 0.86, 2.72]);
  add(pane([3.645, 1.63], [3.185, 2.51], 1.86, 1.7), ROLE.GLASS, { deform });
  const doorWindow = outline([[2.05, 1.6], [2.05, 2.34], [3.02, 2.34], [3.36, 1.6]]);
  for (const side of [-1, 1]) slab(ROLE.GLASS, doorWindow, 0.03, { at: side * (cabHalf - 0.002), deform });
  for (const z of [1.95, 3.4]) pair(ROLE.TRIM, [0.016, 0.9, 0.014], [cabHalf, 1.4, z], { deform });
  pair(ROLE.TRIM, [0.05, 0.05, 0.2], [cabHalf, 1.4, 2.12], { deform });
  box(ROLE.TRIM, [1.5, 0.3, 0.08], [0, 1.18, halfZ - 0.05]);
  for (const y of [1.1, 1.18, 1.26]) box(ROLE.ALLOY, [1.42, 0.02, 0.03], [0, y, halfZ]);
  box(ROLE.TRIM, [2.06, 0.3, 0.24], [0, 0.62, halfZ - 0.1]);
  mirrors([0.2, 0.46, 0.12], [1.24, 1.98, 3.36]);
  pair(ROLE.TRIM, [0.2, 0.04, 0.05], [1.1, 2.2, 3.36]);

  // Below the box: side guards, fuel tank, mudflaps and the rear under-run bar.
  for (const y of [0.6, 0.84]) pair(ROLE.ALLOY, [0.04, 0.09, 2.3], [halfX - 0.08, y, 0.1]);
  add(new T.CylinderGeometry(0.27, 0.27, 1.1, 20).rotateX(Math.PI / 2).translate(-0.82, 0.68, 0.9), ROLE.ALLOY, { smooth: true });
  pair(ROLE.TRIM, [0.58, 0.6, 0.02], [0.86, 0.5, -2.86]);
  pair(ROLE.ALLOY, [0.58, 0.05, 0.03], [0.86, 0.23, -2.865]);
  pair(ROLE.ALLOY, [0.6, 0.04, 0.05], [0.86, 0.82, -2.86]);
  box(ROLE.ALLOY, [2.24, 0.11, 0.07], [0, 0.5, -halfZ + 0.02]);
  box(ROLE.TAPE, [2.2, 0.05, 0.006], [0, 0.5, -halfZ - 0.018]);
  pair(ROLE.ALLOY, [0.09, 0.42, 0.07], [0.56, 0.7, -halfZ + 0.04]);
  // Frame rails, axle and differential show below the box.
  pair(ROLE.TRIM, [0.09, 0.2, 5.6], [0.42, 0.76, -1]);
  add(new T.CylinderGeometry(0.075, 0.075, 1.5, 12).rotateZ(Math.PI / 2).translate(0, wheelRadius, rear), ROLE.TRIM, { smooth: true });
  add(new T.SphereGeometry(0.2, 14, 10).translate(0, wheelRadius, rear), ROLE.TRIM, { smooth: true });

  // Lamps, marker lights on the box and the red-and-white conspicuity tape.
  pair(ROLE.WHITE, [0.34, 0.2, 0.08], [0.78, 0.92, halfZ - 0.02]);
  pair(ROLE.AMBER, [0.1, 0.18, 0.1], [0.99, 0.92, halfZ - 0.06]);
  pair(ROLE.TRIM, [0.66, 0.19, 0.05], [0.84, 0.79, -halfZ + 0.02]);
  pair(ROLE.RED, [0.2, 0.12, 0.05], [1.03, 0.79, -halfZ - 0.02]);
  pair(ROLE.AMBER, [0.2, 0.12, 0.05], [0.81, 0.79, -halfZ - 0.02]);
  pair(ROLE.PLATE, [0.14, 0.12, 0.05], [0.62, 0.79, -halfZ - 0.02]);
  for (const x of [-0.16, 0, 0.16]) box(ROLE.RED, [0.07, 0.035, 0.03], [x, roof - 0.05, -halfZ - 0.04]);
  pair(ROLE.RED, [0.07, 0.035, 0.03], [halfX - 0.1, roof - 0.05, -halfZ - 0.04]);
  for (const x of [-0.8, 0, 0.8]) box(ROLE.AMBER, [0.09, 0.04, 0.04], [x * 0.9, 2.62, 3.02]);
  pair(ROLE.TAPE, [0.012, 0.05, 5.3], [halfX + 0.02, floor + 0.1, -1.15]);
  box(ROLE.TRIM, [0.38, 0.24, 0.02], [0, 0.72, -halfZ]);
  box(ROLE.PLATE, [0.32, 0.16, 0.02], [0, 0.71, -halfZ - 0.012]);

  wheels(wheelRadius, front, 0.9, 0.28);
  wheels(wheelRadius, rear, 0.9, 0.52);
  return merge();
}

/** Glow positions as [x, y, z] for the tail lamps and then the headlamps; see fleet.js. */
export const COMMERCIAL_LAMPS = Object.freeze({
  van: [0.9, 1.2, -3.02, 0.72, 0.98, 2.98],
  truck: [0.96, 0.8, -3.98, 0.78, 0.92, 3.96],
});

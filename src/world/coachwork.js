import * as T from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Tools for vehicles modelled in code (roadVehicles.js). A body is one or two curved shells, and
 * glass, lamps and shut lines are draped over them, so they follow every curve as on a real car.
 * Metres, +z forward, wheels on y = 0. Geometry carries the fleet shader's `role` and `axle`
 * attributes (see fleet.js).
 */
export const ROLE = Object.freeze({
  PAINT: 0, GLASS: 1, TRIM: 2, RUBBER: 3, ALLOY: 4, RED: 5, WHITE: 6, AMBER: 7, PANEL: 9, PLATE: 10,
  // Red and white reflective tape. The stripes come from the shader.
  TAPE: 11,
  MIRROR: 12,
  CHROME: 13,
});

/** Below this angle between faces an edge is a rounded bevel; above it, a real crease. */
const CREASE = 0.65;

const { lerp, clamp } = T.MathUtils;
/** Eases from 0 at a to 1 at b. */
export const ease = (a, b, v) => T.MathUtils.smoothstep(v, a, b);

/** How well a face winds the way its corners { at, n } are shaded: 1 is exactly so, -1 inside out. */
function agreement([a, b, c]) {
  const face = b.at.clone().sub(a.at).cross(c.at.clone().sub(a.at)).normalize();
  return Math.sign(face.dot(a.n) + face.dot(b.n) + face.dot(c.n)) * Math.min(...[a, b, c].map(({ n }) => Math.abs(face.dot(n))));
}
const facingOut = ([a, b, c]) => (agreement([a, b, c]) < 0 ? [a, c, b] : [a, b, c]);

/** A geometry without the triangles that have no area, such as those at the middle of a disc. */
function withoutEmptyFaces(geometry) {
  const { array } = geometry.attributes.position;
  const [a, b, c] = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
  const isEmpty = Array.from({ length: array.length / 9 }, (_, i) => {
    a.fromArray(array, i * 9);
    return b.fromArray(array, i * 9 + 3).sub(a).cross(c.fromArray(array, i * 9 + 6).sub(a)).length() < 1e-9;
  });
  return withoutFaces(geometry, (i) => isEmpty[i]);
}

function withoutFaces(geometry, isGone) {
  for (const [name, { array, itemSize }] of Object.entries(geometry.attributes)) {
    geometry.setAttribute(name, new T.BufferAttribute(array.filter((_, i) => !isGone(Math.floor(i / (3 * itemSize)))), itemSize));
  }
  return geometry;
}

/** The smooth curve through the points [at, value], as a function of `at`; flat beyond its ends. */
export function curve(points) {
  const slopes = points.map((_, i) => {
    const [from, to] = [points[Math.max(0, i - 1)], points[Math.min(points.length - 1, i + 1)]];
    return (to[1] - from[1]) / (to[0] - from[0]);
  });
  return (at) => {
    if (at <= points[0][0]) return points[0][1];
    if (at >= points.at(-1)[0]) return points.at(-1)[1];
    const i = points.findIndex(([end]) => end > at) - 1;
    const [[a, from], [b, to]] = [points[i], points[i + 1]];
    const span = b - a;
    const t = (at - a) / span;
    // Hermite. Slopes are kept to three times the chord, so the curve never overshoots its points.
    const chord = (to - from) / span;
    const limit = (slope) => (slope * chord <= 0 ? 0 : Math.sign(chord) * Math.min(Math.abs(slope), 3 * Math.abs(chord)));
    const [m0, m1] = [limit(slopes[i]), limit(slopes[i + 1])];
    return (
      from * (2 * t ** 3 - 3 * t * t + 1) + m0 * span * (t ** 3 - 2 * t * t + t) +
      to * (3 * t * t - 2 * t ** 3) + m1 * span * (t ** 3 - t * t)
    );
  };
}

/** The outline [a, b] pairs with each corner rounded by `radius`. */
export function rounded(points, radius, steps = 3) {
  return points.flatMap((corner, i) => {
    const [before, after] = [points.at(i - 1), points[(i + 1) % points.length]].map((other) => {
      const [da, db] = [other[0] - corner[0], other[1] - corner[1]];
      const length = Math.hypot(da, db);
      const back = Math.min(radius, length * 0.45) / length;
      return [corner[0] + da * back, corner[1] + db * back];
    });
    return Array.from({ length: steps + 1 }, (_, k) => {
      const t = k / steps;
      return [0, 1].map((axis) => (1 - t) ** 2 * before[axis] + 2 * t * (1 - t) * corner[axis] + t * t * after[axis]);
    });
  });
}

/** Flat triangles of an outline without its `hole`: three corners [a, b] each. */
function triangulate(outline, hole) {
  const loops = [outline, hole].map((loop) => loop.map(([a, b]) => new T.Vector2(a, b)));
  if (T.ShapeUtils.isClockWise(loops[0])) loops[0].reverse();
  if (hole.length && !T.ShapeUtils.isClockWise(loops[1])) loops[1].reverse();
  const points = loops.flat().map(({ x, y }) => [x, y]);
  return T.ShapeUtils.triangulateShape(loops[0], hole.length ? [loops[1]] : [])
    .map((corners) => corners.map((i) => points[i]));
}

/** Twice the area of a triangle of places [a, b]. */
const spread = (p, q, r) => Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]));

/** How far a draped shape may cut a curve short, and its longest edge (m). */
const SAG = 0.002;
const LONGEST = 0.7;
/** A triangle thinner than this is left as it is: splitting halves its area, but its edges can stay long for ever. */
const SLIVER = 1e-6;

/**
 * Lays flat triangles on a surface and splits them until they follow it. Corners are { at, n }.
 * An edge is split or not whichever triangle it is looked at from, so no gaps open between them.
 */
function follow(triangles, project) {
  const known = new Map();
  const cornerAt = (place) => {
    const key = place.map((value) => value.toFixed(6)).join();
    if (!known.has(key)) known.set(key, { place, ...project(place) });
    return known.get(key);
  };
  const middleOf = (from, to) => cornerAt([(from.place[0] + to.place[0]) / 2, (from.place[1] + to.place[1]) / 2]);
  function mustSplit(from, to) {
    const length = Math.hypot(from.place[0] - to.place[0], from.place[1] - to.place[1]);
    if (length < 0.02) return false;
    const middle = middleOf(from, to);
    const missing = [from, middle, to].filter(({ at }) => !at).length;
    if (missing) return length > (missing === 3 ? 0.3 : 0.05);
    return length > LONGEST || from.at.clone().add(to.at).multiplyScalar(0.5).distanceTo(middle.at) > SAG;
  }
  let open = triangles.map((corners) => corners.map(cornerAt));
  const done = [];
  while (open.length) {
    const finer = [];
    for (const corners of open) {
      const isSliver = spread(...corners.map(({ place }) => place)) < SLIVER;
      const middles = corners.map((from, i) => (!isSliver && mustSplit(from, corners[(i + 1) % 3]) ? middleOf(from, corners[(i + 1) % 3]) : null));
      const count = middles.filter(Boolean).length;
      if (count === 0) {
        if (corners.every(({ at }) => at)) done.push(corners);
        continue;
      }
      // Turned so that the first edge is split, and with two of them the last is the one that is not.
      const turn = middles.findIndex((middle, i) => middle && (count !== 2 || !middles.at(i - 1)));
      const [a, b, c] = [0, 1, 2].map((k) => corners[(turn + k) % 3]);
      const [ab, bc, ca] = [0, 1, 2].map((k) => middles[(turn + k) % 3]);
      if (count === 1) finer.push([a, ab, c], [ab, b, c]);
      else if (count === 2) finer.push([a, ab, bc], [ab, b, bc], [a, bc, c]);
      else finer.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    open = finer;
  }
  return done;
}

/**
 * A curved body panel set: a box with rounded edges, bent into shape. It is symmetric, open below,
 * and described by
 *   nose, tail   (across, up) => z of the front and the rear end; across and up run from 0 to 1
 *   top, bottom  z => height
 *   half         (y, z) => half width
 *   crown        how much higher the middle of the top is than its edges
 *   radius       of the edges between the faces
 *   arches       [{ z, y, r }] round openings for the wheels in the lower edge
 *   stations     more places along z where the shape needs vertices
 */
function shellSurface({ nose, tail, top, bottom, half, crown = 0, radius = 0.06, arches = [], stations = [], rows = 6 }) {
  const width = half((top(0) + bottom(0)) / 2, 0);
  const height = top(0) - bottom(0);
  const [rear, front] = [tail(1, 0), nose(1, 0)];
  const length = front - rear;
  // The edge radius as a share of the box.
  const [ru, rv, rw] = [radius / width, radius / height, radius / length];

  function place([u, v, w], floor) {
    const z = lerp(tail(Math.abs(u), v), nose(Math.abs(u), v), w);
    const y = lerp(floor(z), top(z), v) + crown * (1 - u * u) * v * v;
    return new T.Vector3(u * half(y, z), y, z);
  }
  function edge(z) {
    let y = bottom(z);
    for (const arch of arches) {
      const away = Math.abs(z - arch.z);
      if (away <= arch.r) y = Math.max(y, arch.y + Math.sqrt(arch.r ** 2 - away ** 2));
    }
    return y;
  }
  /** The bent box's normal where the straight box has the normal `facing`. */
  function normalAt([u, v, w], at, facing) {
    // The arches only cut the side off: seen from the panel's own curves they are not there.
    const [low, high] = [bottom(at.z), top(at.z) + crown * (1 - u * u) * v * v];
    const flat = [u, clamp((at.y - low) / (high - low), 0, 1), w];
    const along = [0, 1, 2].map((axis) => {
      const [a, b] = [-1, 1].map((side) => place(flat.map((value, i) => (i === axis ? value + side * 1e-3 : value)), bottom));
      return b.sub(a).multiplyScalar(500);
    });
    const [du, dv, dw] = along;
    const scale = [width, height, length];
    return new T.Vector3()
      .addScaledVector(dv.clone().cross(dw), facing[0] * scale[0])
      .addScaledVector(dw.clone().cross(du), facing[1] * scale[1])
      .addScaledVector(du.clone().cross(dv), facing[2] * scale[2])
      .normalize();
  }

  // The straight box, as a grid: `around` runs up the side, round the shoulder and in to the middle;
  // `lengthwise` runs over the tail's edge, along the body and over the nose's edge.
  const quarter = [1 / 6, 0.5, 5 / 6].map((share) => share * Math.PI / 2);
  const around = [
    ...Array.from({ length: rows + 1 }, (_, i) => ({ u: 1 - ru, v: (i / rows) * (1 - rv), out: 1, up: 0 })),
    ...quarter.map((angle) => ({ u: 1 - ru, v: 1 - rv, out: Math.cos(angle), up: Math.sin(angle) })),
    ...[1, 0.75, 0.5, 0.25, 0].map((share) => ({ u: share * (1 - ru), v: 1 - rv, out: 0, up: 1 })),
  ];
  const openings = arches.flatMap(({ z, r }) => [
    z - r - 0.002, z + r + 0.002,
    ...Array.from({ length: 13 }, (_, i) => z + r * Math.cos((i * Math.PI) / 12) * 0.9999),
  ]);
  const middles = [rear + radius, front - radius, ...stations, ...openings]
    .filter((z) => z >= rear + radius - 1e-6 && z <= front - radius + 1e-6)
    .sort((a, b) => a - b)
    .map((z) => ({ w: (z - rear) / length, end: 0, across: 1 }));
  // The end rows meet the rims of the flat ends below.
  const corner = [...quarter, Math.PI / 2];
  const lengthwise = [
    ...corner.toReversed().map((angle) => ({ w: rw, end: -Math.sin(angle), across: Math.cos(angle) })),
    ...middles,
    ...corner.map((angle) => ({ w: 1 - rw, end: Math.sin(angle), across: Math.cos(angle) })),
  ];

  const position = [];
  const normal = [];
  function vertex(q, facing) {
    const at = place(q, edge);
    const n = normalAt(q, at, facing);
    return { at, n };
  }
  function triangle(...corners) {
    const [a, b, c] = facingOut(corners);
    // Both halves of the body.
    for (const side of [1, -1]) {
      for (const { at, n } of side > 0 ? [a, b, c] : [a, c, b]) {
        position.push(at.x * side, at.y, at.z);
        normal.push(n.x * side, n.y, n.z);
      }
    }
  }
  function grid(lines) {
    for (let i = 1; i < lines.length; i++) {
      for (let j = 1; j < lines[i].length; j++) {
        const [a, b, c, d] = [lines[i - 1][j - 1], lines[i - 1][j], lines[i][j], lines[i][j - 1]];
        if (a.at.distanceTo(b.at) > 1e-5 && a.at.distanceTo(c.at) > 1e-5 && b.at.distanceTo(c.at) > 1e-5) triangle(a, b, c);
        if (a.at.distanceTo(c.at) > 1e-5 && a.at.distanceTo(d.at) > 1e-5 && c.at.distanceTo(d.at) > 1e-5) triangle(a, c, d);
      }
    }
  }
  grid(lengthwise.map(({ w, end, across }) => around.map(({ u, v, out, up }) => vertex(
    [u + ru * out * across, v + rv * up * across, w + rw * end],
    [out * across, up * across, end],
  ))));
  // The flat ends, inside their rounded rims.
  const columns = [1, 0.75, 0.5, 0.25, 0];
  for (const end of [-1, 1]) {
    const lines = columns.map((share) => Array.from({ length: rows + 1 }, (_, i) => vertex(
      [share * (1 - ru), (i / rows) * (1 - rv), end < 0 ? 0 : 1],
      [0, 0, end],
    )));
    grid(end < 0 ? lines.toReversed() : lines);
  }
  // Where the panel ends below, from the tail to the nose.
  const rim = middles.map(({ w }) => place([1, 0, w], edge));

  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
  return { geometry, rim };
}

/** How each side of a vehicle is looked at: the axes of the drawing, and the direction toward the eye. */
const VIEWS = {
  side: { a: 'z', b: 'y', depth: 'x', toward: 1 },
  front: { a: 'x', b: 'y', depth: 'z', toward: 1 },
  rear: { a: 'x', b: 'y', depth: 'z', toward: -1 },
  top: { a: 'x', b: 'z', depth: 'y', toward: 1 },
};
/** Strokes of the capitals in use, through points on a grid 4 wide and 6 high. */
const LETTERS = {
  A: '0004264440 0242', C: '4536160501103041', D: '00062644422000', E: '46060040 0333', F: '460600 0333', G: '45361605011030414323',
  H: '0006 4046 0343', I: '2026', K: '0006 460340', L: '060040', M: '0006234640', N: '00064046',
  O: '100105163645413010', P: '00063645343303', R: '00063645343303 2340', S: '453616050413334241301001', T: '0646 2026', V: '062046', W: '0610233046', X: '0046 0640',
};
const BIN = 0.12;
/** How far the wheel wells reach inward. */
const WELL = 0.42;

const inside = (outline, [a, b]) => outline.reduce((is, [a1, b1], i) => {
  const [a0, b0] = outline.at(i - 1);
  return b0 > b !== b1 > b && a < ((a0 - a1) * (b - b1)) / (b0 - b1) + a1 ? !is : is;
}, false);

/** Finds the point of a geometry that is nearest the eye behind a point [a, b] of the drawing `view`. */
function projector(geometry, view) {
  const { a, b, depth, toward } = VIEWS[view];
  const { position, normal } = geometry.attributes;
  const get = { x: 'getX', y: 'getY', z: 'getZ' };
  const bins = new Map();
  const key = (i, j) => i * 4096 + j;
  for (let i = 0; i < position.count; i += 3) {
    const corners = [i, i + 1, i + 2].map((k) => [position[get[a]](k), position[get[b]](k)]);
    const facing = [i, i + 1, i + 2].some((k) => normal[get[depth]](k) * toward > 0);
    if (!facing) continue;
    const range = [0, 1].map((axis) => [Math.min, Math.max].map((of) => Math.floor(of(...corners.map((c) => c[axis])) / BIN)));
    for (let p = range[0][0]; p <= range[0][1]; p++) {
      for (let q = range[1][0]; q <= range[1][1]; q++) {
        if (!bins.has(key(p, q))) bins.set(key(p, q), []);
        bins.get(key(p, q)).push({ i, corners });
      }
    }
  }
  return ([pa, pb]) => {
    let best = null;
    for (const { i, corners: [p, q, r] } of bins.get(key(Math.floor(pa / BIN), Math.floor(pb / BIN))) ?? []) {
      const area = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
      if (Math.abs(area) < 1e-10) continue;
      const s = ((pa - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (pb - p[1])) / area;
      const t = ((q[0] - p[0]) * (pb - p[1]) - (pa - p[0]) * (q[1] - p[1])) / area;
      if (s < -1e-4 || t < -1e-4 || s + t > 1.0001) continue;
      const mix = (attribute) => ['x', 'y', 'z'].map((axis) => [1 - s - t, s, t].reduce((sum, share, k) => sum + share * attribute[get[axis]](i + k), 0));
      const at = new T.Vector3(...mix(position));
      if (!best || at[depth] * toward > best.at[depth] * toward) best = { at, n: new T.Vector3(...mix(normal)).normalize() };
    }
    return best;
  };
}

export function coachBuilder() {
  const parts = [];
  const surfaces = [];
  let currentOption = 0;

  /**
   * What `build` adds belongs to one of the kind's optional parts: a vehicle shows those of the one
   * option it has (trafficLooks.js). They are told by the third number of `axle`: 0 for the body,
   * 1 for the wheels and 1 + the option's number.
   */
  function option(number, build) {
    currentOption = number;
    build();
    currentOption = 0;
  }

  /** Adds a geometry with one role; `axle` = [y, z] of the hub makes it roll. */
  function add(source, role, { axle, smooth = false } = {}) {
    let g = source.index ? source.toNonIndexed() : source;
    g.deleteAttribute('uv');
    g = withoutEmptyFaces(g);
    if (smooth) g = toCreasedNormals(g, CREASE);
    const { count } = g.attributes.position;
    const mark = axle ? [...axle, 1] : [0, 0, currentOption && 1 + currentOption];
    g.setAttribute('role', new T.Float32BufferAttribute(new Float32Array(count).fill(role), 1));
    g.setAttribute('axle', new T.Float32BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => mark[i % 3]), 3));
    parts.push(g);
    return g;
  }

  /** A shell in one role with the dark returns of its lower edge and wheel arches. */
  function shell(role, shape) {
    const { geometry, rim } = shellSurface(shape);
    add(geometry, role);
    if (shape.arches) {
      strip(role, rim.map((p) => [p, p.clone().setX(p.x - 0.045)]));
      strip(ROLE.TRIM, rim.map((p) => [p.clone().setX(p.x - 0.045), p.clone().setX(p.x - WELL)]));
      for (const { z, y, r } of shape.arches) box(ROLE.TRIM, [2 * (rim[0].x - WELL + 0.03), r + 0.12, 2 * r], [0, y + r / 2 - 0.06, z]);
    }
    return surfaceOf(geometry);
  }

  /** Takes in a finished geometry with roles, such as a loaded model. Its painted panels can be draped over. */
  function adopt(geometry) {
    const { role } = geometry.attributes;
    const panels = withoutFaces(geometry.clone(), (i) => role.getX(i * 3) !== ROLE.PAINT);
    parts.push(panels, withoutFaces(geometry, (i) => role.getX(i * 3) === ROLE.PAINT));
    return surfaceOf(panels);
  }

  /** Dark wells behind the wheel arches of an adopted body, which is hollow. */
  function wells(axles, { halfX, radius }) {
    for (const z of axles) box(ROLE.TRIM, [2 * (halfX - WELL + 0.1), radius * 1.5, radius * 2.7], [0, radius * 1.35, z]);
  }

  /** What shapes can be draped over. */
  function surfaceOf(geometry) {
    const projectors = {};
    const surface = {
      cut: new Set(),
      geometry,
      project: (view) => (projectors[view] ??= projector(geometry, view)),
    };
    surfaces.push(surface);
    return surface;
  }

  /** Takes the triangles of a shell that lie under an outline away, so nothing shines through what covers them. */
  function cutOut({ cut, geometry }, view, outline, both) {
    const { a, b, depth, toward } = VIEWS[view];
    const { array } = geometry.attributes.position;
    const { array: normals } = geometry.attributes.normal;
    const [ia, ib, id] = [a, b, depth].map((axis) => 'xyz'.indexOf(axis));
    for (let i = 0; i < array.length; i += 9) {
      const sides = both || view === 'side' ? [1, -1] : [1];
      for (const side of sides) {
        const sign = (axis) => (axis === 0 ? side : 1);
        const under = [0, 3, 6].every((k) => normals[i + k + id] * sign(id) * toward > 0
          && inside(outline, [array[i + k + ia] * sign(ia), array[i + k + ib] * sign(ib)]));
        if (under) cut.add(i / 9);
      }
    }
  }

  /** Faces down between pairs of points, on both sides of the vehicle. */
  function strip(role, pairs) {
    const position = [];
    for (let i = 1; i < pairs.length; i++) {
      const [[a, b], [d, c]] = [pairs[i - 1], pairs[i]];
      for (const side of [1, -1]) {
        for (const p of side > 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) position.push(p.x * side, p.y, p.z);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
    g.computeVertexNormals();
    add(g, role);
  }

  /**
   * Lays a flat shape over a shell. `outline` is drawn as seen from the `view`: [z, y] from the side,
   * [x, y] from the front or the rear, [x, z] from above. It appears on both sides of the vehicle
   * unless it is drawn across the middle (`both` = false). With `cut` it replaces what it covers.
   */
  function drape(role, surface, view, outline, { lift = 0.004, both = true, cut = false, hole = [] } = {}) {
    if (cut) cutOut(surface, view, outline, both);
    const position = [];
    const normal = [];
    for (const corners of follow(triangulate(outline, hole), surface.project(view))) {
      const points = facingOut(corners.map(({ at, n }) => ({ at: at.clone().addScaledVector(n, lift), n })));
      // Hairs along the outline can stand on edge. Nothing shows through where they are left out.
      if (agreement(points) < 0.35) continue;
      for (const side of both ? [1, -1] : [1]) {
        for (const { at, n } of side > 0 ? points : points.toReversed()) {
          position.push(at.x * side, at.y, at.z);
          normal.push(n.x * side, n.y, n.z);
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
    if (position.length) add(g, role);
  }

  /**
   * A line of constant width laid over a shell through the points of `path`. It stands off by more than
   * simplifying (vehicleDetail.js) may move the panel, or the paint would show through in places.
   */
  function line(role, surface, view, path, width = 0.009, options) {
    for (let i = 1; i < path.length; i++) {
      const [[a0, b0], [a1, b1]] = [path[i - 1], path[i]];
      const length = Math.hypot(a1 - a0, b1 - b0);
      const [da, db] = [((b1 - b0) / length) * width / 2, ((a0 - a1) / length) * width / 2];
      drape(role, surface, view, [[a0 + da, b0 + db], [a1 + da, b1 + db], [a1 - da, b1 - db], [a0 - da, b0 - db]], { lift: 0.005, ...options });
    }
  }

  /** A flat painted shape of four corners [x, y, z] on a wall that faces to one `side`. */
  function quad(role, [a, b, c, d], side) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute((side > 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d]).flat(), 3));
    g.computeVertexNormals();
    add(g, role);
  }

  /**
   * A word in plain painted capitals, `height` metres tall and centred on `at` [x, y, z], on a wall that
   * faces to one `side` (1 or -1) or, without `side`, to the `front` (1) or the rear (-1). With `onto` it
   * follows that surface.
   */
  function lettering(role, word, { height, at, side = 0, front = 1, onto = null }) {
    const unit = height / 6;
    const width = (word.length * 6 - 2) * unit;
    const position = [];
    // Across the word as its reader sees it.
    const across = side ? [0, 0, -side] : [front, 0, 0];
    const out = side ? [side, 0, 0] : [0, 0, front];
    const place = (a, b) => {
      const [x, y, z] = at.map((value, axis) => value + across[axis] * a + (axis === 1 ? b : 0));
      const found = onto?.project('side')([z, y]);
      return found ? [side * (found.at.x + 0.006), y, z] : [x, y, z];
    };
    [...word].forEach((letter, i) => {
      for (const stroke of (LETTERS[letter] ?? '').split(' ').filter(Boolean)) {
        for (let k = 1; k < stroke.length / 2; k++) {
          const [a0, b0, a1, b1] = [...stroke.slice(2 * k - 2, 2 * k + 2)].map(Number);
          const length = Math.hypot(a1 - a0, b1 - b0);
          const [da, db] = [(a1 - a0) / length / 2, (b1 - b0) / length / 2];
          const corners = [[a0 - da + db, b0 - db - da], [a1 + da + db, b1 + db - da], [a1 + da - db, b1 + db + da], [a0 - da - db, b0 - db + da]]
            .map(([a, b]) => place((a + i * 6) * unit - width / 2, (b - 3) * unit));
          for (const corner of [0, 1, 2, 0, 2, 3]) position.push(...corners[corner]);
        }
      }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(position.map((_, i) => out[i % 3]), 3));
    add(g, role);
  }

  function box(role, [w, h, d], [x, y, z], options) {
    add(new T.BoxGeometry(w, h, d).translate(x, y, z), role, options);
  }
  /** The same box on both sides of the vehicle. */
  function pair(role, size, [x, y, z], options) {
    for (const side of [-1, 1]) box(role, size, [side * x, y, z], options);
  }

  /** A block with rounded edges: bumpers, mirrors, light bars. */
  function pad(role, [w, h, d], [x, y, z], radius, { both = false } = {}) {
    const outline = rounded([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], radius * 2, 3);
    for (const side of both ? [1, -1] : [1]) {
      const g = new T.ExtrudeGeometry(new T.Shape(outline.map(([a, b]) => new T.Vector2(a, b))), {
        depth: d - 2 * radius, bevelEnabled: true, bevelSize: radius, bevelThickness: radius, bevelOffset: -radius, bevelSegments: 2, curveSegments: 1,
      });
      add(g.translate(side * x, y, z - d / 2 + radius), role, { smooth: true });
    }
  }

  /** Round bar along an axis, on both sides of the vehicle unless x is 0. */
  function rod(role, radius, length, axis, [x, y, z], segments = 8) {
    for (const side of x ? [-1, 1] : [1]) {
      const g = new T.CylinderGeometry(radius, radius, length, segments);
      if (axis === 'x') g.rotateZ(Math.PI / 2);
      if (axis === 'z') g.rotateX(Math.PI / 2);
      add(g.translate(side * x, y, z), role, { smooth: true });
    }
  }

  /**
   * One axle's wheels: `radius` of the tyre and `rim` of the wheel in it, `x` the middle of the tread.
   * `spokes` counts the spokes; 0 makes a steel wheel with hand holes.
   */
  function wheels({ radius, rim, z, x, width, spokes = 5 }) {
    const axle = [radius, z];
    for (const side of [-1, 1]) {
      const put = (g, role, smooth = true) => {
        if (side < 0) g.rotateY(Math.PI);
        add(g.translate(side * x, radius, z), role, { axle, smooth });
      };
      /** A ring round the axle from a profile of [radius, outward] points. */
      const ring = (profile, segments = 26) => new T.LatheGeometry(profile.map(([r, out]) => new T.Vector2(r, out)), segments).rotateZ(-Math.PI / 2);
      const w = width / 2;
      const shoulder = Math.min(0.03, radius * 0.08);
      put(ring([[rim, -w], [radius - shoulder, -w], [radius, -w + shoulder], [radius, w - shoulder], [radius - shoulder * 0.4, w - shoulder * 0.3], [radius - shoulder * 1.6, w], [rim, w - 0.012]]), ROLE.RUBBER);
      const face = w - 0.02;
      put(ring([[rim, w - 0.012], [rim - 0.012, w - 0.004], [rim - 0.022, w - 0.02], [rim - 0.03, -w * 0.3]]), ROLE.ALLOY);
      if (spokes) {
        put(ring([[rim - 0.02, -w * 0.2], [0, -w * 0.2]], 20), ROLE.TRIM);
        for (let i = 0; i < spokes; i++) {
          const spoke = new T.Shape([[0.02, -0.036], [rim * 0.55, -0.03], [rim - 0.02, -0.05], [rim - 0.02, 0.05], [rim * 0.55, 0.03], [0.02, 0.036]].map(([a, b]) => new T.Vector2(a, b * (rim / 0.24) * Math.min(1.25, 6 / spokes))));
          const g = new T.ExtrudeGeometry(spoke, { depth: 0.03, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelOffset: -0.006, bevelSegments: 1 });
          g.rotateZ((i * 2 * Math.PI) / spokes).translate(0, 0, face - 0.04).rotateY(Math.PI / 2);
          put(g, ROLE.ALLOY);
        }
        put(ring([[0.062, face - 0.03], [0.058, face], [0, face + 0.006]], 14), ROLE.ALLOY);
      } else {
        put(ring([[rim - 0.022, face - 0.03], [rim * 0.8, face - 0.075], [rim * 0.45, face - 0.02], [rim * 0.36, face - 0.02], [rim * 0.32, face + 0.02], [0, face + 0.03]], 20), ROLE.ALLOY);
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4;
          const hole = new T.CircleGeometry(rim * 0.1, 8).translate(rim * 0.67 * Math.cos(a), rim * 0.67 * Math.sin(a), face - 0.043).rotateY(Math.PI / 2);
          put(hole, ROLE.TRIM, false);
        }
      }
    }
  }

  function merge() {
    for (const { cut, geometry } of surfaces) withoutFaces(geometry, (i) => cut.has(i));
    return mergeGeometries(parts);
  }
  return { add, option, shell, adopt, wells, drape, line, quad, lettering, box, pair, pad, rod, wheels, merge };
}

// Bodywork that many vehicles share.

/** For `drape`: the shape takes the place of the panel beneath it. */
export const CUT = { cut: true };

/** Window glass in a black surround. */
export function pane(car, cabin, view, outline, options = {}) {
  const EDGE = 0.03;
  const [a, b] = [0, 1].map((axis) => outline.reduce((sum, point) => sum + point[axis], 0) / outline.length);
  const grown = (by) => rounded(outline.map(([p, q]) => {
    const away = Math.hypot(p - a, q - b);
    return [p + ((p - a) / away) * by, q + ((q - b) / away) * by];
  }), 0.05);
  car.drape(ROLE.TRIM, cabin, view, grown(EDGE), { hole: rounded(outline, 0.05), cut: true, lift: 0.009, ...options });
  // The glass reaches under its surround, so that no seam opens between them.
  car.drape(ROLE.GLASS, cabin, view, grown(EDGE / 3), { lift: 0.005, ...options });
}

/** The body below the windows. `waist` [y, metres] curves its sides, `taper` narrows its nose. */
export function lowerBody(car, { halfX, halfZ, wheelRadius }, { axles, waist, taper = 0.06, flare = 0.02, ...shape }) {
  const arches = axles.map((z) => ({ z, y: wheelRadius, r: wheelRadius + shape.gap }));
  const side = curve(waist);
  return car.shell(ROLE.PAINT, {
    half: (y, z) => {
      const round = Math.max(...arches.map((arch) => 1 - ease(arch.r, arch.r + 0.2, Math.hypot(z - arch.z, y - arch.y))));
      return halfX - flare + side(y) + flare * round - taper * ease(halfZ - 0.9, halfZ, z) ** 2 - 0.4 * taper * ease(halfZ - 0.7, halfZ, -z) ** 2;
    },
    arches,
    ...shape,
  });
}

/**
 * The windows and the roof. `screen` and `back` are [z at the belt, z at the roof] of the windscreen
 * and the rear window, `width` the half width at the belt and at the roof.
 */
export function cabin(car, { belt, roof, screen, back, width, bow = 0.17, crown = 0.03, radius = 0.075, stations = [] }) {
  const height = (z) => (typeof roof === 'function' ? roof(z) : roof);
  const highest = height((screen[1] + back[1]) / 2);
  return car.shell(ROLE.PAINT, {
    nose: (u, v) => lerp(screen[0], screen[1], v) - bow * u ** 2,
    tail: (u, v) => lerp(back[0], back[1], v) + 0.05 * u ** 4,
    top: height,
    bottom: () => belt - 0.08,
    half: (y) => lerp(width[0], width[1], Math.min(1, Math.max(0, (y - belt) / (highest - belt))) ** 1.25),
    crown,
    radius,
    stations,
  });
}

/** Headlamps that sweep round the corners of the nose, clear in a dark housing. */
export function sweptLamps(car, body, { from, to, low, high, rise }) {
  const at = (share) => lerp(from, to, share);
  car.drape(ROLE.TRIM, body, 'front', rounded([[at(0), low], [at(1), low + rise], [at(1), high + rise], [at(0.06), high]], 0.02), CUT);
  car.drape(ROLE.WHITE, body, 'front', rounded([[at(0.1), low + 0.02 + rise * 0.1], [at(0.62), low + 0.02 + rise * 0.62], [at(0.62), high - 0.018 + rise * 0.62], [at(0.14), high - 0.018 + rise * 0.1]], 0.015), { lift: 0.007 });
  car.drape(ROLE.AMBER, body, 'front', rounded([[at(0.72), low + 0.025 + rise * 0.72], [at(0.9), low + 0.025 + rise * 0.9], [at(0.9), high - 0.025 + rise * 0.9], [at(0.72), high - 0.025 + rise * 0.72]], 0.01), { lift: 0.007 });
}

export function doorMirrors(car, x, y, z, [w, h] = [0.18, 0.13], role = ROLE.TRIM) {
  car.pad(role, [w, h, 0.12], [x, y, z], 0.03, { both: true });
  car.pair(ROLE.MIRROR, [w - 0.04, h - 0.04, 0.006], [x, y, z - 0.061]);
}

/** Number plates in dark frames at the [y, z, x] of the nose and of the tail. */
export function plates(car, front, rear) {
  for (const [y, z, x = 0] of [front, rear]) {
    car.box(ROLE.PLATE, [0.305, 0.152, 0.012], [x, y, z]);
    car.box(ROLE.TRIM, [0.335, 0.182, 0.012], [x, y, z - Math.sign(z) * 0.005]);
  }
}

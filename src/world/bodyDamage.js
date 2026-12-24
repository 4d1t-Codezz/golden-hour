import * as THREE from 'three';

/**
 * Bends, scratches and tears the bodywork of the player's car where it was struck.
 *
 * A dent is one continuous movement of space, applied to every mesh of the body alike: paint, gaps,
 * trim, lamps and glass stay joined whatever the model calls its parts. It pushes everything near
 * the obstacle inward, squeezes the metal behind that into folds and leaves the cabin and the far
 * end of the car alone. Dents add up, because each starts from the shape the last one left.
 *
 * The pristine geometry is never written to. The first hit gives a mesh a copy to work on and a
 * repair hands the original back, so an undamaged car costs nothing and a repair is instant.
 *
 * Car space as in car.js: +x the car's left, +y up, +z the nose, metres.
 *
 * Per-vertex aWound, which the shaders of car.js draw:
 *   x  paint scraped off (0..1)
 *   y  metal crushed, glass cracked, lamps broken (0..1)
 *   z  panel torn away, showing what is behind it, from 0.5; 2 more on a piece that came off, which is
 *      there where the car's panel is not
 */

/** The closing speed (m/s) from which a contact bends metal; slower ones only scratch. */
export const DENT_SPEED = 2.5;

// How deep each side of the car can be pushed in altogether, metres. The nose and the tail stop
// short of the wheels, the doors short of the seats.
const MAX_CRUSH = { front: 0.5, rear: 0.42, side: 0.2 };
// Speed at which a hit has used about two thirds of that.
const CRUSH_SPEED = 17;

// How wide an obstacle bites (metres either side of the contact) and how high it reaches.
const OBSTACLES = {
  tree: { bite: 0.4, top: 2 },
  lamp: { bite: 0.35, top: 2 },
  car: { bite: 0.95, top: 1.1 },
  traffic: { bite: 0.95, top: 1.1 },
  guardrail: { bite: 1.1, top: 0.95 },
};
const FLAT_OBSTACLE = { bite: 1.5, top: 1.5 };

// Panels are modelled with triangles far longer than a fold; the struck ones are cut to this length.
const FOLD_EDGE = 0.055;
const MAX_NEW_VERTICES = 24000;
const WHEEL_BRACE = 0.42;
// How far behind the outermost point an obstacle still rubs the paint, metres: the ends are rounder
// than the flanks.
const SCRAPE_REACH = { front: 0.2, rear: 0.2, side: 0.12 };
// Metres over which a tear goes from whole to gone; wider than most triangles, so it cuts across them.
const TEAR_BLEND = 0.16;

const clamp01 = (value) => Math.min(1, Math.max(0, value));
function smoothstep(low, high, value) {
  const t = clamp01((value - low) / (high - low));
  return t * t * (3 - 2 * t);
}
/** A zigzag between -1 and 1: sheet metal folds along creases, it does not wave. */
const zigzag = (value) => 1 - 4 * Math.abs(value - Math.floor(value) - 0.5);

/** A collision.step() impact in car space: where it struck and which way it pushed. */
export function strikeFrom(impact) {
  const length = Math.hypot(impact.localNormalX, impact.localNormalZ) || 1;
  // collision.js counts x to the car's right, the model to its left.
  const nx = -impact.localNormalX / length;
  const nz = impact.localNormalZ / length;
  const side = Math.abs(nz) > 0.7 ? (nz < 0 ? 'front' : 'rear') : 'side';
  return { x: -impact.localX, z: impact.localZ, nx, nz, side, speed: impact.speed, slide: impact.slideSpeed ?? 0, kind: impact.kind };
}

/** How far a hit pushes the bodywork in, metres, before counting what earlier hits did there. */
export function crushDepth(speed, side) {
  if (speed < DENT_SPEED) return 0;
  return MAX_CRUSH[side] * (1 - Math.exp(-((speed / CRUSH_SPEED) ** 1.6)));
}

/**
 * The movement of space of one dent. `surface` is how far the bodywork reaches toward the obstacle,
 * `wheelbaseHalf` where the wheels hold the sides out. Returns crush(x, y, z), how strongly a point is
 * crushed, 0..1, and move(x, y, z, out), which writes the displacement to out[0..2].
 */
export function dentField(strike, depth, surface, wheelbaseHalf) {
  const { nx, nz, x: atX, z: atZ, side } = strike;
  const { bite, top } = OBSTACLES[strike.kind] ?? FLAT_OBSTACLE;
  const reach = side === 'side' ? Math.min(bite, 1) : bite;
  // The depth of metal the obstacle squeezes together to make its room.
  const zone = 2 * depth + 0.2;
  const crease = Math.min(0.05, 0.3 * depth);
  const seed = atX * 3.7 + atZ * 1.9 + strike.speed;
  /** How firmly the obstacle has hold of a point, from where that is along it. */
  const gripAt = (y, z, along) => {
    const across = along / reach;
    if (Math.abs(across) > 2.1) return 0;
    const grip = Math.exp(-across * across) * (1 - 0.8 * smoothstep(top - 0.35, top + 0.25, y));
    if (side !== 'side') return grip;
    const toWheel = (Math.abs(z) - wheelbaseHalf) / WHEEL_BRACE;
    return grip * (1 - 0.65 * Math.exp(-toWheel * toWheel));
  };
  const crush = (x, y, z) => {
    const under = surface + x * nx + z * nz;
    if (under > zone) return 0;
    return gripAt(y, z, (z - atZ) * nx - (x - atX) * nz) * Math.min(1, 1 - under / zone);
  };
  const move = (x, y, z, out) => {
    out[0] = out[1] = out[2] = 0;
    const under = surface + x * nx + z * nz;
    if (under > zone) return;
    const along = (z - atZ) * nx - (x - atX) * nz;
    const grip = gripAt(y, z, along);
    if (grip === 0) return;
    const squeeze = Math.min(1, 1 - under / zone);
    // Slope below 1 everywhere, so nothing is ever turned inside out.
    const push = depth * grip * squeeze ** 1.5;
    const fold =
      zigzag(under / 0.17 + 0.35 * Math.sin(along * 3.1 + seed) + 0.2 * Math.sin(y * 7.3 + seed)) +
      0.4 * zigzag(along / 0.23 + under / 0.31 + 0.3 * Math.sin(y * 5.1 - seed));
    const buckle = crease * grip * Math.sqrt(squeeze) * (fold + 0.35);
    // Folds rise out of the panel: up on the bonnet, outward on the wings.
    const outX = side === 'side' ? -nx : x;
    const outY = side === 'side' ? 0.3 : y - 0.4;
    const length = Math.hypot(outX, outY) + 0.15;
    out[0] = nx * push + (outX / length) * buckle;
    out[1] = (outY / length) * buckle;
    out[2] = nz * push;
  };
  return { crush, move };
}

const ATTRIBUTES = ['position', 'normal', 'uv', 'aPart', 'aWound'];

/** The working copy of one mesh: plain arrays with room for the vertices that dents add. */
function openCopy(mesh) {
  const pristine = mesh.geometry;
  const data = { mesh, pristine, count: pristine.attributes.position.count, index: Array.from(pristine.index.array), grown: true };
  for (const name of ATTRIBUTES) {
    if (name === 'aWound') data.aWound = new Float32Array(data.count * 3);
    else data[name] = Float32Array.from(pristine.attributes[name].array);
  }
  return data;
}

const itemSize = { position: 3, normal: 3, uv: 2, aPart: 1, aWound: 3 };

function reserve(copy, extra) {
  for (const name of ATTRIBUTES) {
    const size = itemSize[name];
    const larger = new Float32Array((copy.count + extra) * size);
    larger.set(copy[name].subarray(0, copy.count * size));
    copy[name] = larger;
  }
}

/** Hands the arrays to the GPU, in new buffers only when their size changed. */
function publish(copy) {
  const { mesh } = copy;
  if (copy.grown) {
    const geometry = new THREE.BufferGeometry();
    for (const name of ATTRIBUTES) {
      geometry.setAttribute(name, new THREE.BufferAttribute(copy[name].subarray(0, copy.count * itemSize[name]), itemSize[name]));
    }
    geometry.setIndex(copy.index);
    if (mesh.geometry !== copy.pristine) mesh.geometry.dispose();
    mesh.geometry = geometry;
    copy.grown = false;
    return;
  }
  for (const name of ['position', 'normal', 'aWound']) mesh.geometry.attributes[name].needsUpdate = true;
}

/**
 * Cuts every edge longer than FOLD_EDGE that `struck` marks. The choice depends on the edge alone,
 * so triangles on both sides of it are cut alike and no crack opens between them.
 */
function refine(copy, struck) {
  const { position } = copy;
  const middles = new Map();
  const next = [];
  const added = [];
  const limit = FOLD_EDGE * FOLD_EDGE;
  const middle = (a, b) => {
    if (!(struck[a] || struck[b])) return -1;
    const dx = position[a * 3] - position[b * 3];
    const dy = position[a * 3 + 1] - position[b * 3 + 1];
    const dz = position[a * 3 + 2] - position[b * 3 + 2];
    if (dx * dx + dy * dy + dz * dz < limit) return -1;
    const key = a < b ? a * 4194304 + b : b * 4194304 + a;
    let vertex = middles.get(key);
    if (vertex === undefined) {
      vertex = copy.count + added.length / 2;
      middles.set(key, vertex);
      added.push(a, b);
    }
    return vertex;
  };
  const { index } = copy;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i];
    const b = index[i + 1];
    const c = index[i + 2];
    const ab = middle(a, b);
    const bc = middle(b, c);
    const ca = middle(c, a);
    const cuts = (ab >= 0) + (bc >= 0) + (ca >= 0);
    if (cuts === 0) next.push(a, b, c);
    else if (cuts === 3) next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    else if (cuts === 1) {
      if (ab >= 0) next.push(a, ab, c, ab, b, c);
      else if (bc >= 0) next.push(b, bc, a, bc, c, a);
      else next.push(c, ca, b, ca, a, b);
    } else if (ab < 0) next.push(c, ca, bc, ca, a, b, ca, b, bc);
    else if (bc < 0) next.push(a, ab, ca, ab, b, c, ab, c, ca);
    else next.push(b, bc, ab, bc, c, a, bc, a, ab);
  }
  if (!added.length) return false;
  const first = copy.count;
  reserve(copy, added.length / 2);
  for (let i = 0; i < added.length; i += 2) {
    const [a, b, to] = [added[i], added[i + 1], first + i / 2];
    for (const name of ATTRIBUTES) {
      const size = itemSize[name];
      const values = copy[name];
      for (let c = 0; c < size; c++) values[to * size + c] = (values[a * size + c] + values[b * size + c]) / 2;
    }
    // Between two parts of a merged mesh there are no edges, so either end names the part.
    copy.aPart[to] = copy.aPart[a];
  }
  copy.count += added.length / 2;
  copy.index = next;
  copy.grown = true;
  return true;
}

/** `kindOf(mesh)` tells 'glass' and 'lens' from metal; `isCabin(part)` tells the cabin's parts from the body's. */
export function createBodyDamage({ kindOf, isCabin }) {
  const copies = new Map();
  // Crush used up so far, by which way the hits came from.
  const used = new Map();
  const moved = [0, 0, 0];
  const nearby = [0, 0, 0];

  const copyOf = (mesh) => {
    if (!copies.has(mesh)) copies.set(mesh, openCopy(mesh));
    return copies.get(mesh);
  };
  const positionsOf = (mesh) => copies.get(mesh)?.position ?? mesh.geometry.attributes.position.array;
  const countOf = (mesh) => copies.get(mesh)?.count ?? mesh.geometry.attributes.position.count;

  /** How far the bodywork reaches toward the obstacle around the point it struck. */
  function surfaceToward(meshes, { x: atX, z: atZ, nx, nz }) {
    let surface = -Infinity;
    for (const mesh of meshes) {
      if (kindOf(mesh) !== 'paint') continue;
      const position = positionsOf(mesh);
      const end = countOf(mesh) * 3;
      for (let i = 0; i < end; i += 3) {
        const along = (position[i + 2] - atZ) * nx - (position[i] - atX) * nz;
        if (along > 0.6 || along < -0.6 || position[i + 1] > 0.9) continue;
        surface = Math.max(surface, -position[i] * nx - position[i + 2] * nz);
      }
    }
    return surface;
  }

  function bend(copy, { crush, move }) {
    const { mesh } = copy;
    const kind = kindOf(mesh);
    const probe = 0.004;
    for (let pass = 0; pass < 3 && copy.count < copy.pristine.attributes.position.count + MAX_NEW_VERTICES; pass++) {
      const struck = new Uint8Array(copy.count);
      let any = false;
      for (let i = 0; i < copy.count; i++) {
        if (isCabin(copy.aPart[i]) && kind === 'trim') continue;
        const { position } = copy;
        if (crush(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]) > 0.06) any = struck[i] = 1;
      }
      if (!any || !refine(copy, struck)) break;
    }
    const { position, normal, aWound, aPart } = copy;
    let touched = false;
    for (let i = 0; i < copy.count; i++) {
      const p = i * 3;
      const x = position[p];
      const y = position[p + 1];
      const z = position[p + 2];
      const crushed = crush(x, y, z);
      if (crushed < 0.002) continue;
      move(x, y, z, moved);
      touched = true;
      const [dx, dy, dz] = moved;
      const share = kind === 'trim' && isCabin(aPart[i]) ? 0.25 : 1;
      position[p] = x + dx * share;
      position[p + 1] = Math.max(0.07, y + dy * share);
      position[p + 2] = z + dz * share;
      aWound[p + 1] = Math.max(aWound[p + 1], crushed);

      // The normal turns with the surface: cofactors of the movement's Jacobian, by differences.
      move(x + probe, y, z, nearby);
      const a = 1 + (nearby[0] - dx) / probe, d = (nearby[1] - dy) / probe, g = (nearby[2] - dz) / probe;
      move(x, y + probe, z, nearby);
      const b = (nearby[0] - dx) / probe, e = 1 + (nearby[1] - dy) / probe, h = (nearby[2] - dz) / probe;
      move(x, y, z + probe, nearby);
      const c = (nearby[0] - dx) / probe, f = (nearby[1] - dy) / probe, k = 1 + (nearby[2] - dz) / probe;
      const [nx, ny, nz] = [normal[p], normal[p + 1], normal[p + 2]];
      const tx = (e * k - f * h) * nx + (f * g - d * k) * ny + (d * h - e * g) * nz;
      const ty = (c * h - b * k) * nx + (a * k - c * g) * ny + (b * g - a * h) * nz;
      const tz = (b * f - c * e) * nx + (c * d - a * f) * ny + (a * e - b * d) * nz;
      const length = Math.hypot(tx, ty, tz) || 1;
      normal[p] = tx / length;
      normal[p + 1] = ty / length;
      normal[p + 2] = tz / length;
    }
    return touched;
  }

  /** Bends the meshes for one hit and returns how deep it went, metres. */
  function dent(meshes, strike, wheelbaseHalf) {
    const sector = Math.round((Math.atan2(strike.nx, strike.nz) / Math.PI) * 4);
    const spent = used.get(sector) ?? 0;
    const depth = crushDepth(strike.speed, strike.side) * (1 - spent / MAX_CRUSH[strike.side]);
    if (depth < 0.004) return 0;
    used.set(sector, spent + depth);
    const field = dentField(strike, depth, surfaceToward(meshes, strike), wheelbaseHalf);
    for (const mesh of meshes) {
      const copy = copyOf(mesh);
      if (bend(copy, field)) copy.changed = true;
    }
    return depth;
  }

  /** Scrapes the paint where the car touches: a patch for a bump, a streak for a slide. */
  function scratch(meshes, strike) {
    const { x: atX, z: atZ, nx, nz, speed, slide, kind } = strike;
    const surface = surfaceToward(meshes, strike);
    const streak = Math.min(1.1, 0.25 + 0.03 * slide + 0.03 * speed);
    const amount = Math.min(0.62, 0.45 + 0.03 * speed + 0.008 * slide);
    const deepest = SCRAPE_REACH[strike.side];
    const top = Math.min(1.05, (OBSTACLES[kind] ?? FLAT_OBSTACLE).top);
    for (const mesh of meshes) {
      const look = kindOf(mesh);
      if (look === 'glass' || look === 'lens') continue;
      const position = positionsOf(mesh);
      const count = countOf(mesh);
      let copy = null;
      for (let i = 0; i < count; i++) {
        const p = i * 3;
        const under = surface + position[p] * nx + position[p + 2] * nz;
        if (under > deepest || position[p + 1] > top) continue;
        const along = ((position[p + 2] - atZ) * nx - (position[p] - atX) * nz) / streak;
        const worn = amount * (1 - (under / deepest) ** 2) * Math.exp(-along * along);
        if (worn < 0.05) continue;
        copy ??= copyOf(mesh);
        // Once is never through to the metal everywhere; grinding along a wall is.
        copy.aWound[p] += worn * (1 - copy.aWound[p]);
      }
      if (copy) copy.changed = true;
    }
  }

  /** Cracks the glass within `reach` metres of the contact; within `gone` it falls out. */
  function crack(meshes, { x: atX, z: atZ }, reach, gone) {
    for (const mesh of meshes) {
      if (kindOf(mesh) !== 'glass') continue;
      const copy = copyOf(mesh);
      const { position, aWound } = copy;
      for (let i = 0; i < copy.count; i++) {
        const p = i * 3;
        const distance = Math.hypot(position[p] - atX, 0.6 * (position[p + 1] - 0.6), position[p + 2] - atZ);
        const level = 1.2 - distance / reach;
        if (level <= 0) continue;
        aWound[p + 1] = Math.min(1, Math.max(aWound[p + 1], level));
        if (distance < gone) aWound[p + 2] = 1;
        copy.changed = true;
      }
    }
  }

  /**
   * Takes a part off the car. `depthInside(x, y, z, normalY)` is how many metres a point lies inside
   * the part, negative outside. Returns it as [{ mesh, geometry }] in car space, or null when nothing
   * is left there. A `whole` part vanishes from the car; behind a torn panel the structure shows, a
   * few centimetres further in along `inward`. The shaders cut both along the same line, so the edge
   * does not follow the triangles.
   */
  function tear(meshes, depthInside, { whole = false, inward = [0, 0, 0] } = {}) {
    const pieces = [];
    for (const mesh of meshes) {
      if (kindOf(mesh) === 'glass') continue;
      const position = positionsOf(mesh);
      const count = countOf(mesh);
      const normal = copies.get(mesh)?.normal ?? mesh.geometry.attributes.normal.array;
      const wound = copies.get(mesh)?.aWound;
      const torn = new Float32Array(count);
      let any = false;
      for (let i = 0; i < count; i++) {
        if (wound && wound[i * 3 + 2] > 0.5) continue;
        torn[i] = clamp01(0.5 + depthInside(position[i * 3], position[i * 3 + 1], position[i * 3 + 2], normal[i * 3 + 1]) / TEAR_BLEND);
        any ||= torn[i] > 0.5;
      }
      if (!any) continue;
      const index = copies.get(mesh)?.index ?? mesh.geometry.index.array;
      const taken = [];
      const kept = [];
      for (let i = 0; i < index.length; i += 3) {
        const most = Math.max(torn[index[i]], torn[index[i + 1]], torn[index[i + 2]]);
        (most > 0.5 ? taken : kept).push(index[i], index[i + 1], index[i + 2]);
      }
      const copy = copyOf(mesh);
      pieces.push({ mesh, geometry: extract(copy, taken, whole ? null : torn) });
      if (whole) {
        copy.index = kept;
        copy.grown = true;
      } else {
        for (let i = 0; i < count; i++) {
          if (torn[i] === 0) continue;
          copy.aWound[i * 3 + 2] = Math.max(copy.aWound[i * 3 + 2], torn[i]);
          const share = smoothstep(0.5, 1, torn[i]);
          for (let c = 0; c < 3; c++) copy.position[i * 3 + c] += inward[c] * share;
        }
      }
      copy.changed = true;
    }
    return pieces.length ? pieces : null;
  }

  /** How whole the vertices that `chosen(part, x, z)` accepts still are, 0..1; the lamps of car.js fade alike. */
  function wholeness(meshes, chosen) {
    let sum = 0;
    let count = 0;
    for (const mesh of meshes) {
      if (kindOf(mesh) !== 'trim') continue;
      const copy = copies.get(mesh);
      if (!copy) continue;
      const { position, aPart, aWound } = copy;
      for (let i = 0; i < copy.count; i++) {
        if (!chosen(aPart[i], position[i * 3], position[i * 3 + 2])) continue;
        sum += 1 - smoothstep(0.25, 0.5, aWound[i * 3 + 1]);
        count++;
      }
    }
    return count ? sum / count : 1;
  }

  /** The triangles as a mesh of their own; `torn` tells its shader where the part ends. */
  function extract(copy, triangles, torn) {
    const places = new Map();
    const index = triangles.map((vertex) => {
      if (!places.has(vertex)) places.set(vertex, places.size);
      return places.get(vertex);
    });
    const geometry = new THREE.BufferGeometry().setIndex(index);
    for (const name of ATTRIBUTES) {
      const size = itemSize[name];
      const values = new Float32Array(places.size * size);
      for (const [from, to] of places) for (let c = 0; c < size; c++) values[to * size + c] = copy[name][from * size + c];
      if (name === 'aWound') for (const [from, to] of places) values[to * 3 + 2] = 2 + (torn ? torn[from] : 1);
      geometry.setAttribute(name, new THREE.BufferAttribute(values, size));
    }
    return geometry;
  }

  return {
    dent,
    scratch,
    crack,
    tear,
    wholeness,
    /** Shows everything done since the last call. */
    publish() {
      for (const copy of copies.values()) {
        if (!copy.changed) continue;
        copy.changed = false;
        publish(copy);
      }
    },
    /** Gives every mesh its pristine geometry back. */
    repair() {
      for (const { mesh, pristine } of copies.values()) {
        if (mesh.geometry !== pristine) mesh.geometry.dispose();
        mesh.geometry = pristine;
      }
      copies.clear();
      used.clear();
    },
    get damaged() {
      return copies.size > 0;
    },
  };
}

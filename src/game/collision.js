// Car footprint collisions against track barriers and extra obstacles (buildings, tree trunks).
// The car is an oriented 4.57 x 1.90 m box. World convention: heading h faces (sin h, cos h) and the
// driver's right is (-cos h, sin h); contacts are reported in car space (+z front, +x right).
import * as vehicle from './vehicle.js';

export const CAR_HALF_LENGTH = 4.57 / 2;
export const CAR_HALF_WIDTH = 1.9 / 2;

// Guardrails flex and give back a little; masonry is dead and grabby; bark grabs most of all.
const MATERIALS = {
  guardrail: { restitution: 0.25, friction: 0.3 },
  wall: { restitution: 0.15, friction: 0.45 },
  parapet: { restitution: 0.2, friction: 0.4 },
  // Tyres ride along it.
  kerb: { restitution: 0.05, friction: 0.12 },
  building: { restitution: 0.1, friction: 0.5 },
  tree: { restitution: 0.15, friction: 0.6 },
};
const SOLID_BARRIERS = new Set(['guardrail', 'wall', 'parapet', 'kerb']);

// A barrier belongs to a road deck more than this far above or below the car (a crossing or the
// bridge overhead) and must not catch it.
const BARRIER_HEIGHT_REACH = 3;
// Beyond the rail, its back face only matters while the car is still beside it.
const OUTSIDE_REACH = 3;
// A move longer than this between steps is a reset, so last step's side of the rail is stale.
const TELEPORT_DISTANCE = 10;
const GRID_CELL = 16;
const CONTACT_EPSILON = 1e-9;
// How much shallower (m) a contact along one of the car's own axes must be to beat an obstacle face.
const BOX_FACE_PREFERENCE = 0.25;

/** World-space velocity of the car, whichever state the vehicle model keeps. */
export function carVelocity(car) {
  if (typeof car.vx === 'number' && typeof car.vz === 'number') return [car.vx, car.vz];
  return [Math.sin(car.heading) * car.speed, Math.cos(car.heading) * car.speed];
}

/**
 * Fallback impulse for vehicle models without applyImpulse: reflects the normal velocity with
 * restitution and bleeds tangential speed by Coulomb friction. Returns the closing speed (m/s).
 */
export function reflectVelocity(car, { normalX, normalZ, restitution, friction }) {
  const [vx, vz] = carVelocity(car);
  const normalVelocity = vx * normalX + vz * normalZ;
  if (normalVelocity >= 0) return 0;
  const tangentX = vx - normalVelocity * normalX;
  const tangentZ = vz - normalVelocity * normalZ;
  const tangentSpeed = Math.hypot(tangentX, tangentZ);
  const normalImpulse = -(1 + restitution) * normalVelocity;
  const keep = tangentSpeed > 0 ? Math.max(0, tangentSpeed - friction * normalImpulse) / tangentSpeed : 0;
  const newX = tangentX * keep - restitution * normalVelocity * normalX;
  const newZ = tangentZ * keep - restitution * normalVelocity * normalZ;
  if (typeof car.vx === 'number') {
    car.vx = newX;
    car.vz = newZ;
  }
  if (typeof car.speed === 'number') car.speed = newX * Math.sin(car.heading) + newZ * Math.cos(car.heading);
  return -normalVelocity;
}

const firstNumber = (...values) => values.find((value) => typeof value === 'number' && Number.isFinite(value));

/**
 * Accepts circles { x, z, r } and boxes { x, z, halfX, halfZ, rotY } where rotY follows three.js
 * rotation.y (local +x maps to (cos, -sin), local +z to (sin, cos)), so a building mesh's own
 * position, rotation and half size can be passed straight through. Common synonyms are accepted
 * because the world modules producing colliders are written independently.
 */
function normalizeCollider(source) {
  const kind = source.kind;
  const radius = firstNumber(source.r, source.radius);
  if (radius !== undefined) return { shape: 'circle', x: source.x, z: source.z, r: radius, kind: kind ?? 'tree' };
  const halfX = firstNumber(source.halfX, source.hx, source.halfWidth, source.width / 2, source.sizeX / 2);
  const halfZ = firstNumber(source.halfZ, source.hz, source.halfDepth, source.halfLength, source.depth / 2, source.length / 2, source.sizeZ / 2);
  if (halfX === undefined || halfZ === undefined) throw new Error(`Unrecognised collider: ${JSON.stringify(source)}`);
  const angle = firstNumber(source.rotY, source.angle, source.rotation, source.heading) ?? 0;
  return {
    shape: 'box',
    x: source.x,
    z: source.z,
    halfX,
    halfZ,
    uX: Math.cos(angle),
    uZ: -Math.sin(angle),
    vX: Math.sin(angle),
    vZ: Math.cos(angle),
    kind: kind ?? 'building',
  };
}

function collidersFrom(extra) {
  if (!extra) return [];
  if (Array.isArray(extra)) return extra.map(normalizeCollider);
  return [...(extra.boxes ?? []), ...(extra.circles ?? [])].map(normalizeCollider);
}

const cellKey = (ix, iz) => (ix + 32768) * 65536 + (iz + 32768);

function createGrid() {
  const cells = new Map();
  const colliders = [];
  const stamps = [];
  let stamp = 0;

  function add(collider) {
    const index = colliders.length;
    colliders.push(collider);
    stamps.push(0);
    const reach = collider.shape === 'circle' ? collider.r : Math.hypot(collider.halfX, collider.halfZ);
    const x0 = Math.floor((collider.x - reach) / GRID_CELL);
    const x1 = Math.floor((collider.x + reach) / GRID_CELL);
    const z0 = Math.floor((collider.z - reach) / GRID_CELL);
    const z1 = Math.floor((collider.z + reach) / GRID_CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const key = cellKey(ix, iz);
        let cell = cells.get(key);
        if (!cell) cells.set(key, (cell = []));
        cell.push(index);
      }
    }
  }

  function near(x, z, reach, visit) {
    stamp++;
    const x0 = Math.floor((x - reach) / GRID_CELL);
    const x1 = Math.floor((x + reach) / GRID_CELL);
    const z0 = Math.floor((z - reach) / GRID_CELL);
    const z1 = Math.floor((z + reach) / GRID_CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const cell = cells.get(cellKey(ix, iz));
        if (!cell) continue;
        for (const index of cell) {
          if (stamps[index] === stamp) continue;
          stamps[index] = stamp;
          visit(colliders[index]);
        }
      }
    }
  }

  return { add, near };
}

/** The car's axes and corners; corners carry their car-space sign pair for contact locations. */
function carFrame(car, halfLength, halfWidth) {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const rx = -fz;
  const rz = fx;
  const corners = [];
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    corners.push({
      x: car.x + rx * sx * halfWidth + fx * sz * halfLength,
      z: car.z + rz * sx * halfWidth + fz * sz * halfLength,
      localX: sx * halfWidth,
      localZ: sz * halfLength,
    });
  }
  return { fx, fz, rx, rz, corners };
}

export function createCollision({
  track,
  extraColliders = null,
  applyImpulse = vehicle.applyImpulse ?? reflectVelocity,
  halfLength = CAR_HALF_LENGTH,
  halfWidth = CAR_HALF_WIDTH,
} = {}) {
  const grid = createGrid();
  for (const collider of collidersFrom(extraColliders)) grid.add(collider);
  const reach = Math.hypot(halfLength, halfWidth);

  // Which side of each barrier the car was on last step, so a fast car that crosses a rail within
  // one frame is still pushed back to the side it came from.
  let previous = null;

  function wrapS(s) {
    const length = track.length;
    return length ? ((s % length) + length) % length : s;
  }

  function resolve(car, contact, impacts) {
    const { normalX, normalZ, depth, pointX, pointZ, localX, localZ, kind } = contact;
    const [vx, vz] = carVelocity(car);
    const normalVelocity = vx * normalX + vz * normalZ;
    const slideSpeed = Math.hypot(vx - normalVelocity * normalX, vz - normalVelocity * normalZ);
    // vehicle.applyImpulse takes the contact as a world-space offset from the car centre, which
    // lets an off-centre hit spin the car.
    const contactX = pointX - car.x;
    const contactZ = pointZ - car.z;
    car.x += normalX * depth;
    car.z += normalZ * depth;
    const material = MATERIALS[kind] ?? MATERIALS.wall;
    const returned = applyImpulse(car, {
      normalX,
      normalZ,
      restitution: material.restitution,
      friction: material.friction,
      contactX,
      contactZ,
    });
    const speed = typeof returned === 'number' ? returned : Math.max(0, -normalVelocity);
    // Resting contact (already separating) is pushed out silently: it is not a new impact.
    if (!(speed > 0)) return;
    const sin = Math.sin(car.heading);
    const cos = Math.cos(car.heading);
    impacts.push({
      speed,
      normalX,
      normalZ,
      localX,
      localZ,
      localNormalX: -normalX * cos + normalZ * sin,
      localNormalZ: normalX * sin + normalZ * cos,
      heading: car.heading,
      pointX,
      pointZ,
      slideSpeed,
      kind,
    });
  }

  // ---- Track barriers -----------------------------------------------------------------------
  function barrierContacts(car, impacts) {
    const centre = track.project(car.x, car.z);
    const centreS = centre.s;
    const roadHeight = centre.height ?? track.roadHeightAt?.(centreS) ?? 0;
    if (typeof car.y === 'number' && Math.abs(car.y - roadHeight) > BARRIER_HEIGHT_REACH) {
      previous = null;
      return;
    }
    const centrePoint = track.pointAt(centreS);
    const centreTangent = track.tangentAt(centreS);
    const lateralOf = (x, z, point, tangent) => (x - point.x) * -tangent.z + (z - point.z) * tangent.x;
    const centreLateral = lateralOf(car.x, car.z, centrePoint, centreTangent);
    const trusted = previous && Math.hypot(car.x - previous.x, car.z - previous.z) < TELEPORT_DISTANCE;
    const referenceLateral = trusted ? previous.lateral : centreLateral;
    // Beside an exit there are several carriageways; the car stays on the one it was on.
    const centreBounds = track.boundsAt(centreS, referenceLateral);

    for (const side of [1, -1]) {
      const sideKey = side > 0 ? 'right' : 'left';
      const centreLimit = centreBounds[sideKey];
      if (!Number.isFinite(centreLimit)) continue;
      const inside = side * referenceLateral <= centreLimit;
      if (!inside && side * centreLateral > centreLimit + OUTSIDE_REACH) continue;

      const frame = carFrame(car, halfLength, halfWidth);
      let deepest = null;
      let depthSum = 0;
      let weightedX = 0;
      let weightedZ = 0;
      let weightedLocalX = 0;
      let weightedLocalZ = 0;
      for (const corner of frame.corners) {
        // Corner arc length by stepping along the centre tangent: accurate over a car length.
        const s = wrapS(centreS + (corner.x - centrePoint.x) * centreTangent.x + (corner.z - centrePoint.z) * centreTangent.z);
        const bounds = track.boundsAt(s, referenceLateral);
        const kind = bounds[`${sideKey}Kind`] ?? bounds.kind;
        const limit = bounds[sideKey];
        if (!SOLID_BARRIERS.has(kind) || !Number.isFinite(limit)) continue;
        const point = track.pointAt(s);
        const tangent = track.tangentAt(s);
        const offset = side * lateralOf(corner.x, corner.z, point, tangent);
        const depth = inside ? offset - limit : limit - offset;
        if (depth <= CONTACT_EPSILON) continue;
        // The car's right of travel in world space is (-tz, tx); inside pushes away from the side.
        const push = inside ? -side : side;
        const normalX = push * -tangent.z;
        const normalZ = push * tangent.x;
        if (!deepest || depth > deepest.depth) deepest = { depth, normalX, normalZ, kind };
        depthSum += depth;
        weightedX += corner.x * depth;
        weightedZ += corner.z * depth;
        weightedLocalX += corner.localX * depth;
        weightedLocalZ += corner.localZ * depth;
      }
      if (!deepest) continue;
      resolve(
        car,
        {
          ...deepest,
          // Depth-weighted so a square hit on two corners lands between them.
          pointX: weightedX / depthSum,
          pointZ: weightedZ / depthSum,
          localX: weightedLocalX / depthSum,
          localZ: weightedLocalZ / depthSum,
        },
        impacts,
      );
    }

    previous = { x: car.x, z: car.z, lateral: lateralOf(car.x, car.z, centrePoint, centreTangent) };
  }

  // ---- Obstacles ----------------------------------------------------------------------------
  function circleContact(car, circle) {
    const { fx, fz, rx, rz } = carFrame(car, halfLength, halfWidth);
    const dx = circle.x - car.x;
    const dz = circle.z - car.z;
    const lx = dx * rx + dz * rz;
    const lz = dx * fx + dz * fz;
    const qx = Math.min(halfWidth, Math.max(-halfWidth, lx));
    const qz = Math.min(halfLength, Math.max(-halfLength, lz));
    const gapX = qx - lx;
    const gapZ = qz - lz;
    const distance = Math.hypot(gapX, gapZ);
    if (distance >= circle.r) return null;
    let normalLocalX;
    let normalLocalZ;
    let depth;
    if (distance > 1e-6) {
      normalLocalX = gapX / distance;
      normalLocalZ = gapZ / distance;
      depth = circle.r - distance;
    } else {
      // Trunk centre inside the footprint: leave along the shorter way out.
      const exitX = halfWidth - Math.abs(lx);
      const exitZ = halfLength - Math.abs(lz);
      if (exitX < exitZ) {
        normalLocalX = -Math.sign(lx) || 1;
        normalLocalZ = 0;
        depth = exitX + circle.r;
      } else {
        normalLocalX = 0;
        normalLocalZ = -Math.sign(lz) || 1;
        depth = exitZ + circle.r;
      }
    }
    return {
      depth,
      normalX: normalLocalX * rx + normalLocalZ * fx,
      normalZ: normalLocalX * rz + normalLocalZ * fz,
      pointX: car.x + qx * rx + qz * fx,
      pointZ: car.z + qx * rz + qz * fz,
      localX: qx,
      localZ: qz,
      kind: circle.kind,
    };
  }

  function boxContact(car, box) {
    const frame = carFrame(car, halfLength, halfWidth);
    const { fx, fz, rx, rz } = frame;
    const dx = car.x - box.x;
    const dz = car.z - box.z;
    // Separating-axis test over both boxes' axes; the least overlap is the way out. The obstacle's
    // own faces are preferred unless one of the car's is clearly shallower: when the car clips a
    // building's corner the wall face is the surface it slides along, while taking the car's nose
    // as the normal would stop it dead as if it had hit the corner square on.
    let carBest = null;
    let boxBest = null;
    const axes = [[rx, rz], [fx, fz], [box.uX, box.uZ], [box.vX, box.vZ]];
    for (let index = 0; index < axes.length; index++) {
      const [ax, az] = axes[index];
      const carRadius = halfWidth * Math.abs(rx * ax + rz * az) + halfLength * Math.abs(fx * ax + fz * az);
      const boxRadius = box.halfX * Math.abs(box.uX * ax + box.uZ * az) + box.halfZ * Math.abs(box.vX * ax + box.vZ * az);
      const distance = dx * ax + dz * az;
      const overlap = carRadius + boxRadius - Math.abs(distance);
      if (overlap <= CONTACT_EPSILON) return null;
      const sign = distance >= 0 ? 1 : -1;
      const candidate = { depth: overlap, normalX: ax * sign, normalZ: az * sign };
      if (index < 2) {
        if (!carBest || overlap < carBest.depth) carBest = candidate;
      } else if (!boxBest || overlap < boxBest.depth) {
        boxBest = candidate;
      }
    }
    const best = carBest.depth < boxBest.depth - BOX_FACE_PREFERENCE ? carBest : boxBest;
    // Contact point: car corners inside the box, else box corners inside the car.
    let sumX = 0;
    let sumZ = 0;
    let count = 0;
    for (const corner of frame.corners) {
      const ox = corner.x - box.x;
      const oz = corner.z - box.z;
      if (Math.abs(ox * box.uX + oz * box.uZ) <= box.halfX && Math.abs(ox * box.vX + oz * box.vZ) <= box.halfZ) {
        sumX += corner.x;
        sumZ += corner.z;
        count++;
      }
    }
    if (count === 0) {
      for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const cx = box.x + box.uX * sx * box.halfX + box.vX * sz * box.halfZ;
        const cz = box.z + box.uZ * sx * box.halfX + box.vZ * sz * box.halfZ;
        const ox = cx - car.x;
        const oz = cz - car.z;
        if (Math.abs(ox * rx + oz * rz) <= halfWidth && Math.abs(ox * fx + oz * fz) <= halfLength) {
          sumX += cx;
          sumZ += cz;
          count++;
        }
      }
    }
    const pointX = count ? sumX / count : (car.x + box.x) / 2;
    const pointZ = count ? sumZ / count : (car.z + box.z) / 2;
    const ox = pointX - car.x;
    const oz = pointZ - car.z;
    const clampedLocalX = Math.min(halfWidth, Math.max(-halfWidth, ox * rx + oz * rz));
    const clampedLocalZ = Math.min(halfLength, Math.max(-halfLength, ox * fx + oz * fz));
    return { ...best, pointX, pointZ, localX: clampedLocalX, localZ: clampedLocalZ, kind: box.kind };
  }

  function obstacleContacts(car, impacts) {
    const touching = [];
    grid.near(car.x, car.z, reach, (collider) => touching.push(collider));
    for (const collider of touching) {
      // Tested against the car as already moved by earlier contacts this step.
      const contact = collider.shape === 'circle' ? circleContact(car, collider) : boxContact(car, collider);
      if (contact) resolve(car, contact, impacts);
    }
  }

  return {
    /** Pushes the car out of anything it overlaps and returns this step's impacts. */
    step(car, dt, moving = []) {
      const impacts = [];
      for (const other of moving) {
        const near=reach+Math.hypot(other.halfX,other.halfZ);
        if (Math.abs(other.x-car.x)>near || Math.abs(other.z-car.z)>near || Math.abs(other.y-car.y)>3) continue;
        const contact=boxContact(car,normalizeCollider(other));
        if (!contact) continue;
        // Solve the contact in the other car's moving frame.
        const sin=Math.sin(car.heading), cos=Math.cos(car.heading);
        const forward=other.vx*sin+other.vz*cos, lateral=-other.vx*cos+other.vz*sin;
        car.speed-=forward;
        car.lateralSpeed-=lateral;
        car.vx-=other.vx;
        car.vz-=other.vz;
        const known=impacts.length;
        resolve(car,contact,impacts);
        // Traffic carries the shove itself, see traffic.knock().
        for (const impact of impacts.slice(known)) impact.other=other;
        car.speed+=forward;
        car.lateralSpeed+=lateral;
        car.vx+=other.vx;
        car.vz+=other.vz;
      }
      if (track) barrierContacts(car, impacts);
      obstacleContacts(car, impacts);
      return impacts;
    },
    addColliders(extra) {
      for (const collider of collidersFrom(extra)) grid.add(collider);
    },
    /** Forget which side of the barriers the car was on (call after teleporting it). */
    reset() {
      previous = null;
    },
  };
}

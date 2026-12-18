/**
 * Where everything in the town goes: terraced rows of houses behind the sidewalks, a church with
 * its tower behind a small plaza, two dead-end side streets with parked cars, street lamps and
 * zebra crossings. Pure (no three.js) so the layout is unit tested against the real track.
 *
 * Every building, side street and the plaza is an oriented rectangle
 * { cx, cz, hx, hz, ax, away }: `ax` is the unit direction along the street (half size hx),
 * `away` the unit direction from the street into the plot (half size hz). For a house its front
 * wall is the edge nearest the street.
 */

export const TOWN_LAYOUT = Object.freeze({
  /** The sidewalk starts this far beyond the road edge, behind the roadside gutter and curb. */
  curbOffset: 0.9,
  /** Lateral distance from the centre-line to the house fronts. */
  buildingFront: 8.6,
  /** The sidewalk runs on under the house fronts so no gap shows at their base. */
  sidewalkOuter: 9.0,
  sidewalkHeight: 0.15,
  lampLateral: 5.35,
  lampSpacing: 30,
  /** Rows start and end this far inside the town section, so the town thins out at its edges. */
  endMargin: 18,
  stubHalfWidth: 3.5,
  stubSidewalk: 1.0,
  stubLength: 30,
  plazaHalfLength: 15,
  plazaDepth: 9,
  /** contains() covers this far either side of the town street. */
  footprintReach: 40,
});

// Linear-light colours (sRGB values raised to 2.2) so the shader can use them directly.
const lin = (r, g, b) => [r ** 2.2, g ** 2.2, b ** 2.2];
// Limewashed render in the warm earth pigments of an old Italian or Alpine town: ochres,
// Pompeian and Venetian reds, cream, salmon, faded sage and the odd pale blue-grey.
export const PALETTE = Object.freeze({
  render: [
    lin(0.9, 0.7, 0.4),
    lin(0.84, 0.52, 0.33),
    lin(0.93, 0.84, 0.64),
    lin(0.9, 0.62, 0.5),
    lin(0.95, 0.8, 0.48),
    lin(0.7, 0.72, 0.56),
    lin(0.74, 0.42, 0.3),
    lin(0.92, 0.72, 0.58),
    lin(0.68, 0.72, 0.74),
    lin(0.86, 0.6, 0.38),
  ],
  brick: [lin(0.6, 0.3, 0.2), lin(0.52, 0.3, 0.22), lin(0.72, 0.52, 0.36)],
  stone: [lin(0.76, 0.66, 0.5), lin(0.66, 0.62, 0.55), lin(0.72, 0.6, 0.46)],
  roofTile: [lin(0.66, 0.33, 0.2), lin(0.58, 0.3, 0.2), lin(0.7, 0.4, 0.26), lin(0.52, 0.3, 0.22)],
  roofSlate: [lin(0.3, 0.3, 0.32), lin(0.36, 0.35, 0.36)],
  awning: [lin(0.62, 0.1, 0.08), lin(0.1, 0.36, 0.18), lin(0.12, 0.22, 0.45), lin(0.8, 0.45, 0.1), lin(0.85, 0.8, 0.7)],
  // Louvred shutters: the classic bottle greens, a walnut brown, dove grey and a faded blue.
  shutter: [lin(0.17, 0.32, 0.2), lin(0.24, 0.4, 0.26), lin(0.38, 0.24, 0.14), lin(0.55, 0.56, 0.52), lin(0.3, 0.4, 0.46)],
  car: [
    lin(0.62, 0.63, 0.65),
    lin(0.85, 0.85, 0.83),
    lin(0.05, 0.05, 0.06),
    lin(0.1, 0.16, 0.32),
    lin(0.5, 0.06, 0.05),
    lin(0.12, 0.22, 0.15),
    lin(0.55, 0.5, 0.4),
  ],
});

export const WALL_TYPE = Object.freeze({ RENDER: 0, BRICK: 1, STONE: 2 });

/** The parked city cars: half extents of the body, and where the wheels touch the ground. */
export const PARKED_CAR = Object.freeze({ halfLength: 1.84, halfWidth: 0.82, axle: 1.15, track: 0.72 });

/** Small deterministic PRNG (mulberry32), so the town is identical on every load. */
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(random, list) {
  return list[Math.floor(random() * list.length) % list.length];
}

/** Separating-axis test of two oriented rectangles; `margin` grows (or with < 0 shrinks) both. */
export function rectanglesOverlap(a, b, margin = 0) {
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;
  for (const axis of [a.ax, a.away, b.ax, b.away]) {
    const reachA =
      (a.hx + margin) * Math.abs(a.ax.x * axis.x + a.ax.z * axis.z) +
      (a.hz + margin) * Math.abs(a.away.x * axis.x + a.away.z * axis.z);
    const reachB =
      (b.hx + margin) * Math.abs(b.ax.x * axis.x + b.ax.z * axis.z) +
      (b.hz + margin) * Math.abs(b.away.x * axis.x + b.away.z * axis.z);
    if (Math.abs(dx * axis.x + dz * axis.z) >= reachA + reachB) return false;
  }
  return true;
}

function pointInRectangle(rect, x, z, margin = 0) {
  const dx = x - rect.cx;
  const dz = z - rect.cz;
  return (
    Math.abs(dx * rect.ax.x + dz * rect.ax.z) <= rect.hx + margin &&
    Math.abs(dx * rect.away.x + dz * rect.away.z) <= rect.hz + margin
  );
}

/** three.js rotation.y whose local +x is `ax` (local +x maps to (cos, -sin)). */
const rotationFor = (ax) => Math.atan2(-ax.z, ax.x);

/**
 * Street frame at arc length s on one side (+1 right of travel, -1 left): `ax` runs along the
 * street and `away` points from the road into that side's plots, with away = (-ax.z, ax.x) so a
 * plot's local +z is `away` for the collision module's rotY convention.
 */
function streetFrame(track, s, side) {
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  const right = { x: -tangent.z, z: tangent.x };
  const ax = side > 0 ? { x: tangent.x, z: tangent.z } : { x: -tangent.x, z: -tangent.z };
  const away = { x: right.x * side, z: right.z * side };
  return { point, ax, away };
}

/** Rectangle `width` along the street and `depth` deep whose street edge is `front` m out. */
function plot(track, s, side, front, width, depth) {
  const { point, ax, away } = streetFrame(track, s, side);
  const lateral = front + depth / 2;
  return {
    cx: point.x + away.x * lateral,
    cz: point.z + away.z * lateral,
    hx: width / 2,
    hz: depth / 2,
    ax,
    away,
    s,
    side,
    frontX: point.x + away.x * front,
    frontZ: point.z + away.z * front,
    roadHeight: point.y,
  };
}

function weightedStoreys(random) {
  const r = random();
  if (r < 0.22) return 2;
  if (r < 0.58) return 3;
  if (r < 0.87) return 4;
  return 5;
}

/**
 * @param {object} track  createTrack() result
 * @param {{ heightAt?: (x: number, z: number) => number }} [options]  visible ground height; the
 *   plaza and the church stand on it. Without it everything stands at street level.
 */
export function planTown(track, { heightAt = null } = {}) {
  const L = TOWN_LAYOUT;
  const town = track.sections.find((section) => section.kind === 'town');
  if (!town) {
    return { buildings: [], stubs: [], plaza: null, lamps: [], parkedCars: [], crossings: [], colliders: [], section: null };
  }
  const random = createRandom(0x70a1);
  const sidewalkInner = track.halfWidth + L.curbOffset;
  const streetLevel = (roadHeight) => roadHeight + L.sidewalkHeight;
  const groundLevel = (x, z, roadHeight) =>
    heightAt ? Math.max(streetLevel(roadHeight), heightAt(x, z) + 0.06) : streetLevel(roadHeight);
  const asphaltLevel = (x, z, roadHeight) =>
    heightAt ? Math.max(roadHeight + 0.03, heightAt(x, z) + 0.06) : roadHeight + 0.03;

  // The town's straight legs, found from the plan pieces so the features follow the street.
  const legs = track.pieces.filter((piece) => piece.kind === 'town' && piece.straight !== undefined);
  const legMiddle = (leg) => (leg.start + leg.end) / 2;
  const [firstLeg, middleLeg, lastLeg] = [legs[0], legs[Math.floor(legs.length / 2)], legs[legs.length - 1]];

  const reserved = [];
  const buildings = [];

  /** Footprint is clear of every road (by `clearance`) and of everything placed so far. */
  function isClear(rect, clearance = L.buildingFront - 0.25) {
    for (const other of reserved) if (rectanglesOverlap(rect, other, -0.05)) return false;
    const stepsX = Math.max(2, Math.ceil((rect.hx * 2) / 3));
    const stepsZ = Math.max(2, Math.ceil((rect.hz * 2) / 3));
    for (let i = 0; i <= stepsX; i++) {
      for (let j = 0; j <= stepsZ; j++) {
        const a = (i / stepsX) * 2 - 1;
        const b = (j / stepsZ) * 2 - 1;
        const x = rect.cx + rect.ax.x * rect.hx * a + rect.away.x * rect.hz * b;
        const z = rect.cz + rect.ax.z * rect.hx * a + rect.away.z * rect.hz * b;
        const near = track.project(x, z);
        if (near.distance < clearance) return false;
        // Never beside the open road before or after the town.
        if (track.sectionAt(near.s).kind !== 'town' && near.distance < 60) return false;
      }
    }
    return true;
  }

  function houseStyle(rect, { shopAllowed = true, storeys = weightedStoreys(random) } = {}) {
    const r = random();
    const wallType = r < 0.7 ? WALL_TYPE.RENDER : r < 0.82 ? WALL_TYPE.BRICK : WALL_TYPE.STONE;
    const colours = wallType === WALL_TYPE.RENDER ? PALETTE.render : wallType === WALL_TYPE.BRICK ? PALETTE.brick : PALETTE.stone;
    let colourIndex = Math.floor(random() * colours.length);
    // Neighbours in a row should not share a colour.
    const previous = buildings[buildings.length - 1];
    if (previous && previous.wallType === wallType && previous.colourIndex === colourIndex) {
      colourIndex = (colourIndex + 1) % colours.length;
    }
    const storeyHeight = 2.95 + random() * 0.35;
    const shop = shopAllowed && random() < 0.55;
    const groundHeight = storeyHeight + (shop ? 0.8 : 0.3);
    const width = rect.hx * 2;
    const roofRoll = random();
    const roof = width <= 10.5 && roofRoll < 0.35 ? 'gableFront' : roofRoll > 0.72 ? 'flat' : 'gableAlong';
    // Low-pitched clay roofs, as round the Alps' southern side.
    const pitchDeg = roof === 'gableFront' ? 30 + random() * 8 : 20 + random() * 9;
    const slate = random() < 0.15;
    const shutterRoll = random();
    const balconyRoll = random();
    return {
      storeys,
      storeyHeight,
      groundHeight,
      wallTop: groundHeight + (storeys - 1) * storeyHeight + 0.5,
      wallType,
      colourIndex,
      colour: colours[colourIndex],
      roof,
      pitch: (pitchDeg * Math.PI) / 180,
      roofColour: slate ? pick(random, PALETTE.roofSlate) : pick(random, PALETTE.roofTile),
      roofSlate: slate,
      shop,
      awning: shop && random() < 0.6 ? pick(random, PALETTE.awning) : null,
      chimneys: roof === 'flat' ? 0 : 1 + Math.floor(random() * 2),
      shutterColour: shutterRoll < 0.78 ? pick(random, PALETTE.shutter) : null,
      // Balconies on the first floor: none, one over the middle bay, or one at every window.
      balconies: storeys < 3 ? 'none' : balconyRoll < 0.45 ? 'none' : balconyRoll < 0.75 ? 'middle' : 'every',
      seed: random(),
    };
  }

  function addBuilding(rect, kind, style, base) {
    const building = {
      ...rect,
      kind,
      ...style,
      width: rect.hx * 2,
      depth: rect.hz * 2,
      base,
      angle: rotationFor(rect.ax),
    };
    reserved.push(building);
    buildings.push(building);
    return building;
  }

  // ---- Church and plaza, on the outside of the middle leg ------------------------------------
  const churchS = legMiddle(middleLeg);
  const plazaRect = plot(track, churchS, 1, L.buildingFront, L.plazaHalfLength * 2, L.plazaDepth);
  const plaza = { ...plazaRect, kind: 'plaza' };
  reserved.push(plaza);
  const towerFront = L.buildingFront + L.plazaDepth;
  const towerRect = plot(track, churchS, 1, towerFront, 6.5, 6.5);
  const plazaBase = groundLevel(towerRect.frontX, towerRect.frontZ, towerRect.roadHeight);
  addBuilding(towerRect, 'tower', {
    storeys: 1,
    storeyHeight: 27,
    groundHeight: 27,
    wallTop: 27,
    wallType: WALL_TYPE.STONE,
    colourIndex: 0,
    colour: PALETTE.stone[0],
    roof: 'spire',
    pitch: 1.3,
    roofColour: PALETTE.roofSlate[0],
    roofSlate: true,
    shop: false,
    awning: null,
    chimneys: 0,
    shutterColour: null,
    balconies: 'none',
    seed: 0.37,
  }, plazaBase);
  // The nave starts just inside the tower's back wall, so the tower is built into its front.
  const naveRect = plot(track, churchS, 1, towerFront + 6.5 - 0.6, 11, 24);
  addBuilding(naveRect, 'church', {
    storeys: 1,
    storeyHeight: 10,
    groundHeight: 10,
    wallTop: 10,
    wallType: WALL_TYPE.STONE,
    colourIndex: 0,
    colour: PALETTE.stone[2],
    roof: 'gableFront',
    pitch: (30 * Math.PI) / 180,
    roofColour: PALETTE.roofTile[0],
    roofSlate: false,
    shop: false,
    awning: null,
    chimneys: 0,
    shutterColour: null,
    balconies: 'none',
    seed: 0.61,
  }, plazaBase);

  // ---- Side streets: one off the first leg, one off the last ---------------------------------
  const stubs = [];
  for (const [leg, side] of [
    [firstLeg, 1],
    [lastLeg, -1],
  ]) {
    const s = legMiddle(leg) + (side > 0 ? 10 : -25);
    const rect = plot(track, s, side, sidewalkInner, (L.stubHalfWidth + L.stubSidewalk) * 2, L.stubLength);
    const stub = { ...rect, kind: 'stub', start: sidewalkInner, length: L.stubLength };
    stubs.push(stub);
    reserved.push(stub);
    // A house closes the end of the side street, facing down it toward the main road.
    const endRect = plot(track, s, side, sidewalkInner + L.stubLength + 0.4, 18, 10);
    if (isClear(endRect)) {
      const base = groundLevel(endRect.frontX, endRect.frontZ, endRect.roadHeight);
      addBuilding(endRect, 'house', houseStyle(endRect, { shopAllowed: false, storeys: 3 }), base);
    }
  }

  // ---- Terraced rows along both sides ----------------------------------------------------------
  for (const side of [1, -1]) {
    let cursor = town.start + L.endMargin;
    const end = town.end - L.endMargin;
    while (cursor < end - 6) {
      // Mostly continuous terraces, with the odd alley or yard between buildings.
      const gap = random() < 0.28 ? 2.5 + random() * 3.5 : 0;
      let width = 7 + random() * 8;
      const depth = 9 + random() * 5;
      let placed = null;
      for (let attempt = 0; attempt < 3 && !placed; attempt++) {
        const s = cursor + gap + width / 2;
        if (s + width / 2 > end) break;
        const rect = plot(track, s, side, L.buildingFront, width, depth);
        if (isClear(rect)) placed = rect;
        else width *= 0.75;
        if (width < 6) break;
      }
      if (placed) {
        const base = streetLevel(placed.roadHeight);
        addBuilding(placed, 'house', houseStyle(placed), base);
        cursor = placed.s + placed.hx;
      } else {
        cursor += 1.5;
      }
    }
  }

  // ---- Street furniture ---------------------------------------------------------------------
  const lamps = [];
  for (const side of [1, -1]) {
    for (let s = town.start + 12 + (side > 0 ? 0 : L.lampSpacing / 2); s < town.end - 12; s += L.lampSpacing) {
      if (stubs.some((stub) => stub.side === side && Math.abs(stub.s - s) < L.stubHalfWidth + 3)) continue;
      const { point, away } = streetFrame(track, s, side);
      const x = point.x + away.x * L.lampLateral;
      const z = point.z + away.z * L.lampLateral;
      if (buildings.some((b) => pointInRectangle(b, x, z, 0.6))) continue;
      // The arm reaches back over the road.
      lamps.push({ x, z, base: streetLevel(point.y), armX: -away.x, armZ: -away.z, s, side });
    }
  }

  const parkedCars = [];
  /**
   * A car standing on `groundAt` on all four wheels: the plane through its wheel contacts gives
   * the height under its middle, its pitch (`slope`, rise per metre along it) and its roll
   * (`roll`, rise per metre toward +ax).
   */
  const parkCar = (cx, cz, ax, away, groundAt) => {
    const { axle, track: wheelTrack } = PARKED_CAR;
    const contact = (l, w) => groundAt(cx + away.x * l + ax.x * w, cz + away.z * l + ax.z * w);
    const [fl, fr, rl, rr] = [contact(axle, -wheelTrack), contact(axle, wheelTrack), contact(-axle, -wheelTrack), contact(-axle, wheelTrack)];
    parkedCars.push({
      cx,
      cz,
      hx: PARKED_CAR.halfWidth,
      hz: PARKED_CAR.halfLength,
      ax,
      away,
      kind: 'car',
      base: (fl + fr + rl + rr) / 4,
      slope: (fl + fr - rl - rr) / (4 * axle),
      roll: (fr + rr - fl - rl) / (4 * wheelTrack),
      colour: PALETTE.car[(parkedCars.length * 3) % PALETTE.car.length],
      seed: random(),
    });
  };
  // Parallel parking along one kerb of each side street, the cars lying along the street axis,
  // starting clear of the steepest ground where the street climbs out of the road's cutting.
  for (const stub of stubs) {
    const { point, ax, away } = streetFrame(track, stub.s, stub.side);
    for (const along of [13.5, 18.7, 23.9]) {
      const offset = 2.2;
      const cx = point.x + away.x * along + ax.x * offset;
      const cz = point.z + away.z * along + ax.z * offset;
      parkCar(cx, cz, ax, away, (x, z) => asphaltLevel(x, z, point.y));
    }
  }
  // Nose-in bays at both ends of the plaza, either side of the tower.
  {
    const { point, ax, away } = streetFrame(track, churchS, 1);
    for (const along of [-12.2, -9.6, 9.6, 12.2]) {
      const lateral = L.buildingFront + L.plazaDepth / 2 + 0.5;
      const cx = point.x + away.x * lateral + ax.x * along;
      const cz = point.z + away.z * lateral + ax.z * along;
      parkCar(cx, cz, ax, away, (x, z) => groundLevel(x, z, point.y));
    }
  }

  // Zebra crossings: near the start of town, in front of the church, by a side street, near the end.
  const crossings = [
    town.start + 45,
    churchS,
    stubs[1].s + (stubs[1].side > 0 ? -16 : 16),
    town.end - 40,
  ].map((s) => ({ s, halfLength: 1.5 }));

  // ---- Colliders for the collision module (x / z / rotY are what it reads) ------------------------
  const box = (cx, cz, hx, hz, angle, kind) => ({ kind, cx, cz, x: cx, z: cz, hx, hz, halfX: hx, halfZ: hz, angle, rotY: angle });
  const colliders = [
    ...buildings.map((b) => box(b.cx, b.cz, b.hx, b.hz, b.angle, 'building')),
    ...lamps.map((lamp) => box(lamp.x, lamp.z, 0.16, 0.16, 0, 'lamp')),
    ...parkedCars.map((car) => box(car.cx, car.cz, car.hx, car.hz, rotationFor(car.ax), 'car')),
  ];

  return {
    buildings,
    stubs,
    plaza,
    lamps,
    parkedCars,
    crossings,
    colliders,
    section: town,
    sidewalkInner,
    // Surface heights the geometry must agree with.
    levels: { street: streetLevel, ground: groundLevel, asphalt: asphaltLevel },
  };
}

/**
 * Returns contains(x, z): true on the town's streets and plots, where vegetation must not grow.
 */
export function createTownFootprint(track, plan) {
  if (!plan.section) return () => false;
  const { footprintReach } = TOWN_LAYOUT;
  const areas = [...plan.buildings, ...plan.stubs, plan.plaza].filter(Boolean);
  // A bounding box rejects the rest of the world without a nearest-point search.
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const grow = (x, z, r) => {
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minZ = Math.min(minZ, z - r);
    maxZ = Math.max(maxZ, z + r);
  };
  for (let s = plan.section.start; s <= plan.section.end; s += 4) {
    const p = track.pointAt(s);
    grow(p.x, p.z, footprintReach);
  }
  for (const area of areas) grow(area.cx, area.cz, area.hx + area.hz + 3);
  const { start, end } = plan.section;

  return function contains(x, z) {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
    for (const area of areas) if (pointInRectangle(area, x, z, 3)) return true;
    const near = track.project(x, z);
    return near.distance < footprintReach && near.s >= start && near.s <= end;
  };
}

// ---- Street-front openings ---------------------------------------------------------------------

/** The shader's fract() of a float32 product, so both sides pick the same bay for the door. */
const fract32 = (seed, k) => {
  const x = Math.fround(Math.fround(seed) * Math.fround(k));
  return x - Math.floor(x);
};

/** Small integer hash in [0, 1) for per-window choices the shader never needs to repeat. */
function windowHash(seed, bay, storey, salt) {
  let h = Math.imul(Math.floor(seed * 1e6) ^ (bay * 0x9e3779b1) ^ (storey * 0x85ebca77) ^ salt, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x165667b1);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** French doors onto a balcony: from just above its floor to this far up the storey. */
export const BALCONY_DOOR = Object.freeze({ sill: 0.05, head: 2.35 });

/** How a house's balconies are passed to the shader: 0 none, 1 middle bay, 2 every bay. */
export const BALCONY_CODE = Object.freeze({ none: 0, middle: 1, every: 2 });

/** Open shutters stand this far out from the window opening, clear of its stone surround. */
export const SHUTTER_GAP = 0.13;

/** The ground-floor door of a house, the same size the shader paints. */
export const DOOR = Object.freeze({ halfWidth: 0.6, height: 2.55 });

/**
 * Where a house's street front has its openings, matching the town shader's procedural layout
 * (facade(), window(), shopfront(), houseDoor()) so the stone surrounds, sills, shutters and
 * balconies built as geometry land around the windows it paints. All in the front face's own
 * coordinates: u metres from the face's left end as seen from the street, v metres above the
 * building's base.
 *
 * Returns { bays, bayWidth, shopfront, door, windows }. Each window is
 * { bay, storey (-1 for the ground floor), u0, u1, v0, v1, arched, balcony, shutters }, where
 * `shutters` is 'open', 'closed' or 'none'. A balcony window is a French door down to the
 * balcony floor.
 */
export function facadeLayout(building) {
  const { width: faceWidth, storeyHeight, groundHeight, wallTop, seed, shop } = building;
  const bays = Math.max(1, Math.floor(faceWidth / 3.1 + 0.3));
  const bayWidth = faceWidth / bays;
  const halfWidth = Math.min(0.62, bayWidth * 0.27);
  const centre = (bay) => (bay + 0.5) * bayWidth;
  const arched = fract32(seed, 4.3) > 0.8;
  const doorBay = Math.floor(fract32(seed, 3.1) * bays);
  // An open pair needs room beside the window's surround for both leaves, short of the next bay.
  const roomForOpen = halfWidth * 2 + SHUTTER_GAP <= bayWidth / 2 - 0.05;
  const shutterState = (bay, storey) => {
    if (!building.shutterColour || arched) return 'none';
    const h = windowHash(seed, bay, storey, 0x51);
    if (h < 0.08) return 'none';
    if (h < (storey < 0 ? 0.55 : 0.3) || !roomForOpen) return 'closed';
    return 'open';
  };
  const balconyAt = (bay, storey) => {
    if (storey !== 0 || !building.balconies || building.balconies === 'none') return false;
    return building.balconies === 'every' || bay === Math.floor(bays / 2);
  };

  const windows = [];
  const winHeight = Math.min(1.65, storeyHeight - 1.25);
  for (let storey = 0; groundHeight + (storey + 1) * storeyHeight <= wallTop - 0.45; storey++) {
    const floor = groundHeight + storey * storeyHeight;
    for (let bay = 0; bay < bays; bay++) {
      const balcony = balconyAt(bay, storey);
      windows.push({
        bay,
        storey,
        u0: centre(bay) - halfWidth,
        u1: centre(bay) + halfWidth,
        v0: floor + (balcony ? BALCONY_DOOR.sill : 0.85),
        v1: floor + (balcony ? Math.min(BALCONY_DOOR.head, storeyHeight - 0.55) : 0.85 + winHeight),
        arched,
        balcony,
        shutters: shutterState(bay, storey),
      });
    }
  }
  let door = null;
  if (!shop) {
    for (let bay = 0; bay < bays; bay++) {
      if (bay === doorBay) {
        door = { bay, u0: centre(bay) - DOOR.halfWidth, u1: centre(bay) + DOOR.halfWidth, v0: 0, v1: DOOR.height };
        continue;
      }
      windows.push({
        bay,
        storey: -1,
        u0: centre(bay) - halfWidth,
        u1: centre(bay) + halfWidth,
        v0: 0.95,
        v1: 0.95 + Math.min(1.65, groundHeight - 1.5),
        arched: false,
        balcony: false,
        shutters: shutterState(bay, -1),
      });
    }
  }
  return { bays, bayWidth, shopfront: Boolean(shop), door, windows };
}

import { FINISH } from './facadeRecords.js';
import { FLAT_ROOF, LOOKS, LOUVRE_WALL, METAL_TRIM, PICKETS, dockRecord, lobbyRecord, plainRecord, shopFrontRecord } from './facadeLooks.js';
import { SURFACE } from './facadeSurfaces.js';
import { HOTEL_SIGNS, SHOP_SIGNS, STORE_SIGNS } from './citySigns.js';
import { boundingRectangle, centroid, contains, cutCorners, encloses, oriented, rectangle, scaled } from './planShapes.js';
import { sceneryRandom } from './random.js';

const GROUND = -0.4;
const PARAPET = 0.95;
/** A wall shorter than this share of a bay stays blank instead of holding a squeezed window. */
const SHORTEST_BAY = 0.62;

const lit = (colour, scale) => ({ finish: FINISH.GLOW, wall: colour, scale });
/** Paint on portals, canopies and the band round a store. */
const ACCENTS = [[0.4, 0.1, 0.07], [0.045, 0.085, 0.165], [0.06, 0.15, 0.095], [0.45, 0.29, 0.1], [0.5, 0.48, 0.43], [0.12, 0.12, 0.125]];
const CROWN_LIGHTS = [[0.85, 0.93, 1], [1, 0.78, 0.5], [0.35, 0.55, 1], [1, 1, 1], [0.7, 0.4, 1]];

/** Records every building shares. */
export const buildingRecords = (add) => ({ trim: add(METAL_TRIM), roof: add(FLAT_ROOF) });

/**
 * Turns one planned building into surfaces. `add(options)` files a facade record and returns its
 * number; `shared` comes from buildingRecords(). Returns the highest point, for aviation lights.
 * `detail` gets the parts too small to see from afar, so that they can be left out there.
 *
 * site: { ring, height, look, seed, form, near, front }. `near` buildings stand by the freeway and
 * get relief that is only worth its triangles there; `front` is the plan direction of the road.
 */
export function raiseBuilding(site, { geometry, detail, add, shared }) {
  const random = sceneryRandom(site.seed * 7919 + 17);
  const look = LOOKS[site.look](random);
  const record = { ...look.record, seed: site.seed % 997 };
  let plain;
  const build = {
    site, random, look, record, geometry, add,
    ...shared,
    facade: add(record),
    // Thousands of distant buildings never need one, and record numbers are limited.
    get plain() {
      return (plain ??= add(plainRecord(record)));
    },
    centre: centroid(site.ring),
  };
  // The same building to every function below, only that what they add goes with the small parts.
  build.small = Object.create(build, { geometry: { value: detail } });
  if (look.pitchedRoof) return raiseHouse(build);
  if (site.height > 48) return raiseTower(build);
  return raiseBlock(build);
}

const edges = (ring) => ring.map((a, i) => [a, ring[(i + 1) % ring.length]]);
const lengthOf = ([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const outward = ([a, b]) => {
  const length = lengthOf([a, b]);
  return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
};

/** One wall between two heights, divided into whole bays and storeys counted from `base`. */
function wall(build, edge, bottom, top, facade, { storey = build.look.storey, bay = build.look.bay, base = bottom, topAt } = {}) {
  const length = lengthOf(edge);
  if (length < 0.05) return;
  const [topA, topB] = topAt ? edge.map((corner) => topAt(...corner)) : [top, top];
  if (length < bay * SHORTEST_BAY) {
    build.geometry.band(...edge, bottom, topA, build.plain, topB);
    return;
  }
  const bays = Math.max(1, Math.round(length / bay));
  // A sloped top cuts through the storeys, so they are laid out from the nominal height.
  const cell = (top - base) / Math.max(1, Math.round((top - base) / storey));
  build.geometry.wall(...edge, bottom, topA, facade, { bays, storeys: (topA - base) / cell, topB, base });
}

function shell(build, ring, bottom, top, facade, options) {
  for (const edge of edges(ring)) wall(build, edge, bottom, top, facade, options);
}

function plainShell(build, ring, bottom, top, record) {
  for (const edge of edges(ring)) if (lengthOf(edge) > 0.05) build.geometry.band(...edge, bottom, top, record);
}

/** A level slab standing proud of the wall: fascia, underside and top. */
function slab(build, ring, bottom, top, record, openTop = false) {
  plainShell(build, ring, bottom, top, record);
  build.geometry.cap(ring, bottom, record, false);
  if (!openTop) build.geometry.cap(ring, top, record);
}

function box(build, centre, along, width, depth, bottom, top, record, roof = record) {
  const ring = rectangle(centre, along, width, depth);
  plainShell(build, ring, bottom, top, record);
  build.geometry.cap(ring, top, roof);
  return ring;
}

function flatTop(build, ring, y) {
  const { site, random, geometry } = build;
  if (!site.near && y < 40) {
    geometry.cap(ring, y, build.roof);
    return y;
  }
  const height = random.pick([0.5, PARAPET, 1.3]);
  plainShell(build.small, ring, y, y + height, build.plain);
  if (site.near) plainShell(build.small, scaled(ring, build.centre, 1.004), y + height - 0.14, y + height + 0.06, build.trim);
  geometry.cap(ring, y + height * 0.6, build.roof);
  return y + height;
}

/** Stair heads, lift rooms and cooling plant, set back from the edge but tall enough to show. */
function rooftopPlant(build, ring, y) {
  const { site, random, add } = build;
  const bounds = boundingRectangle(ring);
  if (!bounds || Math.min(bounds.width, bounds.depth) < 11) return y;
  const wall = add({ ...LOUVRE_WALL, seed: site.seed % 997, wall: random.chance(0.5) ? build.record.wall : [0.3, 0.31, 0.31] });
  const count = site.near ? 1 + Math.floor(random.next() * 3) : 1;
  let top = y;
  for (let i = 0; i < count; i++) {
    const width = bounds.width * random.between(0.14, 0.34);
    const depth = bounds.depth * random.between(0.2, 0.42);
    const u = random.between(-0.26, 0.26) * bounds.width;
    const v = random.between(-0.2, 0.2) * bounds.depth;
    const centre = [bounds.centre[0] + bounds.along[0] * u - bounds.along[1] * v, bounds.centre[1] + bounds.along[1] * u + bounds.along[0] * v];
    const rise = random.between(2.2, 4.4);
    if (!encloses(ring, rectangle(centre, bounds.along, width, depth))) continue;
    box(build, centre, bounds.along, width, depth, y - 0.5, y + rise, wall, build.roof);
    top = Math.max(top, y + rise);
  }
  return top;
}

function raiseHouse(build) {
  const { site, geometry, add, facade, look, centre } = build;
  const { ring } = site;
  const bounds = boundingRectangle(ring);
  const eaves = Math.max(2.9, site.height - 1.9);
  shell(build, ring, GROUND, eaves, facade, { base: 0 });
  const shingles = add({ finish: FINISH.PLAIN, wall: look.pitchedRoof, surface: SURFACE.SHINGLE, seed: site.seed % 997 });
  const rise = Math.min(3.6, Math.min(bounds.width, bounds.depth) * 0.3);
  const over = ring.length === 4 ? rectangle(bounds.centre, bounds.along, bounds.width + 1.1, bounds.depth + 1.1) : scaled(ring, centre, 1.05);
  // The ridge runs along the longer side; a hip slopes to it from every wall.
  const [along, half] = bounds.width >= bounds.depth
    ? [bounds.along, (bounds.width - bounds.depth) / 2]
    : [[-bounds.along[1], bounds.along[0]], (bounds.depth - bounds.width) / 2];
  const ridge = ([x, z]) => {
    const u = (x - bounds.centre[0]) * along[0] + (z - bounds.centre[1]) * along[1];
    const at = Math.max(-half, Math.min(half, u));
    return [bounds.centre[0] + along[0] * at, bounds.centre[1] + along[1] * at];
  };
  plainShell(build.small, over, eaves - 0.16, eaves + 0.06, build.trim);
  for (const [a, b] of edges(over)) {
    const [c, d] = [ridge(a), ridge(b)];
    const length = lengthOf([a, b]);
    const [nx, nz] = outward([a, b]);
    const run = Math.max(0.5, Math.hypot((a[0] + b[0] - c[0] - d[0]) / 2, (a[1] + b[1] - c[1] - d[1]) / 2));
    const lean = Math.hypot(run, rise);
    const inset = (p) => ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / length;
    geometry.quad(
      [[a[0], eaves, a[1], 0, 0], [b[0], eaves, b[1], length, 0], [c[0], eaves + rise, c[1], inset(c), lean], [d[0], eaves + rise, d[1], inset(d), lean]],
      [(nx * rise) / lean, run / lean, (nz * rise) / lean], 1, 1, shingles,
    );
  }
  return eaves + rise;
}

function facesRoad(edge, front) {
  if (!front) return false;
  const [nx, nz] = outward(edge);
  return nx * front[0] + nz * front[1] > 0.7;
}

/** The back of a building, which nobody on the freeway sees. */
const facesAway = (edge, front) => facesRoad(edge, front?.map((c) => -c));

/** Edges of the outline that look toward the freeway. */
const frontEdges = ({ site }) => edges(site.ring).filter((edge) => lengthOf(edge) > 6 && facesRoad(edge, site.front));
const longestFront = (build) => frontEdges(build).sort((a, b) => lengthOf(b) - lengthOf(a))[0];

const alongEdge = ([a, b], metres, out = 0) => {
  const length = lengthOf([a, b]);
  const [nx, nz] = outward([a, b]);
  return [a[0] + ((b[0] - a[0]) * metres) / length + nx * out, a[1] + ((b[1] - a[1]) * metres) / length + nz * out];
};

/** A flat sign board just off the wall, centred at `middle` metres along the edge. */
function wallSign(build, edge, middle, width, y, sign, record) {
  const height = width / sign.aspect;
  const a = alongEdge(edge, middle - width / 2, 0.18);
  const b = alongEdge(edge, middle + width / 2, 0.18);
  const [nx, nz] = outward(edge);
  build.geometry.quad(
    [[...lift(a, y), sign.left, sign.bottom], [...lift(b, y), sign.right, sign.bottom], [...lift(a, y + height), sign.left, sign.top], [...lift(b, y + height), sign.right, sign.top]],
    [nx, 0, nz], 1, 1, record,
  );
}
const lift = ([x, z], y) => [x, y, z];

const PIER = { width: 0.7, depth: 0.24, spacing: 9.5 };

/**
 * Keeps a long wall without windows from reading as a blank slab: a darker foot, a painted band
 * under the parapet and, on masonry, piers. Walls that face away from the freeway go without, and
 * distant buildings are dressed on the front only.
 * `keepClear` is a stretch of the wall, in metres, that holds something else.
 */
function dressBlindWall(build, edge, top, { band, footed = true, piers = false, keepClear = [0, 0] }) {
  const { site, geometry, add, record } = build;
  const length = lengthOf(edge);
  if (length < 8 || (site.near ? facesAway(edge, site.front) : !facesRoad(edge, site.front))) return;
  const course = (bottom, head, out, face) => geometry.band(alongEdge(edge, -out, out), alongEdge(edge, length + out, out), bottom, head, face);
  if (footed) course(GROUND, 0.95, 0.07, add({ ...plainRecord(record), wall: record.wall.map((c) => c * 0.5) }));
  course(top - 0.95, top - 0.3, 0.1, band);
  if (!piers || !site.near) return;
  const gaps = Math.max(2, Math.round(length / PIER.spacing));
  for (let pier = 1; pier < gaps; pier++) {
    const from = (pier * length) / gaps - PIER.width / 2;
    const to = from + PIER.width;
    if (to > keepClear[0] && from < keepClear[1]) continue;
    const corners = [alongEdge(edge, from), alongEdge(edge, from, PIER.depth), alongEdge(edge, to, PIER.depth), alongEdge(edge, to)];
    for (let side = 0; side < 3; side++) geometry.band(corners[side], corners[side + 1], GROUND, top - 0.3, build.plain);
  }
}

function shopFronts(build, top) {
  const { random, add, geometry, record, site } = build;
  const glass = add(shopFrontRecord(random, record));
  const board = add({ finish: FINISH.SIGN, wall: record.wall, scale: random.between(1.5, 2.6) });
  const accentColour = random.pick(ACCENTS);
  const accent = add({ ...plainRecord(record), wall: accentColour });
  const underside = add(lit([1, 0.86, 0.66], 0.5));
  const wide = site.ring.length < 9 && top > 7;
  for (const edge of edges(site.ring)) {
    const length = lengthOf(edge);
    if (length < 8 || !facesRoad(edge, site.front)) {
      wall(build, edge, GROUND, top, build.facade, { base: 0 });
      dressBlindWall(build.small, edge, top, { band: accent, piers: true });
      continue;
    }
    const sill = Math.min(3.6, top * 0.55);
    if (wide) {
      // One big store: blank wall with a tall entrance bay pushed forward.
      const door = Math.min(16, length * 0.34);
      const middle = length * random.between(0.35, 0.65);
      wall(build, edge, GROUND, top, build.facade, { base: 0 });
      dressBlindWall(build.small, edge, top, { band: accent, piers: true, keepClear: [middle - door / 2, middle + door / 2] });
      const portal = rectangle(alongEdge(edge, middle, 1.1), directionOf(edge), door, 2.6);
      plainShell(build, portal, sill + 0.5, top + 1.7, accent);
      geometry.cap(portal, sill + 0.5, underside, false);
      geometry.cap(portal, top + 1.7, build.roof);
      const [a, b] = [-1, 1].map((end) => alongEdge(edge, middle + end * (door / 2 - 0.4), 0.25));
      geometry.wall(a, b, 0, sill + 0.5, glass, { bays: Math.max(2, Math.round(door / 4)), storeys: 1 });
      wallSign(build, edges(portal).find((side) => facesRoad(side, outward(edge))), door / 2, door * 0.84, sill + 1.1, random.pick(STORE_SIGNS), add({ finish: FINISH.SIGN, wall: accentColour, scale: 2 }));
      continue;
    }
    // A row of small shops under one canopy.
    geometry.wall(...edge, GROUND, sill, glass, { bays: Math.max(1, Math.round(length / 4.6)), storeys: 1 });
    geometry.band(...edge, sill, top, build.plain);
    slab(build.small, oriented([edge[0], edge[1], alongEdge(edge, length, 2.3), alongEdge(edge, 0, 2.3)]), sill, sill + 0.35, accent);
    const shops = Math.max(1, Math.floor(length / random.between(9, 13)));
    for (let shop = 0; shop < shops; shop++) {
      const width = Math.min(7.5, (length / shops) * 0.72);
      wallSign(build, edge, ((shop + 0.5) * length) / shops, width, sill + 0.55, random.pick(SHOP_SIGNS), board);
    }
  }
}

/** A glazed door under a canopy, in the middle of the longest wall that looks toward the freeway. */
function entrance(build) {
  const { random, geometry, add, record, trim } = build;
  const edge = longestFront(build);
  if (!edge || lengthOf(edge) < 12) return;
  const middle = lengthOf(edge) * random.pick([0.5, 0.5, 0.25]);
  const half = random.between(2.2, 3.6);
  const [a, b] = [middle - half, middle + half].map((at) => alongEdge(edge, at, 0.12));
  const head = 3.1;
  geometry.wall(a, b, GROUND, head, add({ ...lobbyRecord(random, record), opening: [0.03, 0.97, 0.02, 0.97], recess: 0.1 }), { bays: 1, storeys: 1, base: 0 });
  const reach = random.between(1.8, 4.5);
  slab(build, oriented([a, b, alongEdge(edge, middle + half + 0.4, reach), alongEdge(edge, middle - half - 0.4, reach)]), head, head + 0.4, random.chance(0.5) ? trim : build.plain);
  for (const end of [-1, 1]) box(build, alongEdge(edge, middle + end * half, reach - 0.4), directionOf(edge), 0.3, 0.3, GROUND, head, build.plain);
}

const directionOf = (edge) => {
  const length = lengthOf(edge);
  return [(edge[1][0] - edge[0][0]) / length, (edge[1][1] - edge[0][1]) / length];
};

function balconies(build, base, top) {
  const { site, look, random, geometry, add } = build;
  const slabs = add({ ...plainRecord(build.record), surface: SURFACE.STUCCO, wall: [0.46, 0.45, 0.43] });
  const rails = add(PICKETS);
  const storeys = Math.max(1, Math.round((top - base) / look.storey));
  const storey = (top - base) / storeys;
  const every = random.pick([2, 2, 3]);
  for (const edge of edges(site.ring)) {
    const length = lengthOf(edge);
    const bays = Math.round(length / look.bay);
    if (length < look.bay * 2 || bays < 2 || facesAway(edge, site.front)) continue;
    const bay = length / bays;
    for (let column = Math.floor(random.next() * 2); column < bays; column += every) {
      const [from, to] = [column * bay + 0.25, (column + 1) * bay - 0.25];
      const [a, b, c, d] = [alongEdge(edge, from), alongEdge(edge, to), alongEdge(edge, to, 1.5), alongEdge(edge, from, 1.5)];
      for (let level = 1; level < storeys; level++) {
        const y = base + level * storey;
        geometry.band(d, c, y - 0.16, y + 0.06, slabs);
        for (const [from, to] of [[d, c], [a, d], [c, b]]) geometry.band(from, to, y + 0.06, y + 1.08, rails);
        const floor = oriented([a, b, c, d]);
        geometry.cap(floor, y - 0.16, slabs, false);
        // Hardly ever seen, but without it the sun shines through on to the wall below.
        geometry.cap(floor, y + 0.06, slabs);
      }
    }
  }
}

function raiseBlock(build) {
  const { site, look, geometry, add, random, record } = build;
  const { ring } = site;
  const top = site.height;
  if (look.shops) {
    shopFronts(build, top);
  } else if (look.docks) {
    const doors = add(dockRecord(random, record));
    const office = add(shopFrontRecord(random, record));
    const dock = Math.min(5.2, top * 0.7);
    const hasFront = frontEdges(build).length > 0;
    const stripe = add({ ...plainRecord(record), wall: random.pick(ACCENTS) });
    for (const edge of edges(ring)) {
      const length = lengthOf(edge);
      const loading = length > 24 && (facesRoad(edge, site.front) || !hasFront);
      if (!loading) {
        wall(build, edge, GROUND, top, build.facade, { base: 0 });
        dressBlindWall(build.small, edge, top, { band: stripe });
        continue;
      }
      // Offices at one end of the loading side, roll-up doors along the rest.
      const split = Math.min(14, length * 0.25);
      const at = alongEdge(edge, split);
      geometry.wall(edge[0], at, GROUND, dock, office, { bays: Math.max(1, Math.round(split / 4)), storeys: 1 });
      geometry.wall(at, edge[1], GROUND, dock, doors, { bays: Math.round((length - split) / 5.2), storeys: 1 });
      geometry.band(...edge, dock, top, build.plain);
      dressBlindWall(build.small, edge, top, { band: stripe, footed: false });
    }
  } else {
    const base = top > look.base + look.storey * 1.6 ? look.base : 0;
    if (base) {
      shell(build, ring, GROUND, base, add(lobbyRecord(random, record)), { bay: Math.max(4, look.bay), storey: 40, base: 0 });
      if (site.near) slab(build.small, scaled(ring, build.centre, 1.012), base - 0.35, base + 0.1, build.plain, true);
    }
    shell(build, ring, base || GROUND, top, build.facade, { base });
    if (look.balconies && site.near) balconies(build.small, base, top);
    if (site.near && !base && site.look !== 'garage') entrance(build.small);
  }
  const roof = flatTop(build, ring, top);
  if (look.hotelSign && site.near) {
    const edge = longestFront(build);
    const board = add({ finish: FINISH.SIGN, wall: record.wall, scale: 3 });
    if (edge) wallSign(build, edge, lengthOf(edge) / 2, Math.min(15, lengthOf(edge) * 0.6), top - 2.6, random.pick(HOTEL_SIGNS), board);
  }
  return Math.max(roof, top > 6.5 ? rooftopPlant(build.small, ring, roof) : roof);
}

/** Tower outlines. `form` picks one for the landmarks; the rest draw by lot. */
const FORMS = { slab: 3, notched: 2, chamfered: 2, setback: 2, wedge: 1, stepped: 0.7, pyramid: 0.7, lantern: 1.4 };

function raiseTower(build) {
  const { site, look, random, geometry, add, record, centre } = build;
  const { height } = site;
  const drawn = site.form ?? random.weighted(FORMS);
  // Set-backs shrink the outline about its middle, which would push a wing of an angled plan into the air.
  const form = encloses(site.ring, scaled(site.ring, centre, 0.6)) ? drawn : 'slab';
  const bounds = boundingRectangle(site.ring);
  const width = Math.min(bounds.width, bounds.depth);
  const base = Math.max(look.base, 5);
  const lobby = add(lobbyRecord(random, record));
  const crownColour = random.pick(CROWN_LIGHTS);
  const crownGlow = random.chance(0.6) ? random.between(0.7, 1.5) : 0;
  const crown = add({ ...record, glow: crownGlow, warmth: crownColour[0] >= crownColour[2] ? 0.7 : 0.05, lit: record.lit * 0.6 });
  const band = add(lit(crownColour, 1.5));
  // Light strips stand a third of a metre off the wall: any closer and the two flicker from afar.
  const proud = (outline) => scaled(outline, centre, 1 + 0.7 / width);
  const louvre = add({ ...LOUVRE_WALL, wall: record.wall.map((c) => c * 0.55), seed: record.seed });

  const podium = random.chance(0.4) && !site.form ? base + look.storey * 2 : 0;
  let ring = site.ring;
  if (podium) {
    shell(build, ring, GROUND, podium, lobby, { bay: 5, storey: 6, base: 0 });
    geometry.cap(ring, podium, build.roof);
    ring = scaled(ring, centre, 0.86);
  }
  const shape = form === 'notched' ? cutCorners(ring, width * 0.09, true) : form === 'chamfered' ? cutCorners(ring, width * 0.17) : ring;
  shell(build, shape, podium || GROUND, Math.max(podium, 0) + base, lobby, { bay: Math.max(4.5, look.bay), storey: 40, base: podium });
  let y = podium + base;

  const tier = (outline, top, facade = build.facade) => {
    // A floor of louvres part of the way up hides the machinery of a very tall building.
    if (top - y > 90) {
      const machines = y + (top - y) * 0.52;
      shell(build, outline, y, machines, facade);
      plainShell(build, scaled(outline, centre, 0.985), machines, machines + 5, louvre);
      shell(build, outline, machines + 5, top, facade);
    } else shell(build, outline, y, top, facade);
    geometry.cap(outline, top, build.roof);
    y = top;
  };
  const penthouse = (outline, share, rise) => {
    const inner = scaled(outline, centre, share);
    if (!encloses(outline, inner)) return;
    plainShell(build, inner, y, y + rise, louvre);
    geometry.cap(inner, y + rise, build.roof);
    y += rise;
  };
  const mast = (rise) => {
    if (!contains(site.ring, ...centre)) return;
    box(build, centre, bounds.along, 1.1, 1.1, y, y + rise * 0.6, build.trim);
    box(build, centre, bounds.along, 0.45, 0.45, y + rise * 0.6, y + rise, build.trim);
    y += rise;
  };

  if (form === 'setback') {
    tier(shape, height * random.between(0.5, 0.62));
    tier(scaled(shape, centre, 0.84), height * random.between(0.78, 0.86));
    tier(scaled(shape, centre, 0.68), height * 0.96, crown);
    penthouse(shape, 0.5, height * 0.04);
    if (height > 180) mast(height * 0.12);
  } else if (form === 'wedge') {
    // The roof is one slope from corner to corner.
    const angle = random.between(0, Math.PI * 2);
    const slope = random.between(0.35, 0.8);
    const lean = ([x, z]) => (x - centre[0]) * Math.cos(angle) + (z - centre[1]) * Math.sin(angle);
    const reach = Math.max(...shape.map((p) => Math.abs(lean(p))));
    const roofAt = (x, z) => height - slope * (reach + lean([x, z]));
    shell(build, shape, y, height, build.facade, { topAt: roofAt });
    geometry.cap(shape, height, louvre, true, roofAt);
    y = height;
  } else if (form === 'stepped') {
    // Gables that step up to a ridge, floodlit from their ledges.
    tier(shape, height * 0.76);
    for (const [share, top] of [[0.82, 0.85], [0.62, 0.92], [0.42, 0.97], [0.22, 1]]) tier(scaled(shape, centre, share), height * top, crown);
    mast(height * 0.05);
  } else if (form === 'pyramid') {
    tier(shape, height * 0.72);
    tier(scaled(shape, centre, 0.86), height * 0.88, crown);
    const cap = scaled(shape, centre, 0.86);
    const slope = add({ ...record, finish: FINISH.PLAIN, wall: record.wall.map((share) => share * 0.45), glow: 0.8 * Number(crownGlow > 0), gloss: 0.4, soil: 0, warmth: 0.6 });
    for (const [a, b] of edges(cap)) {
      const [c, d] = scaled([a, b], centre, 0.06);
      const [nx, nz] = outward([a, b]);
      geometry.quad(
        [[...lift(a, y), 0, 0], [...lift(b, y), lengthOf([a, b]), 0], [...lift(c, height), 0, 10], [...lift(d, height), 1, 10]],
        [nx * 0.7, 0.7, nz * 0.7], 1, 1, slope,
      );
    }
    y = height;
    mast(height * 0.05);
  } else if (form === 'lantern') {
    // A glass screen stands above the roof and glows at night.
    tier(shape, height * 0.955);
    const screen = add({ ...record, wall: [0.4, 0.42, 0.44], glow: 1.1, warmth: crownColour[0] >= crownColour[2] ? 0.7 : 0.05, lit: 1, blinds: 1, roomDepth: 2 });
    shell(build, shape, y, height, screen, { storey: 5 });
    plainShell(build, proud(shape), height - 0.7, height, band);
    y = height;
  } else {
    tier(shape, height * 0.965);
    if (random.chance(0.55)) plainShell(build, proud(shape), y - 1.3, y - 0.2, band);
    flatTop(build, shape, y);
    penthouse(shape, random.between(0.5, 0.8), Math.max(4, height * 0.035));
    if (height > 200 || random.chance(0.2)) mast(height * 0.1);
  }
  return y;
}

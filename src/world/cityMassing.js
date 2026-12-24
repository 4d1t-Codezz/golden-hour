import { FINISH } from './facadeRecords.js';
import { FLAT_ROOF, HEDGE, LOOKS, LOUVRE_WALL, METAL_TRIM, dressing, lobbyRecord, plainRecord } from './facadeLooks.js';
import { SURFACE } from './facadeSurfaces.js';
import { blockWalls } from './cityBlocks.js';
import { loadingDocks, shopFronts } from './cityStores.js';
import { boundingRectangle, centroid, contains, cutCorners, encloses, rectangle, scaled, widened } from './planShapes.js';
import { sceneryRandom } from './random.js';
import { GROUND, alongEdge, box, directionOf, edges, lengthOf, lift, lit, longestFront, outward, plainShell, shell, slab } from './wallParts.js';

const PARAPETS = [0.5, 0.95, 1.3];
const CROWN_LIGHTS = [[0.85, 0.93, 1], [1, 0.78, 0.5], [0.35, 0.55, 1], [1, 1, 1], [0.7, 0.4, 1]];

/** Records every building shares. */
export const buildingRecords = (add) => ({ trim: add(METAL_TRIM), roof: add(FLAT_ROOF), hedge: add(HEDGE) });

/**
 * Turns one planned building into surfaces. `add(options)` files a facade record and returns its
 * number; `shared` comes from buildingRecords(). Returns the highest point, for aviation lights.
 * `detail` gets the parts too small to see from afar, so that they can be left out there.
 *
 * site: { ring, height, look, seed, form, near, front, room }. `near` buildings stand by the freeway
 * and get relief that is only worth its triangles there; `front` is the plan direction of the road,
 * and `room` the metres to the nearest kerb, where that is close.
 */
export function raiseBuilding(site, { geometry, detail, add, shared }) {
  const random = sceneryRandom(site.seed * 7919 + 17);
  const look = LOOKS[site.look](random);
  const record = { ...look.record, ...dressing(site.look, look, sceneryRandom(site.seed * 131 + 7)), seed: site.seed % 997 };
  if (record.lampHeight > 0) record.lampHeight = Math.min(record.lampHeight, site.height - 0.7);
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

function flatTop(build, ring, y, height) {
  const { site, look, geometry } = build;
  if (!site.near && y < 40) {
    geometry.cap(ring, y, build.roof);
    return y;
  }
  plainShell(build.small, ring, y, y + height, build.plain);
  if (site.near && look.core) slab(build.small, widened(ring, 0.4), y + height - 0.5, y + height + 0.06, build.plain);
  else if (site.near) plainShell(build.small, scaled(ring, build.centre, 1.004), y + height - 0.14, y + height + 0.06, build.trim);
  geometry.cap(ring, y + height * 0.6, build.roof);
  return y + height;
}

/** Cooling units stand in a row behind the parapet toward the freeway, where they show. */
const COOLING_UNIT = { spacing: 11, most: 5 };
/** Machine rooms are no longer than this, however large the roof. */
const PLANT_ROOM = [12, 9];
/** Blocks lower than this have stairs rather than lifts. */
const LIFT_FROM = 15;

/** Stair heads and plant rooms, set back from the edge but tall enough to show, and cooling units. */
function rooftopPlant(build, ring, y) {
  const { site, look, random, add } = build;
  const bounds = boundingRectangle(ring);
  if (!bounds || Math.min(bounds.width, bounds.depth) < 11) return y;
  const wall = add({ ...LOUVRE_WALL, seed: site.seed % 997, wall: random.chance(0.5) ? build.record.wall : [0.3, 0.31, 0.31] });
  let top = y;
  const stand = (centre, along, width, depth, rise) => {
    if (!encloses(ring, rectangle(centre, along, width, depth))) return;
    box(build, centre, along, width, depth, y - 0.5, y + rise, wall, build.roof);
    top = Math.max(top, y + rise);
  };
  const edge = site.near && longestFront(build);
  if (edge) {
    const units = Math.min(COOLING_UNIT.most, Math.max(2, Math.round(lengthOf(edge) / COOLING_UNIT.spacing)));
    for (let unit = 0; unit < units; unit++) {
      const at = ((unit + random.between(0.25, 0.75)) * lengthOf(edge)) / units;
      stand(alongEdge(edge, at, -random.between(5.5, 8)), directionOf(edge), random.between(2.2, 4), random.between(1.8, 2.4), random.between(1.2, 1.9));
    }
  }
  if (site.near && (look.shops || look.docks)) return top;
  if (edge && y > LIFT_FROM && lengthOf(edge) > 24) liftHouse(edge);
  const [width, depth] = [bounds.width, bounds.depth].map((size, i) => Math.min(PLANT_ROOM[i], size * random.between(0.2, 0.42)));
  const u = random.between(-0.26, 0.26) * bounds.width;
  const v = random.between(-0.2, 0.2) * bounds.depth;
  const centre = [bounds.centre[0] + bounds.along[0] * u - bounds.along[1] * v, bounds.centre[1] + bounds.along[1] * u + bounds.along[0] * v];
  stand(centre, bounds.along, width, depth, random.between(2.2, 4.4));
  return top;

  /** The head of the lifts: near enough to the front to show from the freeway, with aerials on it. */
  function liftHouse(front) {
    const own = sceneryRandom(site.seed * 53 + 11);
    const [across, deep, rise] = [own.between(8, 13), own.between(5, 6.5), own.between(4.4, 5.6)];
    const at = lengthOf(front) * own.between(0.25, 0.75);
    const before = top;
    stand(alongEdge(front, at, -(1.6 + deep / 2)), directionOf(front), across, deep, rise);
    if (top === before) return;
    const lid = top;
    for (let aerial = own.pick([0, 2, 3, 4]); aerial > 0; aerial--) {
      const foot = alongEdge(front, at + own.between(-0.45, 0.45) * across, -own.between(2, deep + 1));
      box(build, foot, directionOf(front), 0.12, 0.12, lid, lid + own.between(1.8, 5), build.trim);
    }
  }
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

function raiseBlock(build) {
  const { site, look, random } = build;
  const { ring } = site;
  const top = site.height;
  const parapet = random.pick(PARAPETS);
  if (look.shops) shopFronts(build, top, parapet);
  else if (look.docks) loadingDocks(build, top, parapet);
  else blockWalls(build, top, parapet);
  const roof = flatTop(build, ring, top, parapet);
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
    flatTop(build, shape, y, random.pick(PARAPETS));
    penthouse(shape, random.between(0.5, 0.8), Math.max(4, height * 0.035));
    if (height > 200 || random.chance(0.2)) mast(height * 0.1);
  }
  return y;
}

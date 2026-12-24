import { blankRecord, dockRecord, plainRecord, secondCladding, shopFrontRecord } from './facadeLooks.js';
import { SHOP_SIGNS, STORE_SIGNS } from './citySigns.js';
import { SURFACE } from './facadeSurfaces.js';
import { oriented, rectangle } from './planShapes.js';
import { GROUND, alongEdge, course, directionOf, edges, facesAway, facesRoad, frontEdges, lengthOf, lit, outward, plainShell, slab, wall, wallSign } from './wallParts.js';
import { SECTION, divide, standForward } from './wallSections.js';

/** Paint on portals, canopies and the band round a store. */
const ACCENTS = [[0.4, 0.1, 0.07], [0.045, 0.085, 0.165], [0.06, 0.15, 0.095], [0.45, 0.29, 0.1], [0.5, 0.48, 0.43], [0.12, 0.12, 0.125]];

const DOOR_PAINT = [[0.2, 0.21, 0.22], [0.07, 0.075, 0.08], [0.32, 0.31, 0.28], [0.05, 0.08, 0.13]];

const PIER = { width: 0.7, depth: 0.24, spacing: 9.5 };
const PIPE = { width: 0.18, depth: 0.16, spacing: 13 };

/** Upright strips that stand off a wall at about every `spacing` metres, on the joints between its bays. */
function uprights(build, edge, top, { width, depth, spacing }, record) {
  const length = lengthOf(edge);
  const bays = Math.max(1, Math.round(length / build.look.bay));
  const gaps = Math.max(2, Math.round(length / spacing));
  const joints = new Set(Array.from({ length: gaps - 1 }, (_, i) => Math.round(((i + 1) * bays) / gaps)));
  for (const joint of joints) {
    if (joint === 0 || joint === bays) continue;
    const from = (joint * length) / bays - width / 2;
    const corners = [alongEdge(edge, from), alongEdge(edge, from, depth), alongEdge(edge, from + width, depth), alongEdge(edge, from + width)];
    for (let side = 0; side < 3; side++) build.geometry.band(corners[side], corners[side + 1], GROUND, top - 0.3, record);
  }
}

/** A steel door under the first lamp of a wall, in a frame that stands off it. */
function serviceDoor(build, edge) {
  const { add, geometry, record, trim } = build;
  const middle = record.lampEvery / 2;
  if (!record.lampHeight || lengthOf(edge) < middle + 1.5) return;
  const door = add({ ...plainRecord(record), wall: DOOR_PAINT[record.seed % DOOR_PAINT.length], surface: SURFACE.STUCCO });
  for (const [half, height, out, finish] of [[0.68, 2.3, 0.09, trim], [0.56, 2.18, 0.13, door]]) {
    geometry.band(alongEdge(edge, middle - half, out), alongEdge(edge, middle + half, out), GROUND, height, finish);
  }
}

/**
 * Keeps a long wall without windows from reading as a blank slab: a darker foot, a painted band
 * under the parapet, downpipes and, on masonry, piers. Walls that face away from the freeway go
 * without, and distant buildings are dressed on the front only.
 */
function dressBlindWall(build, edge, top, { band, footed = true, piers = false }) {
  const { site, add, record } = build;
  if (lengthOf(edge) < 8 || (site.near ? facesAway(edge, site.front) : !facesRoad(edge, site.front))) return;
  if (footed) course(build, edge, GROUND, 0.95, 0.07, add({ ...plainRecord(record), wall: record.wall.map((c) => c * 0.5) }));
  course(build, edge, top - 0.95, top - 0.3, 0.1, band);
  if (!site.near) return;
  serviceDoor(build, edge);
  if (piers) uprights(build, edge, top, PIER, build.plain);
  uprights(build, edge, top, PIPE, build.trim);
}

/** The parts of a store or warehouse that stand forward: how far, how high, and in what cladding. */
function sectionStyle({ random, record, add }, top, parapet) {
  const cladding = blankRecord(record, secondCladding(random, record));
  return {
    size: { out: random.between(0.6, 1), depth: SECTION.depth },
    head: top + parapet + random.between(0.4, 1.1),
    cladding,
    blank: add(cladding),
    plain: add(plainRecord(cladding)),
  };
}

/** A stretch of blank panels that stands forward and above the roof. Returns its front edge. */
function forwardPanels(build, edge, stretch, bottom, style) {
  const face = standForward(build, edge, stretch, style.size, style.head, style.plain);
  wall(build, face, bottom, style.head, style.blank);
  return face;
}

/** Shops: a row of small ones under a canopy, or one big store with a portal. */
export function shopFronts(build, top, parapet) {
  const { random, add, record, site } = build;
  const paint = random.pick(ACCENTS);
  const kit = {
    paint,
    glass: add(shopFrontRecord(random, record)),
    accent: add({ ...plainRecord(record), wall: paint }),
    underside: add(lit([1, 0.86, 0.66], 0.5)),
    glow: random.between(1.5, 2.6),
    sill: Math.min(3.6, top * 0.55),
  };
  const isWide = site.ring.length < 9 && top > 7;
  for (const edge of edges(site.ring)) {
    const length = lengthOf(edge);
    if (length < 8 || !facesRoad(edge, site.front)) {
      wall(build, edge, GROUND, top, build.facade);
      dressBlindWall(build.small, edge, top, { band: kit.accent, piers: true });
      continue;
    }
    const stretches = divide(build, edge, true);
    if (isWide) bigStore(build, edge, stretches, top, parapet, kit);
    else smallShops(build, edge, stretches, top, parapet, kit);
  }
}

/** Blank walls with a tall entrance bay pushed forward. */
function bigStore(build, edge, stretches, top, parapet, kit) {
  const { random } = build;
  const length = lengthOf(edge);
  let parts = stretches;
  if (parts.length === 1) {
    const door = Math.min(16, length * 0.34);
    const from = length * random.between(0.35, 0.65) - door / 2;
    parts = [{ kind: 'flush', from: 0, to: from }, { kind: 'middle', from, to: from + door }, { kind: 'flush', from: from + door, to: length }];
  }
  const style = parts.some(({ kind }) => kind === 'forward') && sectionStyle(build, top, parapet);
  for (const part of parts) {
    if (part.kind === 'middle') portal(build, edge, part, top, kit);
    else if (part.kind === 'forward') course(build.small, forwardPanels(build, edge, part, GROUND, style), GROUND, 0.95, 0.07, style.plain);
    else {
      const face = [alongEdge(edge, part.from), alongEdge(edge, part.to)];
      wall(build, face, GROUND, top, build.facade);
      dressBlindWall(build.small, face, top, { band: kit.accent, piers: true });
    }
  }
}

function portal(build, edge, { from, to }, top, { sill, accent, underside, glass, paint }) {
  const { geometry } = build;
  const width = to - from;
  const ring = rectangle(alongEdge(edge, (from + to) / 2, 1.1), directionOf(edge), width, 2.6);
  plainShell(build, ring, sill + 0.5, top + 1.7, accent);
  geometry.cap(ring, sill + 0.5, underside, false);
  geometry.cap(ring, top + 1.7, build.roof);
  geometry.wall(alongEdge(edge, from, 0.25), alongEdge(edge, to, 0.25), GROUND, sill + 0.5, glass, { bays: Math.max(2, Math.round(width / 4)), storeys: 1 });
  wallSign(build, edges(ring).find((side) => facesRoad(side, outward(edge))), width / 2, Math.min(width * 0.84, 14), sill + 1.1, STORE_SIGNS, paint, 2);
}

/** A row of small shops under one canopy, some behind a taller front of their own. */
function smallShops(build, edge, stretches, top, parapet, { sill, glass, accent, glow }) {
  const { random, geometry, record } = build;
  const length = lengthOf(edge);
  const style = stretches.length > 1 && sectionStyle(build, top, parapet);
  const frontage = random.between(9, 13);
  // Every trade once, as far as they go round.
  let trades = SHOP_SIGNS;
  for (const part of stretches) {
    const isFlush = part.kind === 'flush';
    const face = isFlush ? [alongEdge(edge, part.from), alongEdge(edge, part.to)] : forwardPanels(build, edge, part, sill, style);
    const width = part.to - part.from;
    geometry.wall(...face, GROUND, sill, glass, { bays: Math.max(1, Math.round(width / 4.6)), storeys: 1 });
    if (isFlush) wall(build, face, sill, top, build.facade);
    const shops = Math.max(1, Math.round(width / frontage));
    for (let shop = 0; shop < shops; shop++) {
      const taken = wallSign(build, face, ((shop + 0.5) * width) / shops, Math.min(7.5, (width / shops) * 0.72), sill + 0.55, trades, isFlush ? record.wall : style.cladding.wall, glow);
      trades = trades.length > 1 ? trades.filter((sign) => sign !== taken) : SHOP_SIGNS;
    }
  }
  slab(build.small, oriented([edge[0], edge[1], alongEdge(edge, length, 2.3), alongEdge(edge, 0, 2.3)]), sill, sill + 0.35, accent);
}

/** A warehouse: roll-up doors along the side toward the freeway, and a glazed front for the office. */
export function loadingDocks(build, top, parapet) {
  const { site, geometry, add, random, record } = build;
  const doors = add(dockRecord(random, record));
  const office = add(shopFrontRecord(random, record));
  const blank = add(blankRecord(record));
  const style = sectionStyle(build, top, parapet);
  const paint = random.pick(ACCENTS);
  const stripe = add({ ...plainRecord(record), wall: paint });
  const dock = Math.min(5.2, top * 0.7);
  const hasFront = frontEdges(build).length > 0;

  const loadingBay = (face) => {
    geometry.wall(...face, GROUND, dock, doors, { bays: Math.max(1, Math.round(lengthOf(face) / 5.2)), storeys: 1 });
    wall(build, face, dock, top, blank);
    dressBlindWall(build.small, face, top, { band: stripe, footed: false });
  };
  const officeFront = (edge, part) => {
    const face = forwardPanels(build, edge, part, dock, style);
    const width = lengthOf(face);
    geometry.wall(...face, GROUND, dock, office, { bays: Math.max(1, Math.round(width / 4)), storeys: 1 });
    slab(build.small, oriented([...face, alongEdge(face, width, 1.7), alongEdge(face, 0, 1.7)]), dock - 1.5, dock - 1.2, stripe);
    const sign = Math.min(width * 0.8, (style.head - dock - 0.5) * 5);
    if (sign > 4 && random.chance(0.7)) wallSign(build, face, width / 2, sign, dock + 0.35, STORE_SIGNS, style.cladding.wall, 2);
  };
  for (const edge of edges(site.ring)) {
    const length = lengthOf(edge);
    if (length <= 24 || !(facesRoad(edge, site.front) || !hasFront)) {
      wall(build, edge, GROUND, top, facesAway(edge, site.front) ? blank : build.facade);
      dressBlindWall(build.small, edge, top, { band: stripe });
      continue;
    }
    let parts = divide(build, edge, true);
    // Offices at one end of a short side.
    const split = Math.min(14, length * 0.25);
    if (parts.length === 1) parts = [{ kind: 'middle', from: 0, to: split }, { kind: 'flush', from: split, to: length }];
    for (const part of parts) {
      if (part.kind === 'middle') officeFront(edge, part);
      else if (part.kind === 'forward') course(build.small, forwardPanels(build, edge, part, GROUND, style), top - 0.95, top - 0.3, 0.1, stripe);
      else loadingBay([alongEdge(edge, part.from), alongEdge(edge, part.to)]);
    }
  }
}

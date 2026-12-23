import { dockRecord, plainRecord, shopFrontRecord } from './facadeLooks.js';
import { FINISH } from './facadeRecords.js';
import { SHOP_SIGNS, STORE_SIGNS } from './citySigns.js';
import { oriented, rectangle } from './planShapes.js';
import { GROUND, alongEdge, directionOf, edges, facesAway, facesRoad, frontEdges, lengthOf, lit, outward, plainShell, slab, wall, wallSign } from './wallParts.js';

/** Paint on portals, canopies and the band round a store. */
const ACCENTS = [[0.4, 0.1, 0.07], [0.045, 0.085, 0.165], [0.06, 0.15, 0.095], [0.45, 0.29, 0.1], [0.5, 0.48, 0.43], [0.12, 0.12, 0.125]];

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

/** Shops: a row of small ones under a canopy, or one big store with a portal. */
export function shopFronts(build, top) {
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

/** A warehouse: offices at one end of the side toward the freeway, roll-up doors along the rest. */
export function loadingDocks(build, top) {
  const { site, geometry, add, random, record } = build;
  const doors = add(dockRecord(random, record));
  const office = add(shopFrontRecord(random, record));
  const dock = Math.min(5.2, top * 0.7);
  const hasFront = frontEdges(build).length > 0;
  const stripe = add({ ...plainRecord(record), wall: random.pick(ACCENTS) });
  for (const edge of edges(site.ring)) {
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
}

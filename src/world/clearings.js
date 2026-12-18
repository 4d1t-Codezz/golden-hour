import { sharedUniforms } from '../render/sharedLighting.js';

/**
 * A meadow on the sun side of the start grid. The title screen and the garage show the car parked
 * at the start, and with trees between it and the low sun the car sat in flat shade: the paint,
 * the livery and the reflections all read dull. Clearing the ground toward the sun keeps the
 * parked car in direct light while the forest still frames it on the other sides.
 */
export const START_CLEARING = Object.freeze({
  // Disc centre, metres from the start pose toward the sun.
  centre: 20,
  radius: 28,
  get reach() {
    return this.centre + this.radius;
  },
});

/** The clearing as a disc { x, z, radius } in world metres. */
export function startClearingDisc(track, sunDir = sharedUniforms.uSunDir.value) {
  const start = track.startPose;
  const horizontal = Math.hypot(sunDir.x, sunDir.z) || 1;
  return {
    x: start.x + (sunDir.x / horizontal) * START_CLEARING.centre,
    z: start.z + (sunDir.z / horizontal) * START_CLEARING.centre,
    radius: START_CLEARING.radius,
  };
}

/** Returns (x, z) => true where nothing should grow because it would shade the start grid. */
export function startClearing(track, sunDir = sharedUniforms.uSunDir.value) {
  const disc = startClearingDisc(track, sunDir);
  const radiusSq = disc.radius * disc.radius;
  return (x, z) => (x - disc.x) ** 2 + (z - disc.z) ** 2 < radiusSq;
}

/**
 * The lakeside road runs on a slope about 55 m in from the shore and some 30 m above the water.
 * Woods on that slope walled the road in, so the section named after the lake showed only trees.
 * The slope round the lake is kept
 * as an open meadow, with a few trees left standing so it does not look mown, and the road keeps
 * its verge trees so the corridor still has a near edge.
 */
export const LAKE_MEADOW = Object.freeze({
  // How far beyond the bounding radius of open water the meadow reaches.
  beyondBounds: 45,
  // Starts this far inside the nominal shore (the shoreline wobbles inward too).
  insideNominal: 40,
  // Share of trees that stay standing in the meadow.
  keepShare: 0.12,
  // Metres from the road centre-line (terrain.roadDistanceAt) inside which trees grow as usual:
  // the carriageway plus a few metres of verge. Only on the side away from the lake.
  verge: 11,
  // Out to this radius from the lake centre, ground between the road and the lake stays open.
  // The road skirts the lake and the chase camera looks along it, so the water is only in view
  // where the road approaches it, from up to this far out.
  viewReach: 800,
});

/** Deterministic 0..1 hash of a position, so the same trees survive every load. */
function positionHash(x, z) {
  const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return h - Math.floor(h);
}

/**
 * The meadow's ring { x, z, inner, outer } round the lake centre, or null without a lake. Its
 * outer edge reaches the view corridor, so the ground shader paints all of it as grass.
 */
export function lakeMeadowRing(lake) {
  if (!lake) return null;
  return {
    x: lake.cx,
    z: lake.cz,
    inner: lake.nominalRadius - LAKE_MEADOW.insideNominal,
    outer: LAKE_MEADOW.viewReach,
  };
}

/**
 * Returns (x, z) => true where the lake meadow keeps the ground open. With `track`, the ground
 * between the road and the lake is open out to LAKE_MEADOW.viewReach, verge included.
 */
export function lakeShoreMeadow(lake, terrain, track = null) {
  const ring = lakeMeadowRing(lake);
  if (!ring) return () => false;
  const shoreRing = lake.radius + LAKE_MEADOW.beyondBounds;
  const lakeSideOfRoad = (x, z, r) => {
    if (!track) return false;
    const road = track.pointAt(track.project(x, z).s);
    return r < Math.hypot(road.x - ring.x, road.z - ring.z);
  };
  return (x, z) => {
    const r = Math.hypot(x - ring.x, z - ring.z);
    if (r < ring.inner || r > ring.outer) return false;
    const lakeSide = lakeSideOfRoad(x, z, r);
    if (r > shoreRing && !lakeSide) return false;
    if (!lakeSide && terrain.roadDistanceAt(x, z) < LAKE_MEADOW.verge) return false;
    return positionHash(x, z) >= LAKE_MEADOW.keepShare;
  };
}

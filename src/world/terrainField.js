/**
 * Pure (no three.js, no DOM) helpers behind the terrain: deterministic noise, the road distance
 * field, the height function and exact sampling of the triangulated height grid. Kept separate so
 * they can be unit tested in node.
 */

// Two 3.7 m lanes plus narrow paved margins: a mountain road, not a highway. At 11 m wide the
// asphalt filled half the frame and pushed the forest walls out of the chase view.
export const ROAD_HALF_WIDTH = 4.0;
/** Terrain sits this far below the road so the road ribbon never z-fights with it. */
export const SHOULDER_DEPTH = 0.06;
/**
 * Coarse grid vertices stay on the road plane out to this distance from the centreline. It must
 * exceed the road half width plus one terrain cell diagonal (10 m grid -> 14.1 m), otherwise a
 * rising vertex could poke a triangle up through the road surface.
 */
export const FLAT_SHOULDER = 19;

/**
 * The road is a shelf cut into the land: where the land is higher a bank rises from just past the
 * gutter, where it is lower an embankment falls away beyond the verge. The bank starts here
 * (metres from the centreline), leaving room for the gutter, curb and guardrail posts...
 */
export const BANK_START = 7;
/** ...and has reached its full height here. */
export const BANK_FULL = 12;
/** Between these distances the road-shaped ground hands over to the open landscape. */
const BLEND_START = 35;
const BLEND_END = 95;
/** Soft limits on cut height and fill depth so steep land gives tall banks rather than cliffs. */
const MAX_CUT_HEIGHT = 12;
const MAX_FILL_DEPTH = 11;
/** The town sits on a levelled site: its cut and fill stay this small. */
const TOWN_LEVELLING = 1.5;
/** Minimum rock above the road inside a tunnel. */
export const TUNNEL_COVER = 15;
/** Distance inside a portal over which the hillside closes over the tunnel tube. */
const PORTAL_RAMP = 14;
/** Distance from an abutment over which the land falls away from a bridge deck... */
const ABUTMENT_RAMP = 18;
/** ...and how fast the guaranteed clearance under the deck grows with distance from the abutment. */
const DECK_CLEARANCE_GROWTH = 0.5;
const MAX_DECK_CLEARANCE = 25;

function hash2(ix, iz, seed) {
  let h = Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Smooth value noise in [-1, 1]. */
export function valueNoise2D(x, z, seed = 0) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  const top = a + (b - a) * ux;
  const bottom = c + (d - c) * ux;
  return (top + (bottom - top) * uz) * 2 - 1;
}

/** Fractal sum normalised to roughly [-1, 1]. Each octave is rotated to hide the lattice axes. */
export function fbm2D(x, z, octaves = 5, seed = 0) {
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(px, pz, seed + i * 17) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    const rx = px * 1.6 - pz * 1.2;
    pz = px * 1.2 + pz * 1.6;
    px = rx + 3.7;
  }
  return sum / norm;
}

export function smoothstep(edge0, edge1, x) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * Grid of distances (metres) from each node to the nearest point of a polyline, capped at
 * `maxDistance`. Each polyline segment only stamps the nodes inside its bounding box grown by
 * `maxDistance`, so the cost scales with road length rather than with the terrain area squared.
 */
export function buildRoadDistanceField(samplesXZ, { extent, cellSize, maxDistance, closed = true }) {
  const cells = Math.round((extent * 2) / cellSize);
  const size = cells + 1;
  const data = new Float32Array(size * size).fill(maxDistance);
  const sampleCount = samplesXZ.length / 2;
  const segmentCount = closed ? sampleCount : sampleCount - 1;

  for (let s = 0; s < segmentCount; s++) {
    const ax = samplesXZ[s * 2];
    const az = samplesXZ[s * 2 + 1];
    const next = (s + 1) % sampleCount;
    const bx = samplesXZ[next * 2];
    const bz = samplesXZ[next * 2 + 1];
    const abx = bx - ax;
    const abz = bz - az;
    const abLenSq = abx * abx + abz * abz || 1e-12;

    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - maxDistance + extent) / cellSize));
    const i1 = Math.min(cells, Math.ceil((Math.max(ax, bx) + maxDistance + extent) / cellSize));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - maxDistance + extent) / cellSize));
    const j1 = Math.min(cells, Math.ceil((Math.max(az, bz) + maxDistance + extent) / cellSize));

    for (let j = j0; j <= j1; j++) {
      const pz = j * cellSize - extent;
      for (let i = i0; i <= i1; i++) {
        const px = i * cellSize - extent;
        const t = Math.min(Math.max(((px - ax) * abx + (pz - az) * abz) / abLenSq, 0), 1);
        const qx = ax + abx * t;
        const qz = az + abz * t;
        const dx = px - qx;
        const dz = pz - qz;
        const dist = Math.sqrt(dx * dx + dz * dz);
        const index = j * size + i;
        if (dist < data[index]) data[index] = dist;
      }
    }
  }
  return { data, size, cellSize, extent, maxDistance };
}

/** Bilinear lookup into a field produced by buildRoadDistanceField (clamped at the borders). */
export function sampleDistanceField(field, x, z) {
  return sampleFieldValues(field, field.data, x, z);
}

/** Bilinear lookup of any per-node array laid out like the distance field. */
export function sampleFieldValues(field, data, x, z) {
  const { size, cellSize, extent } = field;
  const gx = Math.min(Math.max((x + extent) / cellSize, 0), size - 1.000001);
  const gz = Math.min(Math.max((z + extent) / cellSize, 0), size - 1.000001);
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const fx = gx - i;
  const fz = gz - j;
  const k = j * size + i;
  const top = data[k] + (data[k + 1] - data[k]) * fx;
  const bottom = data[k + size] + (data[k + size + 1] - data[k + size]) * fx;
  return top + (bottom - top) * fz;
}

/** value soft-limited to `cut` above zero and `fill` below it. */
export function softLimit(value, cut, fill) {
  const limit = value > 0 ? cut : fill;
  return limit * Math.tanh(value / limit);
}

/**
 * Land height before the road shapes it: the regional landscape with the lake and river beds
 * cut in. Near an ordinary road the water carve fades out so a river never undercuts the
 * embankment; under a bridge it applies in full, which is what makes the gorge.
 */
export function freeGroundHeight(regional, bed, roadDistance, kind) {
  if (!(bed < regional)) return regional;
  const weight = kind === 'bridge' ? 1 : smoothstep(15, 30, roadDistance);
  return regional + (bed - regional) * weight;
}

/**
 * Ground height next to the road.
 *
 * `road` describes the nearest road point: { distance, lateral (+ right), centreHeight, bankTan,
 * kind, inside } where `inside` is how far that point lies inside its section from the nearer
 * end (only used on bridges and tunnels). `free` is freeGroundHeight. `coarse` selects the grid
 * version, which stays on the road plane out to FLAT_SHOULDER; the fine bank strip uses the
 * natural shape, with the cut starting at BANK_START.
 *
 * Close to the road the ground is the road plane carried out sideways plus a soft-limited cut or
 * fill toward the free land; further out it blends into the free land. Inside a tunnel the land
 * is kept at least TUNNEL_COVER above the road; under a bridge it is kept below the deck. Both
 * ramp in from the portals / abutments, where the ground meets the road.
 */
export function roadsideGroundHeight(road, free, coarse) {
  const { distance, lateral, centreHeight, bankTan, kind } = road;
  // The road plane, carried sideways: triangles that straddle the road then match its banking.
  const clamped = Math.max(-FLAT_SHOULDER, Math.min(FLAT_SHOULDER, lateral));
  const base = centreHeight - clamped * bankTan - SHOULDER_DEPTH;
  let near = base;
  if (!coarse || distance > FLAT_SHOULDER) {
    const levelling = kind === 'town' ? TOWN_LEVELLING : null;
    const rise = softLimit(free - base, levelling ?? MAX_CUT_HEIGHT, levelling ?? MAX_FILL_DEPTH);
    near = base + rise * smoothstep(BANK_START, BANK_FULL, distance);
  }
  if (kind === 'tunnel' || kind === 'bridge') {
    const inside = Math.max(0, road.inside);
    const structure =
      kind === 'tunnel'
        ? Math.max(free, centreHeight + TUNNEL_COVER)
        : Math.min(free, centreHeight - Math.min(MAX_DECK_CLEARANCE, inside * DECK_CLEARANCE_GROWTH));
    const anchored = 1 - smoothstep(0, kind === 'tunnel' ? PORTAL_RAMP : ABUTMENT_RAMP, inside);
    near = structure + (near - structure) * anchored;
  }
  return near + (free - near) * smoothstep(BLEND_START, BLEND_END, distance);
}

/** Road distance beyond which the road no longer shapes the land at all. */
export const ROADSIDE_REACH = BLEND_END;

/**
 * Height on the triangulated grid exactly as the GPU draws it. Each quad (i, j) is split along the
 * diagonal from (i+1, j) to (i, j+1); the terrain mesh index buffer uses the same split.
 */
export function sampleHeightGrid(heights, segments, extent, x, z) {
  const cellSize = (extent * 2) / segments;
  const gx = Math.min(Math.max((x + extent) / cellSize, 0), segments - 1e-6);
  const gz = Math.min(Math.max((z + extent) / cellSize, 0), segments - 1e-6);
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const fx = gx - i;
  const fz = gz - j;
  const row = segments + 1;
  const ha = heights[j * row + i];
  const hb = heights[j * row + i + 1];
  const hc = heights[(j + 1) * row + i];
  const hd = heights[(j + 1) * row + i + 1];
  if (fx + fz <= 1) return ha + fx * (hb - ha) + fz * (hc - ha);
  return hd + (1 - fx) * (hc - hd) + (1 - fz) * (hb - hd);
}

/** Tyre grip multiplier: full on tarmac, loose on the gravel shoulder, poor on grass. */
export function surfaceGripForDistance(roadDistance, halfWidth = ROAD_HALF_WIDTH) {
  const gravel = 0.79;
  const grass = 0.45;
  if (roadDistance <= halfWidth) return 1;
  const toGravel = smoothstep(halfWidth, halfWidth + 1.05, roadDistance);
  const toGrass = smoothstep(halfWidth + 2.5, halfWidth + 5, roadDistance);
  return 1 + (gravel - 1) * toGravel + (grass - gravel) * toGrass;
}

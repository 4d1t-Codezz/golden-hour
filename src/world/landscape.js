/**
 * Pure (no three.js, no DOM) design of the land the circuit runs through. The big shapes are
 * placed relative to the track pieces they belong to, so editing the plan moves them along:
 *   - a massif beside the switchbacks, with a ridge spur the tunnel passes under;
 *   - a river valley under the bridge that drains into a lake inside the loop;
 *   - a few hills inside the loop so the far side of the circuit is not one open view;
 *   - rolling hills everywhere, rising into higher ground toward the terrain border.
 * A smooth correction field then pulls the land toward the road's own elevation (except at the
 * bridge and tunnel, which are meant to leave the ground), so the road sits in the land instead
 * of on stilts or in trenches, while local slopes (the massif's flank) survive as cuts and drops.
 */
import { buildRoadDistanceField, fbm2D, sampleDistanceField, smoothstep } from './terrainField.js';

/** Half size of the square world (terrain, correction grids), centred on the origin. */
export const WORLD_EXTENT = 1800;
export const WATER_LEVEL = -2;
const LAKE_RADIUS = 230;
/** Shoreline wobble (metres); the lake's nominal radius plus this bounds all open water. */
const SHORE_WOBBLE = 34;
/** Gap between the lakeside road's centre-line and the nominal shore. */
const LAKE_ROAD_GAP = 55;
const RIVER_WIDTH = 18;
/** How far the carved river channel wanders either side of the published centre-line. */
const RIVER_WOBBLE = 8;
/** Shore radius multipliers: [amplitude, frequency, phase] per lobe. */
const LAKE_LOBES = [
  [0.17, 2, 0.6],
  [0.09, 3, 2.2],
];

function lakeShoreRadius(radius, angle) {
  let r = 1;
  for (const [amplitude, frequency, phase] of LAKE_LOBES) r += amplitude * Math.sin(frequency * angle + phase);
  return radius * r;
}

/** Corner-cutting subdivision: a polyline that rounds the control polygon's corners. */
export function chaikin(points, iterations) {
  let current = points;
  for (let n = 0; n < iterations; n++) {
    const next = [current[0]];
    for (let i = 0; i < current.length - 1; i++) {
      const [ax, az] = current[i];
      const [bx, bz] = current[i + 1];
      next.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    next.push(current[current.length - 1]);
    current = next;
  }
  return current;
}

const CORRECTION_CELL = 20;
/** Distance (metres) over which the road correction fades away from the road. */
const CORRECTION_DECAY = 280;
/** Land never sinks below this (smoothly): low ground is a valley floor, not a dry pit. */
const VALLEY_FLOOR = WATER_LEVEL + 2.5;

function pointAt(geometry, s) {
  const { samplesXZ, tangentsXZ, heights, spacing, count } = geometry;
  const i = ((Math.round(s / spacing) % count) + count) % count;
  return {
    x: samplesXZ[i * 2],
    z: samplesXZ[i * 2 + 1],
    tx: tangentsXZ[i * 2],
    tz: tangentsXZ[i * 2 + 1],
    h: heights[i],
  };
}

function pieceById(geometry, id) {
  const piece = geometry.pieces.find((p) => p.id === id);
  if (!piece) throw new Error(`track plan has no piece '${id}'`);
  return piece;
}

/** Distance from (x, z) to segment a-b and the parameter t of the closest point. */
function segmentDistance(x, z, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const t = Math.min(Math.max(((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz || 1e-12), 0), 1);
  return { distance: Math.hypot(x - ax - abx * t, z - az - abz * t), t };
}

export function polylineDistance(points, x, z) {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const { distance } = segmentDistance(x, z, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]);
    best = Math.min(best, distance);
  }
  return best;
}

/** Places the landmarks from the track's named pieces. */
export function placeLandmarks(geometry) {
  const hairpin1 = pieceById(geometry, 'hairpin1');
  const hairpin2 = pieceById(geometry, 'hairpin2');
  const legMiddle = pointAt(geometry, (hairpin1.end + hairpin2.start) / 2);
  const approach = pointAt(geometry, hairpin1.start);
  // The switchbacks climb toward the right of the approach: that is where the massif stands.
  const massif = {
    x: legMiddle.x - approach.tz * 420,
    z: legMiddle.z + approach.tx * 420,
    height: 250,
    radius: 300,
  };

  const tunnelPiece = pieceById(geometry, 'tunnel');
  const tunnelMid = pointAt(geometry, (tunnelPiece.start + tunnelPiece.end) / 2);
  // The ridge crosses the tunnel square-on and runs from beyond it into the massif.
  let px = -tunnelMid.tz;
  let pz = tunnelMid.tx;
  if ((massif.x - tunnelMid.x) * px + (massif.z - tunnelMid.z) * pz < 0) {
    px = -px;
    pz = -pz;
  }
  // From its free end, over the tunnel's middle, into the massif.
  const ridge = {
    points: [
      [tunnelMid.x - px * 380, tunnelMid.z - pz * 380],
      [tunnelMid.x, tunnelMid.z],
      [massif.x, massif.z],
    ],
    // Crest over the tunnel's middle, well above the tube.
    crest: tunnelMid.h + 75,
    width: 170,
  };
  // The ridge alone would leave the tube shallow near its ends; this shoulder of high ground
  // around the tunnel rises steeply just outside each portal, so both portals sit in a face.
  const tunnelStart = pointAt(geometry, tunnelPiece.start);
  const tunnelHill = {
    x: tunnelStart.x,
    z: tunnelStart.z,
    dx: tunnelStart.tx,
    dz: tunnelStart.tz,
    length: tunnelPiece.end - tunnelPiece.start,
    height: 55,
    width: 150,
  };

  const shore = pieceById(geometry, 'shore');
  const shorePoint = pointAt(geometry, (shore.start + shore.end) / 2);
  // Left of travel is the inside of the anticlockwise loop. The centre is placed so the lobed
  // shore keeps the same gap to the road whatever the lobe facing it.
  const toRoad = Math.atan2(-shorePoint.tz, shorePoint.tx);
  const gap = lakeShoreRadius(LAKE_RADIUS, toRoad) + LAKE_ROAD_GAP;
  const lake = {
    kind: 'lake',
    level: WATER_LEVEL,
    cx: shorePoint.x + shorePoint.tz * gap,
    cz: shorePoint.z - shorePoint.tx * gap,
    // Bounds all open water: the largest lobe plus the shoreline noise.
    radius: LAKE_RADIUS * (1 + LAKE_LOBES[0][0] + LAKE_LOBES[1][0]) + SHORE_WOBBLE,
    nominalRadius: LAKE_RADIUS,
  };

  const bridgePiece = pieceById(geometry, 'bridge');
  const bridgeMid = pointAt(geometry, (bridgePiece.start + bridgePiece.end) / 2);
  // Upstream is to the right of the bridge (outside the loop), downstream runs to the lake.
  const rx = -bridgeMid.tz;
  const rz = bridgeMid.tx;
  const control = [
    [bridgeMid.x + rx * 1400 + bridgeMid.tx * 160, bridgeMid.z + rz * 1400 + bridgeMid.tz * 160],
    [bridgeMid.x + rx * 950 - bridgeMid.tx * 120, bridgeMid.z + rz * 950 - bridgeMid.tz * 120],
    [bridgeMid.x + rx * 520 + bridgeMid.tx * 90, bridgeMid.z + rz * 520 + bridgeMid.tz * 90],
    [bridgeMid.x + rx * 160 - bridgeMid.tx * 10, bridgeMid.z + rz * 160 - bridgeMid.tz * 10],
    [bridgeMid.x - rx * 160 + bridgeMid.tx * 10, bridgeMid.z - rz * 160 + bridgeMid.tz * 10],
    [(bridgeMid.x - rx * 160 + lake.cx) / 2 + rx * 60, (bridgeMid.z - rz * 160 + lake.cz) / 2 + rz * 60],
    [lake.cx, lake.cz],
  ];
  const river = {
    kind: 'river',
    level: WATER_LEVEL,
    // Width of a ribbon at `level` that covers all open water; the carved channel is narrower
    // and wanders inside it, and the banks hide the rest of the ribbon.
    width: RIVER_WIDTH + RIVER_WOBBLE * 2 + 4,
    channelWidth: RIVER_WIDTH,
    points: chaikin(control, 4),
  };

  // Hills inside the loop (positions in the loop's own frame, which is centred on the origin),
  // so the far side of the circuit is hidden behind high ground instead of one open view.
  const hills = [
    { x: 150, z: -100, height: 105, radius: 210 },
    { x: -330, z: 330, height: 80, radius: 170 },
    { x: 560, z: -360, height: 70, radius: 160 },
    { x: -620, z: -180, height: 55, radius: 150 },
  ];

  return { massif, ridge, tunnelHill, lake, river, hills };
}

/** Rolling hills with a few crisp crests; amplitude roughly 0..40 m. */
function rollingHeight(x, z) {
  const broad = fbm2D(x / 430, z / 430, 4, 11) * 0.5 + 0.5;
  const detail = fbm2D(x / 90, z / 90, 3, 29);
  const crest = 1 - Math.abs(fbm2D(x / 260, z / 260, 3, 47));
  return broad * 38 + crest * crest * 16 + detail * 3.5;
}

function gaussian(distanceSq, radius) {
  return Math.exp(-distanceSq / (2 * radius * radius));
}

/**
 * Designed height before the road correction: rolling hills, the massif and its ridge, the hills
 * inside the loop and the rise toward the border. Water is carved separately (waterBedHeight).
 */
export function featureHeight(landmarks, x, z, extent) {
  const { massif, ridge, tunnelHill, hills } = landmarks;
  let h = rollingHeight(x, z);

  // Craggy massif: a broad dome whose upper part is broken up by ridged noise.
  const dm = (x - massif.x) ** 2 + (z - massif.z) ** 2;
  const dome = gaussian(dm, massif.radius);
  const crags = 1 - Math.abs(fbm2D(x / 160, z / 160, 4, 61));
  h += massif.height * dome * (0.75 + 0.35 * crags * crags);

  // Ridge spur: Gaussian cross-section, tapering off at its free end.
  const [free, middle, end] = ridge.points;
  const outer = segmentDistance(x, z, free[0], free[1], middle[0], middle[1]);
  const inner = segmentDistance(x, z, middle[0], middle[1], end[0], end[1]);
  const nearOuter = outer.distance < inner.distance;
  const distance = nearOuter ? outer.distance : inner.distance;
  const taper = nearOuter ? smoothstep(0, 0.7, outer.t) : 1;
  const ridgeNoise = 0.85 + 0.25 * fbm2D(x / 120, z / 120, 3, 67);
  h += (ridge.crest - 15) * taper * gaussian(distance * distance, ridge.width) * ridgeNoise;

  const along = (x - tunnelHill.x) * tunnelHill.dx + (z - tunnelHill.z) * tunnelHill.dz;
  const across = (x - tunnelHill.x) * tunnelHill.dz - (z - tunnelHill.z) * tunnelHill.dx;
  const shoulder = smoothstep(-70, 30, along) * smoothstep(-70, 30, tunnelHill.length - along);
  h += tunnelHill.height * shoulder * gaussian(across * across, tunnelHill.width);

  for (const hill of hills) {
    const d = (x - hill.x) ** 2 + (z - hill.z) ** 2;
    h += hill.height * gaussian(d, hill.radius) * (0.8 + 0.3 * fbm2D(x / 100, z / 100, 2, 71));
  }

  const border = smoothstep(extent * 0.72, extent, Math.max(Math.abs(x), Math.abs(z)));
  h += border * border * (80 + 50 * fbm2D(x / 300, z / 300, 2, 83));
  return h;
}

/**
 * Height the lake and river beds allow at (x, z) (Infinity where there is no water nearby). The
 * terrain takes the minimum of this and the land, so these profiles shape shores and gorges.
 */
export function waterBedHeight(landmarks, x, z, riverDistanceAt = (px, pz) => polylineDistance(landmarks.river.points, px, pz)) {
  const { lake, river } = landmarks;
  let bed = Infinity;

  const dl = Math.hypot(x - lake.cx, z - lake.cz);
  if (dl < lake.radius + 400) {
    const angle = Math.atan2(z - lake.cz, x - lake.cx);
    const shore = lakeShoreRadius(lake.nominalRadius, angle) + SHORE_WOBBLE * fbm2D(x / 140, z / 140, 3, 91);
    const offshore = dl - shore;
    // Shallow shelf near the shore, deeper further out; a gentle beach rising behind the shore.
    bed = offshore > 0 ? lake.level + offshore * 0.14 : lake.level - Math.min(9, -offshore * 0.09);
  }

  // The channel wanders a little around the published centre-line.
  const dr = Math.abs(riverDistanceAt(x, z) + RIVER_WOBBLE * fbm2D(x / 110, z / 110, 2, 97));
  if (dr < 400) {
    const half = river.channelWidth / 2;
    let profile;
    if (dr < half) profile = river.level - 2.5 * (1 - (dr / half) ** 2) - 0.3;
    // Steep rocky gorge just above the water, then the valley sides lean back.
    else if (dr < half + 22) profile = river.level - 0.3 + (dr - half) * 0.95;
    else profile = river.level - 0.3 + 22 * 0.95 + (dr - half - 22) * 0.42;
    bed = Math.min(bed, profile);
  }
  return bed;
}

/**
 * Field of (road elevation - designed height), equal to that residual on the road and harmonic
 * (a smooth membrane, the average of its neighbours) everywhere else, fading to zero at the
 * terrain border. Added to the designed height it puts the land at road level along the road
 * while keeping the designed slopes across it: the massif still rises on one side of the
 * switchbacks and falls away on the other. Bridge and tunnel samples are left free: the land
 * there must not follow the deck or the tube. Solved by successive over-relaxation on a coarse
 * grid, which takes a few tens of milliseconds.
 */
export function buildCorrectionField(geometry, landmarks, extent) {
  const { samplesXZ, heights, kinds, count } = geometry;
  const cell = CORRECTION_CELL;
  const size = Math.round((extent * 2) / cell) + 1;
  const data = new Float64Array(size * size);
  const fixed = new Uint8Array(size * size);
  const sums = new Float64Array(size * size);
  const counts = new Uint16Array(size * size);
  for (let i = 0; i < count; i++) {
    if (kinds[i] === 'bridge' || kinds[i] === 'tunnel') continue;
    const gi = Math.round((samplesXZ[i * 2] + extent) / cell);
    const gj = Math.round((samplesXZ[i * 2 + 1] + extent) / cell);
    if (gi <= 0 || gj <= 0 || gi >= size - 1 || gj >= size - 1) continue;
    const k = gj * size + gi;
    // The residual is taken at the node itself, where the field is going to be sampled.
    sums[k] += heights[i] - featureHeight(landmarks, gi * cell - extent, gj * cell - extent, extent);
    counts[k]++;
  }
  for (let k = 0; k < data.length; k++) {
    if (counts[k] > 0) {
      fixed[k] = 1;
      data[k] = sums[k] / counts[k];
    }
  }
  // Border nodes stay fixed at zero: far from the road the designed land is left as it is.
  for (let i = 0; i < size; i++) {
    fixed[i] = fixed[(size - 1) * size + i] = fixed[i * size] = fixed[i * size + size - 1] = 1;
  }
  // Screened (Helmholtz) rather than plain Laplace: the correction dies out over a few hundred
  // metres from the road, so a deep cut near the massif does not sink the whole region.
  const screening = 1 / (4 + (cell / CORRECTION_DECAY) ** 2);
  const omega = 1.9;
  for (let iteration = 0; iteration < 1500; iteration++) {
    let largest = 0;
    for (let j = 1; j < size - 1; j++) {
      for (let i = 1; i < size - 1; i++) {
        const k = j * size + i;
        if (fixed[k]) continue;
        const target = (data[k - 1] + data[k + 1] + data[k - size] + data[k + size]) * screening;
        const change = omega * (target - data[k]);
        data[k] += change;
        largest = Math.max(largest, Math.abs(change));
      }
    }
    if (largest < 0.005) break;
  }
  return { data: Float32Array.from(data), size, cellSize: cell, extent };
}

/** max(a, b) with the corner rounded over a band of width k (polynomial smooth maximum). */
export function smoothMax(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

/**
 * The complete landscape for a track geometry: landmarks, water bodies and the regional height
 * (designed land corrected toward the road, water not yet carved).
 */
export function designLandscape(geometry, extent) {
  const landmarks = placeLandmarks(geometry);
  const correction = buildCorrectionField(geometry, landmarks, extent);
  // Distance to the river's centre-line, stamped once on a grid: the exact polyline distance is
  // too slow for every terrain vertex.
  const riverField = buildRoadDistanceField(new Float32Array(landmarks.river.points.flat()), {
    extent,
    cellSize: 5,
    maxDistance: 400,
    closed: false,
  });
  const riverDistanceAt = (x, z) => sampleDistanceField(riverField, x, z);
  return {
    landmarks,
    water: [landmarks.lake, landmarks.river],
    regionalHeight: (x, z) => smoothMax(featureHeight(landmarks, x, z, extent) + sampleDistanceField(correction, x, z), VALLEY_FLOOR, 6),
    waterBedHeight: (x, z) => waterBedHeight(landmarks, x, z, riverDistanceAt),
  };
}

/**
 * Pure (no three.js, no DOM) geometry of the circuit: the authored piece plan, curvature
 * integration into a closed centre-line, elevation and banking profiles, and nearest-point
 * queries. Kept separate from track.js so it can be unit tested in node and reused by workers.
 *
 * Conventions shared with the rest of the game:
 *   - heading h: forward = (sin h, cos h) in (x, z); increasing h turns LEFT.
 *   - left of travel = (cos h, -sin h) = (tz, -tx); right = (-tz, tx).
 *   - lateral > 0 is right of travel; bank > 0 lowers the right side.
 */

export const SAMPLE_SPACING = 2;
/** Integration step of the centre-line, metres. Fine enough that resampling error is ~mm. */
const STEP = 0.25;
/** Curvature is box filtered over this length: straight-to-arc joints become clothoid ramps. */
const CURVATURE_RAMP = 26;
/** Elevation keys are joined linearly, then box filtered twice over this length (vertical curves). */
const ELEVATION_SMOOTHING = 90;
/** Superelevation: bank = -curvature * gain, capped. 0.035 rad is ~3.5 % cross fall. */
const BANK_GAIN = 3;
const MAX_BANK = 0.035;
const BANK_SMOOTHING = 40;
/** Fraction of the curvature-derived bank each kind of road gets. */
const BANK_FACTOR = { valley: 1, forest: 1, mountain: 1, tunnel: 0.4, bridge: 0.5, lakeside: 1, town: 0.1 };

export const SECTION_KINDS = ['forest', 'mountain', 'bridge', 'tunnel', 'town', 'lakeside', 'valley'];

/**
 * The circuit, piece by piece, as it is driven. `straight` is a length; `radius` + `angle`
 * (degrees, + = left) an arc. `h` is the road elevation at the end of the piece (keys between
 * are joined at constant grade before smoothing). `close` marks the two straights whose lengths
 * are solved so the loop closes exactly; one runs roughly north-south, the other east-west.
 * `id` names pieces the landscape design refers to.
 *
 * Start heading is -pi/2: on a map with x mirrored (left of travel drawn on the left) that is
 * "east", and the lap runs anticlockwise on that map with the lake and valley inside the loop.
 */
export const TRACK_PLAN = [
  // Start straight along the valley floor, with a gentle crest.
  { kind: 'valley', straight: 200, h: 2.5 },
  { kind: 'valley', straight: 160, h: 1.5 },
  { kind: 'valley', radius: 260, angle: 18 },
  { kind: 'valley', straight: 130, h: 4 },
  { kind: 'valley', radius: 220, angle: -18 },
  // Forest esses, gently climbing.
  { kind: 'forest', straight: 70 },
  { kind: 'forest', radius: 75, angle: 55 },
  { kind: 'forest', straight: 45 },
  { kind: 'forest', radius: 52, angle: -82 },
  { kind: 'forest', straight: 40 },
  { kind: 'forest', radius: 58, angle: 76 },
  { kind: 'forest', straight: 55 },
  { kind: 'forest', radius: 95, angle: -49 },
  { kind: 'forest', straight: 60 },
  { kind: 'forest', radius: 70, angle: 40 },
  { kind: 'forest', straight: 50 },
  { kind: 'forest', radius: 85, angle: -40 },
  { kind: 'forest', straight: 90, h: 16 },
  // Climb along the mountainside: massif uphill on the right, the valley dropping away on the left.
  { kind: 'mountain', radius: 140, angle: 80, id: 'traverse' },
  { kind: 'mountain', straight: 220, close: true },
  { kind: 'mountain', radius: 260, angle: -14 },
  { kind: 'mountain', radius: 200, angle: 14 },
  { kind: 'mountain', straight: 120, h: 44 },
  // Switchbacks up the massif's flank.
  { kind: 'mountain', radius: 26, angle: -180, h: 47, id: 'hairpin1' },
  { kind: 'mountain', straight: 170, h: 59 },
  { kind: 'mountain', radius: 28, angle: 180, h: 62, id: 'hairpin2' },
  { kind: 'mountain', straight: 260, h: 79 },
  { kind: 'mountain', radius: 110, angle: 35 },
  { kind: 'mountain', straight: 60, h: 80 },
  // Through the ridge.
  { kind: 'tunnel', straight: 460, h: 84, id: 'tunnel' },
  // Descent toward the river valley.
  { kind: 'mountain', straight: 40, h: 83.5 },
  { kind: 'mountain', radius: 120, angle: 50 },
  { kind: 'mountain', straight: 160 },
  { kind: 'mountain', radius: 85, angle: -35 },
  { kind: 'mountain', radius: 95, angle: 40 },
  { kind: 'mountain', straight: 60 },
  { kind: 'mountain', radius: 140, angle: -25 },
  { kind: 'mountain', straight: 80 },
  { kind: 'mountain', radius: 130, angle: 25 },
  { kind: 'mountain', straight: 60, h: 52 },
  // High bridge over the river.
  { kind: 'bridge', straight: 320, h: 50, id: 'bridge' },
  // Lakeside sweepers down to the shore.
  { kind: 'lakeside', radius: 200, angle: 20 },
  { kind: 'lakeside', straight: 200 },
  { kind: 'lakeside', radius: 400, angle: -12 },
  { kind: 'lakeside', straight: 120 },
  { kind: 'lakeside', radius: 350, angle: 12 },
  { kind: 'lakeside', straight: 180 },
  { kind: 'lakeside', radius: 150, angle: 30 },
  { kind: 'lakeside', straight: 150, id: 'shore' },
  { kind: 'lakeside', radius: 250, angle: -20 },
  { kind: 'lakeside', straight: 100 },
  { kind: 'lakeside', radius: 120, angle: 50 },
  { kind: 'lakeside', straight: 220 },
  { kind: 'lakeside', radius: 200, angle: 20 },
  { kind: 'lakeside', straight: 320, h: 6 },
  // A small town: flat streets and square corners.
  { kind: 'town', straight: 300, h: 7 },
  { kind: 'town', radius: 22, angle: 90 },
  { kind: 'town', straight: 160 },
  { kind: 'town', radius: 24, angle: -90 },
  { kind: 'town', straight: 330, h: 6 },
  // Back into the valley and the start line. The closing arc takes whatever angle is left.
  { kind: 'valley', radius: 160, angle: 'close' },
  { kind: 'valley', straight: 150, close: true, h: 0 },
];

export const START_HEADING = -Math.PI / 2;

const DEG = Math.PI / 180;

function pieceLength(piece) {
  return piece.straight !== undefined ? piece.straight : Math.abs(piece.angle * DEG) * piece.radius;
}

/** Fills in the closing arc's angle so the headings sum to exactly one anticlockwise turn. */
function resolveClosingAngle(plan) {
  let sum = 0;
  for (const piece of plan) if (piece.radius !== undefined && piece.angle !== 'close') sum += piece.angle;
  return plan.map((piece) => (piece.angle === 'close' ? { ...piece, angle: 360 - sum } : { ...piece }));
}

/** Circular moving average over `window` samples (rounded to an odd count). */
export function circularBoxFilter(values, window) {
  const n = values.length;
  const half = Math.max(0, Math.floor(window / 2));
  if (half === 0) return Float64Array.from(values);
  const count = half * 2 + 1;
  const out = new Float64Array(n);
  let sum = 0;
  for (let o = -half; o <= half; o++) sum += values[((o % n) + n) % n];
  for (let i = 0; i < n; i++) {
    out[i] = sum / count;
    sum += values[(i + half + 1) % n] - values[(((i - half) % n) + n) % n];
  }
  return out;
}

/**
 * Integrates the plan into a dense centre-line. Returns positions and headings every STEP metres
 * (the last point is the loop's end, which equals the start once the closure is solved) plus the
 * smoothed curvature and the piece boundaries in arc length.
 */
function integratePlan(plan) {
  const lengths = plan.map(pieceLength);
  const total = lengths.reduce((a, b) => a + b, 0);
  const n = Math.round(total / STEP);
  const step = total / n;
  const rawCurvature = new Float64Array(n);
  const pieceStarts = [];
  let s = 0;
  for (let p = 0; p < plan.length; p++) {
    pieceStarts.push(s);
    s += lengths[p];
  }
  const pieceCurvature = plan.map((piece) => (piece.radius !== undefined ? Math.sign(piece.angle) / piece.radius : 0));
  // Each step gets the length-weighted mean curvature of the pieces it overlaps, so every arc
  // turns through exactly its angle even though piece ends fall between steps.
  let p = 0;
  for (let i = 0; i < n; i++) {
    const from = i * step;
    const to = from + step;
    while (p < plan.length - 1 && from >= pieceStarts[p + 1]) p++;
    let sum = 0;
    for (let q = p; q < plan.length && pieceStarts[q] < to; q++) {
      const overlap = Math.min(to, pieceStarts[q] + lengths[q]) - Math.max(from, pieceStarts[q]);
      if (overlap > 0) sum += overlap * pieceCurvature[q];
    }
    rawCurvature[i] = sum / step;
  }
  // Box filtering keeps the integral, so every corner still turns through its full angle.
  const curvature = circularBoxFilter(rawCurvature, CURVATURE_RAMP / step);

  const xs = new Float64Array(n + 1);
  const zs = new Float64Array(n + 1);
  const headings = new Float64Array(n + 1);
  let heading = START_HEADING;
  let x = 0;
  let z = 0;
  for (let i = 0; i < n; i++) {
    xs[i] = x;
    zs[i] = z;
    headings[i] = heading;
    // Midpoint rule: advance along the heading halfway through the step.
    const mid = heading + curvature[i] * step * 0.5;
    x += Math.sin(mid) * step;
    z += Math.cos(mid) * step;
    heading += curvature[i] * step;
  }
  xs[n] = x;
  zs[n] = z;
  headings[n] = heading;
  return { xs, zs, headings, curvature, step, total, pieceStarts, lengths };
}

/**
 * Solves the lengths of the two `close` straights so the loop ends where it starts. Straights
 * keep their heading when their length changes, so the end point moves linearly with the two
 * unknowns; a couple of iterations absorb the discretisation.
 */
export function solveClosedPlan(sourcePlan = TRACK_PLAN) {
  let plan = resolveClosingAngle(sourcePlan);
  const closers = plan.map((piece, i) => (piece.close ? i : -1)).filter((i) => i >= 0);
  if (closers.length !== 2) throw new Error('the plan needs exactly two closing straights');
  for (let iteration = 0; iteration < 4; iteration++) {
    const line = integratePlan(plan);
    const n = line.xs.length - 1;
    const errorX = line.xs[n] - line.xs[0];
    const errorZ = line.zs[n] - line.zs[0];
    if (Math.hypot(errorX, errorZ) < 1e-6) return { plan, line };
    const directions = closers.map((index) => {
      const middle = line.pieceStarts[index] + line.lengths[index] / 2;
      const heading = line.headings[Math.round(middle / line.step)];
      return [Math.sin(heading), Math.cos(heading)];
    });
    const [a, b] = directions;
    const det = a[0] * b[1] - a[1] * b[0];
    if (Math.abs(det) < 0.2) throw new Error('closing straights are too close to parallel');
    // Solve a * da + b * db = -error.
    const da = (-errorX * b[1] + errorZ * b[0]) / det;
    const db = (-a[0] * errorZ + a[1] * errorX) / det;
    plan = plan.map((piece, i) => {
      if (i === closers[0]) return { ...piece, straight: piece.straight + da };
      if (i === closers[1]) return { ...piece, straight: piece.straight + db };
      return piece;
    });
    if (plan[closers[0]].straight < 20 || plan[closers[1]].straight < 20) {
      throw new Error('closing straights became too short');
    }
  }
  return { plan, line: integratePlan(plan) };
}

function lerpDense(values, step, s) {
  const f = s / step;
  const i = Math.min(Math.floor(f), values.length - 2);
  const t = f - i;
  return values[i] + (values[i + 1] - values[i]) * t;
}

/** Elevation per sample: piecewise-linear keys (periodic), box filtered twice. */
function buildElevation(plan, pieceStarts, lengths, total, count, spacing) {
  const keys = [];
  for (let p = 0; p < plan.length; p++) {
    if (plan[p].h !== undefined) keys.push([pieceStarts[p] + lengths[p], plan[p].h]);
  }
  // The final key sits at the lap end: it is also the key at s = 0.
  const last = keys[keys.length - 1];
  const linear = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    let k = keys.findIndex(([ks]) => ks >= s);
    let s0;
    let h0;
    let s1;
    let h1;
    if (k === -1) {
      [s0, h0] = last;
      [s1, h1] = [keys[0][0] + total, keys[0][1]];
    } else if (k === 0) {
      [s0, h0] = [last[0] - total, last[1]];
      [s1, h1] = keys[0];
    } else {
      [s0, h0] = keys[k - 1];
      [s1, h1] = keys[k];
    }
    linear[i] = h0 + ((h1 - h0) * (s - s0)) / (s1 - s0);
  }
  const window = ELEVATION_SMOOTHING / spacing;
  return circularBoxFilter(circularBoxFilter(linear, window), window);
}

/**
 * Builds the full sampled centre-line of the plan: positions, tangents, elevation, banking,
 * curvature and sections, every ~SAMPLE_SPACING metres. `length` is the exact lap length;
 * sample i sits at s = i * spacing.
 */
export function buildTrackGeometry(sourcePlan = TRACK_PLAN) {
  const { plan, line } = solveClosedPlan(sourcePlan);
  const total = line.total;
  const count = Math.round(total / SAMPLE_SPACING);
  const spacing = total / count;

  // The terrain is a square around the origin, so the loop is centred on it (whole metres keep
  // the numbers readable when debugging positions).
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < line.xs.length; i++) {
    minX = Math.min(minX, line.xs[i]);
    maxX = Math.max(maxX, line.xs[i]);
    minZ = Math.min(minZ, line.zs[i]);
    maxZ = Math.max(maxZ, line.zs[i]);
  }
  const offsetX = -Math.round((minX + maxX) / 2);
  const offsetZ = -Math.round((minZ + maxZ) / 2);

  const samplesXZ = new Float32Array(count * 2);
  const tangentsXZ = new Float32Array(count * 2);
  const curvature = new Float32Array(count);
  const kinds = new Array(count);
  let p = 0;
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    const x = lerpDense(line.xs, line.step, s) + offsetX;
    const z = lerpDense(line.zs, line.step, s) + offsetZ;
    const heading = lerpDense(line.headings, line.step, s);
    samplesXZ[i * 2] = x;
    samplesXZ[i * 2 + 1] = z;
    tangentsXZ[i * 2] = Math.sin(heading);
    tangentsXZ[i * 2 + 1] = Math.cos(heading);
    curvature[i] = line.curvature[Math.min(Math.floor(s / line.step), line.curvature.length - 1)];
    while (p < plan.length - 1 && s >= line.pieceStarts[p + 1]) p++;
    kinds[i] = plan[p].kind;
  }

  const heights = Float32Array.from(buildElevation(plan, line.pieceStarts, line.lengths, total, count, spacing));

  const rawBank = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const bank = Math.max(-MAX_BANK, Math.min(MAX_BANK, -curvature[i] * BANK_GAIN));
    rawBank[i] = bank * (BANK_FACTOR[kinds[i]] ?? 0);
  }
  const banking = Float32Array.from(circularBoxFilter(rawBank, BANK_SMOOTHING / spacing));

  const sections = [];
  for (let q = 0; q < plan.length; q++) {
    const start = line.pieceStarts[q];
    const end = start + line.lengths[q];
    const previous = sections[sections.length - 1];
    if (previous && previous.kind === plan[q].kind) previous.end = end;
    else sections.push({ kind: plan[q].kind, start, end });
  }
  sections[sections.length - 1].end = total;

  const pieces = plan.map((piece, q) => ({
    ...piece,
    start: line.pieceStarts[q],
    end: line.pieceStarts[q] + line.lengths[q],
  }));

  const bounds = { minX: minX + offsetX, maxX: maxX + offsetX, minZ: minZ + offsetZ, maxZ: maxZ + offsetZ };
  return { length: total, spacing, count, samplesXZ, tangentsXZ, heights, banking, curvature, kinds, sections, pieces, bounds };
}

// ---------------------------------------------------------------------------------------------
// Queries on a sampled closed centre-line.

/** Wraps an arc length into [0, length). */
export function wrapS(s, length) {
  const r = s % length;
  return r < 0 ? r + length : r;
}

/** Linear interpolation of a per-sample array at arc length s on the closed loop. */
export function sampleAt(values, spacing, s) {
  const count = values.length;
  const f = wrapS(s, count * spacing) / spacing;
  const i = Math.floor(f) % count;
  const t = f - Math.floor(f);
  const j = (i + 1) % count;
  return values[i] + (values[j] - values[i]) * t;
}

/** Index of the section containing s (sections tile [0, length) in order). */
export function sectionIndexAt(sections, s) {
  let lo = 0;
  let hi = sections.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sections[mid].start <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Uniform grid of segment indices for nearest-point queries. Each segment is registered in every
 * cell its bounding box touches, so any segment within `cellSize` of a point is found in the 3x3
 * block of cells around it.
 */
export function buildSegmentGrid(samplesXZ, cellSize = 40) {
  const count = samplesXZ.length / 2;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, samplesXZ[i * 2]);
    maxX = Math.max(maxX, samplesXZ[i * 2]);
    minZ = Math.min(minZ, samplesXZ[i * 2 + 1]);
    maxZ = Math.max(maxZ, samplesXZ[i * 2 + 1]);
  }
  const originX = minX - cellSize;
  const originZ = minZ - cellSize;
  const columns = Math.ceil((maxX - originX) / cellSize) + 2;
  const rows = Math.ceil((maxZ - originZ) / cellSize) + 2;
  const buckets = Array.from({ length: columns * rows }, () => []);
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const ax = samplesXZ[i * 2];
    const az = samplesXZ[i * 2 + 1];
    const bx = samplesXZ[j * 2];
    const bz = samplesXZ[j * 2 + 1];
    const c0 = Math.floor((Math.min(ax, bx) - originX) / cellSize);
    const c1 = Math.floor((Math.max(ax, bx) - originX) / cellSize);
    const r0 = Math.floor((Math.min(az, bz) - originZ) / cellSize);
    const r1 = Math.floor((Math.max(az, bz) - originZ) / cellSize);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) buckets[r * columns + c].push(i);
  }
  return { buckets, originX, originZ, columns, rows, cellSize, count };
}

/**
 * Nearest point of the closed polyline to (x, z): { index, t, distSq, qx, qz } where the point
 * is samples[index] + t * (samples[index + 1] - samples[index]). Searches growing rings of grid
 * cells; gives up beyond `maxDistance` (returns null) and otherwise falls back to a full scan.
 */
export function nearestOnPolyline(samplesXZ, grid, x, z, maxDistance = Infinity) {
  const { buckets, originX, originZ, columns, rows, cellSize, count } = grid;
  const cx = Math.floor((x - originX) / cellSize);
  const cz = Math.floor((z - originZ) / cellSize);
  let best = null;
  const visit = (i) => {
    const j = (i + 1) % count;
    const ax = samplesXZ[i * 2];
    const az = samplesXZ[i * 2 + 1];
    const abx = samplesXZ[j * 2] - ax;
    const abz = samplesXZ[j * 2 + 1] - az;
    const lenSq = abx * abx + abz * abz || 1e-12;
    const t = Math.min(Math.max(((x - ax) * abx + (z - az) * abz) / lenSq, 0), 1);
    const qx = ax + abx * t;
    const qz = az + abz * t;
    const distSq = (x - qx) * (x - qx) + (z - qz) * (z - qz);
    if (!best || distSq < best.distSq) best = { index: i, t, distSq, qx, qz };
  };
  const maxRing = Math.min(Math.ceil(maxDistance / cellSize), Math.max(columns, rows));
  for (let ring = 1; ring <= maxRing; ring++) {
    for (let r = cz - ring; r <= cz + ring; r++) {
      if (r < 0 || r >= rows) continue;
      for (let c = cx - ring; c <= cx + ring; c++) {
        if (c < 0 || c >= columns) continue;
        // Only the outer ring is new; inner cells were scanned in earlier rings.
        if (ring > 1 && Math.abs(r - cz) < ring && Math.abs(c - cx) < ring) continue;
        for (const i of buckets[r * columns + c]) visit(i);
      }
    }
    // Every segment within ring * cellSize of the point has now been seen.
    if (best && best.distSq <= ring * cellSize * ring * cellSize) return best;
  }
  if (Number.isFinite(maxDistance)) return best && best.distSq <= maxDistance * maxDistance ? best : null;
  for (let i = 0; i < count; i++) visit(i);
  return best;
}

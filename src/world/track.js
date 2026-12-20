import * as THREE from 'three';
import { BANK_START, ROAD_HALF_WIDTH } from './terrainField.js';
import { WORLD_EXTENT, designLandscape } from './landscape.js';
import {
  TRACK_PLAN,
  buildSegmentGrid,
  buildTrackGeometry,
  nearestOnPolyline,
  sampleAt,
  sectionIndexAt,
  wrapS,
} from './trackLayout.js';

/**
 * Inner clearance of the tunnel tube: walls this far either side of the centre-line, roof this
 * high above the road. The structures build the tube to it, the terrain keeps out of it.
 */
export const TUNNEL_PROFILE = Object.freeze({ halfWidth: 6, height: 7 });

/** Lateral position (metres from the centre-line) of each kind of barrier. */
const BARRIER_OFFSET = {
  guardrail: ROAD_HALF_WIDTH + 1.3,
  // A rock face or retaining wall where the cut bank starts.
  wall: BANK_START + 0.5,
  parapet: ROAD_HALF_WIDTH + 0.7,
  curb: ROAD_HALF_WIDTH + 0.3,
  // Open verge: nothing to hit, but this is where the grass starts.
  none: ROAD_HALF_WIDTH + 3,
};
/** Most solid first: the single `kind` boundsAt reports for a side pair. */
const BARRIER_PRIORITY = ['wall', 'parapet', 'guardrail', 'curb', 'none'];
/** The land 22 m out dropping more than this below the road calls for a guardrail. */
const DROP_FOR_GUARDRAIL = 3;
/** ...and rising more than this in the mountains is a rock cut. */
const RISE_FOR_WALL = 4;
/** Barrier runs shorter than this many samples are absorbed by their neighbours. */
const MIN_BARRIER_RUN = 15;

function sideKinds(sectionKind, dropOrRise) {
  if (sectionKind === 'tunnel') return 'wall';
  if (sectionKind === 'bridge') return 'parapet';
  if (sectionKind === 'forest') return 'guardrail';
  if (sectionKind === 'town') return 'curb';
  if (dropOrRise < -DROP_FOR_GUARDRAIL) return 'guardrail';
  if (sectionKind === 'mountain' && dropOrRise > RISE_FOR_WALL) return 'wall';
  return 'none';
}

/** Replaces runs shorter than `minRun` with the kind before them, so barriers do not flicker. */
export function absorbShortRuns(kinds, minRun) {
  const count = kinds.length;
  const out = kinds.slice();
  for (let pass = 0; pass < 3; pass++) {
    let i = 0;
    while (i < count) {
      let j = i;
      while (j + 1 < count && out[j + 1] === out[i]) j++;
      const run = j - i + 1;
      if (run < minRun && run < count) {
        const before = out[(i - 1 + count) % count];
        for (let k = i; k <= j; k++) out[k] = before;
      }
      i = j + 1;
    }
  }
  return out;
}

/**
 * Builds the circuit (see trackLayout.js for the plan and conventions) and the landscape around
 * it. Everything is deterministic.
 */
export function createTrack(plan = TRACK_PLAN, freeway = false) {
  const geometry = Array.isArray(plan) ? buildTrackGeometry(plan) : plan;
  const { length, spacing, count, samplesXZ, tangentsXZ, heights, banking, sections, kinds } = geometry;
  const halfWidth = freeway ? 10.6 : ROAD_HALF_WIDTH;
  const grid = buildSegmentGrid(samplesXZ);
  const landscape = freeway ? {water:[]} : designLandscape(geometry, WORLD_EXTENT);

  function sectionAt(s) {
    return sections[sectionIndexAt(sections, wrapS(s, length))];
  }

  function roadHeightAt(s) {
    return sampleAt(heights, spacing, s);
  }

  function bankAt(s) {
    return sampleAt(banking, spacing, s);
  }

  /** Road surface height at arc length s and lateral offset (+ right), including the bank. */
  function surfaceHeightAt(s, lateral) {
    return roadHeightAt(s) - lateral * Math.tan(bankAt(s));
  }

  // Separate x / z arrays: interpolating interleaved data would need a stride-aware helper.
  const xs = new Float32Array(count);
  const zs = new Float32Array(count);
  const txs = new Float32Array(count);
  const tzs = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    xs[i] = samplesXZ[i * 2];
    zs[i] = samplesXZ[i * 2 + 1];
    txs[i] = tangentsXZ[i * 2];
    tzs[i] = tangentsXZ[i * 2 + 1];
  }

  function pointAtS(s) {
    return { x: sampleAt(xs, spacing, s), y: roadHeightAt(s), z: sampleAt(zs, spacing, s) };
  }

  function tangentAt(s) {
    const x = sampleAt(txs, spacing, s);
    const z = sampleAt(tzs, spacing, s);
    const inv = 1 / (Math.hypot(x, z) || 1);
    return { x: x * inv, z: z * inv };
  }

  /**
   * Nearest centre-line point to (x, z). `lateral` is + to the right of travel; `height` is the
   * road surface (banked) at that lateral offset, i.e. the height of the road plane under (x, z)
   * if it extended that far; `centreHeight` is the centre-line elevation.
   */
  function project(x, z) {
    const near = nearestOnPolyline(samplesXZ, grid, x, z);
    const index = near.index;
    const next = (index + 1) % count;
    const s = (index + near.t) * spacing;
    const tx = txs[index] + (txs[next] - txs[index]) * near.t;
    const tz = tzs[index] + (tzs[next] - tzs[index]) * near.t;
    const inv = 1 / (Math.hypot(tx, tz) || 1);
    const lateral = ((x - near.qx) * -tz + (z - near.qz) * tx) * inv;
    const centreHeight = heights[index] + (heights[next] - heights[index]) * near.t;
    const bank = banking[index] + (banking[next] - banking[index]) * near.t;
    return {
      s: wrapS(s, length),
      index,
      lateral,
      distance: Math.sqrt(near.distSq),
      height: centreHeight - lateral * Math.tan(bank),
      centreHeight,
    };
  }

  // ---- Barriers, decided once per sample from the section and the land beside the road ------
  const rawLeft = new Array(count);
  const rawRight = new Array(count);
  for (let i = 0; i < count; i++) {
    if (freeway) {
      rawLeft[i] = rawRight[i] = 'parapet';
      continue;
    }
    const x = xs[i];
    const z = zs[i];
    const rightX = -tzs[i];
    const rightZ = txs[i];
    const probe = 22;
    const land = (side) =>
      Math.min(
        landscape.regionalHeight(x + rightX * side * probe, z + rightZ * side * probe),
        landscape.waterBedHeight(x + rightX * side * probe, z + rightZ * side * probe),
      ) - heights[i];
    rawLeft[i] = sideKinds(kinds[i], land(-1));
    rawRight[i] = sideKinds(kinds[i], land(1));
    if (kinds[i] === 'forest') {
      const along = i * spacing - sections.find(section => section.kind === 'forest').start;
      if (Math.sin(along / 39 + 0.3) > .22) rawRight[i] = 'wall';
      if (Math.sin(along / 57 - 1.8) > .46) rawLeft[i] = 'wall';
    }
  }
  const leftKinds = absorbShortRuns(rawLeft, MIN_BARRIER_RUN);
  const rightKinds = absorbShortRuns(rawRight, MIN_BARRIER_RUN);
  // Section-defined barriers (tunnel, bridge, town) must not be smeared by the run filter.
  for (let i = 0; i < count; i++) {
    if (kinds[i] === 'tunnel' || kinds[i] === 'bridge' || kinds[i] === 'town') {
      leftKinds[i] = rightKinds[i] = sideKinds(kinds[i], 0);
    }
  }

  function offsetFor(kind, sectionKind) {
    if (freeway) return halfWidth;
    if (sectionKind === 'forest' && kind === 'wall') return halfWidth + 1.3;
    return sectionKind === 'tunnel' ? TUNNEL_PROFILE.halfWidth : BARRIER_OFFSET[kind];
  }

  /**
   * Lateral distance from the centre-line to the barrier on each side and its kind. `kind` is
   * the more solid of the two sides; `leftKind` / `rightKind` are exact.
   */
  function boundsAt(s) {
    const i = Math.round(wrapS(s, length) / spacing) % count;
    const leftKind = leftKinds[i];
    const rightKind = rightKinds[i];
    const kind = BARRIER_PRIORITY.find((k) => k === leftKind || k === rightKind);
    return {
      left: offsetFor(leftKind, kinds[i]),
      right: offsetFor(rightKind, kinds[i]),
      kind,
      leftKind,
      rightKind,
    };
  }

  // A smooth curve through the centre-line (every second sample) for consumers that want one;
  // arc-length queries should prefer pointAt / tangentAt, which are exact.
  const curvePoints = [];
  for (let i = 0; i < count; i += 2) curvePoints.push(new THREE.Vector3(xs[i], heights[i], zs[i]));
  const curve = new THREE.CatmullRomCurve3(curvePoints, true, 'centripetal');
  curve.arcLengthDivisions = count * 2;

  /** A car pose at arc length s, `lateral` metres right of the centre-line (default: the right-hand lane). */
  function lanePose(s, lateral = freeway ? 0 : halfWidth / 2) {
    const point = pointAtS(s);
    const tangent = tangentAt(s);
    // Right of travel is (-tz, tx).
    return {
      x: point.x - tangent.z * lateral,
      y: surfaceHeightAt(s, lateral),
      z: point.z + tangent.x * lateral,
      heading: Math.atan2(tangent.x, tangent.z),
    };
  }

  // The car starts in the right-hand lane at s = 0, facing along the road.
  const startPose = lanePose(0);

  const tunnels = sections
    .filter((section) => section.kind === 'tunnel')
    .map((section) => {
      const a = pointAtS(section.start);
      const b = pointAtS(section.end);
      return { start: section.start, end: section.end, from: a, to: b, profile: TUNNEL_PROFILE };
    });

  return {
    curve,
    length,
    spacing,
    count,
    samplesXZ,
    tangentsXZ,
    heights,
    banking,
    halfWidth,
    sections,
    kinds,
    curvature: geometry.curvature,
    pieces: geometry.pieces,
    bounds: geometry.bounds,
    sectionAt,
    project,
    roadHeightAt,
    bankAt,
    surfaceHeightAt,
    pointAt: pointAtS,
    tangentAt,
    boundsAt,
    lanePose,
    water: landscape.water,
    landscape,
    tunnels,
    startPose,
  };
}

import * as THREE from 'three';
import { LAYER } from '../render/sharedLighting.js';
import { PART, PartGeometryBuilder, mirrorSegments } from './structureGeometry.js';
import { createStructureMaterial } from './structureMaterial.js';

/**
 * The viaduct over the river gorge: a concrete box-girder deck with cantilevered edges, parapets
 * topped by a painted steel rail, lamp posts on alternate sides, tapered piers down to the
 * terraces and, where the gorge is deep, a twin-rib concrete arch carrying the deck on spandrel
 * columns. Everything is one merged mesh in the shared structure material: a single draw call.
 */

export const BRIDGE = Object.freeze({
  /** Deck top (road level) to the soffit of the box girder at the centre-line. */
  girderDepth: 2.4,
  pierSpacing: 32,
  /** Below this much room between the soffit and the ground a pier would be a stub: none. */
  minPierClearance: 3,
  /** Piers keep this far back from the arch springings. */
  archMargin: 5,
  /** The gorge must drop this far below the deck before it is worth an arch... */
  archMinDepth: 30,
  /** ...which springs where the ground climbs back to this far below the deck. */
  springingDepth: 28,
  ribLateral: 1.8,
  ribHalfWidth: 0.6,
  ribHalfDepth: 0.9,
  spandrelSpacing: 10,
  /** Each side gets a lamp this often; the sides alternate, so one every half of it overall. */
  lampSpacing: 60,
  /** Piers are sunk this far into the ground so uneven slopes never show their foot. */
  footingDepth: 2,
});

const PARAPET = Object.freeze({ inner: 4.7, outer: 5.25, top: 0.95 });
const RAIL = Object.freeze({ lateral: 4.95, bottom: 1.15, top: 1.23, postSpacing: 2.5 });
const LAMP_POST = Object.freeze({ height: 10, reach: 2.2 });
const FRAME_STEP = 4;
const ARCH_STEP = 2;

/** Pier positions for one run of deck, evenly spaced, optionally with a pier at either end. */
function pierStations(from, to, pierAtFrom, pierAtTo) {
  const length = to - from;
  if (length <= 0) return [];
  const gaps = Math.max(1, Math.ceil(length / BRIDGE.pierSpacing));
  const step = length / gaps;
  const stations = [];
  for (let k = pierAtFrom ? 0 : 1; k <= (pierAtTo ? gaps : gaps - 1); k++) stations.push(from + k * step);
  return stations;
}

/** A twin-rib parabolic arch over the deepest part of the crossing, or null if it is shallow. */
function planArch(start, end, deckAt, groundAt) {
  let deepest = start;
  for (let s = start; s <= end; s += 1) {
    if (deckAt(s) - groundAt(s) > deckAt(deepest) - groundAt(deepest)) deepest = s;
  }
  if (deckAt(deepest) - groundAt(deepest) < BRIDGE.archMinDepth) return null;
  const isDeep = (s) => groundAt(s) < deckAt(s) - BRIDGE.springingDepth;
  let startS = deepest;
  while (startS > start && isDeep(startS)) startS -= 1;
  let endS = deepest;
  while (endS < end && isDeep(endS)) endS += 1;

  const startHeight = groundAt(startS);
  const endHeight = groundAt(endS);
  const middle = (startS + endS) / 2;
  // The rib's top surface just meets the girder soffit at the crown.
  const crown = deckAt(middle) - BRIDGE.girderDepth - BRIDGE.ribHalfDepth - 0.1;
  const rise = crown - (startHeight + endHeight) / 2;
  /** Height of the rib's centre-line at arc length s. */
  function heightAt(s) {
    const t = (s - startS) / (endS - startS);
    return startHeight + (endHeight - startHeight) * t + 4 * t * (1 - t) * rise;
  }
  return { startS, endS, crown, heightAt };
}

/**
 * Where the bridge's parts go along the crossing, from the deck and ground height profiles.
 *
 * @param {{ start: number, end: number, deckAt: (s: number) => number, groundAt: (s: number) => number }} crossing
 * @returns {{ arch, piers: Array<{ s, bottom, top }>, spandrels: Array<{ s, bottom, top }>,
 *   lamps: Array<{ s, side }> }}
 */
export function planBridge({ start, end, deckAt, groundAt }) {
  const soffitAt = (s) => deckAt(s) - BRIDGE.girderDepth;
  const arch = planArch(start, end, deckAt, groundAt);

  const stations = arch
    ? [
        ...pierStations(start, arch.startS - BRIDGE.archMargin, false, true),
        ...pierStations(arch.endS + BRIDGE.archMargin, end, true, false),
      ]
    : pierStations(start, end, false, false);
  const piers = stations
    .filter((s) => soffitAt(s) - groundAt(s) >= BRIDGE.minPierClearance)
    .map((s) => ({ s, bottom: groundAt(s) - BRIDGE.footingDepth, top: soffitAt(s) }));

  const spandrels = [];
  if (arch) {
    const span = arch.endS - arch.startS;
    const count = Math.max(2, Math.round(span / BRIDGE.spandrelSpacing));
    for (let k = 1; k < count; k++) {
      const s = arch.startS + (k * span) / count;
      const bottom = arch.heightAt(s);
      const top = soffitAt(s);
      // Near the crown the rib runs into the soffit and a column would be a sliver.
      if (top - bottom > BRIDGE.ribHalfDepth + 1.5) spandrels.push({ s, bottom, top });
    }
  }

  const lamps = [];
  for (let k = 0; ; k++) {
    const s = start + BRIDGE.lampSpacing / 4 + (k * BRIDGE.lampSpacing) / 2;
    if (s >= end) break;
    lamps.push({ s, side: k % 2 === 0 ? 1 : -1 });
  }

  return { start, end, arch, piers, spandrels, lamps };
}

/** Rectangle l0..l1 x h0..h1 as outward-facing sweep segments (clockwise in lateral/height). */
function rectangleSegments(l0, l1, h0, h1, part) {
  return [
    { a: [l0, h1], b: [l1, h1], part },
    { a: [l1, h1], b: [l1, h0], part },
    { a: [l1, h0], b: [l0, h0], part },
    { a: [l0, h0], b: [l0, h1], part },
  ];
}

/**
 * Right half of the deck cross-section, around from the kerb to the bottom flange: kerb strip
 * beside the road ribbon, parapet, fascia, cantilever soffit, sloping web, bottom flange.
 */
function deckHalfProfile() {
  const depth = BRIDGE.girderDepth;
  return [
    { a: [4, -0.005], b: [PARAPET.inner, -0.005], part: PART.WALKWAY },
    { a: [PARAPET.inner, -0.005], b: [PARAPET.inner, PARAPET.top], part: PART.CONCRETE },
    { a: [PARAPET.inner, PARAPET.top], b: [PARAPET.outer, PARAPET.top], part: PART.CONCRETE },
    { a: [PARAPET.outer, PARAPET.top], b: [PARAPET.outer, -0.7], part: PART.CONCRETE },
    { a: [PARAPET.outer, -0.7], b: [4.9, -0.7], part: PART.CONCRETE },
    { a: [4.9, -0.7], b: [3.3, -1.0], part: PART.CONCRETE },
    { a: [3.3, -1.0], b: [2.5, -depth], part: PART.CONCRETE },
    { a: [2.5, -depth], b: [0, -depth], part: PART.CONCRETE },
  ];
}

/** World placement at arc length s: x along travel, y up, z to the right; origin on the road. */
function roadMatrix(track, s, height = null) {
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  const forward = new THREE.Vector3(tangent.x, 0, tangent.z);
  const up = new THREE.Vector3(0, 1, 0);
  // forward x up is the road's right: a right-handed basis, so box windings stay outward.
  const right = new THREE.Vector3().crossVectors(forward, up);
  return new THREE.Matrix4().makeBasis(forward, up, right).setPosition(point.x, height ?? point.y, point.z);
}

function frameAt(track, s, along) {
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  return {
    origin: new THREE.Vector3(point.x, point.y, point.z),
    right: new THREE.Vector3(-tangent.z, 0, tangent.x),
    along,
  };
}

function buildDeck(track, plan, builder) {
  // Run a little past each end so the girder disappears into the abutments.
  const from = plan.start - 2;
  const to = plan.end + 2;
  const steps = Math.ceil((to - from) / FRAME_STEP);
  const frames = [];
  for (let k = 0; k <= steps; k++) frames.push(frameAt(track, from + ((to - from) * k) / steps, ((to - from) * k) / steps));
  const half = deckHalfProfile();
  builder.sweep(frames, [...half, ...mirrorSegments(half)]);
  const rail = rectangleSegments(RAIL.lateral - 0.05, RAIL.lateral + 0.05, RAIL.bottom, RAIL.top, PART.PAINT);
  builder.sweep(frames, [...rail, ...mirrorSegments(rail)]);

  const posts = Math.floor((plan.end - plan.start) / RAIL.postSpacing);
  for (let k = 0; k <= posts; k++) {
    const matrix = roadMatrix(track, plan.start + k * RAIL.postSpacing);
    for (const side of [1, -1]) {
      const z = side * RAIL.lateral;
      builder.box([-0.035, PARAPET.top, z - 0.035], [0.035, RAIL.bottom, z + 0.035], PART.PAINT, matrix);
    }
  }

  // Abutments: the girder's open ends bury themselves in these blocks at the valley rims.
  for (const [s, backward] of [
    [plan.start, true],
    [plan.end, false],
  ]) {
    const matrix = roadMatrix(track, s);
    const [x0, x1] = backward ? [-8, 1.5] : [-1.5, 8];
    builder.box([x0, -10, -6.2], [x1, -0.02, 6.2], PART.CONCRETE, matrix);
  }
}

function buildLampPosts(track, plan, builder) {
  const { height, reach } = LAMP_POST;
  for (const lamp of plan.lamps) {
    const base = roadMatrix(track, lamp.s);
    const z = lamp.side * RAIL.lateral;
    const pole = base.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, z));
    builder.box([-0.2, PARAPET.top, -0.2], [0.2, PARAPET.top + 0.06, 0.2], PART.DARK_METAL, pole);
    builder.taperedBox([0.1, 0.1], [0.06, 0.06], PARAPET.top, height, PART.PAINT, pole);
    // The arm reaches back over the road; the head hangs at its tip, lamp face down.
    const tip = z - lamp.side * reach;
    builder.box([-0.04, height - 0.12, Math.min(z, tip)], [0.04, height - 0.04, Math.max(z, tip)], PART.PAINT, base);
    builder.box([-0.3, height - 0.28, tip - 0.16], [0.3, height - 0.08, tip + 0.16], PART.DARK_METAL, base);
    builder.box([-0.26, height - 0.3, tip - 0.12], [0.26, height - 0.28, tip + 0.12], PART.LAMP, base);
  }
}

function buildPiers(track, plan, builder) {
  for (const pier of plan.piers) {
    const matrix = roadMatrix(track, pier.s, 0);
    const height = pier.top - pier.bottom;
    const capBottom = pier.top - 1.6;
    // Battered shaft (wider at the foot), then a hammerhead cap that spreads under the webs.
    builder.taperedBox([0.9 + height * 0.008, 1.9 + height * 0.025], [0.9, 1.9], pier.bottom, capBottom, PART.CONCRETE, matrix);
    builder.taperedBox([0.9, 1.9], [1.1, 2.7], capBottom, pier.top, PART.CONCRETE, matrix);
  }
}

/** Corners of one rib's cross-section at a station on the arch. */
function ribCorners(centre, right, normal, lateral) {
  const { ribHalfWidth: w, ribHalfDepth: d } = BRIDGE;
  const at = (l, h) => centre.clone().addScaledVector(right, lateral + l).addScaledVector(normal, h).toArray();
  return { topOut: at(w, d), topIn: at(-w, d), bottomIn: at(-w, -d), bottomOut: at(w, -d) };
}

function buildArch(track, plan, builder) {
  const { arch } = plan;
  if (!arch) return;
  const steps = Math.ceil((arch.endS - arch.startS) / ARCH_STEP);
  const stations = [];
  for (let k = 0; k <= steps; k++) {
    const s = arch.startS + ((arch.endS - arch.startS) * k) / steps;
    const point = track.pointAt(s);
    const tangent = track.tangentAt(s);
    const slope = (arch.heightAt(s + 0.5) - arch.heightAt(s - 0.5)) / 1;
    const along = new THREE.Vector3(tangent.x, slope, tangent.z).normalize();
    const right = new THREE.Vector3(-tangent.z, 0, tangent.x);
    // right x along is the rib's own "up", perpendicular to its sloping centre-line.
    const normal = new THREE.Vector3().crossVectors(right, along);
    stations.push({ centre: new THREE.Vector3(point.x, arch.heightAt(s), point.z), right, normal });
  }
  for (const side of [1, -1]) {
    const lateral = side * BRIDGE.ribLateral;
    for (let k = 0; k < stations.length - 1; k++) {
      const s0 = stations[k];
      const s1 = stations[k + 1];
      const a = ribCorners(s0.centre, s0.right, s0.normal, lateral);
      const b = ribCorners(s1.centre, s1.right, s1.normal, lateral);
      const n = s0.normal.toArray();
      const r = s0.right.toArray();
      builder.facingQuad(a.topIn, a.topOut, b.topOut, b.topIn, n, PART.CONCRETE);
      builder.facingQuad(a.bottomOut, a.bottomIn, b.bottomIn, b.bottomOut, n.map((v) => -v), PART.CONCRETE);
      builder.facingQuad(a.topOut, a.bottomOut, b.bottomOut, b.topOut, r, PART.CONCRETE);
      builder.facingQuad(a.bottomIn, a.topIn, b.topIn, b.bottomIn, r.map((v) => -v), PART.CONCRETE);
    }
  }

  // Thrust blocks at the springings take the rib ends into the rock.
  for (const s of [arch.startS, arch.endS]) {
    const matrix = roadMatrix(track, s, arch.heightAt(s));
    builder.box([-3, -4, -3.2], [3, 1.2, 3.2], PART.CONCRETE, matrix);
  }

  for (const column of plan.spandrels) {
    const matrix = roadMatrix(track, column.s, 0);
    for (const side of [1, -1]) {
      const z = side * BRIDGE.ribLateral;
      builder.box([-0.4, column.bottom, z - 0.4], [0.4, column.top, z + 0.4], PART.CONCRETE, matrix);
    }
    // Strut tying the two ribs together under each column pair.
    const strutY = column.bottom + BRIDGE.ribHalfDepth * 0.2;
    builder.box([-0.3, strutY - 0.4, -BRIDGE.ribLateral], [0.3, strutY + 0.4, BRIDGE.ribLateral], PART.CONCRETE, matrix);
  }
}

/** Ground under the deck at s: the lowest of a few samples clear of the deck to either side. */
function groundUnderDeck(track, heightAt, s) {
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  // Inside about 6 m heightAt reports the deck itself, so sample beyond it.
  let lowest = Infinity;
  for (const lateral of [-10, -7, 7, 10]) {
    lowest = Math.min(lowest, heightAt(point.x - tangent.z * lateral, point.z + tangent.x * lateral));
  }
  return lowest;
}

/**
 * Builds the bridge for the track's bridge section.
 *
 * @param {{ track, heightAt: (x: number, z: number) => number }} options
 * @returns {{ group: THREE.Group, plan: ReturnType<typeof planBridge> | null }}
 */
export function createBridge({ track, heightAt }) {
  const group = new THREE.Group();
  group.name = 'bridge';
  const section = track.sections.find((candidate) => candidate.kind === 'bridge');
  if (!section) return { group, plan: null };

  const plan = planBridge({
    start: section.start,
    end: section.end,
    deckAt: (s) => track.pointAt(s).y,
    groundAt: (s) => groundUnderDeck(track, heightAt, s),
  });

  const builder = new PartGeometryBuilder();
  buildDeck(track, plan, builder);
  buildLampPosts(track, plan, builder);
  buildPiers(track, plan, builder);
  buildArch(track, plan, builder);

  const structure = new THREE.Mesh(builder.toGeometry(), createStructureMaterial());
  structure.name = 'bridgeStructure';
  // Parapets and lamp posts show in the wet road and the car's paint; the deck and arch cast
  // the long shadows across the gorge that make its depth read.
  structure.layers.enable(LAYER.MIRROR);
  structure.layers.enable(LAYER.PROBE);
  structure.layers.enable(LAYER.SHADOW_CASTER);
  group.add(structure);
  return { group, plan };
}

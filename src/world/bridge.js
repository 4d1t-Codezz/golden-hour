import * as THREE from 'three';
import { LAYER } from '../render/sharedLighting.js';
import { PART, PartGeometryBuilder, instancedMesh, mirrorSegments } from './structureGeometry.js';
import { createStructureMaterial } from './structureMaterial.js';

/**
 * The viaduct over the river gorge, in dressed limestone: a great segmental arch leaps the deep
 * cut, carrying the deck on an open arcade of small spandrel arches, and a row of round-arched
 * spans on tall piers with pointed cutwaters crosses the terraces either side. The deck slab
 * oversails the walls on a corbel table, with a drip groove under its edge; along it runs a
 * balustrade of vase balusters between posts under a moulded handrail, with swan-neck lamps on
 * pedestals, steel expansion joints at the abutments and over the great arch's springings, and
 * stone spouts that have stained the walls below. The masonry is one merged mesh in the shared
 * structure material; the balusters are one instanced draw.
 */

export const BRIDGE = Object.freeze({
  /** Deck top (road level) down to the crowns of the arches: the masonry over each crown. */
  girderDepth: 1.6,
  pierSpacing: 24,
  /** Below this much room between the arch crowns and the ground a pier would be a stub: none. */
  minPierClearance: 3,
  /** Piers keep this far back from the great arch's springings. */
  archMargin: 5,
  /** The gorge must drop this far below the deck before it is worth the great arch... */
  archMinDepth: 30,
  /** ...which springs where the ground climbs back to this far below the deck. */
  springingDepth: 28,
  /** Half the depth of the great arch's ring of voussoirs. */
  ringHalfDepth: 1.5,
  spandrelSpacing: 10,
  /** Each side gets a lamp this often; the sides alternate, so one every half of it overall. */
  lampSpacing: 60,
  /** Piers are sunk this far into the ground so uneven slopes never show their foot. */
  footingDepth: 2,
});

/** Lateral position of the spandrel walls' faces, and how the piers stand proud of them. */
const WALL = 5.0;
const PIER = Object.freeze({ halfAlong: 1.7, proud: 0.35, batter: 0.022 });
const SPANDREL_PIER = Object.freeze({ halfAlong: 0.8, proud: 0.12 });
/** A gap gets an arch only if it can rise at least this much; otherwise it is solid walling. */
const MIN_ARCH_RISE = 1.2;
/** Arch springings stay this far above whatever is under the gap. */
const SPRINGING_CLEARANCE = 0.6;
/** Small arches' voussoir band on the wall face: depth and how far it stands proud. */
const SMALL_RING = Object.freeze({ depth: 0.62, proud: 0.06 });
const RING_PROUD = 0.16;
/**
 * Deck edge, relative to the road surface (lateral, height). The slab oversails the walls and
 * thickens toward its root; the drip groove under its edge stops rain running back under it.
 */
const SLAB = Object.freeze({ edge: 5.75, edgeTop: 0.04, edgeBottom: -0.42, root: -0.6, drip: { from: 5.62, to: 5.67, depth: 0.04 } });
/** Corbels under the oversail: two stepped courses, centred on a regular pitch. */
const CORBEL = Object.freeze({ pitch: 1.5, halfAlong: 0.24, upper: { reach: 5.55, bottom: -0.92 }, lower: { reach: 5.3, bottom: -1.2 } });
/** Kerb, walkway and balustrade. The plinth's inner face is the one the car meets. */
const PARAPET = Object.freeze({
  kerb: 4,
  kerbTop: 0.15,
  inner: 4.7,
  outer: 5.25,
  plinthTop: 0.42,
  railBottom: 0.95,
  railTop: 1.1,
  railLip: 0.07,
});
/** Lateral position of the parapet face the car meets: the collider in track.js stands here. */
export const PARAPET_FACE = PARAPET.inner;
export const BALUSTRADE = Object.freeze({
  /** Longest bay between two posts. */
  postSpacing: 2.6,
  postHalfWidth: 0.2,
  pedestalHalfWidth: 0.34,
  pitch: 0.27,
  balusterHalfWidth: 0.08,
  lateral: (PARAPET.inner + PARAPET.outer) / 2,
});
/** Swan-neck lamp on a pedestal: column height over the handrail and the arm's reach over the road. */
const LAMP_POST = Object.freeze({ height: 4.6, reach: 1.15 });
/** Spouts every this many metres, half a pitch in: they match the stains in the SPANDREL shader. */
const SPOUT = Object.freeze({ pitch: 7.5, offset: 3.75 });
/** Expansion joint plates: width along the road and how far they stand above it. */
const JOINT = Object.freeze({ width: 0.42, proud: 0.012 });
const FRAME_STEP = 4;
const STRIP_STEP = 1;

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

/** The great arch over the deepest part of the crossing, or null if the crossing is shallow. */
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
  // The ring's back (extrados) just meets the masonry under the road at the crown.
  const crown = deckAt(middle) - BRIDGE.girderDepth - BRIDGE.ringHalfDepth - 0.1;
  const rise = crown - (startHeight + endHeight) / 2;
  /** Height of the ring's centre-line at arc length s (it runs on below ground past the ends). */
  function heightAt(s) {
    const t = (s - startS) / (endS - startS);
    return startHeight + (endHeight - startHeight) * t + 4 * t * (1 - t) * rise;
  }
  return { startS, endS, crown, heightAt };
}

/**
 * Supports (abutments, piers, spandrel piers) and the gaps between them, each gap either an arch
 * (springing height and rise; a semicircle where there is room, flatter where the ground or the
 * great arch below is close) or solid walling.
 */
function planArcade({ start, end, deckAt, groundAt, arch, piers, spandrels }) {
  const extradosAt = (s) => (arch && s > arch.startS - 3 && s < arch.endS + 3 ? arch.heightAt(s) + BRIDGE.ringHalfDepth : -Infinity);
  const floorAt = (s) => Math.max(groundAt(s), extradosAt(s));
  const supports = [
    { kind: 'abutment', s: start - 3, s0: start - 8, s1: start + 1.2, bottom: groundAt(start) - 10 },
    ...piers.map((pier) => ({ kind: 'pier', s: pier.s, s0: pier.s - PIER.halfAlong, s1: pier.s + PIER.halfAlong, bottom: pier.bottom })),
    ...spandrels.map((column) => ({
      kind: 'spandrel',
      s: column.s,
      s0: column.s - SPANDREL_PIER.halfAlong,
      s1: column.s + SPANDREL_PIER.halfAlong,
      bottom: column.bottom + BRIDGE.ringHalfDepth - 0.3,
    })),
    { kind: 'abutment', s: end + 3, s0: end - 1.2, s1: end + 8, bottom: groundAt(end) - 10 },
  ].sort((a, b) => a.s - b.s);

  const gaps = [];
  for (let i = 0; i < supports.length - 1; i++) {
    const from = supports[i].s1;
    const to = supports[i + 1].s0;
    if (to - from < 0.5) continue;
    const middle = (from + to) / 2;
    const halfSpan = (to - from) / 2;
    let highestFloor = -Infinity;
    for (let s = from; s <= to + 1e-6; s += 0.5) highestFloor = Math.max(highestFloor, floorAt(s));
    const crownUnderside = deckAt(middle) - BRIDGE.girderDepth;
    const springing = Math.max(crownUnderside - halfSpan, highestFloor + SPRINGING_CLEARANCE);
    const rise = crownUnderside - springing;
    const arched = rise >= MIN_ARCH_RISE && halfSpan >= 1.5;
    gaps.push({ from, to, middle, halfSpan, arched, springing, rise: arched ? rise : 0, left: supports[i], right: supports[i + 1] });
  }
  // Each support rises to the higher springing beside it; a support between two solid gaps is
  // buried in the walling and needs no shaft of its own.
  for (const support of supports) {
    const beside = gaps.filter((gap) => gap.left === support || gap.right === support);
    const arched = beside.filter((gap) => gap.arched);
    support.top = arched.length > 0 ? Math.max(...arched.map((gap) => gap.springing)) : null;
  }
  /** Underside of the walling at s: a support's top, an arch's intrados, or solid to the floor. */
  function wallBottomAt(s) {
    for (const gap of gaps) {
      if (s < gap.from || s > gap.to) continue;
      if (!gap.arched) return floorAt(s) - 0.3;
      const x = (s - gap.middle) / gap.halfSpan;
      return gap.springing + gap.rise * Math.sqrt(Math.max(0, 1 - x * x));
    }
    for (const support of supports) {
      if (s >= support.s0 && s <= support.s1) return support.top ?? floorAt(s) - 0.3;
    }
    return floorAt(s) - 0.3;
  }
  return { supports, gaps, wallBottomAt };
}

/**
 * Where the bridge's parts go along the crossing, from the deck and ground height profiles.
 *
 * @param {{ start: number, end: number, deckAt: (s: number) => number, groundAt: (s: number) => number }} crossing
 * @returns {{ arch, piers: Array<{ s, bottom, top }>, spandrels: Array<{ s, bottom, top }>,
 *   lamps: Array<{ s, side }>, arcade: ReturnType<typeof planArcade> }}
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
      // Near the crown the ring runs into the walling and a pier would be a sliver.
      if (top - bottom > BRIDGE.ringHalfDepth + 1.5) spandrels.push({ s, bottom, top });
    }
  }

  const lamps = [];
  for (let k = 0; ; k++) {
    const s = start + BRIDGE.lampSpacing / 4 + (k * BRIDGE.lampSpacing) / 2;
    if (s >= end) break;
    lamps.push({ s, side: k % 2 === 0 ? 1 : -1 });
  }

  const arcade = planArcade({ start, end, deckAt, groundAt, arch, piers, spandrels });
  return { start, end, arch, piers, spandrels, lamps, arcade };
}

/**
 * Posts and balusters along each side of the deck: posts at both ends and under every lamp on
 * that side (as wider pedestals), each run between them split into even bays no longer than
 * BALUSTRADE.postSpacing, and balusters spaced evenly in every bay clear of its posts.
 *
 * @returns {{ right: { posts: Array<{ s, pedestal, halfWidth }>, balusters: number[] }, left: same }}
 */
export function planBalustrade(plan) {
  const sidePlan = (side) => {
    const pedestals = plan.lamps.filter((lamp) => lamp.side === side).map((lamp) => lamp.s);
    const anchors = [plan.start, ...pedestals, plan.end];
    const posts = [];
    const balusters = [];
    const post = (s) => {
      const pedestal = pedestals.includes(s);
      return { s, pedestal, halfWidth: pedestal ? BALUSTRADE.pedestalHalfWidth : BALUSTRADE.postHalfWidth };
    };
    posts.push(post(anchors[0]));
    for (let i = 1; i < anchors.length; i++) {
      const from = anchors[i - 1];
      const to = anchors[i];
      const bays = Math.max(1, Math.ceil((to - from) / BALUSTRADE.postSpacing));
      for (let k = 1; k <= bays; k++) posts.push(post(k === bays ? to : from + ((to - from) * k) / bays));
    }
    for (let i = 1; i < posts.length; i++) {
      const clearFrom = posts[i - 1].s + posts[i - 1].halfWidth + BALUSTRADE.balusterHalfWidth;
      const clearTo = posts[i].s - posts[i].halfWidth - BALUSTRADE.balusterHalfWidth;
      // A small margin keeps the balusters off the posts and at least one pitch apart across them.
      const room = clearTo - clearFrom - 2 * 0.02;
      if (room < 0) continue;
      const count = Math.floor(room / BALUSTRADE.pitch) + 1;
      const spacing = count > 1 ? room / (count - 1) : 0;
      const first = count > 1 ? clearFrom + 0.02 : (clearFrom + clearTo) / 2;
      for (let k = 0; k < count; k++) balusters.push(first + k * spacing);
    }
    return { posts, balusters };
  };
  return { right: sidePlan(1), left: sidePlan(-1) };
}

// ---- Geometry ---------------------------------------------------------------------------------

/** World placement at arc length s: x along travel, y up, z to the right; origin on the road. */
function roadMatrix(track, s, height = null) {
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  const forward = new THREE.Vector3(tangent.x, 0, tangent.z);
  const up = new THREE.Vector3(0, 1, 0);
  // forward x up is the road's right: a right-handed basis, so windings stay outward.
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

/** Point at arc length s, `lateral` right of the centre-line, at absolute height y. */
function worldPoint(track, s, lateral, y) {
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  return [point.x - tangent.z * lateral, y, point.z + tangent.x * lateral];
}

/**
 * Right half of the deck edge, from the kerb over the walkway and the balustrade plinth, out
 * along the slab's top, round its edge and drip, and back under the oversail to the wall face;
 * mirrored for the left. The handrail is a separate profile on top of the posts and balusters.
 */
function deckEdgeProfile() {
  const P = PARAPET;
  const { drip } = SLAB;
  return [
    { a: [P.kerb, -0.005], b: [P.kerb, P.kerbTop], part: PART.STONE },
    { a: [P.kerb, P.kerbTop], b: [P.inner, P.kerbTop], part: PART.STONE, ao: [1, 0.8] },
    { a: [P.inner, P.kerbTop], b: [P.inner, P.plinthTop], part: PART.STONE, ao: [0.8, 1] },
    { a: [P.inner, P.plinthTop], b: [P.outer, P.plinthTop], part: PART.STONE, ao: 0.85 },
    { a: [P.outer, P.plinthTop], b: [P.outer, SLAB.edgeTop + 0.03], part: PART.STONE, ao: [1, 0.8] },
    // The slab's exposed top falls toward the edge, shedding water off the bridge.
    { a: [P.outer, SLAB.edgeTop + 0.03], b: [SLAB.edge, SLAB.edgeTop], part: PART.STONE, ao: [0.8, 1] },
    { a: [SLAB.edge, SLAB.edgeTop], b: [SLAB.edge, SLAB.edgeBottom], part: PART.DRESSED },
    { a: [SLAB.edge, SLAB.edgeBottom], b: [drip.to, SLAB.edgeBottom], part: PART.DRESSED, ao: 0.7 },
    { a: [drip.to, SLAB.edgeBottom], b: [drip.to, SLAB.edgeBottom + drip.depth], part: PART.DRESSED, ao: 0.45 },
    { a: [drip.to, SLAB.edgeBottom + drip.depth], b: [drip.from, SLAB.edgeBottom + drip.depth], part: PART.DRESSED, ao: 0.4 },
    { a: [drip.from, SLAB.edgeBottom + drip.depth], b: [drip.from, SLAB.edgeBottom], part: PART.DRESSED, ao: 0.45 },
    // The soffit thickens back to the wall and sits in its own shadow.
    { a: [drip.from, SLAB.edgeBottom], b: [WALL, SLAB.root], part: PART.DRESSED, ao: [0.65, 0.45] },
  ];
}

/** The moulded handrail capping the balustrade (right half; mirrored for the left). */
function handrailProfile() {
  const P = PARAPET;
  const inner = P.inner - P.railLip;
  const outer = P.outer + P.railLip;
  return [
    { a: [outer, P.railBottom], b: [inner, P.railBottom], part: PART.DRESSED, ao: 0.6 },
    { a: [inner, P.railBottom], b: [inner, P.railTop - 0.05], part: PART.DRESSED },
    // Rounded-off arrises so the rail catches a highlight along its edges.
    { a: [inner, P.railTop - 0.05], b: [inner + 0.05, P.railTop], part: PART.DRESSED },
    { a: [inner + 0.05, P.railTop], b: [outer - 0.05, P.railTop], part: PART.DRESSED },
    { a: [outer - 0.05, P.railTop], b: [outer, P.railTop - 0.05], part: PART.DRESSED },
    { a: [outer, P.railTop - 0.05], b: [outer, P.railBottom], part: PART.DRESSED },
  ];
}

function buildDeckEdge(track, plan, builder) {
  // Run a little past each end so the parapets disappear into the abutments.
  const from = plan.start - 2;
  const to = plan.end + 2;
  const steps = Math.ceil((to - from) / FRAME_STEP);
  const frames = [];
  for (let k = 0; k <= steps; k++) frames.push(frameAt(track, from + ((to - from) * k) / steps, from + ((to - from) * k) / steps));
  for (const half of [deckEdgeProfile(), handrailProfile()]) builder.sweep(frames, [...half, ...mirrorSegments(half)]);
}

/** Posts and lamp pedestals under the handrail; balusters come back as instance matrices. */
function buildBalustrade(track, plan, builder) {
  const balustrade = planBalustrade(plan);
  const balusterMatrices = [];
  const P = PARAPET;
  for (const [side, { posts, balusters }] of [
    [1, balustrade.right],
    [-1, balustrade.left],
  ]) {
    for (const post of posts) {
      const matrix = roadMatrix(track, post.s);
      const half = post.halfWidth;
      const z0 = side > 0 ? P.inner - 0.02 : -P.outer - 0.02;
      const z1 = side > 0 ? P.outer + 0.02 : -P.inner + 0.02;
      builder.box([-half, P.plinthTop - 0.01, z0], [half, P.railBottom + 0.005, z1], PART.DRESSED, matrix);
    }
    for (const s of balusters) {
      balusterMatrices.push(roadMatrix(track, s).multiply(new THREE.Matrix4().makeTranslation(0, P.plinthTop, side * BALUSTRADE.lateral)));
    }
  }
  return balusterMatrices;
}

/** A square vase baluster from the plinth (y = 0) up to the handrail, in dressed stone. */
function buildBalusterGeometry() {
  const builder = new PartGeometryBuilder();
  const height = PARAPET.railBottom - PARAPET.plinthTop;
  const w = BALUSTRADE.balusterHalfWidth;
  // [half width at bottom, half width at top, height of the top] from the plinth up.
  const courses = [
    [w, w, 0.06],
    [w * 0.6, w * 0.9, 0.2],
    [w * 0.9, w * 0.45, 0.36],
    [w * 0.7, w * 0.7, 0.39],
    [w * 0.45, w * 0.6, height - 0.06],
    [w, w, height],
  ];
  let y = 0;
  for (const [bottom, top, to] of courses) {
    builder.taperedBox([bottom, bottom], [top, top], y, to, PART.DRESSED);
    y = to;
  }
  return builder.toGeometry();
}

/** Corbel table under the oversailing slab, with a stone spout half way between corbels. */
function buildCorbels(track, plan, builder) {
  const { upper, lower } = CORBEL;
  const from = Math.ceil((plan.start - 1) / CORBEL.pitch) * CORBEL.pitch;
  for (let s = from; s <= plan.end + 1; s += CORBEL.pitch) {
    const matrix = roadMatrix(track, s);
    const half = CORBEL.halfAlong;
    for (const side of [1, -1]) {
      const span = (reach) => (side > 0 ? [WALL - 0.05, reach] : [-reach, -WALL + 0.05]);
      const [u0, u1] = span(upper.reach);
      builder.box([-half, upper.bottom, u0], [half, SLAB.root + 0.02, u1], PART.DRESSED, matrix);
      const [l0, l1] = span(lower.reach);
      builder.box([-half * 0.8, lower.bottom, l0], [half * 0.8, upper.bottom + 0.01, l1], PART.DRESSED, matrix);
    }
  }
  const firstSpout = Math.ceil((plan.start - SPOUT.offset) / SPOUT.pitch) * SPOUT.pitch + SPOUT.offset;
  for (let s = firstSpout; s <= plan.end; s += SPOUT.pitch) {
    const matrix = roadMatrix(track, s);
    for (const side of [1, -1]) {
      const [z0, z1] = side > 0 ? [WALL - 0.05, WALL + 0.42] : [-WALL - 0.42, -WALL + 0.05];
      builder.box([-0.07, SLAB.root - 0.16, z0], [0.07, SLAB.root - 0.04, z1], PART.DARK_METAL, matrix);
    }
  }
}

/** Steel finger joints across the deck where it meets the abutments and over the springings. */
function buildExpansionJoints(track, plan, builder) {
  const stations = [plan.start, plan.end];
  if (plan.arch) stations.push(plan.arch.startS, plan.arch.endS);
  for (const s of stations) {
    const matrix = roadMatrix(track, s);
    builder.box([-JOINT.width / 2, -0.02, -PARAPET.kerb], [JOINT.width / 2, JOINT.proud, PARAPET.kerb], PART.JOINT, matrix);
  }
}

/** Stations along the bridge for the walls: every metre plus every support edge, sorted. */
function wallStations(plan) {
  const set = new Set();
  for (let s = plan.start - 8; s <= plan.end + 8; s += STRIP_STEP) set.add(Math.round(s * 1000) / 1000);
  for (const support of plan.arcade.supports) {
    for (const s of [support.s0, support.s1]) set.add(Math.round(s * 1000) / 1000);
  }
  return [...set].sort((a, b) => a - b);
}

/** Spandrel walls on both faces: from the walling's underside up to the cornice. */
function buildSpandrelWalls(track, plan, builder) {
  const stations = wallStations(plan);
  const { wallBottomAt } = plan.arcade;
  for (const side of [1, -1]) {
    const lateral = side * WALL;
    for (let k = 0; k < stations.length - 1; k++) {
      const s0 = stations[k];
      const s1 = stations[k + 1];
      const top0 = track.pointAt(s0).y + SLAB.root;
      const top1 = track.pointAt(s1).y + SLAB.root;
      // Sampled just inside the step so a support edge gives a clean vertical jump.
      const bottom0 = wallBottomAt(s0 + 1e-4);
      const bottom1 = wallBottomAt(s1 - 1e-4);
      if (bottom0 >= top0 && bottom1 >= top1) continue;
      const tangent = track.tangentAt((s0 + s1) / 2);
      const normal = [-tangent.z * side, 0, tangent.x * side];
      const a = worldPoint(track, s0, lateral, Math.min(bottom0, top0));
      const b = worldPoint(track, s1, lateral, Math.min(bottom1, top1));
      const c = worldPoint(track, s1, lateral, top1);
      const d = worldPoint(track, s0, lateral, top0);
      builder.facingQuad(
        a,
        b,
        c,
        d,
        normal,
        PART.SPANDREL,
        [
          [s0, top0 - a[1]],
          [s1, top1 - b[1]],
          [s1, 0],
          [s0, 0],
        ],
        [0.85, 0.85, 0.92, 0.92],
      );
    }
  }
}

/**
 * Barrel vault under an arch: its soffit across the full width, darker toward the middle where
 * it sees least sky, and a voussoir band standing proud on both wall faces.
 * `stations` are arc lengths along it, `curve(s)` the intrados height there; `ring` is the band's
 * depth and `proud` how far it projects.
 */
function buildVault(track, builder, stations, curve, { ring, proud, soffitOcclusion }) {
  const steps = stations.length - 1;
  const halfWidth = WALL + proud;
  const [edgeAo, middleAo] = soffitOcclusion;
  let arc = 0;
  for (let k = 0; k < steps; k++) {
    const s0 = stations[k];
    const s1 = stations[k + 1];
    const y0 = curve(s0);
    const y1 = curve(s1);
    const tangent = track.tangentAt((s0 + s1) / 2);
    const forward = [tangent.x, 0, tangent.z];
    // Normal of the soffit: perpendicular to the curve, toward the opening below it.
    const slope = (y1 - y0) / (s1 - s0);
    const length = Math.hypot(1, slope);
    const down = [(forward[0] * slope) / length, -1 / length, (forward[2] * slope) / length];
    const segment = Math.hypot(s1 - s0, y1 - y0);
    for (const [l0, l1, ao0, ao1] of [
      [-halfWidth, 0, edgeAo, middleAo],
      [0, halfWidth, middleAo, edgeAo],
    ]) {
      builder.facingQuad(
        worldPoint(track, s0, l0, y0),
        worldPoint(track, s1, l0, y1),
        worldPoint(track, s1, l1, y1),
        worldPoint(track, s0, l1, y0),
        down,
        PART.STONE,
        [
          [arc, l0],
          [arc + segment, l0],
          [arc + segment, l1],
          [arc, l1],
        ],
        [ao0, ao0, ao1, ao1],
      );
    }
    // Voussoir bands: the face, then the band's back edge where it stands off the wall.
    const up = [-down[0], -down[1], -down[2]];
    for (const side of [1, -1]) {
      const outward = [-tangent.z * side, 0, tangent.x * side];
      const lateral = side * halfWidth;
      const inner0 = worldPoint(track, s0, lateral, y0);
      const inner1 = worldPoint(track, s1, lateral, y1);
      const outer0 = worldPoint(track, s0, lateral, y0 + ring);
      const outer1 = worldPoint(track, s1, lateral, y1 + ring);
      builder.facingQuad(
        inner0,
        inner1,
        outer1,
        outer0,
        outward,
        PART.VOUSSOIR,
        [
          [arc, 0],
          [arc + segment, 0],
          [arc + segment, ring],
          [arc, ring],
        ],
        [0.8, 0.8, 0.95, 0.95],
      );
      builder.facingQuad(
        outer0,
        outer1,
        worldPoint(track, s1, side * WALL, y1 + ring),
        worldPoint(track, s0, side * WALL, y0 + ring),
        up,
        PART.VOUSSOIR,
        null,
        0.85,
      );
    }
    arc += segment;
  }
}

/** The great arch: ring, soffit, and the back of the ring seen through the open spandrels. */
function buildGreatArch(track, plan, builder) {
  const { arch } = plan;
  if (!arch) return;
  const half = BRIDGE.ringHalfDepth;
  // Run on past the springings so the ring's ends are buried in the rock.
  const from = arch.startS - 3;
  const to = arch.endS + 3;
  const steps = Math.ceil((to - from) / 1.5);
  const stations = [];
  for (let k = 0; k <= steps; k++) stations.push(from + ((to - from) * k) / steps);
  const intrados = (s) => arch.heightAt(s) - half;
  buildVault(track, builder, stations, intrados, { ring: half * 2, proud: RING_PROUD, soffitOcclusion: [0.7, 0.4] });
  for (let k = 0; k < steps; k++) {
    const s0 = from + ((to - from) * k) / steps;
    const s1 = from + ((to - from) * (k + 1)) / steps;
    const y0 = arch.heightAt(s0) + half;
    const y1 = arch.heightAt(s1) + half;
    const lateral = WALL + RING_PROUD;
    builder.facingQuad(
      worldPoint(track, s0, -lateral, y0),
      worldPoint(track, s1, -lateral, y1),
      worldPoint(track, s1, lateral, y1),
      worldPoint(track, s0, lateral, y0),
      [0, 1, 0],
      PART.STONE,
      null,
      0.8,
    );
  }
  // Skewbacks: massive blocks at the springings that take the thrust into the rock.
  for (const s of [arch.startS, arch.endS]) {
    const matrix = roadMatrix(track, s, 0);
    const y = arch.heightAt(s);
    const outline = (halfAlong, lateral) => [
      [-halfAlong, -lateral],
      [halfAlong, -lateral],
      [halfAlong, lateral],
      [-halfAlong, lateral],
    ];
    builder.loft(outline(4.2, WALL + 0.6), outline(3.4, WALL + 0.4), y - 6, y + 1.2, PART.STONE, { matrix, occlusion: [0.6, 0.9] });
  }
}

/** Plan outline of a pier, with pointed cutwaters on both faces when `cutwater` > 0. */
function pierOutline(halfAlong, lateral, cutwater) {
  return [
    [-halfAlong, -lateral],
    [0, -lateral - cutwater],
    [halfAlong, -lateral],
    [halfAlong, lateral],
    [0, lateral + cutwater],
    [-halfAlong, lateral],
  ];
}

function buildSupports(track, plan, builder) {
  for (const support of plan.arcade.supports) {
    if (support.top === null) continue;
    const matrix = roadMatrix(track, support.s, 0);
    const halfAlong = (support.s1 - support.s0) / 2;
    if (support.kind === 'spandrel') {
      const lateral = WALL + SPANDREL_PIER.proud;
      const outline = pierOutline(halfAlong, lateral, 0);
      builder.loft(outline, outline, support.bottom, support.top, PART.STONE, { matrix, occlusion: [0.7, 0.95] });
      continue;
    }
    if (support.kind === 'abutment') {
      const outline = pierOutline(halfAlong, WALL + 0.5, 0);
      builder.loft(outline, outline, support.bottom, support.top, PART.STONE, { matrix, occlusion: [0.75, 0.95] });
      continue;
    }
    // Tall piers: battered, pointed cutwaters up to a capped offset, then a plain shaft whose
    // top is a moulded impost course the arches spring from.
    const lateral = WALL + PIER.proud;
    const height = support.top - support.bottom;
    const flare = height * PIER.batter;
    const groundLevel = support.bottom + BRIDGE.footingDepth;
    const capY = Math.min(support.top - 3, groundLevel + THREE.MathUtils.clamp(height * 0.4, 3, 12));
    const atY = (y) => (support.top - y) / height;
    const outlineAt = (y, cutwater) => pierOutline(halfAlong + flare * atY(y), lateral + flare * atY(y), cutwater);
    const cutwater = halfAlong + flare * atY(capY);
    const ao = (y) => 0.65 + 0.35 * Math.min(1, (y - groundLevel) / 6);
    builder.loft(outlineAt(support.bottom, cutwater + flare), outlineAt(capY, cutwater), support.bottom, capY, PART.STONE, {
      matrix,
      occlusion: [ao(groundLevel), ao(capY)],
      topCap: false,
    });
    builder.loft(outlineAt(capY, cutwater), outlineAt(capY + cutwater * 0.9, 0), capY, capY + cutwater * 0.9, PART.STONE, {
      matrix,
      occlusion: [ao(capY), 1],
      topCap: false,
    });
    const impost = support.top - 0.45;
    builder.loft(outlineAt(capY + cutwater * 0.9, 0), outlineAt(impost, 0), capY + cutwater * 0.9, impost, PART.STONE, { matrix, topCap: false });
    const capOutline = pierOutline(halfAlong + 0.12, lateral + 0.12, 0);
    builder.loft(capOutline, capOutline, impost, support.top, PART.STONE, { matrix, bottomCap: true });
  }
}

function buildArcadeVaults(track, plan, builder) {
  for (const gap of plan.arcade.gaps) {
    if (!gap.arched) continue;
    const curve = (s) => {
      const x = (s - gap.middle) / gap.halfSpan;
      return gap.springing + gap.rise * Math.sqrt(Math.max(0, 1 - x * x));
    };
    // Cosine spacing: finer toward the springings, where a semicircle turns fastest.
    const steps = Math.max(8, Math.ceil(gap.halfSpan * 2));
    const stations = [];
    for (let k = 0; k <= steps; k++) stations.push(gap.middle - gap.halfSpan * Math.cos((k / steps) * Math.PI));
    buildVault(track, builder, stations, curve, { ring: SMALL_RING.depth, proud: SMALL_RING.proud, soffitOcclusion: [0.75, 0.5] });
  }
}

function buildAbutmentBlocks(track, plan, builder) {
  for (const [s, backward] of [
    [plan.start, true],
    [plan.end, false],
  ]) {
    const matrix = roadMatrix(track, s);
    const [x0, x1] = backward ? [-8, 1.5] : [-1.5, 8];
    builder.box([x0, -12, -WALL - 0.5], [x1, SLAB.root, WALL + 0.5], PART.STONE, matrix);
  }
}

/**
 * Cast-iron swan-neck lamps: a stone block on the pedestal's handrail, a fluted column, and an
 * arm curving out over the kerb to a hanging lantern.
 */
function buildLampPosts(track, plan, builder) {
  const P = PARAPET;
  const base = P.railTop;
  const top = base + LAMP_POST.height;
  for (const lamp of plan.lamps) {
    const side = lamp.side;
    const matrix = roadMatrix(track, lamp.s).multiply(new THREE.Matrix4().makeTranslation(0, 0, side * BALUSTRADE.lateral));
    builder.taperedBox([0.26, 0.26], [0.22, 0.22], base, base + 0.32, PART.DRESSED, matrix);
    builder.box([-0.25, base + 0.32, -0.25], [0.25, base + 0.38, 0.25], PART.DRESSED, matrix);
    builder.taperedBox([0.14, 0.14], [0.1, 0.1], base + 0.38, base + 0.95, PART.DARK_METAL, matrix);
    builder.box([-0.12, base + 0.95, -0.12], [0.12, base + 1.0, 0.12], PART.DARK_METAL, matrix);
    builder.taperedBox([0.065, 0.065], [0.045, 0.045], base + 1.0, top, PART.DARK_METAL, matrix);
    // The arm: short straight pieces round a quarter circle from the column top to over the road.
    const radius = LAMP_POST.reach;
    let previous = [0, top];
    for (let k = 1; k <= 6; k++) {
      const angle = (k / 6) * (Math.PI / 2);
      const point = [-side * radius * (1 - Math.cos(angle)), top + radius * 0.35 * Math.sin(angle)];
      const dz = point[0] - previous[0];
      const dy = point[1] - previous[1];
      const length = Math.hypot(dz, dy);
      const piece = matrix
        .clone()
        .multiply(new THREE.Matrix4().makeTranslation(0, (point[1] + previous[1]) / 2, (point[0] + previous[0]) / 2))
        .multiply(new THREE.Matrix4().makeRotationX(Math.atan2(dz, dy)));
      builder.box([-0.035, -length / 2 - 0.02, -0.035], [0.035, length / 2 + 0.02, 0.035], PART.DARK_METAL, piece);
      previous = point;
    }
    // Lantern hanging from the arm's tip.
    const head = matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, previous[0]));
    const tip = previous[1];
    builder.box([-0.02, tip - 0.18, -0.02], [0.02, tip, 0.02], PART.DARK_METAL, head);
    builder.taperedBox([0.04, 0.04], [0.23, 0.23], tip - 0.36, tip - 0.18, PART.DARK_METAL, head);
    builder.taperedBox([0.17, 0.17], [0.12, 0.12], tip - 0.78, tip - 0.36, PART.LAMP, head);
    builder.taperedBox([0.06, 0.06], [0.15, 0.15], tip - 0.86, tip - 0.78, PART.DARK_METAL, head);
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
  if (!section) return { group, plan: null, keepsClear: () => false };

  const plan = planBridge({
    start: section.start,
    end: section.end,
    deckAt: (s) => track.pointAt(s).y,
    groundAt: (s) => groundUnderDeck(track, heightAt, s),
  });

  const builder = new PartGeometryBuilder();
  buildDeckEdge(track, plan, builder);
  buildSpandrelWalls(track, plan, builder);
  buildGreatArch(track, plan, builder);
  buildArcadeVaults(track, plan, builder);
  buildSupports(track, plan, builder);
  buildAbutmentBlocks(track, plan, builder);
  buildCorbels(track, plan, builder);
  buildExpansionJoints(track, plan, builder);
  buildLampPosts(track, plan, builder);
  const balusterMatrices = buildBalustrade(track, plan, builder);

  // Lanterns glow softly: it is still daylight, they only need to read as lit.
  const material = createStructureMaterial({ lampGlow: 2.2 });
  const structure = new THREE.Mesh(builder.toGeometry(), material);
  structure.name = 'bridgeStructure';
  // Thousands of balusters: they cast their comb of shadows on the deck but are too fine to
  // matter in the wet-road mirror or the car's reflections.
  const balusters = instancedMesh(buildBalusterGeometry(), material, balusterMatrices, 'bridgeBalusters');
  balusters.layers.enable(LAYER.SHADOW_CASTER);
  // Parapets and lanterns show in the wet road and the car's paint; the arches cast the long
  // shadows across the gorge that make its depth read.
  structure.layers.enable(LAYER.MIRROR);
  structure.layers.enable(LAYER.PROBE);
  structure.layers.enable(LAYER.SHADOW_CASTER);
  group.add(structure, balusters);

  // Over the deck the terrain reports the deck as its surface, so a plant scattered there would
  // stand on the road (or float over the gorge); the slab's overhang plus a plant's spread stays bare.
  const clearReach = SLAB.edge + 1.5;
  function keepsClear(x, z) {
    const near = track.project(x, z);
    return near.distance <= clearReach && near.s > section.start && near.s < section.end;
  }
  return { group, plan, keepsClear };
}

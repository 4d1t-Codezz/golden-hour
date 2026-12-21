import * as THREE from 'three';
import { LAYER, sharedUniforms } from '../render/sharedLighting.js';
import {
  MAX_TUNNELS,
  TUNNEL_LIGHTING,
  archHeightAt,
  describeTunnel,
  tunnelFrameAt,
  tunnelSkyVisibility,
} from '../render/tunnelGlsl.js';
import { PART, PartGeometryBuilder, instancedMesh, mirrorSegments, vaultSegments } from './structureGeometry.js';
import { createStructureMaterial } from './structureMaterial.js';

/**
 * Road tunnels: the tube (gutters with drain grates, raised walkways behind painted kerbs,
 * enamelled wall cladding over a dark plinth, a steel capping trim, then a sprayed-concrete vault
 * with cast ribs; an outer shell where the hillside is cut open at the portals), emergency niches
 * with their own lamp, telephone cabinet and SOS sign, stone-faced portal headwalls with a ring
 * of voussoirs round a chamfered arch, two rows of linear lamps on cable trays near the crown,
 * jet fans, lit escape signs and kerb guide lights. Lighting inside comes from tunnelGlsl.js,
 * which this module configures; tunnelFactorAt() gives the CPU the same answer for audio and
 * exposure.
 */

const ROAD_EDGE = 4;
/** Slot drain along the gutter, lateral extent. */
const GRATE = Object.freeze({ inner: 4.82, outer: 5.02 });
const WALKWAY_EDGE = 5.1;
const WALKWAY_HEIGHT = 0.25;
/** Enamelled cladding from the walkway up to here, capped by a steel trim standing proud. */
const CLADDING_TOP = 3.15;
const TRIM = Object.freeze({ proud: 0.14, height: 0.15 });
/** Cast ribs across the vault: every `spacing` metres, `width` long, standing `depth` proud. */
const RIB = Object.freeze({ spacing: 12, width: 0.6, depth: 0.16 });
/** Emergency niches, alternating sides: `length` along the wall, `depth` into it, `top` high. */
export const NICHE = Object.freeze({ spacing: 150, first: 75, length: 3, depth: 0.8, top: 2.4 });
/** Lit escape-route signs on the walls, alternating sides, and guide lights in the kerbs. */
const ESCAPE_SIGN = Object.freeze({ spacing: 50, height: 1.35, nicheClearance: 6 });
const GUIDE_LIGHT_SPACING = 12.5;
/** Cable tray each lamp row hangs from, just under the vault. */
const TRAY = Object.freeze({ halfWidth: 0.13, depth: 0.08 });
/** The terrain hole is 2.5 m wider and 1.5 m taller than the tube; the shell fills it. */
const SHELL_OUTSET = 2.6;
const SHELL_FLOOR = -1.5;
const FRAME_STEP = 4;
const VAULT_STEPS = 14;

const PORTAL = Object.freeze({
  halfWidth: 16,
  depth: 1.2,
  chamfer: 0.35,
  base: -3,
  minTop: 10.5,
  maxTop: 13,
  // The hillside is sampled this far inside the portal to size the headwall to it.
  hillProbe: 8,
  /** Voussoir ring and jamb quoins: width on the face and how far they stand proud of it. */
  ringWidth: 1.05,
  ringProud: 0.14,
});

/**
 * Retaining walls flanking the approach to each portal, stepping down from the headwall into the
 * cutting, with a paved apron between them and the road. The apron also covers the strip where
 * the terrain is cut away in front of the portal (see the wiring notes on the terrain hole).
 */
const WING_WALL = Object.freeze({ lateral: 7.7, thickness: 0.6, length: 16, endHeight: 1.4, step: 2 });

/**
 * The open cutting in front of each portal, between the wing walls: the terrain is cut away
 * here (the coarse terrain grid otherwise bridges from the road up to the hillside and rises
 * as a mound inside the portal opening) and nothing is planted.
 */
export const PORTAL_CUTTING = Object.freeze({
  length: WING_WALL.length,
  halfWidth: WING_WALL.lateral + WING_WALL.thickness,
});

const JET_FAN = Object.freeze({ radius: 0.55, length: 4, lateral: 3.6, gap: 0.25 });

/**
 * Exposure adaptation: inside a tunnel the eye opens up (exposure x (1 + gain)), slowly going
 * in and faster coming out, so the exit first blooms and then settles.
 */
// The gain only partly opens the eye: a tunnel should still read darker and more contrasty than
// the sunlit road (at 0.9 the lamp-lit walls washed out to a flat cream).
export const TUNNEL_ADAPTATION = Object.freeze({ gain: 0.45, enterSeconds: 1.4, exitSeconds: 0.7 });

/** One adaptation step toward `target` (0..1) over dt seconds. */
export function adaptTowards(current, target, dt) {
  const seconds = target > current ? TUNNEL_ADAPTATION.enterSeconds : TUNNEL_ADAPTATION.exitSeconds;
  return current + (target - current) * (1 - Math.exp(-Math.max(dt, 0) / seconds));
}

/** Frame `along` metres into the tunnel: origin on the road centre-line, right of travel. */
function tunnelFrame(track, tunnel, along) {
  const s = tunnel.start + along;
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  return {
    origin: new THREE.Vector3(point.x, point.y, point.z),
    right: new THREE.Vector3(-tangent.z, 0, tangent.x),
    forward: [tangent.x, 0, tangent.z],
    along,
  };
}

/** Arc-length frames along the tunnel section of the track, every FRAME_STEP metres. */
function tunnelFrames(track, tunnel, from = 0, to = tunnel.end - tunnel.start) {
  const frames = [];
  const steps = Math.max(1, Math.ceil((to - from) / FRAME_STEP));
  for (let k = 0; k <= steps; k++) frames.push(tunnelFrame(track, tunnel, from + ((to - from) * k) / steps));
  return frames;
}

/**
 * Stations along the tube every FRAME_STEP metres plus the ends of every niche, so each span
 * between neighbouring stations is either wholly beside a niche or wholly clear of one.
 */
export function tubeStations(length, niches) {
  const stations = new Set([0, length]);
  for (let along = FRAME_STEP; along < length; along += FRAME_STEP) stations.add(along);
  for (const niche of niches) {
    stations.add(niche.along);
    stations.add(niche.along + NICHE.length);
  }
  return [...stations].sort((a, b) => a - b);
}

/** Wall of the right half from the walkway up to the springing; `niche` opens its lower part. */
function wallProfile(halfWidth, springing, niche) {
  const trimBottom = CLADDING_TOP;
  const trimTop = CLADDING_TOP + TRIM.height;
  const inner = halfWidth - TRIM.proud;
  return [
    // v is the height above the road on the cladding, which lays out its bands and grime.
    { a: [halfWidth, WALKWAY_HEIGHT], b: [halfWidth, NICHE.top], part: PART.PANEL, v0: WALKWAY_HEIGHT, opening: niche },
    { a: [halfWidth, NICHE.top], b: [halfWidth, trimBottom], part: PART.PANEL, v0: NICHE.top },
    // Capping trim: underside, face, top.
    { a: [halfWidth, trimBottom], b: [inner, trimBottom], part: PART.STEEL, ao: 0.8 },
    { a: [inner, trimBottom], b: [inner, trimTop], part: PART.STEEL },
    { a: [inner, trimTop], b: [halfWidth, trimTop], part: PART.STEEL, ao: [1, 0.7] },
    { a: [halfWidth, trimTop], b: [halfWidth, springing], part: PART.SHOTCRETE, ao: [0.75, 1] },
  ];
}

/** Cross-section of the right half of the tube, from the road edge round to the crown. */
function innerHalfProfile(halfWidth, height, niche = false) {
  const springing = height * 0.5;
  return [
    { a: [ROAD_EDGE, 0], b: [GRATE.inner, 0], part: PART.WALKWAY, ao: [1, 0.85] },
    { a: [GRATE.inner, 0], b: [GRATE.outer, 0], part: PART.DARK_METAL, ao: 0.7 },
    { a: [GRATE.outer, 0], b: [WALKWAY_EDGE, 0], part: PART.WALKWAY, ao: 0.7 },
    { a: [WALKWAY_EDGE, 0], b: [WALKWAY_EDGE, WALKWAY_HEIGHT], part: PART.KERB, v0: 0, ao: [0.75, 1] },
    { a: [WALKWAY_EDGE, WALKWAY_HEIGHT], b: [halfWidth, WALKWAY_HEIGHT], part: PART.WALKWAY, ao: [1, 0.8] },
    ...wallProfile(halfWidth, springing, niche),
    ...vaultSegments(halfWidth, springing, height, VAULT_STEPS, PART.SHOTCRETE),
  ];
}

function buildTube(track, tunnel, plan, builder) {
  const { halfWidth, height } = tunnel.profile;
  const length = tunnel.end - tunnel.start;
  const right = innerHalfProfile(halfWidth, height);
  const sections = {
    clear: [...right, ...mirrorSegments(right)],
    nicheRight: [...innerHalfProfile(halfWidth, height, true), ...mirrorSegments(right)],
    nicheLeft: [...right, ...mirrorSegments(innerHalfProfile(halfWidth, height, true))],
  };
  const stations = tubeStations(length, plan.niches);
  let frame = tunnelFrame(track, tunnel, stations[0]);
  for (let k = 0; k < stations.length - 1; k++) {
    const next = tunnelFrame(track, tunnel, stations[k + 1]);
    const middle = (stations[k] + stations[k + 1]) / 2;
    const niche = plan.niches.find((n) => middle > n.along && middle < n.along + NICHE.length);
    const profile = !niche ? sections.clear : niche.side > 0 ? sections.nicheRight : sections.nicheLeft;
    builder.sweep([frame, next], profile);
    frame = next;
  }
  for (const niche of plan.niches) buildNiche(track, tunnel, niche, builder);
  buildRibs(track, tunnel, plan, builder);
  buildCableTrays(track, tunnel, builder);

  // Outer shell, faces outward: only seen where the portal slopes dip into the terrain hole.
  const frames = tunnelFrames(track, tunnel);
  const outer = halfWidth + SHELL_OUTSET;
  const roof = height + SHELL_OUTSET - 1;
  builder.sweep(
    frames,
    [
      { a: [outer, SHELL_FLOOR], b: [outer, roof], part: PART.CONCRETE },
      { a: [outer, roof], b: [-outer, roof], part: PART.CONCRETE },
      { a: [-outer, roof], b: [-outer, SHELL_FLOOR], part: PART.CONCRETE },
    ],
    { flip: true },
  );
}

/** World point of a frame at (lateral, height). */
function framePoint(frame, lateral, height) {
  return [frame.origin.x + frame.right.x * lateral, frame.origin.y + height, frame.origin.z + frame.right.z * lateral];
}

/**
 * An emergency niche: floor, back wall and ceiling recessed into the wall, the two reveals, and
 * its fittings: a lamp in the ceiling and an orange telephone cabinet with an extinguisher box.
 */
function buildNiche(track, tunnel, niche, builder) {
  const { halfWidth } = tunnel.profile;
  const back = halfWidth + NICHE.depth;
  const half = [
    { a: [halfWidth, WALKWAY_HEIGHT], b: [back, WALKWAY_HEIGHT], part: PART.WALKWAY, ao: 0.7 },
    { a: [back, WALKWAY_HEIGHT], b: [back, NICHE.top], part: PART.NICHE, v0: WALKWAY_HEIGHT, ao: [0.6, 0.9] },
    { a: [back, NICHE.top], b: [halfWidth, NICHE.top], part: PART.NICHE, v0: NICHE.top, ao: 0.8 },
  ];
  const profile = niche.side > 0 ? half : mirrorSegments(half);
  const start = tunnelFrame(track, tunnel, niche.along);
  const end = tunnelFrame(track, tunnel, niche.along + NICHE.length);
  builder.sweep([start, end], profile);
  // Reveals, facing into the niche from either end.
  const side = niche.side;
  for (const [frame, facing] of [
    [start, 1],
    [end, -1],
  ]) {
    builder.facingQuad(
      framePoint(frame, side * halfWidth, WALKWAY_HEIGHT),
      framePoint(frame, side * back, WALKWAY_HEIGHT),
      framePoint(frame, side * back, NICHE.top),
      framePoint(frame, side * halfWidth, NICHE.top),
      frame.forward.map((v) => v * facing),
      PART.NICHE,
      [
        [0, WALKWAY_HEIGHT],
        [NICHE.depth, WALKWAY_HEIGHT],
        [NICHE.depth, NICHE.top],
        [0, NICHE.top],
      ],
      [0.7, 0.6, 0.85, 0.9],
    );
  }
  // Fittings in the niche's own frame: x along the niche, y up, z toward its back wall.
  const middle = niche.along + NICHE.length / 2;
  const matrix = fittingMatrix(track, tunnel, middle, side * halfWidth, 0);
  // On the left wall turn the frame round so z still points into the niche.
  if (side < 0) matrix.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
  const boxes = [
    // Ceiling lamp.
    [[-0.45, NICHE.top - 0.08, 0.25], [0.45, NICHE.top, 0.55], PART.DARK_METAL],
    [[-0.4, NICHE.top - 0.09, 0.3], [0.4, NICHE.top - 0.08, 0.5], PART.LAMP],
    // Telephone cabinet and extinguisher box on the back wall.
    [[-0.9, 0.95, NICHE.depth - 0.3], [-0.2, 1.95, NICHE.depth], PART.CABINET],
    [[0.35, 0.6, NICHE.depth - 0.25], [0.85, 1.4, NICHE.depth], PART.CABINET],
  ];
  for (const [min, max, part] of boxes) builder.box(min, max, part, matrix);
}

/**
 * Outline of the vault from the right trim up over the crown to the left trim, at `inset` in
 * from the finished surface: [lateral, height] points.
 */
function vaultOutline(halfWidth, height, inset) {
  const springing = height * 0.5;
  const trimTop = CLADDING_TOP + TRIM.height;
  const a = halfWidth - inset;
  const b = height - springing - inset;
  const points = [[a, trimTop]];
  const steps = VAULT_STEPS * 2;
  for (let k = 0; k <= steps; k++) {
    const t = (k / steps) * Math.PI;
    points.push([a * Math.cos(t), springing + b * Math.sin(t)]);
  }
  points.push([-a, trimTop]);
  return points;
}

/** Cast ribs: bands standing proud of the vault between the two capping trims. */
function buildRibs(track, tunnel, plan, builder) {
  const { halfWidth, height } = tunnel.profile;
  const surface = vaultOutline(halfWidth, height, 0);
  const rib = vaultOutline(halfWidth, height, RIB.depth);
  // The rib's inner face as sweep segments; its front side faces the axis.
  const segments = [];
  for (let k = 0; k < rib.length - 1; k++) {
    const [a, b] = [rib[k], rib[k + 1]];
    segments.push({ a, b, part: PART.SHOTCRETE, ao: 0.9 });
  }
  for (const along of plan.ribs) {
    const start = tunnelFrame(track, tunnel, along);
    const end = tunnelFrame(track, tunnel, along + RIB.width);
    builder.sweep([start, end], segments);
    for (const [frame, facing] of [
      [start, -1],
      [end, 1],
    ]) {
      for (let k = 0; k < rib.length - 1; k++) {
        builder.facingQuad(
          framePoint(frame, ...surface[k]),
          framePoint(frame, ...surface[k + 1]),
          framePoint(frame, ...rib[k + 1]),
          framePoint(frame, ...rib[k]),
          frame.forward.map((v) => v * facing),
          PART.SHOTCRETE,
          null,
          0.75,
        );
      }
    }
  }
}

/** A cable tray under the vault along each lamp row. */
function buildCableTrays(track, tunnel, builder) {
  const { halfWidth, height } = tunnel.profile;
  const lateral = TUNNEL_LIGHTING.lampRowLateral;
  const top = archHeightAt(lateral + TRAY.halfWidth, halfWidth, height);
  const bottom = lampMountHeight(tunnel) + LAMP_HOUSING.top;
  const frames = tunnelFrames(track, tunnel);
  for (const side of [1, -1]) {
    const [l0, l1] = side > 0 ? [lateral - TRAY.halfWidth, lateral + TRAY.halfWidth] : [-lateral - TRAY.halfWidth, -lateral + TRAY.halfWidth];
    builder.sweep(frames, [
      // Underside, then the two side faces (each faces away from the tray).
      { a: [l1, bottom], b: [l0, bottom], part: PART.DARK_METAL },
      { a: [l0, bottom], b: [l0, top], part: PART.DARK_METAL, ao: [1, 0.7] },
      { a: [l1, top], b: [l1, bottom], part: PART.DARK_METAL, ao: [0.7, 1] },
    ]);
  }
}

/** Headwall outline in portal space (x lateral, y height), the arch opening cut up from below. */
function headwallShape(halfWidth, height, top) {
  const { halfWidth: wallHalf, base, chamfer } = PORTAL;
  const springing = height * 0.5;
  // The bevel grows the solid by `chamfer`, so the outline's opening is that much larger and
  // the finished opening matches the tube exactly.
  const openHalf = halfWidth + chamfer;
  const openRise = height - springing + chamfer;
  const shape = new THREE.Shape();
  shape.moveTo(wallHalf, base);
  shape.lineTo(wallHalf, top);
  shape.lineTo(-wallHalf, top);
  shape.lineTo(-wallHalf, base);
  shape.lineTo(-openHalf, base);
  shape.lineTo(-openHalf, springing);
  const steps = 16;
  for (let k = 1; k <= steps; k++) {
    const t = Math.PI - (k / steps) * Math.PI;
    shape.lineTo(openHalf * Math.cos(t), springing + openRise * Math.sin(t));
  }
  shape.lineTo(openHalf, base);
  shape.closePath();
  return shape;
}

/** Height of the hillside just inside a portal, relative to the road there. */
function hillsideHeight(heightAt, point, tangent, inward) {
  let highest = -Infinity;
  for (const lateral of [-PORTAL.halfWidth, -11, 11, PORTAL.halfWidth]) {
    const x = point.x + tangent.x * inward * PORTAL.hillProbe - tangent.z * lateral;
    const z = point.z + tangent.z * inward * PORTAL.hillProbe + tangent.x * lateral;
    highest = Math.max(highest, heightAt(x, z) - point.y);
  }
  return highest;
}

function buildPortal(track, tunnel, heightAt, atStart, builder) {
  const { halfWidth, height } = tunnel.profile;
  const s = atStart ? tunnel.start : tunnel.end;
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  // Outward: back along the road at the entry portal, forward at the exit.
  const out = atStart ? -1 : 1;
  const top = THREE.MathUtils.clamp(
    hillsideHeight(heightAt, point, tangent, -out) + 1,
    PORTAL.minTop,
    PORTAL.maxTop,
  );
  const shape = headwallShape(halfWidth, height, top);
  const extruded = new THREE.ExtrudeGeometry(shape, {
    depth: PORTAL.depth,
    bevelEnabled: true,
    bevelThickness: PORTAL.chamfer,
    bevelSize: PORTAL.chamfer,
    bevelSegments: 1,
    curveSegments: 1,
  });
  // Portal space: x across, y up, z outward. x = y cross z keeps the basis right-handed, so
  // across is the road's right at the exit portal and its left at the entry.
  const outward = new THREE.Vector3(tangent.x * out, 0, tangent.z * out);
  const up = new THREE.Vector3(0, 1, 0);
  const across = new THREE.Vector3().crossVectors(up, outward);
  const matrix = new THREE.Matrix4().makeBasis(across, up, outward).setPosition(point.x, point.y, point.z);
  builder.geometry(extruded, PART.STONE, matrix);
  extruded.dispose();
  buildPortalRing(builder, halfWidth, height, matrix);
  // Coping along the top, overhanging both faces, over a plain string course.
  const coping = PORTAL.depth + PORTAL.chamfer * 2 + 0.5;
  const face = PORTAL.depth + PORTAL.chamfer;
  builder.box([-PORTAL.halfWidth, top - 1.1, face - 0.02], [PORTAL.halfWidth, top - 0.8, face + 0.12], PART.STONE, matrix);
  builder.box(
    [-PORTAL.halfWidth - 0.6, top, -PORTAL.chamfer - 0.25],
    [PORTAL.halfWidth + 0.6, top + 0.55, -PORTAL.chamfer - 0.25 + coping],
    PART.STONE,
    matrix,
  );
  return { s, top };
}

/**
 * Ring of voussoirs round the portal arch and quoins down its jambs, standing proud of the
 * headwall's outer face. Portal space: x across, y up, z outward.
 */
function buildPortalRing(builder, halfWidth, height, matrix) {
  const { chamfer, ringWidth, ringProud } = PORTAL;
  const springing = height * 0.5;
  const face = PORTAL.depth + chamfer;
  const front = face + ringProud;
  // The opening on the outer face is grown by the chamfer (see headwallShape).
  const a = halfWidth + chamfer;
  const b = height - springing + chamfer;
  // Outline of the opening from the right jamb's foot, up and over to the left jamb's foot.
  const inner = [];
  const outer = [];
  const jambSteps = 3;
  for (let k = 0; k <= jambSteps; k++) {
    const y = (springing * k) / jambSteps;
    inner.push([a, y]);
    outer.push([a + ringWidth * 0.8, y]);
  }
  const archSteps = 18;
  for (let k = 1; k <= archSteps; k++) {
    const t = (k / archSteps) * Math.PI;
    inner.push([a * Math.cos(t), springing + b * Math.sin(t)]);
    outer.push([(a + ringWidth) * Math.cos(t), springing + (b + ringWidth) * Math.sin(t)]);
  }
  for (let k = jambSteps - 1; k >= 0; k--) {
    const y = (springing * k) / jambSteps;
    inner.push([-a, y]);
    outer.push([-a - ringWidth * 0.8, y]);
  }
  const start = builder.positions.length;
  const startNormals = builder.normals.length;
  let around = 0;
  for (let k = 0; k < inner.length - 1; k++) {
    const [i0, i1, o0, o1] = [inner[k], inner[k + 1], outer[k], outer[k + 1]];
    const step = Math.hypot(i1[0] - i0[0], i1[1] - i0[1]);
    // Dressed face of the ring.
    builder.facingQuad(
      [i0[0], i0[1], front],
      [i1[0], i1[1], front],
      [o1[0], o1[1], front],
      [o0[0], o0[1], front],
      [0, 0, 1],
      PART.VOUSSOIR,
      [
        [around, 0],
        [around + step, 0],
        [around + step, ringWidth],
        [around, ringWidth],
      ],
    );
    // Soffit edge, facing into the opening, and the back edge facing out over the headwall.
    // In-plane normal of the edge, turned toward the middle of the opening.
    const mid = [(i0[0] + i1[0]) / 2, (i0[1] + i1[1]) / 2];
    let n = [-(i1[1] - i0[1]) / step, (i1[0] - i0[0]) / step];
    if (n[0] * (0 - mid[0]) + n[1] * (springing - mid[1]) < 0) n = [-n[0], -n[1]];
    const towardAxis = [n[0], n[1], 0];
    builder.facingQuad(
      [i0[0], i0[1], face],
      [i1[0], i1[1], face],
      [i1[0], i1[1], front],
      [i0[0], i0[1], front],
      towardAxis,
      PART.VOUSSOIR,
      null,
      0.7,
    );
    builder.facingQuad(
      [o0[0], o0[1], face],
      [o1[0], o1[1], face],
      [o1[0], o1[1], front],
      [o0[0], o0[1], front],
      [-towardAxis[0], -towardAxis[1], 0],
      PART.VOUSSOIR,
      null,
      0.85,
    );
    around += step;
  }
  builder.transformRange(start, startNormals, matrix);
}

/** Wing walls and apron either side of the approach to a portal. */
function buildWingWalls(track, portal, atStart, builder) {
  const out = atStart ? -1 : 1;
  const steps = Math.round(WING_WALL.length / WING_WALL.step);
  for (const side of [1, -1]) {
    const rows = [];
    for (let k = 0; k <= steps; k++) {
      const distance = k * WING_WALL.step;
      const s = portal.s + out * distance;
      const point = track.pointAt(s);
      const tangent = track.tangentAt(s);
      const rightX = -tangent.z * side;
      const rightZ = tangent.x * side;
      // Concave fall: the wall drops fast away from the headwall, then runs out low.
      const t = Math.min(1, distance / WING_WALL.length);
      const top = WING_WALL.endHeight + (portal.top - 0.8 - WING_WALL.endHeight) * (1 - t) * (1 - t);
      const at = (lateral, height) => [point.x + rightX * lateral, point.y + height, point.z + rightZ * lateral];
      rows.push({
        apronInner: at(ROAD_EDGE, -0.01),
        apronOuter: at(WING_WALL.lateral, -0.01),
        innerBase: at(WING_WALL.lateral, -1.5),
        innerTop: at(WING_WALL.lateral, top),
        outerTop: at(WING_WALL.lateral + WING_WALL.thickness, top),
        outerBase: at(WING_WALL.lateral + WING_WALL.thickness, -1.5),
        normal: [-rightX, 0, -rightZ],
        along: distance,
        top,
      });
    }
    for (let k = 0; k < rows.length - 1; k++) {
      // Order the pair so every quad winds toward its normal whichever way the wall runs.
      const flip = (out > 0) === (side > 0);
      const [a, b] = flip ? [rows[k + 1], rows[k]] : [rows[k], rows[k + 1]];
      const uv = (rowA, rowB, vA, vB) => [
        [rowA.along, vA(rowA)],
        [rowB.along, vA(rowB)],
        [rowB.along, vB(rowB)],
        [rowA.along, vB(rowA)],
      ];
      const heights = uv(a, b, () => -1.5, (row) => row.top);
      builder.quad(a.innerBase, b.innerBase, b.innerTop, a.innerTop, a.normal, PART.STONE, heights, [0.7, 0.7, 1, 1]);
      builder.quad(b.outerBase, a.outerBase, a.outerTop, b.outerTop, a.normal.map((v) => -v), PART.STONE, heights);
      builder.quad(a.innerTop, b.innerTop, b.outerTop, a.outerTop, [0, 1, 0], PART.STONE);
      builder.quad(a.apronInner, b.apronInner, b.apronOuter, a.apronOuter, [0, 1, 0], PART.WALKWAY);
    }
  }
}

/** Lamp housing, relative to a lamp's placement height: its top sits on the cable tray. */
const LAMP_HOUSING = Object.freeze({ halfLength: 0.7, halfWidth: 0.15, top: 0.06, bottom: -0.11 });

/** Placement height of the lamps: the light source (lens) is TUNNEL_LIGHTING.lampDrop under the arch. */
function lampMountHeight(tunnel) {
  const { halfWidth, height } = tunnel.profile;
  return archHeightAt(TUNNEL_LIGHTING.lampRowLateral, halfWidth, height) - TUNNEL_LIGHTING.lampDrop + 0.16;
}

/** Linear ceiling luminaire: aluminium body, end caps and a long lens; local x along the tunnel. */
function buildLampGeometry() {
  const builder = new PartGeometryBuilder();
  const { halfLength, halfWidth, top, bottom } = LAMP_HOUSING;
  builder.box([-halfLength, bottom, -halfWidth], [halfLength, top, halfWidth], PART.STEEL);
  for (const x of [-halfLength, halfLength - 0.05]) builder.box([x, bottom - 0.02, -halfWidth - 0.01], [x + 0.05, top, halfWidth + 0.01], PART.DARK_METAL);
  builder.box([-halfLength + 0.07, bottom - 0.015, -halfWidth + 0.04], [halfLength - 0.07, bottom, halfWidth - 0.04], PART.LAMP);
  return builder.toGeometry();
}

/** A pair of jet fans side by side, hung from the vault; local x along the tunnel. */
function buildJetFanGeometry() {
  const builder = new PartGeometryBuilder();
  const { radius, length } = JET_FAN;
  const cylinder = new THREE.CylinderGeometry(radius, radius, length, 18, 1, true);
  const ring = new THREE.CylinderGeometry(radius * 1.12, radius * 1.12, 0.25, 18, 1, true);
  const toAlong = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
  builder.geometry(cylinder, PART.DARK_METAL, toAlong);
  for (const x of [-length / 2 + 0.12, length / 2 - 0.12]) {
    builder.geometry(ring, PART.STEEL, new THREE.Matrix4().makeTranslation(x, 0, 0).multiply(toAlong));
  }
  // Hangers up into the vault.
  for (const x of [-1.2, 1.2]) builder.box([x - 0.05, radius - 0.05, -0.05], [x + 0.05, radius + 0.9, 0.05], PART.STEEL);
  cylinder.dispose();
  ring.dispose();
  return builder.toGeometry();
}

/** Lit sign box on the wall with its face on local +z (toward the road); uv on the face in metres. */
function buildSignGeometry(halfWidth, halfHeight, part) {
  const builder = new PartGeometryBuilder();
  builder.box([-halfWidth - 0.03, -halfHeight - 0.03, -0.08], [halfWidth + 0.03, halfHeight + 0.03, 0.0], PART.DARK_METAL);
  builder.box([-halfWidth, -halfHeight, 0.0], [halfWidth, halfHeight, 0.01], part);
  return builder.toGeometry();
}

/** Sign faces: escape-route (green, with an arrow) and emergency telephone (blue SOS). */
const SIGN_FACE = Object.freeze({
  escape: { halfWidth: 0.42, halfHeight: 0.17, part: PART.SIGN },
  sos: { halfWidth: 0.36, halfHeight: 0.19, part: PART.SOS },
});

/** Placement of a fitting at `along` metres into the tunnel: x along travel, y up, z to the right. */
function fittingMatrix(track, tunnel, along, lateral, height) {
  const s = tunnel.start + along;
  const point = track.pointAt(s);
  const tangent = track.tangentAt(s);
  const forward = new THREE.Vector3(tangent.x, 0, tangent.z);
  const up = new THREE.Vector3(0, 1, 0);
  // forward x up is the road's right, which keeps the basis right-handed (no mirrored winding).
  const right = new THREE.Vector3().crossVectors(forward, up);
  return new THREE.Matrix4()
    .makeBasis(forward, up, right)
    .setPosition(point.x - tangent.z * lateral, point.y + height, point.z + tangent.x * lateral);
}

/** Pure placement plan for the fittings of one tunnel (metres along, lateral, height). */
export function planTunnelFittings(tunnel) {
  const { halfWidth, height } = tunnel.profile;
  const length = tunnel.end - tunnel.start;
  const spacing = TUNNEL_LIGHTING.lampSpacing;
  const lampLateral = TUNNEL_LIGHTING.lampRowLateral;
  const lampHeight = lampMountHeight(tunnel);
  const lamps = [];
  for (let along = spacing * 0.5; along <= length; along += spacing) {
    for (const lateral of [lampLateral, -lampLateral]) lamps.push({ along, lateral, height: lampHeight });
  }
  const fanTop = archHeightAt(JET_FAN.lateral + JET_FAN.radius, halfWidth, height) - JET_FAN.gap;
  const fans = [];
  for (const fraction of [1 / 3, 2 / 3]) {
    for (const lateral of [JET_FAN.lateral, -JET_FAN.lateral]) {
      fans.push({ along: length * fraction, lateral, height: fanTop - JET_FAN.radius });
    }
  }
  // Niches keep well clear of the portals, where the wall meets the headwall.
  const niches = [];
  for (let along = NICHE.first, k = 0; along + NICHE.length < length - 20; along += NICHE.spacing, k++) {
    niches.push({ along, side: k % 2 === 0 ? 1 : -1 });
  }
  const ribs = [];
  for (let along = RIB.spacing / 2; along + RIB.width < length; along += RIB.spacing) ribs.push(along);
  const wall = (side) => side * (halfWidth - 0.01);
  const nearNiche = (along) => niches.some((niche) => Math.abs(niche.along + NICHE.length / 2 - along) < ESCAPE_SIGN.nicheClearance);
  const signs = [];
  for (let along = ESCAPE_SIGN.spacing / 2, k = 0; along < length - 10; along += ESCAPE_SIGN.spacing, k++) {
    const side = k % 2 === 0 ? 1 : -1;
    if (!nearNiche(along)) signs.push({ along, lateral: wall(side), height: ESCAPE_SIGN.height, side });
  }
  // The telephone sign hangs over its niche, under the capping trim.
  const sosSigns = niches.map((niche) => ({
    along: niche.along + NICHE.length / 2,
    lateral: wall(niche.side),
    height: (NICHE.top + CLADDING_TOP) / 2,
    side: niche.side,
  }));
  const guideLights = [];
  for (let along = GUIDE_LIGHT_SPACING / 2; along < length; along += GUIDE_LIGHT_SPACING) {
    for (const side of [1, -1]) guideLights.push({ along, lateral: side * WALKWAY_EDGE, height: WALKWAY_HEIGHT * 0.5, side });
  }
  return { lamps, fans, niches, ribs, signs, sosSigns, guideLights };
}

/**
 * @param {{ track: object, heightAt: (x: number, z: number) => number }} options
 * @returns {{ group: THREE.Group, tunnels: object[], tunnelFactorAt: (x, y, z) => number,
 *   update: (cameraPosition: {x, y, z}, dt: number) => number }}
 */
/** Points the lighting uniforms, shared by reference with every material, at `described`. */
export function setTunnelUniforms(described) {
  sharedUniforms.uTunnelCount.value = described.length;
  described.forEach((tunnel, i) => {
    sharedUniforms.uTunnelFrom.value[i].set(tunnel.from.x, tunnel.from.y, tunnel.from.z, tunnel.halfWidth);
    sharedUniforms.uTunnelAxis.value[i].set(tunnel.axisX, tunnel.axisZ, tunnel.length, tunnel.grade);
    sharedUniforms.uTunnelHeight.value[i] = tunnel.height;
  });
}

/** What the CPU needs to know about being inside `described` tunnels. */
export function createTunnelAdaptation(described) {
  /** 0 in the open, rising to 1 deep inside a tunnel: for reverb and exposure. */
  function tunnelFactorAt(x, y, z) {
    return 1 - tunnelSkyVisibility(described, x, y, z);
  }
  let adapted = 0;
  /** Advances the eye adaptation for a camera at `position`; returns the exposure multiplier. */
  function update(position, dt) {
    adapted = adaptTowards(adapted, tunnelFactorAt(position.x, position.y, position.z), dt);
    return 1 + TUNNEL_ADAPTATION.gain * adapted;
  }
  return { tunnelFactorAt, update };
}

export function createTunnel({ track, heightAt }) {
  const group = new THREE.Group();
  group.name = 'tunnels';
  const material = createStructureMaterial();
  const lit = track.tunnels.slice(0, MAX_TUNNELS);
  const described = lit.map(describeTunnel);

  setTunnelUniforms(described);

  const lampMatrices = [];
  const fanMatrices = [];
  const signMatrices = { escape: [], sos: [] };
  const builder = new PartGeometryBuilder();
  const portals = [];
  // Wall fittings face the road: turn the fitting frame so local z points away from the wall.
  const wallFitting = (tunnel, fitting) => {
    const matrix = fittingMatrix(track, tunnel, fitting.along, fitting.lateral, fitting.height);
    if (fitting.side > 0) matrix.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
    return matrix;
  };
  for (const tunnel of lit) {
    const plan = planTunnelFittings(tunnel);
    buildTube(track, tunnel, plan, builder);
    for (const atStart of [true, false]) {
      const portal = buildPortal(track, tunnel, heightAt, atStart, builder);
      buildWingWalls(track, portal, atStart, builder);
      portals.push(portal);
    }
    for (const lamp of plan.lamps) lampMatrices.push(fittingMatrix(track, tunnel, lamp.along, lamp.lateral, lamp.height));
    for (const fan of plan.fans) fanMatrices.push(fittingMatrix(track, tunnel, fan.along, fan.lateral, fan.height));
    for (const sign of plan.signs) signMatrices.escape.push(wallFitting(tunnel, sign));
    for (const sign of plan.sosSigns) signMatrices.sos.push(wallFitting(tunnel, sign));
    // Guide lights: small lenses set into the kerb face.
    for (const light of plan.guideLights) {
      builder.box([-0.09, -0.035, 0], [0.09, 0.035, 0.012], PART.LAMP, wallFitting(tunnel, light));
    }
  }

  const structure = new THREE.Mesh(builder.toGeometry(), material);
  structure.name = 'tunnelStructure';
  const lamps = instancedMesh(buildLampGeometry(), material, lampMatrices, 'tunnelLamps');
  const fans = instancedMesh(buildJetFanGeometry(), material, fanMatrices, 'tunnelJetFans');
  const signs = Object.entries(signMatrices).map(([kind, matrices]) => {
    const { halfWidth, halfHeight, part } = SIGN_FACE[kind];
    return instancedMesh(buildSignGeometry(halfWidth, halfHeight, part), material, matrices, `tunnelSigns-${kind}`);
  });
  // The wet road mirrors the vault and its lamps; the car's probe must see the tube around it.
  for (const mesh of [structure, lamps, fans]) {
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
  }
  // The portals shade the ground in front of them; the tube itself is lit analytically.
  structure.layers.enable(LAYER.SHADOW_CASTER);
  group.add(structure, lamps, fans, ...signs);

  /**
   * Whether (x, z) lies over a tube or its approach cutting, where the ground height reported
   * is the road's: nothing should be planted there or it would stand inside the tunnel.
   */
  function keepsClear(x, z) {
    return described.some((tunnel) => {
      const frame = tunnelFrameAt(tunnel, x, 0, z);
      return (
        Math.abs(frame.lateral) < PORTAL_CUTTING.halfWidth &&
        frame.along > -PORTAL_CUTTING.length &&
        frame.along < tunnel.length + PORTAL_CUTTING.length
      );
    });
  }

  return { group, tunnels: described, portals, keepsClear, ...createTunnelAdaptation(described) };
}

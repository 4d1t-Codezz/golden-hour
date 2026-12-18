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
import { PART, PartGeometryBuilder, mirrorSegments, vaultSegments } from './structureGeometry.js';
import { createStructureMaterial } from './structureMaterial.js';

/**
 * Road tunnels: the tube (walkways, clad walls, sooty vault, an outer shell where the hillside is
 * cut open at the portals), concrete portal headwalls with a chamfered arch, two rows of ceiling
 * lamps, jet fans and lit emergency signs. Lighting inside comes from tunnelGlsl.js, which this
 * module configures; tunnelFactorAt() gives the CPU the same answer for audio and exposure.
 */

const ROAD_EDGE = 4;
const WALKWAY_EDGE = 5.1;
const WALKWAY_HEIGHT = 0.25;
const PANEL_BOTTOM = 0.8;
const PANEL_TOP = 3.2;
/** The terrain hole is 2.5 m wider and 1.5 m taller than the tube; the shell fills it. */
const SHELL_OUTSET = 2.6;
const SHELL_FLOOR = -1.5;
const FRAME_STEP = 4;
const VAULT_STEPS = 10;

const PORTAL = Object.freeze({
  halfWidth: 16,
  depth: 1.2,
  chamfer: 0.35,
  base: -3,
  minTop: 10.5,
  maxTop: 13,
  // The hillside is sampled this far inside the portal to size the headwall to it.
  hillProbe: 8,
});

/**
 * Retaining walls flanking the approach to each portal, stepping down from the headwall into the
 * cutting, with a paved apron between them and the road. The apron also covers the strip where
 * the terrain is cut away in front of the portal (see the wiring notes on the terrain hole).
 */
const WING_WALL = Object.freeze({ lateral: 7.7, thickness: 0.6, length: 16, endHeight: 1.4, step: 2 });

const JET_FAN = Object.freeze({ radius: 0.55, length: 4, lateral: 3.6, gap: 0.25 });
const SIGN_SPACING = 120;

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

/** Arc-length frames along the tunnel section of the track, every FRAME_STEP metres. */
function tunnelFrames(track, tunnel, from = tunnel.start, to = tunnel.end) {
  const frames = [];
  const steps = Math.max(1, Math.ceil((to - from) / FRAME_STEP));
  for (let k = 0; k <= steps; k++) {
    const s = from + ((to - from) * k) / steps;
    const point = track.pointAt(s);
    const tangent = track.tangentAt(s);
    frames.push({
      origin: new THREE.Vector3(point.x, point.y, point.z),
      right: new THREE.Vector3(-tangent.z, 0, tangent.x),
      along: s - tunnel.start,
    });
  }
  return frames;
}

/** Cross-section of the right half of the tube, from the road edge round to the crown. */
function innerHalfProfile(halfWidth, height) {
  const springing = height * 0.5;
  return [
    { a: [ROAD_EDGE, 0], b: [WALKWAY_EDGE, 0], part: PART.WALKWAY },
    { a: [WALKWAY_EDGE, 0], b: [WALKWAY_EDGE, WALKWAY_HEIGHT], part: PART.WALKWAY },
    { a: [WALKWAY_EDGE, WALKWAY_HEIGHT], b: [halfWidth, WALKWAY_HEIGHT], part: PART.WALKWAY },
    { a: [halfWidth, WALKWAY_HEIGHT], b: [halfWidth, PANEL_BOTTOM], part: PART.WALKWAY },
    { a: [halfWidth, PANEL_BOTTOM], b: [halfWidth, PANEL_TOP], part: PART.PANEL, v0: PANEL_BOTTOM },
    { a: [halfWidth, PANEL_TOP], b: [halfWidth, springing], part: PART.SOOT },
    ...vaultSegments(halfWidth, springing, height, VAULT_STEPS, PART.SOOT),
  ];
}

function buildTube(track, tunnel, builder) {
  const { halfWidth, height } = tunnel.profile;
  const frames = tunnelFrames(track, tunnel);
  const right = innerHalfProfile(halfWidth, height);
  builder.sweep(frames, [...right, ...mirrorSegments(right)]);
  // Outer shell, faces outward: only seen where the portal slopes dip into the terrain hole.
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
  builder.geometry(extruded, PART.CONCRETE, matrix);
  extruded.dispose();
  // Coping along the top, overhanging both faces.
  const coping = PORTAL.depth + PORTAL.chamfer * 2 + 0.5;
  builder.box(
    [-PORTAL.halfWidth - 0.6, top, -PORTAL.chamfer - 0.25],
    [PORTAL.halfWidth + 0.6, top + 0.55, -PORTAL.chamfer - 0.25 + coping],
    PART.WALKWAY,
    matrix,
  );
  return { s, top };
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
      builder.quad(a.innerBase, b.innerBase, b.innerTop, a.innerTop, a.normal, PART.CONCRETE, heights);
      builder.quad(b.outerBase, a.outerBase, a.outerTop, b.outerTop, a.normal.map((v) => -v), PART.CONCRETE, heights);
      builder.quad(a.innerTop, b.innerTop, b.outerTop, a.outerTop, [0, 1, 0], PART.WALKWAY);
      builder.quad(a.apronInner, b.apronInner, b.apronOuter, a.apronOuter, [0, 1, 0], PART.WALKWAY);
    }
  }
}

/** Ceiling lamp: a dark housing with its lens on the underside; local x runs along the tunnel. */
function buildLampGeometry() {
  const builder = new PartGeometryBuilder();
  builder.box([-0.75, -0.16, -0.2], [0.75, 0.04, 0.2], PART.DARK_METAL);
  builder.box([-0.68, -0.175, -0.15], [0.68, -0.16, 0.15], PART.LAMP);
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

/** Lit emergency sign box on the wall; local z faces the road. */
function buildSignGeometry() {
  const builder = new PartGeometryBuilder();
  builder.box([-0.45, -0.18, -0.12], [0.45, 0.18, 0.0], PART.DARK_METAL);
  builder.box([-0.4, -0.14, 0.0], [0.4, 0.14, 0.012], PART.SIGN);
  return builder.toGeometry();
}

function instanced(geometry, material, matrices, name) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, matrices.length));
  matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
  mesh.count = matrices.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.name = name;
  return mesh;
}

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
  const lampHeight = archHeightAt(lampLateral, halfWidth, height) - TUNNEL_LIGHTING.lampDrop;
  const lamps = [];
  for (let along = spacing * 0.5; along <= length; along += spacing) {
    for (const lateral of [lampLateral, -lampLateral]) lamps.push({ along, lateral, height: lampHeight + 0.16 });
  }
  const fanTop = archHeightAt(JET_FAN.lateral + JET_FAN.radius, halfWidth, height) - JET_FAN.gap;
  const fans = [];
  for (const fraction of [1 / 3, 2 / 3]) {
    for (const lateral of [JET_FAN.lateral, -JET_FAN.lateral]) {
      fans.push({ along: length * fraction, lateral, height: fanTop - JET_FAN.radius });
    }
  }
  const signs = [];
  for (let along = SIGN_SPACING * 0.5; along < length; along += SIGN_SPACING) {
    signs.push({ along, lateral: halfWidth - 0.01, height: 2.4, side: 1 });
    signs.push({ along: along + SIGN_SPACING * 0.5, lateral: -(halfWidth - 0.01), height: 2.4, side: -1 });
  }
  return { lamps, fans, signs: signs.filter((sign) => sign.along < length - 10) };
}

/**
 * @param {{ track: object, heightAt: (x: number, z: number) => number }} options
 * @returns {{ group: THREE.Group, tunnels: object[], tunnelFactorAt: (x, y, z) => number,
 *   update: (cameraPosition: {x, y, z}, dt: number) => number }}
 */
export function createTunnel({ track, heightAt }) {
  const group = new THREE.Group();
  group.name = 'tunnels';
  const material = createStructureMaterial();
  const lit = track.tunnels.slice(0, MAX_TUNNELS);
  const described = lit.map(describeTunnel);

  // Lighting uniforms: shared by reference with every material.
  sharedUniforms.uTunnelCount.value = described.length;
  described.forEach((tunnel, i) => {
    sharedUniforms.uTunnelFrom.value[i].set(tunnel.from.x, tunnel.from.y, tunnel.from.z, tunnel.halfWidth);
    sharedUniforms.uTunnelAxis.value[i].set(tunnel.axisX, tunnel.axisZ, tunnel.length, tunnel.grade);
    sharedUniforms.uTunnelHeight.value[i] = tunnel.height;
  });

  const lampMatrices = [];
  const fanMatrices = [];
  const signMatrices = [];
  const builder = new PartGeometryBuilder();
  const portals = [];
  for (const tunnel of lit) {
    buildTube(track, tunnel, builder);
    for (const atStart of [true, false]) {
      const portal = buildPortal(track, tunnel, heightAt, atStart, builder);
      buildWingWalls(track, portal, atStart, builder);
      portals.push(portal);
    }
    const plan = planTunnelFittings(tunnel);
    for (const lamp of plan.lamps) lampMatrices.push(fittingMatrix(track, tunnel, lamp.along, lamp.lateral, lamp.height));
    for (const fan of plan.fans) fanMatrices.push(fittingMatrix(track, tunnel, fan.along, fan.lateral, fan.height));
    for (const sign of plan.signs) {
      // Signs face the road: turn the fitting frame so local z points away from the wall.
      const matrix = fittingMatrix(track, tunnel, sign.along, sign.lateral, sign.height);
      if (sign.side > 0) matrix.multiply(new THREE.Matrix4().makeRotationY(Math.PI));
      signMatrices.push(matrix);
    }
  }

  const structure = new THREE.Mesh(builder.toGeometry(), material);
  structure.name = 'tunnelStructure';
  const lamps = instanced(buildLampGeometry(), material, lampMatrices, 'tunnelLamps');
  const fans = instanced(buildJetFanGeometry(), material, fanMatrices, 'tunnelJetFans');
  const signs = instanced(buildSignGeometry(), material, signMatrices, 'tunnelSigns');
  // The wet road mirrors the vault and its lamps; the car's probe must see the tube around it.
  for (const mesh of [structure, lamps, fans]) {
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
  }
  // The portals shade the ground in front of them; the tube itself is lit analytically.
  structure.layers.enable(LAYER.SHADOW_CASTER);
  group.add(structure, lamps, fans, signs);

  /** 0 in the open, rising to 1 deep inside a tunnel: for reverb and exposure. */
  function tunnelFactorAt(x, y, z) {
    return 1 - tunnelSkyVisibility(described, x, y, z);
  }

  /**
   * Whether (x, z) lies over a tube or its approach cutting, where the ground height reported
   * is the road's: nothing should be planted there or it would stand inside the tunnel.
   */
  function keepsClear(x, z) {
    const clearance = WING_WALL.lateral + WING_WALL.thickness;
    return described.some((tunnel) => {
      const frame = tunnelFrameAt(tunnel, x, 0, z);
      return (
        Math.abs(frame.lateral) < clearance &&
        frame.along > -WING_WALL.length &&
        frame.along < tunnel.length + WING_WALL.length
      );
    });
  }

  let adapted = 0;
  /** Advances the eye adaptation for a camera at `position`; returns the exposure multiplier. */
  function update(position, dt) {
    adapted = adaptTowards(adapted, tunnelFactorAt(position.x, position.y, position.z), dt);
    return 1 + TUNNEL_ADAPTATION.gain * adapted;
  }

  return { group, tunnels: described, portals, tunnelFactorAt, keepsClear, update };
}

import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { BALCONY_CODE, PARKED_CAR, SHUTTER_GAP, TOWN_LAYOUT, createTownFootprint, facadeLayout, planTown } from './townPlan.js';

export { TOWN_LAYOUT, planTown, createTownFootprint } from './townPlan.js';

/**
 * The town along the track's town section (layout in townPlan.js). Everything is merged into two
 * static meshes sharing one material: the structures (houses, church, lamps, parked cars), which
 * cast shadows and appear in the wet-road mirror and the car's reflections, and the street-level
 * surfaces (sidewalks, plaza, side streets, road paint), which do neither. The street fronts are
 * modelled in relief where it throws a shadow (stone window surrounds and sills, shutters,
 * balconies with iron railings, cornices, string courses, shop pilasters and fascias, deep eaves
 * with gutters and ridge tiles); what lies flat in the wall (glass, the rooms behind it, brick and
 * stone courses, lettering, weathering) is procedural in the fragment shader, laid out by the
 * same rules as the relief (facadeLayout in townPlan.js).
 */

const PART = {
  WALL: 0,
  WALL_PLAIN: 1,
  ROOF_TILE: 2,
  ROOF_FLAT: 3,
  COPING: 4,
  AWNING: 5,
  SIDEWALK: 6,
  ASPHALT: 7,
  PAINT: 8,
  METAL: 9,
  LAMP_GLASS: 10,
  CAR_PAINT: 11,
  CAR_GLASS: 12,
  TRIM_DARK: 13,
  CAR_LIGHT: 14,
  PAVING: 15,
  SHUTTER: 16,
};

/** aMisc.z: what a wall face draws beyond the plain wall. */
const SPECIAL = { NONE: 0, CHURCH: 1, TOWER: 2, PLAIN: 3, ATTIC_GABLE: 4 };
const FACE = { FRONT: 0, SIDE: 1, BACK: 2 };

const lin = (r, g, b) => [r ** 2.2, g ** 2.2, b ** 2.2];
const fract = (x) => x - Math.floor(x);
const TRIM_COLOUR = lin(0.8, 0.78, 0.72);
const LAMP_COLOUR = lin(0.1, 0.13, 0.11);
const IRON_COLOUR = lin(0.07, 0.075, 0.07);
// Dressed limestone, a warmer sandstone and a pale marble for surrounds, sills and cornices.
const TRIM_COLOURS = [lin(0.88, 0.85, 0.77), lin(0.8, 0.72, 0.6), lin(0.93, 0.91, 0.86), lin(0.74, 0.68, 0.58)];
const PIPE_COLOURS = [lin(0.5, 0.34, 0.24), lin(0.34, 0.35, 0.34), lin(0.24, 0.3, 0.27)];
const BURY = 3; // walls run this far below their base so uneven ground never shows a gap

// ---- Geometry accumulation ----------------------------------------------------------------------

/** Non-indexed triangles with the per-vertex attributes the town shader reads. */
class TownMesh {
  constructor() {
    this.position = [];
    this.normal = [];
    this.part = [];
    this.color = [];
    this.facade = [];
    this.style = [];
    this.misc = [];
    this.occlusion = [];
  }

  /**
   * Convex polygon (3+ points, [x, y, z]) facing `normal`; the winding is fixed up to match.
   * `uvs` are per point; attrs: { part, color, faceWidth, faceKind, style: [4], misc: [3] }.
   */
  polygon(points, uvs, normal, attrs) {
    const [a, b, c] = points;
    const cross = [
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ];
    const flip = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] < 0;
    const order = points.map((_, i) => i);
    if (flip) order.reverse();
    for (let i = 1; i < order.length - 1; i++) {
      for (const k of [order[0], order[i], order[i + 1]]) this.vertex(points[k], uvs[k], normal, attrs);
    }
  }

  vertex(p, uv, n, attrs) {
    this.position.push(p[0], p[1], p[2]);
    this.normal.push(n[0], n[1], n[2]);
    this.part.push(attrs.part);
    const color = attrs.color ?? [1, 1, 1];
    this.color.push(color[0], color[1], color[2]);
    this.facade.push(uv[0], uv[1], attrs.faceWidth ?? 0, attrs.faceKind ?? 0);
    const style = attrs.style ?? [0, 3, 3, 0];
    this.style.push(style[0], style[1], style[2], style[3]);
    const misc = attrs.misc ?? [0, 0, 0];
    this.misc.push(misc[0], misc[1], misc[2]);
    this.occlusion.push(attrs.occlusion ?? 1);
  }

  /** Vertical wall from ground points A to B (outward normal away from `centre`). */
  wall(A, B, y0, y1, centre, base, attrs) {
    const normal = outwardNormal(A, B, centre);
    // u runs to the right as seen from in front of the face: T = (n.z, -n.x). The shader rebuilds
    // T the same way for the window-reveal shadows.
    const tx = normal[2];
    const tz = -normal[0];
    const uA = A[0] * tx + A[1] * tz;
    const uB = B[0] * tx + B[1] * tz;
    const u0 = Math.min(uA, uB);
    this.polygon(
      [
        [A[0], y0, A[1]],
        [B[0], y0, B[1]],
        [B[0], y1, B[1]],
        [A[0], y1, A[1]],
      ],
      [
        [uA - u0, y0 - base],
        [uB - u0, y0 - base],
        [uB - u0, y1 - base],
        [uA - u0, y1 - base],
      ],
      normal,
      { ...attrs, faceWidth: Math.abs(uB - uA) },
    );
  }

  /** Gable triangle over the wall A-B, apex `rise` above y0 at the middle. */
  gable(A, B, y0, rise, centre, base, attrs) {
    const normal = outwardNormal(A, B, centre);
    const tx = normal[2];
    const tz = -normal[0];
    const uA = A[0] * tx + A[1] * tz;
    const uB = B[0] * tx + B[1] * tz;
    const u0 = Math.min(uA, uB);
    const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    this.polygon(
      [
        [A[0], y0, A[1]],
        [B[0], y0, B[1]],
        [M[0], y0 + rise, M[1]],
      ],
      [
        [uA - u0, y0 - base],
        [uB - u0, y0 - base],
        [(uA + uB) / 2 - u0, y0 + rise - base],
      ],
      normal,
      { ...attrs, faceWidth: Math.abs(uB - uA) },
    );
  }

  /** Box in a local frame: origin O, unit axes X and Z in the ground plane; ranges in metres. */
  box(frame, [x0, x1], [y0, y1], [z0, z1], attrs, { top = true, bottom = false, topAttrs = null } = {}) {
    const P = (x, z) => frame.at(x, z);
    const corners = [P(x0, z0), P(x1, z0), P(x1, z1), P(x0, z1)];
    const centre = frame.at((x0 + x1) / 2, (z0 + z1) / 2);
    for (let i = 0; i < 4; i++) this.wall(corners[i], corners[(i + 1) % 4], y0, y1, centre, y0, attrs);
    const flat = (y, normal, faceAttrs) =>
      this.polygon(
        corners.map((c) => [c[0], y, c[1]]),
        corners.map((_, i) => [i === 1 || i === 2 ? x1 - x0 : 0, i >= 2 ? z1 - z0 : 0]),
        normal,
        faceAttrs,
      );
    if (top) flat(y1, [0, 1, 0], topAttrs ?? attrs);
    if (bottom) flat(y0, [0, -1, 0], attrs);
  }

  toGeometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 1));
    geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(this.color, 3));
    geometry.setAttribute('aFacade', new THREE.Float32BufferAttribute(this.facade, 4));
    geometry.setAttribute('aStyle', new THREE.Float32BufferAttribute(this.style, 4));
    geometry.setAttribute('aMisc', new THREE.Float32BufferAttribute(this.misc, 3));
    geometry.setAttribute('aOcclusion', new THREE.Float32BufferAttribute(this.occlusion, 1));
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Horizontal unit normal of the wall A-B pointing away from `centre` ([x, z] points). */
function outwardNormal(A, B, centre) {
  let nx = B[1] - A[1];
  let nz = -(B[0] - A[0]);
  const length = Math.hypot(nx, nz) || 1;
  nx /= length;
  nz /= length;
  const mx = (A[0] + B[0]) / 2 - centre[0];
  const mz = (A[1] + B[1]) / 2 - centre[1];
  if (nx * mx + nz * mz < 0) {
    nx = -nx;
    nz = -nz;
  }
  return [nx, 0, nz];
}

/** Ground-plane frame of a plot: x along the street (`ax`), z away from it, origin at `o`. */
function plotFrame(ox, oz, ax, away) {
  return {
    at: (x, z) => [ox + ax.x * x + away.x * z, oz + ax.z * x + away.z * z],
  };
}

// ---- Buildings ----------------------------------------------------------------------------------

function buildHouse(mesh, b) {
  const w = b.width;
  const d = b.depth;
  // Origin at the middle of the front wall.
  const frame = plotFrame(b.frontX, b.frontZ, b.ax, b.away);
  const FL = frame.at(-w / 2, 0);
  const FR = frame.at(w / 2, 0);
  const BR = frame.at(w / 2, d);
  const BL = frame.at(-w / 2, d);
  const centre = frame.at(0, d / 2);
  const base = b.base;
  const bottom = base - BURY;
  const top = base + b.wallTop;
  const special = b.kind === 'church' ? SPECIAL.CHURCH : b.kind === 'tower' ? SPECIAL.TOWER : SPECIAL.NONE;
  const wallAttrs = (faceKind, extra = special) => ({
    part: PART.WALL,
    color: b.colour,
    faceKind,
    style: [b.wallType, b.storeyHeight, b.groundHeight, b.seed],
    // aMisc.y: shopfront flag (front only) plus twice the balcony code, which the shader needs to
    // turn the first-floor windows behind a balcony into French doors.
    misc: [b.wallTop, faceKind === FACE.FRONT ? (b.shop ? 1 : 0) + 2 * (BALCONY_CODE[b.balconies] ?? 0) : 0, extra],
  });
  const plainAttrs = { ...wallAttrs(FACE.SIDE, SPECIAL.PLAIN), part: PART.WALL_PLAIN };
  const copingAttrs = { part: PART.COPING, color: TRIM_COLOUR, style: [0, 0, 0, b.seed] };
  const roofAttrs = { part: PART.ROOF_TILE, color: b.roofColour, style: [b.roofSlate ? 1 : 0, 0, 0, b.seed] };
  const edgeAttrs = { ...roofAttrs, occlusion: 0.8 };
  const gutterAttrs = { part: PART.METAL, color: pipeColour(b), occlusion: 0.85 };
  if (special === SPECIAL.NONE) buildFrontRelief(mesh, b);
  else buildChurchRelief(mesh, b);

  const parapet = b.roof === 'flat' ? 0.9 : 0;
  const wallTopY = top + parapet;
  mesh.wall(FL, FR, bottom, wallTopY, centre, base, wallAttrs(FACE.FRONT));
  mesh.wall(FR, BR, bottom, wallTopY, centre, base, wallAttrs(FACE.SIDE));
  mesh.wall(BR, BL, bottom, wallTopY, centre, base, wallAttrs(FACE.BACK));
  mesh.wall(BL, FL, bottom, wallTopY, centre, base, wallAttrs(FACE.SIDE));

  if (b.roof === 'flat') {
    const inset = 0.25;
    const IFL = frame.at(-w / 2 + inset, inset);
    const IFR = frame.at(w / 2 - inset, inset);
    const IBR = frame.at(w / 2 - inset, d - inset);
    const IBL = frame.at(-w / 2 + inset, d - inset);
    const inner = [IFL, IFR, IBR, IBL];
    const outer = [FL, FR, BR, BL];
    mesh.polygon(
      inner.map((p) => [p[0], top, p[1]]),
      [
        [0, 0],
        [w, 0],
        [w, d],
        [0, d],
      ],
      [0, 1, 0],
      { part: PART.ROOF_FLAT, color: [0.05, 0.05, 0.05], style: [0, 0, 0, b.seed] },
    );
    for (let i = 0; i < 4; i++) {
      const a = inner[i];
      const c = inner[(i + 1) % 4];
      // Inner face of the parapet looks into the roof, i.e. toward the centre.
      const awayFromCentre = outwardNormal(a, c, centre);
      const inward = [-awayFromCentre[0], 0, -awayFromCentre[2]];
      mesh.polygon(
        [
          [a[0], top, a[1]],
          [c[0], top, c[1]],
          [c[0], wallTopY, c[1]],
          [a[0], wallTopY, a[1]],
        ],
        [
          [0, 0],
          [1, 0],
          [1, parapet],
          [0, parapet],
        ],
        inward,
        plainAttrs,
      );
      const o0 = outer[i];
      const o1 = outer[(i + 1) % 4];
      mesh.polygon(
        [
          [o0[0], wallTopY, o0[1]],
          [o1[0], wallTopY, o1[1]],
          [c[0], wallTopY, c[1]],
          [a[0], wallTopY, a[1]],
        ],
        [
          [0, 0],
          [1, 0],
          [1, inset],
          [0, inset],
        ],
        [0, 1, 0],
        copingAttrs,
      );
    }
    // A roof-access hut or plant box on some flat roofs breaks up the skyline.
    if (b.seed > 0.5 && w > 8) {
      const hx = -w / 2 + 1.5 + b.seed * (w - 5);
      mesh.box(frame, [hx, hx + 2.2], [top, top + 2.1], [d * 0.45, d * 0.45 + 2.4], plainAttrs, { topAttrs: copingAttrs });
    }
    return;
  }

  // Deep eaves, as on the old houses of the Alpine valleys: they shade the top floor's windows.
  const overhang = 0.6;
  if (b.roof === 'gableAlong') {
    // Ridge along the street.
    const rise = (d / 2) * Math.tan(b.pitch);
    const drop = overhang * Math.tan(b.pitch);
    const ridgeY = top + rise;
    const slopeLength = Math.hypot(d / 2 + overhang, rise + drop);
    const ext = 0.35;
    for (const [z0, z1] of [
      [-overhang, d / 2],
      [d + overhang, d / 2],
    ]) {
      const P0 = frame.at(-w / 2 - ext, z0);
      const P1 = frame.at(w / 2 + ext, z0);
      const P2 = frame.at(w / 2 + ext, z1);
      const P3 = frame.at(-w / 2 - ext, z1);
      const dirZ = Math.sign(z0 - z1);
      // Outward normal of the slope: away from the ridge horizontally, upward.
      const outX = b.away.x * dirZ;
      const outZ = b.away.z * dirZ;
      const nLen = Math.hypot(rise + drop, d / 2 + overhang);
      const n = [(outX * (rise + drop)) / nLen, (d / 2 + overhang) / nLen, (outZ * (rise + drop)) / nLen];
      mesh.polygon(
        [
          [P0[0], top - drop, P0[1]],
          [P1[0], top - drop, P1[1]],
          [P2[0], ridgeY, P2[1]],
          [P3[0], ridgeY, P3[1]],
        ],
        [
          [0, 0],
          [w + 2 * ext, 0],
          [w + 2 * ext, slopeLength],
          [0, slopeLength],
        ],
        n,
        roofAttrs,
      );
      // Eave soffit, seen from the street below.
      const Q0 = frame.at(-w / 2 - ext, z0 < 0 ? 0 : d);
      const Q1 = frame.at(w / 2 + ext, z0 < 0 ? 0 : d);
      mesh.polygon(
        [
          [P0[0], top - drop, P0[1]],
          [P1[0], top - drop, P1[1]],
          [Q1[0], top, Q1[1]],
          [Q0[0], top, Q0[1]],
        ],
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        [0, -1, 0],
        { ...copingAttrs, part: PART.TRIM_DARK, occlusion: 0.6 },
      );
      // Thickness of the tiles and battens along the eave, a gutter under it, and the verges.
      roofEdge(mesh, [P0[0], top - drop, P0[1]], [P1[0], top - drop, P1[1]], [outX, 0, outZ], 0.14, edgeAttrs);
      const G0 = frame.at(-w / 2 - ext, z0 - dirZ * 0.06);
      const G1 = frame.at(w / 2 + ext, z0 - dirZ * 0.06);
      gutter(mesh, G0, G1, top - drop - 0.14, [outX, 0, outZ], gutterAttrs);
      for (const xSign of [-1, 1]) {
        const V0 = frame.at(xSign * (w / 2 + ext), z0);
        const V1 = frame.at(xSign * (w / 2 + ext), z1);
        roofEdge(mesh, [V0[0], top - drop, V0[1]], [V1[0], ridgeY, V1[1]], [b.ax.x * xSign, 0, b.ax.z * xSign], 0.14, edgeAttrs);
      }
    }
    ridgeCap(mesh, frame.at(-w / 2 - ext, d / 2), frame.at(w / 2 + ext, d / 2), ridgeY, roofAttrs);
    mesh.gable(FR, BR, top, rise, centre, base, wallAttrs(FACE.SIDE));
    mesh.gable(BL, FL, top, rise, centre, base, wallAttrs(FACE.SIDE));
    for (let i = 0; i < b.chimneys; i++) {
      const x = (i === 0 ? -1 : 1) * (w / 2 - 1.0);
      mesh.box(frame, [x - 0.35, x + 0.35], [ridgeY - 1.2, ridgeY + 1.1], [d / 2 + 0.2, d / 2 + 1.1], plainAttrs, {
        topAttrs: copingAttrs,
      });
      mesh.box(frame, [x - 0.45, x + 0.45], [ridgeY + 1.1, ridgeY + 1.22], [d / 2 + 0.1, d / 2 + 1.2], copingAttrs);
    }
    return;
  }

  // Gable to the street (also the church nave and the tower's spire).
  if (b.roof === 'spire') {
    const rise = 11;
    const apex = frame.at(0, d / 2);
    const ext = 0.25;
    const ring = [frame.at(-w / 2 - ext, -ext), frame.at(w / 2 + ext, -ext), frame.at(w / 2 + ext, d + ext), frame.at(-w / 2 - ext, d + ext)];
    for (let i = 0; i < 4; i++) {
      const a = ring[i];
      const c = ring[(i + 1) % 4];
      const edgeNormal = outwardNormal(a, c, apex);
      const half = w / 2 + ext;
      const nLen = Math.hypot(rise, half);
      const n = [(edgeNormal[0] * rise) / nLen, half / nLen, (edgeNormal[2] * rise) / nLen];
      const slope = Math.hypot(rise, half);
      mesh.polygon(
        [
          [a[0], top, a[1]],
          [c[0], top, c[1]],
          [apex[0], top + rise, apex[1]],
        ],
        [
          [0, 0],
          [2 * half, 0],
          [half, slope],
        ],
        n,
        roofAttrs,
      );
    }
    return;
  }

  const rise = (w / 2) * Math.tan(b.pitch);
  const drop = overhang * Math.tan(b.pitch);
  const ridgeY = top + rise;
  const slopeLength = Math.hypot(w / 2 + overhang, rise + drop);
  const verge = 0.45;
  for (const sideSign of [-1, 1]) {
    const x0 = sideSign * (w / 2 + overhang);
    const P0 = frame.at(x0, -verge);
    const P1 = frame.at(x0, d + verge);
    const P2 = frame.at(0, d + verge);
    const P3 = frame.at(0, -verge);
    const nLen = Math.hypot(rise + drop, w / 2 + overhang);
    const outX = b.ax.x * sideSign;
    const outZ = b.ax.z * sideSign;
    const n = [(outX * (rise + drop)) / nLen, (w / 2 + overhang) / nLen, (outZ * (rise + drop)) / nLen];
    mesh.polygon(
      [
        [P0[0], top - drop, P0[1]],
        [P1[0], top - drop, P1[1]],
        [P2[0], ridgeY, P2[1]],
        [P3[0], ridgeY, P3[1]],
      ],
      [
        [0, 0],
        [d + 2 * verge, 0],
        [d + 2 * verge, slopeLength],
        [0, slopeLength],
      ],
      n,
      roofAttrs,
    );
    const Q0 = frame.at(sideSign * (w / 2), -verge);
    const Q1 = frame.at(sideSign * (w / 2), d + verge);
    mesh.polygon(
      [
        [P0[0], top - drop, P0[1]],
        [P1[0], top - drop, P1[1]],
        [Q1[0], top, Q1[1]],
        [Q0[0], top, Q0[1]],
      ],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      [0, -1, 0],
      { ...copingAttrs, part: PART.TRIM_DARK, occlusion: 0.6 },
    );
    roofEdge(mesh, [P0[0], top - drop, P0[1]], [P1[0], top - drop, P1[1]], [outX, 0, outZ], 0.14, edgeAttrs);
    gutter(mesh, frame.at(x0 - sideSign * 0.06, -verge), frame.at(x0 - sideSign * 0.06, d + verge), top - drop - 0.14, [outX, 0, outZ], gutterAttrs);
    // Verges over the front and back gables, and the soffit under the front one.
    for (const [z, facing] of [
      [-verge, -1],
      [d + verge, 1],
    ]) {
      const E0 = frame.at(x0, z);
      const E1 = frame.at(0, z);
      roofEdge(mesh, [E0[0], top - drop, E0[1]], [E1[0], ridgeY, E1[1]], [b.away.x * facing, 0, b.away.z * facing], 0.14, edgeAttrs);
    }
    const S0 = frame.at(x0, -verge);
    const S1 = frame.at(0, -verge);
    const S2 = frame.at(0, 0);
    const S3 = frame.at(x0, 0);
    mesh.polygon(
      [
        [S0[0], top - drop, S0[1]],
        [S1[0], ridgeY, S1[1]],
        [S2[0], ridgeY, S2[1]],
        [S3[0], top - drop, S3[1]],
      ],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      [0, -1, 0],
      { ...copingAttrs, part: PART.TRIM_DARK, occlusion: 0.6 },
    );
  }
  ridgeCap(mesh, frame.at(0, -verge), frame.at(0, d + verge), ridgeY, roofAttrs);
  const frontGable = special === SPECIAL.CHURCH ? SPECIAL.CHURCH : SPECIAL.ATTIC_GABLE;
  mesh.gable(FL, FR, top, rise, centre, base, wallAttrs(FACE.FRONT, frontGable));
  mesh.gable(BR, BL, top, rise, centre, base, wallAttrs(FACE.BACK, special === SPECIAL.CHURCH ? SPECIAL.CHURCH : SPECIAL.PLAIN));
  for (let i = 0; i < b.chimneys; i++) {
    const z = d * (i === 0 ? 0.3 : 0.75);
    mesh.box(frame, [0.15, 0.95], [ridgeY - 1.2, ridgeY + 1.1], [z, z + 0.7], plainAttrs, { topAttrs: copingAttrs });
    mesh.box(frame, [0.05, 1.05], [ridgeY + 1.1, ridgeY + 1.22], [z - 0.1, z + 0.8], copingAttrs);
  }
}

// ---- Roof edges ---------------------------------------------------------------------------------

/** Vertical strip `thickness` deep hanging under the roof edge p0-p1 ([x, y, z]), facing `out`. */
function roofEdge(mesh, p0, p1, out, thickness, attrs) {
  const length = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
  mesh.polygon(
    [p0, p1, [p1[0], p1[1] - thickness, p1[2]], [p0[0], p0[1] - thickness, p0[2]]],
    [
      [0, 0],
      [length, 0],
      [length, thickness],
      [0, thickness],
    ],
    out,
    attrs,
  );
}

/** Square-section gutter under an eave from ground-plane points g0 to g1, its top at `y`. */
function gutter(mesh, g0, g1, y, out, attrs) {
  const size = 0.11;
  const o = [out[0] * size, out[2] * size];
  const length = Math.hypot(g1[0] - g0[0], g1[1] - g0[1]);
  const uv = [
    [0, 0],
    [length, 0],
    [length, size],
    [0, size],
  ];
  const outerA = [g0[0] + o[0], g0[1] + o[1]];
  const outerB = [g1[0] + o[0], g1[1] + o[1]];
  mesh.polygon([[outerA[0], y, outerA[1]], [outerB[0], y, outerB[1]], [outerB[0], y - size, outerB[1]], [outerA[0], y - size, outerA[1]]], uv, out, attrs);
  mesh.polygon([[g0[0], y - size, g0[1]], [g1[0], y - size, g1[1]], [outerB[0], y - size, outerB[1]], [outerA[0], y - size, outerA[1]]], uv, [0, -1, 0], {
    ...attrs,
    occlusion: 0.6,
  });
}

/** Ridge tiles: a low ridge of rounded tiles along a ridge from ground-plane a to b at height y. */
function ridgeCap(mesh, a, b, y, attrs) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  const side = [-dz / length, dx / length];
  const half = 0.16;
  const crown = 0.13;
  for (const sign of [-1, 1]) {
    const e = [side[0] * half * sign, side[1] * half * sign];
    const normalLength = Math.hypot(crown, half);
    mesh.polygon(
      [
        [a[0], y + crown, a[1]],
        [b[0], y + crown, b[1]],
        [b[0] + e[0], y - 0.02, b[1] + e[1]],
        [a[0] + e[0], y - 0.02, a[1] + e[1]],
      ],
      [
        [0, 0],
        [length, 0],
        [length, 0.3],
        [0, 0.3],
      ],
      [(side[0] * sign * crown) / normalLength, half / normalLength, (side[1] * sign * crown) / normalLength],
      attrs,
    );
  }
}

const pipeColour = (b) => PIPE_COLOURS[Math.floor(b.seed * 97) % PIPE_COLOURS.length];
const trimColour = (b) => TRIM_COLOURS[Math.floor(b.seed * 53) % TRIM_COLOURS.length];

// ---- Street-front relief ------------------------------------------------------------------------

/**
 * Coordinates on a house's street front, the same (u, v) the shader lays its windows out in:
 * u along the face from its left end as seen from the street, v above the base, `out` toward
 * the street from the wall plane.
 */
function frontFrame(b) {
  const plot = plotFrame(b.frontX, b.frontZ, b.ax, b.away);
  return faceFrame(b, plot.at(-b.width / 2, 0), plot.at(b.width / 2, 0), plot.at(0, b.depth / 2));
}

/** The same coordinates on the wall from ground-plane corner A to B of a building. */
function faceFrame(b, A, B, centre) {
  const [nx, , nz] = outwardNormal(A, B, centre);
  // The same tangent TownMesh.wall() measures u along: T = (n.z, -n.x).
  const t = [nz, -nx];
  const origin = A[0] * t[0] + A[1] * t[1] <= B[0] * t[0] + B[1] * t[1] ? A : B;
  return {
    at: (u, v, out) => [origin[0] + t[0] * u + nx * out, b.base + v, origin[1] + t[1] * u + nz * out],
    T: [t[0], 0, t[1]],
    N: [nx, 0, nz],
    width: Math.hypot(B[0] - A[0], B[1] - A[1]),
  };
}

/**
 * The church and its bell tower in dressed stone: a moulded plinth, corner pilasters, string
 * courses marking the tower's stages and a cornice under the eaves or the belfry, on every face.
 */
function buildChurchRelief(mesh, b) {
  const plot = plotFrame(b.frontX, b.frontZ, b.ax, b.away);
  const corners = [plot.at(-b.width / 2, 0), plot.at(b.width / 2, 0), plot.at(b.width / 2, b.depth), plot.at(-b.width / 2, b.depth)];
  const centre = plot.at(0, b.depth / 2);
  const trim = { part: PART.COPING, color: TRIM_COLOURS[0], style: [0, 0, 0, b.seed] };
  const top = b.wallTop;
  const tower = b.kind === 'tower';
  for (let i = 0; i < 4; i++) {
    const F = faceFrame(b, corners[i], corners[(i + 1) % 4], centre);
    const faceW = F.width;
    // The tower's back half is built into the nave: only its free faces get the full treatment.
    relief(mesh, F, [-0.12, faceW + 0.12], [-0.3, 0.9], [0, 0.12], trim, { bottom: false });
    for (const u of [0, faceW - 0.7]) relief(mesh, F, [u, u + 0.7], [0.9, top - 0.5], [0, 0.1], trim, { top: false });
    if (tower) {
      for (const v of [6.2, 12.2, top - 6.8]) relief(mesh, F, [-0.05, faceW + 0.05], [v, v + 0.28], [0, 0.16], trim, { under: 0.5 });
    }
    for (const [v0, v1, out] of [
      [top - 0.55, top - 0.38, 0.08],
      [top - 0.38, top - 0.18, 0.2],
      [top - 0.18, top, 0.34],
    ]) {
      relief(mesh, F, [-out, faceW + out], [v0, v1], [0, out], trim, { under: 0.55 });
    }
  }
}

/**
 * A block standing proud of the wall: [u0, u1] x [v0, v1], from `out0` to `out1` in front of
 * it. The front face carries the wall's own (u, v), so a PART.WALL front continues the painted
 * facade over it; the top, underside and ends take `sideAttrs`, the underside in shade.
 */
function relief(mesh, F, [u0, u1], [v0, v1], [out0, out1], attrs, { sideAttrs = attrs, top = true, bottom = true, ends = true, under = 0.6 } = {}) {
  const P = (u, v, out) => F.at(u, v, out);
  const neg = (a) => [-a[0], -a[1], -a[2]];
  mesh.polygon(
    [P(u0, v0, out1), P(u1, v0, out1), P(u1, v1, out1), P(u0, v1, out1)],
    [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ],
    F.N,
    attrs,
  );
  const depthUv = [
    [u0, out0],
    [u1, out0],
    [u1, out1],
    [u0, out1],
  ];
  if (top) mesh.polygon([P(u0, v1, out0), P(u1, v1, out0), P(u1, v1, out1), P(u0, v1, out1)], depthUv, [0, 1, 0], sideAttrs);
  if (bottom) {
    mesh.polygon([P(u0, v0, out0), P(u1, v0, out0), P(u1, v0, out1), P(u0, v0, out1)], depthUv, [0, -1, 0], { ...sideAttrs, occlusion: under });
  }
  if (ends) {
    const endUv = [
      [out0, v0],
      [out1, v0],
      [out1, v1],
      [out0, v1],
    ];
    mesh.polygon([P(u0, v0, out0), P(u0, v0, out1), P(u0, v1, out1), P(u0, v1, out0)], endUv, neg(F.T), sideAttrs);
    mesh.polygon([P(u1, v0, out0), P(u1, v0, out1), P(u1, v1, out1), P(u1, v1, out0)], endUv, F.T, sideAttrs);
  }
}

/**
 * Stone surround of an opening: jambs and head standing `depth` proud of the wall, their inner
 * faces (the reveals) in shade. `outer` and `inner` are [u0, u1, v0, v1]; the surround has no
 * bottom member, which is the sill's (or the doorstep's) job.
 */
function surround(mesh, F, outer, inner, depth, attrs) {
  const [ou0, ou1, ov0, ov1] = outer;
  const [iu0, iu1, , iv1] = inner;
  const reveal = { ...attrs, occlusion: 0.62 };
  relief(mesh, F, [ou0, iu0], [ov0, ov1], [0, depth], attrs, { top: false, bottom: false, ends: false });
  relief(mesh, F, [iu1, ou1], [ov0, ov1], [0, depth], attrs, { top: false, bottom: false, ends: false });
  relief(mesh, F, [iu0, iu1], [iv1, ov1], [0, depth], attrs, { top: false, bottom: false, ends: false });
  const P = (u, v, out) => F.at(u, v, out);
  const neg = (a) => [-a[0], -a[1], -a[2]];
  const quad = (points, normal, faceAttrs) =>
    mesh.polygon(
      points,
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      normal,
      faceAttrs,
    );
  // Outer edges.
  quad([P(ou0, ov0, 0), P(ou0, ov0, depth), P(ou0, ov1, depth), P(ou0, ov1, 0)], neg(F.T), attrs);
  quad([P(ou1, ov0, 0), P(ou1, ov0, depth), P(ou1, ov1, depth), P(ou1, ov1, 0)], F.T, attrs);
  quad([P(ou0, ov1, 0), P(ou1, ov1, 0), P(ou1, ov1, depth), P(ou0, ov1, depth)], [0, 1, 0], attrs);
  // Reveals: the jambs face into the opening, the soffit of the head faces down.
  quad([P(iu0, ov0, 0), P(iu0, ov0, depth), P(iu0, iv1, depth), P(iu0, iv1, 0)], F.T, reveal);
  quad([P(iu1, ov0, 0), P(iu1, ov0, depth), P(iu1, iv1, depth), P(iu1, iv1, 0)], neg(F.T), reveal);
  quad([P(iu0, iv1, 0), P(iu1, iv1, 0), P(iu1, iv1, depth), P(iu0, iv1, depth)], [0, -1, 0], { ...attrs, occlusion: 0.5 });
}

/** Wrought-iron balcony: stone slab on two brackets, railing of square bars between rails. */
function balcony(mesh, F, u0, u1, floor, trimAttrs) {
  const reach = 0.82;
  const iron = { part: PART.METAL, color: IRON_COLOUR };
  relief(mesh, F, [u0, u1], [floor - 0.16, floor + 0.02], [0, reach], trimAttrs, { under: 0.5 });
  for (const u of [u0 + 0.22, u1 - 0.22]) {
    relief(mesh, F, [u - 0.07, u + 0.07], [floor - 0.52, floor - 0.16], [0, reach * 0.7], trimAttrs, { under: 0.55 });
  }
  const railTop = floor + 1.0;
  const inset = 0.06;
  const front = reach - inset;
  const bar = 0.022;
  // Rails along the front and the two returns to the wall.
  for (const [v0, v1] of [
    [railTop - 0.045, railTop],
    [floor + 0.1, floor + 0.13],
  ]) {
    relief(mesh, F, [u0 + inset, u1 - inset], [v0, v1], [front - 0.03, front + 0.01], iron);
    for (const u of [u0 + inset, u1 - inset - 0.04]) relief(mesh, F, [u, u + 0.04], [v0, v1], [0, front], iron, { bottom: false });
  }
  const balusters = Math.max(2, Math.round((u1 - u0 - 2 * inset) / 0.13));
  for (let k = 0; k <= balusters; k++) {
    const u = u0 + inset + ((u1 - u0 - 2 * inset - bar) * k) / balusters;
    relief(mesh, F, [u, u + bar], [floor + 0.02, railTop], [front - 0.02, front], iron, { top: false, bottom: false });
  }
  const sideBars = Math.max(2, Math.round(front / 0.14));
  for (const u of [u0 + inset, u1 - inset - bar]) {
    for (let k = 1; k < sideBars; k++) {
      const out = (front * k) / sideBars;
      relief(mesh, F, [u, u + bar], [floor + 0.02, railTop], [out - bar, out], iron, { top: false, bottom: false });
    }
  }
}

/**
 * Everything on a house's street front that stands proud of the wall, laid out by
 * facadeLayout() so it frames the openings the shader paints.
 */
function buildFrontRelief(mesh, b) {
  const F = frontFrame(b);
  const layout = facadeLayout(b);
  const faceW = b.width;
  const top = b.wallTop;
  const trim = { part: PART.COPING, color: trimColour(b), style: [0, 0, 0, b.seed] };
  // Proud bands of the wall itself: fronts continue the painted facade, the rest is plain wall.
  const wallFront = {
    part: PART.WALL,
    color: b.colour,
    faceKind: FACE.FRONT,
    faceWidth: faceW,
    style: [b.wallType, b.storeyHeight, b.groundHeight, b.seed],
    misc: [b.wallTop, (b.shop ? 1 : 0) + 2 * (BALCONY_CODE[b.balconies] ?? 0), SPECIAL.NONE],
  };
  const wallPlain = { ...wallFront, part: PART.WALL_PLAIN, misc: [b.wallTop, 0, SPECIAL.PLAIN] };
  const hood = fract(b.seed * 6.1) > 0.45;

  for (const w of layout.windows) {
    const mid = (w.u0 + w.u1) / 2;
    if (w.arched) {
      relief(mesh, F, [mid - 0.13, mid + 0.13], [w.v1 - 0.28, w.v1 + 0.08], [0, 0.08], trim);
    } else {
      surround(mesh, F, [w.u0 - 0.11, w.u1 + 0.11, w.v0 - 0.02, w.v1 + 0.11], [w.u0, w.u1, w.v0, w.v1], 0.07, trim);
      if (hood && w.storey >= 0) relief(mesh, F, [w.u0 - 0.22, w.u1 + 0.22], [w.v1 + 0.11, w.v1 + 0.21], [0, 0.14], trim);
    }
    if (!w.balcony) relief(mesh, F, [w.u0 - 0.17, w.u1 + 0.17], [w.v0 - 0.1, w.v0 - 0.01], [0, 0.14], trim, { under: 0.5 });
    const shutter = { part: PART.SHUTTER, color: b.shutterColour, style: [0, 0, 0, b.seed + w.bay * 0.13 + w.storey * 0.31] };
    if (w.shutters === 'open') {
      const leaf = (w.u1 - w.u0) / 2;
      relief(mesh, F, [w.u0 - SHUTTER_GAP - leaf, w.u0 - SHUTTER_GAP], [w.v0, w.v1], [0.01, 0.045], shutter, { under: 0.7 });
      relief(mesh, F, [w.u1 + SHUTTER_GAP, w.u1 + SHUTTER_GAP + leaf], [w.v0, w.v1], [0.01, 0.045], shutter, { under: 0.7 });
    } else if (w.shutters === 'closed') {
      relief(mesh, F, [w.u0, mid - 0.004], [w.v0, w.v1], [0, 0.04], shutter, { top: false, ends: false });
      relief(mesh, F, [mid + 0.004, w.u1], [w.v0, w.v1], [0, 0.04], shutter, { top: false, ends: false });
    }
  }
  // One balcony per run of balcony windows: a single long one where every bay has one.
  const balconyWindows = layout.windows.filter((w) => w.balcony);
  if (balconyWindows.length) {
    const floor = b.groundHeight;
    if (b.balconies === 'every' && balconyWindows.length > 1) {
      balcony(mesh, F, balconyWindows[0].u0 - 0.5, balconyWindows[balconyWindows.length - 1].u1 + 0.5, floor, trim);
    } else {
      for (const w of balconyWindows) balcony(mesh, F, w.u0 - 0.5, w.u1 + 0.5, floor, trim);
    }
  }

  if (layout.door) {
    const { u0, u1, v1 } = layout.door;
    surround(mesh, F, [u0 - 0.15, u1 + 0.15, 0, v1 + 0.15], [u0, u1, 0, v1], 0.1, trim);
    relief(mesh, F, [u0 - 0.32, u1 + 0.32], [v1 + 0.15, v1 + 0.3], [0, 0.24], trim, { under: 0.5 });
  }

  if (layout.shopfront) {
    // Pilasters between the display windows, and the fascia board over them.
    const fasciaLo = b.groundHeight - 0.85;
    for (let k = 0; k <= layout.bays; k++) {
      const u = k * layout.bayWidth;
      relief(mesh, F, [Math.max(0, u - 0.22), Math.min(faceW, u + 0.22)], [-0.2, fasciaLo], [0, 0.1], wallFront, { sideAttrs: wallPlain, bottom: false });
    }
    relief(mesh, F, [0, faceW], [fasciaLo, b.groundHeight - 0.2], [0, 0.12], wallFront, { sideAttrs: wallPlain });
    relief(mesh, F, [0, faceW], [b.groundHeight - 0.2, b.groundHeight - 0.06], [0, 0.22], trim);
  } else {
    relief(mesh, F, [0, faceW], [b.groundHeight - 0.14, b.groundHeight + 0.04], [0, 0.07], trim);
    // Stone plinth, broken by the door.
    const spans = layout.door ? [[0, layout.door.u0 - 0.15], [layout.door.u1 + 0.15, faceW]] : [[0, faceW]];
    for (const [u0, u1] of spans) if (u1 - u0 > 0.05) relief(mesh, F, [u0, u1], [-0.3, 0.5], [0, 0.05], trim, { bottom: false });
  }

  // Moulded cornice in three steps under the eaves; kept below the eave soffit where the roof
  // slopes down over it.
  const corniceTop = b.roof === 'gableAlong' ? top - 0.2 : top;
  for (const [v0, v1, out] of [
    [corniceTop - 0.44, corniceTop - 0.32, 0.06],
    [corniceTop - 0.32, corniceTop - 0.14, 0.15],
    [corniceTop - 0.14, corniceTop, 0.28],
  ]) {
    relief(mesh, F, [0, faceW], [v0, v1], [0, out], trim, { under: 0.55 });
  }
  // A downpipe from the gutter at one end of most fronts.
  if (fract(b.seed * 11.3) > 0.3 && b.roof !== 'flat') {
    const u = fract(b.seed * 2.9) > 0.5 ? faceW - 0.2 : 0.1;
    const pipe = { part: PART.METAL, color: pipeColour(b) };
    const bend = corniceTop - 0.52;
    relief(mesh, F, [u, u + 0.09], [0.05, bend + 0.08], [0.05, 0.14], pipe, { bottom: false });
    if (b.roof === 'gableAlong') {
      // Out round the cornice and up to the gutter under the eave.
      const gutterBottom = top - 0.6 * Math.tan(b.pitch) - 0.25;
      relief(mesh, F, [u, u + 0.09], [bend, bend + 0.08], [0.14, 0.42], pipe);
      relief(mesh, F, [u, u + 0.09], [bend, gutterBottom], [0.42, 0.51], pipe, { bottom: false, top: false });
    }
  }
}


function buildAwning(mesh, b) {
  if (!b.awning) return;
  const frame = plotFrame(b.frontX, b.frontZ, b.ax, b.away);
  const y0 = b.base + b.groundHeight - 0.95;
  const reach = 1.4;
  const dropY = 0.55;
  const valance = 0.25;
  const x0 = -b.width / 2 + 0.45;
  const x1 = b.width / 2 - 0.45;
  const A = frame.at(x0, 0);
  const B = frame.at(x1, 0);
  const C = frame.at(x1, -reach);
  const D = frame.at(x0, -reach);
  const length = Math.hypot(reach, dropY);
  const toward = { x: -b.away.x, z: -b.away.z };
  const n = [(toward.x * dropY) / length, reach / length, (toward.z * dropY) / length];
  const attrs = { part: PART.AWNING, color: b.awning, style: [b.seed > 0.4 ? 1 : 0, 0, 0, b.seed] };
  const uvs = [
    [0, 0],
    [x1 - x0, 0],
    [x1 - x0, length],
    [0, length],
  ];
  const canvas = [
    [A[0], y0, A[1]],
    [B[0], y0, B[1]],
    [C[0], y0 - dropY, C[1]],
    [D[0], y0 - dropY, D[1]],
  ];
  mesh.polygon(canvas, uvs, n, attrs);
  mesh.polygon(canvas, uvs, [-n[0], -n[1], -n[2]], { ...attrs, part: PART.AWNING });
  // Valance hanging from the front edge, both faces.
  const valancePoints = [
    [D[0], y0 - dropY, D[1]],
    [C[0], y0 - dropY, C[1]],
    [C[0], y0 - dropY - valance, C[1]],
    [D[0], y0 - dropY - valance, D[1]],
  ];
  const valanceUvs = [
    [0, 0],
    [x1 - x0, 0],
    [x1 - x0, -valance],
    [0, -valance],
  ];
  mesh.polygon(valancePoints, valanceUvs, [toward.x, 0, toward.z], attrs);
  mesh.polygon(valancePoints, valanceUvs, [-toward.x, 0, -toward.z], attrs);
}

// ---- Street furniture -----------------------------------------------------------------------------

/** Octagonal prism around a vertical axis. */
function octagonPrism(mesh, x, z, radius, y0, y1, attrs) {
  const points = [];
  for (let i = 0; i < 8; i++) {
    const angle = ((i + 0.5) / 8) * Math.PI * 2;
    points.push([x + Math.cos(angle) * radius, z + Math.sin(angle) * radius]);
  }
  for (let i = 0; i < 8; i++) {
    const a = points[i];
    const b = points[(i + 1) % 8];
    mesh.wall(a, b, y0, y1, [x, z], y0, attrs);
  }
  mesh.polygon(
    points.map((p) => [p[0], y1, p[1]]),
    points.map(() => [0, 0]),
    [0, 1, 0],
    attrs,
  );
}

function buildLamp(mesh, lamp) {
  const metal = { part: PART.METAL, color: LAMP_COLOUR };
  const y = lamp.base;
  const poleTop = y + 5.6;
  octagonPrism(mesh, lamp.x, lamp.z, 0.17, y - 0.2, y + 0.55, metal);
  octagonPrism(mesh, lamp.x, lamp.z, 0.075, y + 0.55, poleTop, metal);
  // Arm out over the road, then the lantern hanging from its end.
  const arm = { x: lamp.armX, z: lamp.armZ };
  const side = { x: -arm.z, z: arm.x };
  const frame = plotFrame(lamp.x, lamp.z, side, arm);
  mesh.box(frame, [-0.04, 0.04], [poleTop - 0.12, poleTop - 0.04], [0, 1.25], metal);
  mesh.box(frame, [-0.13, 0.13], [poleTop - 0.3, poleTop - 0.1], [1.0, 1.6], metal, { bottom: false });
  const c = [frame.at(-0.11, 1.03), frame.at(0.11, 1.03), frame.at(0.11, 1.57), frame.at(-0.11, 1.57)];
  mesh.polygon(
    c.map((p) => [p[0], poleTop - 0.31, p[1]]),
    c.map(() => [0, 0]),
    [0, -1, 0],
    { part: PART.LAMP_GLASS, color: [0.8, 0.8, 0.78] },
  );
}

/**
 * Small European city car (3.6 m, the size of the hatchbacks that fill old-town streets): body
 * and cabin are side profiles (length along the car, height) extruded across its width, with a
 * steep tailgate, a short sloping bonnet and a tall glasshouse.
 */
const CAR_BODY_PROFILE = [
  [-1.72, 0.26],
  [1.72, 0.26],
  [1.8, 0.4],
  [1.79, 0.6],
  [1.66, 0.74],
  [0.78, 0.88],
  [-1.6, 0.92],
  [-1.77, 0.84],
  [-1.8, 0.56],
  [-1.78, 0.38],
];
const CAR_CABIN_PROFILE = [
  [-1.62, 0.89],
  [0.78, 0.86],
  [0.15, 1.42],
  [-0.5, 1.47],
  [-1.42, 1.45],
  [-1.6, 1.2],
];
// Wheels are short prisms of this many sides: box wheels read as square from the street.
const CAR_WHEEL_SIDES = 10;
const CAR_WHEEL_RADIUS = 0.29;
const CAR_HALF_WIDTH = PARKED_CAR.halfWidth - 0.02;

/**
 * `baseAt(l, w)` is the ground plane under the car at `l` metres along it and `w` across, so a
 * car parked on a slope pitches and rolls with it.
 */
function extrudeProfile(mesh, frame, baseAt, profile, halfWidth, sideAttrs, edgeAttrs) {
  const at = (l, w, y) => {
    const p = frame.at(w, l);
    return [p[0], baseAt(l, w) + y, p[1]];
  };
  // Profile is counter-clockwise in (length, height): outward edge normal is (dy, -dl).
  for (const w of [-halfWidth, halfWidth]) {
    const n = frame.dir(Math.sign(w), 0);
    mesh.polygon(
      profile.map(([l, y]) => at(l, w, y)),
      profile.map(([l, y]) => [l, y]),
      [n[0], 0, n[1]],
      sideAttrs,
    );
  }
  for (let i = 0; i < profile.length; i++) {
    const [l0, y0] = profile[i];
    const [l1, y1] = profile[(i + 1) % profile.length];
    const dl = l1 - l0;
    const dy = y1 - y0;
    const length = Math.hypot(dl, dy) || 1;
    const nl = dy / length;
    const ny = -dl / length;
    const horizontal = frame.dir(0, nl);
    const attrs = typeof edgeAttrs === 'function' ? edgeAttrs(nl, ny) : edgeAttrs;
    mesh.polygon(
      [at(l0, -halfWidth, y0), at(l1, -halfWidth, y1), at(l1, halfWidth, y1), at(l0, halfWidth, y0)],
      [
        [0, 0],
        [length, 0],
        [length, 2 * halfWidth],
        [0, 2 * halfWidth],
      ],
      [horizontal[0], ny, horizontal[1]],
      attrs,
    );
  }
}

function buildParkedCar(mesh, car) {
  // Car frame: z (length) along `away`, x (width) along `ax`.
  const frame = {
    at: (x, z) => [car.cx + car.ax.x * x + car.away.x * z, car.cz + car.ax.z * x + car.away.z * z],
    dir: (x, z) => [car.ax.x * x + car.away.x * z, car.ax.z * x + car.away.z * z],
  };
  const baseAt = (l, w) => car.base + car.slope * l + car.roll * w;
  const paint = { part: PART.CAR_PAINT, color: car.colour };
  const glass = { part: PART.CAR_GLASS, color: [0.02, 0.02, 0.02] };
  const dark = { part: PART.TRIM_DARK, color: [0.02, 0.02, 0.02] };
  extrudeProfile(mesh, frame, baseAt, CAR_BODY_PROFILE, CAR_HALF_WIDTH, paint, (nl, ny) => (ny < -0.5 ? dark : paint));
  // Glass all round the cabin; only the roof is painted.
  extrudeProfile(mesh, frame, baseAt, CAR_CABIN_PROFILE, CAR_HALF_WIDTH - 0.1, glass, (nl, ny) => (ny > 0.9 ? paint : glass));
  // Black bumpers wrapping the nose and tail.
  for (const sign of [-1, 1]) {
    const bumper = [
      [sign > 0 ? 1.7 : -1.84, 0.3],
      [sign > 0 ? 1.84 : -1.7, 0.3],
      [sign > 0 ? 1.84 : -1.7, 0.46],
      [sign > 0 ? 1.7 : -1.84, 0.46],
    ];
    extrudeProfile(mesh, frame, baseAt, bumper, CAR_HALF_WIDTH + 0.02, dark, dark);
  }
  // Wheels peek out below the body: tyre prisms with a grey hub disc on the outer face. Each sits
  // on the ground under its own axle.
  const wheel = [];
  const hub = [];
  for (let i = 0; i < CAR_WHEEL_SIDES; i++) {
    const angle = (i / CAR_WHEEL_SIDES) * Math.PI * 2;
    wheel.push([Math.cos(angle) * CAR_WHEEL_RADIUS, CAR_WHEEL_RADIUS + Math.sin(angle) * CAR_WHEEL_RADIUS]);
    hub.push([Math.cos(angle) * 0.18, CAR_WHEEL_RADIUS + Math.sin(angle) * 0.18]);
  }
  const rim = { part: PART.TRIM_DARK, color: [0.32, 0.32, 0.33] };
  for (const l of [-PARKED_CAR.axle, PARKED_CAR.axle]) {
    for (const w of [-PARKED_CAR.track, PARKED_CAR.track]) {
      const wheelBase = () => baseAt(l, w);
      const wheelFrame = { at: (x, z) => frame.at(w + x, l + z), dir: frame.dir };
      extrudeProfile(mesh, wheelFrame, wheelBase, wheel, 0.1, dark, dark);
      const hubFrame = { at: (x, z) => frame.at(w + Math.sign(w) * 0.105 + x, l + z), dir: frame.dir };
      extrudeProfile(mesh, hubFrame, wheelBase, hub, 0.004, rim, rim);
    }
  }
  // Lamps: white at the front (+length), red at the back.
  for (const [l, colour, y0, y1] of [
    [1.795, lin(0.9, 0.88, 0.8), 0.56, 0.68],
    [-1.805, lin(0.6, 0.04, 0.03), 0.6, 0.78],
  ]) {
    for (const w of [-0.58, 0.58]) {
      const n = frame.dir(0, Math.sign(l));
      const p = (dw, dy) => {
        const q = frame.at(w + dw, l);
        return [q[0], baseAt(l, w + dw) + dy, q[1]];
      };
      mesh.polygon(
        [p(-0.15, y0), p(0.15, y0), p(0.15, y1), p(-0.15, y1)],
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
        [n[0], 0, n[1]],
        { part: PART.CAR_LIGHT, color: colour },
      );
    }
  }
}

// ---- Street-level surfaces -------------------------------------------------------------------------

/** Sidewalks on both sides of the town street, cut where the side streets join. */
function buildSidewalks(mesh, track, plan) {
  const L = TOWN_LAYOUT;
  const { start, end } = plan.section;
  const spacing = track.spacing;
  const inner = plan.sidewalkInner;
  const outer = L.sidewalkOuter;
  const attrs = { part: PART.SIDEWALK, color: lin(0.56, 0.54, 0.5) };
  for (const side of [1, -1]) {
    const cuts = plan.stubs.filter((stub) => stub.side === side).map((stub) => [stub.s - L.stubHalfWidth, stub.s + L.stubHalfWidth]);
    const isCut = (s) => cuts.some(([a, b]) => s > a && s < b);
    const point = (s, lateral, y) => {
      const p = track.pointAt(s);
      const t = track.tangentAt(s);
      return [p.x - t.z * lateral * side, y, p.z + t.x * lateral * side];
    };
    let previous = null;
    for (let s = start + 4; s <= end - 4 + 1e-6; s += spacing) {
      const road = track.roadHeightAt(s);
      const top = plan.levels.street(road);
      const row = {
        s,
        inner: point(s, inner, top),
        outer: point(s, outer, top),
        innerLow: point(s, inner, road - 0.05),
        outerLow: point(s, outer, top - 0.5),
      };
      const t = track.tangentAt(s);
      const towardRoad = [t.z * side, 0, -t.x * side];
      const cut = isCut(s);
      if (previous && !cut && !previous.cut) {
        const a = previous;
        const b = row;
        mesh.polygon(
          [a.inner, b.inner, b.outer, a.outer],
          [
            [a.s, 0],
            [b.s, 0],
            [b.s, outer - inner],
            [a.s, outer - inner],
          ],
          [0, 1, 0],
          attrs,
        );
        mesh.polygon(
          [a.innerLow, b.innerLow, b.inner, a.inner],
          [
            [a.s, -0.2],
            [b.s, -0.2],
            [b.s, 0],
            [a.s, 0],
          ],
          towardRoad,
          attrs,
        );
        mesh.polygon(
          [a.outer, b.outer, b.outerLow, a.outerLow],
          [
            [a.s, 0],
            [b.s, 0],
            [b.s, -0.5],
            [a.s, -0.5],
          ],
          [-towardRoad[0], 0, -towardRoad[2]],
          attrs,
        );
      }
      // Kerb end where the sidewalk stops at a side street.
      if (previous && cut !== previous.cut) {
        const edge = cut ? previous : row;
        const t2 = track.tangentAt(edge.s);
        const facing = cut ? [t2.x, 0, t2.z] : [-t2.x, 0, -t2.z];
        mesh.polygon(
          [edge.innerLow, edge.outerLow, edge.outer, edge.inner],
          [
            [0, -0.2],
            [outer - inner, -0.2],
            [outer - inner, 0],
            [0, 0],
          ],
          facing,
          attrs,
        );
      }
      row.cut = cut;
      previous = row;
    }
  }
}

/** A grid patch over a plot rectangle, following `levelAt` (lateral 'z' from `z0` to `z1`). */
function buildPatch(mesh, frame, [x0, x1], [z0, z1], cell, levelAt, attrs) {
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell));
  const nz = Math.max(1, Math.ceil((z1 - z0) / cell));
  const vertex = (i, j) => {
    const x = x0 + ((x1 - x0) * i) / nx;
    const z = z0 + ((z1 - z0) * j) / nz;
    const p = frame.at(x, z);
    return { p: [p[0], levelAt(p[0], p[1]), p[1]], uv: [x, z] };
  };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const a = vertex(i, j);
      const b = vertex(i + 1, j);
      const c = vertex(i + 1, j + 1);
      const d = vertex(i, j + 1);
      mesh.polygon([a.p, b.p, c.p, d.p], [a.uv, b.uv, c.uv, d.uv], [0, 1, 0], attrs);
    }
  }
}

function buildStreetSurfaces(mesh, track, plan) {
  const L = TOWN_LAYOUT;
  buildSidewalks(mesh, track, plan);

  // Side streets: asphalt between narrow raised sidewalks, a give-way line at the mouth. They lie
  // on the ground, as the car drives on it.
  const kerbAttrs = { part: PART.SIDEWALK, color: lin(0.56, 0.54, 0.5) };
  for (const stub of plan.stubs) {
    const p = track.pointAt(stub.s);
    const frame = plotFrame(p.x, p.z, stub.ax, stub.away);
    const roadY = p.y;
    const startZ = stub.start - 0.4;
    const endZ = stub.start + stub.length + 0.6;
    const asphaltAt = (x, z) => plan.levels.asphalt(x, z, roadY);
    buildPatch(mesh, frame, [-L.stubHalfWidth, L.stubHalfWidth], [startZ, endZ], 2.5, asphaltAt, {
      part: PART.ASPHALT,
      color: lin(0.2, 0.2, 0.2),
    });
    const walkAt = (x, z) => asphaltAt(x, z) + L.sidewalkHeight;
    for (const sign of [-1, 1]) {
      const xa = sign * L.stubHalfWidth;
      const xb = sign * (L.stubHalfWidth + L.stubSidewalk);
      buildPatch(mesh, frame, [Math.min(xa, xb), Math.max(xa, xb)], [L.sidewalkOuter - 0.2, endZ], 2.5, walkAt, kerbAttrs);
      // Kerb face toward the asphalt, and the outer edge down into the ground.
      for (let z = L.sidewalkOuter - 0.2; z < endZ - 1e-6; z += 2.5) {
        const z1 = Math.min(endZ, z + 2.5);
        for (const [x, drop, facing] of [
          [xa, 0.02, -sign],
          [xb, BURY, sign],
        ]) {
          const a = frame.at(x, z);
          const c = frame.at(x, z1);
          const n = [stub.ax.x * facing, 0, stub.ax.z * facing];
          mesh.polygon(
            [
              [a[0], asphaltAt(a[0], a[1]) - drop, a[1]],
              [c[0], asphaltAt(c[0], c[1]) - drop, c[1]],
              [c[0], walkAt(c[0], c[1]), c[1]],
              [a[0], walkAt(a[0], a[1]), a[1]],
            ],
            [
              [z, 0],
              [z1, 0],
              [z1, 0.2],
              [z, 0.2],
            ],
            n,
            kerbAttrs,
          );
        }
      }
    }
    for (let x = -L.stubHalfWidth + 0.3; x < L.stubHalfWidth - 0.5; x += 0.9) {
      buildPatch(mesh, frame, [x, x + 0.55], [stub.start + 1.2, stub.start + 1.5], 1, (px, pz) => asphaltAt(px, pz) + 0.012, {
        part: PART.PAINT,
        color: [0.7, 0.7, 0.68],
      });
    }
  }

  // Church plaza: granite setts from the sidewalk to the tower.
  if (plan.plaza) {
    const plaza = plan.plaza;
    const p = track.pointAt(plaza.s);
    const frame = plotFrame(p.x, p.z, plaza.ax, plaza.away);
    buildPatch(
      mesh,
      frame,
      [-plaza.hx, plaza.hx],
      [L.sidewalkOuter - 0.3, L.buildingFront + plaza.hz * 2 + 0.6],
      2,
      (x, z) => plan.levels.ground(x, z, p.y) + 0.005,
      { part: PART.PAVING, color: lin(0.5, 0.46, 0.4) },
    );
  }

  // Zebra crossings: stripes along the road, laid across it.
  for (const crossing of plan.crossings) {
    for (let k = -3; k <= 3; k++) {
      const centre = k * 1.05;
      const stripe = [];
      for (const [ds, lateral] of [
        [-crossing.halfLength, centre - 0.25],
        [crossing.halfLength, centre - 0.25],
        [crossing.halfLength, centre + 0.25],
        [-crossing.halfLength, centre + 0.25],
      ]) {
        const s = crossing.s + ds;
        const q = track.pointAt(s);
        const t = track.tangentAt(s);
        stripe.push([q.x - t.z * lateral, track.surfaceHeightAt(s, lateral) + 0.02, q.z + t.x * lateral]);
      }
      mesh.polygon(
        stripe,
        [
          [0, 0],
          [crossing.halfLength * 2, 0],
          [crossing.halfLength * 2, 0.5],
          [0, 0.5],
        ],
        [0, 1, 0],
        { part: PART.PAINT, color: [0.72, 0.72, 0.7], style: [0, 0, 0, crossing.s * 0.013] },
      );
    }
  }
}

// ---- Shading -----------------------------------------------------------------------------------

const townVertexShader = /* glsl */ `
attribute float aPart;
attribute vec3 aColor;
attribute vec4 aFacade;
attribute vec4 aStyle;
attribute vec3 aMisc;
attribute float aOcclusion;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vPart;
varying vec3 vColor;
varying vec4 vFacade;
varying vec4 vStyle;
varying vec3 vMisc;
varying float vOcclusion;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vPart = aPart;
  vColor = aColor;
  vFacade = aFacade;
  vStyle = aStyle;
  vMisc = aMisc;
  vOcclusion = aOcclusion;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const townFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vPart;
varying vec3 vColor;
varying vec4 vFacade;
varying vec4 vStyle;
varying vec3 vMisc;
varying float vOcclusion;

const float PI = 3.14159265;

struct Surface {
  vec3 albedo;
  float roughness;
  float f0;
  vec3 emissive;
  float occlusion;
  float sunAccess;
  // Per-pane tilt of window glass, so the reflections break up from pane to pane.
  vec2 tilt;
};

float cellHash(vec2 cell, float seed) {
  return hash21(cell + vec2(floor(seed * 911.0), floor(seed * 577.0)));
}

// 1 inside [lo, hi], with edges softened over the pixel footprint w.
float boxMask(vec2 p, vec2 lo, vec2 hi, vec2 w) {
  vec2 inside = smoothstep(lo - w, lo + w, p) * (1.0 - smoothstep(hi - w, hi + w, p));
  return inside.x * inside.y;
}

// Signed distance to a window with a round arch on top (springing at hi.y - halfWidth).
float archDistance(vec2 p, vec2 lo, vec2 hi) {
  float halfWidth = (hi.x - lo.x) * 0.5;
  vec2 centre = vec2((lo.x + hi.x) * 0.5, hi.y - halfWidth);
  vec2 q = p - vec2(centre.x, (lo.y + centre.y) * 0.5);
  vec2 e = abs(q) - vec2(halfWidth, (centre.y - lo.y) * 0.5);
  float rect = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0);
  float arch = p.y > centre.y ? length(p - centre) - halfWidth : 1e3;
  return min(rect, arch);
}

float edgeMask(float d, float w) { return 1.0 - smoothstep(-w, w, d); }

// What windows and car paint reflect in a street: the far side of the street (sunlit and shaded
// facades) around the horizon, the paving below and hazy sky above.
vec3 environment(vec3 dir) {
  vec3 sky = mix(hazeColor(dir), uSkyAmbient * 1.25, smoothstep(0.1, 0.6, dir.y));
  float facadeNoise = valueNoise(vec2(atan(dir.x, dir.z) * 9.0, dir.y * 5.0));
  vec3 facades = vec3(0.34, 0.3, 0.26) * (0.45 + 0.9 * facadeNoise);
  vec3 street = uGroundAmbient * 1.8;
  vec3 low = mix(street, facades, smoothstep(-0.12, 0.02, dir.y));
  return mix(low, sky, smoothstep(0.22, 0.55, dir.y));
}

vec3 frameColour(float seed) {
  float h = fract(seed * 7.31);
  if (h < 0.45) return srgbToLinear(vec3(0.86, 0.85, 0.82));
  if (h < 0.65) return srgbToLinear(vec3(0.2, 0.21, 0.22));
  if (h < 0.82) return srgbToLinear(vec3(0.16, 0.26, 0.19));
  return srgbToLinear(vec3(0.36, 0.23, 0.14));
}

vec3 shopColour(float seed) {
  float h = fract(seed * 13.7);
  if (h < 0.17) return srgbToLinear(vec3(0.08, 0.22, 0.15));
  if (h < 0.34) return srgbToLinear(vec3(0.36, 0.07, 0.08));
  if (h < 0.5) return srgbToLinear(vec3(0.08, 0.12, 0.26));
  if (h < 0.67) return srgbToLinear(vec3(0.06, 0.06, 0.06));
  if (h < 0.84) return srgbToLinear(vec3(0.66, 0.49, 0.13));
  return srgbToLinear(vec3(0.06, 0.3, 0.32));
}

// Wall material without openings: render, brick or stone, with large-scale mottling.
vec3 wallMaterial(int wallType, vec2 uv, vec2 fw, float footprint, float seed) {
  vec3 base = vColor;
  float mottle = fbmFiltered(uv * 0.4 + seed * 31.0, footprint * 0.4, 2);
  if (wallType == 1) {
    const float ROW = 0.075;
    const float LENGTH = 0.235;
    float row = floor(uv.y / ROW);
    float x = uv.x / LENGTH + 0.5 * mod(row, 2.0);
    float tint = cellHash(vec2(floor(x), row), seed);
    vec3 brick = base * (0.75 + 0.45 * tint);
    vec2 f = vec2(fract(x) * LENGTH, fract(uv.y / ROW) * ROW);
    float mortarX = 1.0 - smoothstep(0.011 - fw.x, 0.011 + fw.x, min(f.x, LENGTH - f.x));
    float mortarY = 1.0 - smoothstep(0.011 - fw.y, 0.011 + fw.y, min(f.y, ROW - f.y));
    vec3 mortar = srgbToLinear(vec3(0.62, 0.6, 0.56));
    vec3 detailed = mix(brick, mortar, max(mortarX, mortarY));
    // Beyond a few metres the courses are finer than a pixel: fade to their average.
    base = mix(detailed, mix(base, mortar, 0.18), smoothstep(0.006, 0.03, footprint));
  } else if (wallType == 2) {
    const float ROW = 0.42;
    float row = floor(uv.y / ROW);
    float offset = cellHash(vec2(row, 3.0), seed) * 0.6;
    float x = uv.x / 0.75 + offset;
    float tint = cellHash(vec2(floor(x), row), seed + 0.3);
    vec3 block = base * (0.82 + 0.3 * tint);
    vec2 f = vec2(fract(x) * 0.75, fract(uv.y / ROW) * ROW);
    float joint = max(
      1.0 - smoothstep(0.012 - fw.x, 0.012 + fw.x, min(f.x, 0.75 - f.x)),
      1.0 - smoothstep(0.012 - fw.y, 0.012 + fw.y, min(f.y, ROW - f.y))
    );
    vec3 detailed = mix(block, base * 0.62, joint);
    base = mix(detailed, base * 0.92, smoothstep(0.02, 0.08, footprint));
  } else {
    // Render: patchy repairs and a faint trowel texture.
    float patches = smoothstep(0.55, 0.8, valueNoise(uv * 0.25 + seed * 17.0));
    base *= 1.0 - 0.07 * patches;
  }
  return base * (0.9 + 0.14 * mottle);
}

// A window opening: frame, glazing bars and the room behind. lo/hi bound the opening in (u, v).
void window(inout Surface s, vec2 p, vec2 lo, vec2 hi, vec2 w, float h, float seed, vec3 n, bool arched, float detail) {
  float d = arched ? archDistance(p, lo, hi) : max(max(lo.x - p.x, p.x - hi.x), max(lo.y - p.y, p.y - hi.y));
  float opening = edgeMask(d, max(w.x, w.y));
  vec3 trim = srgbToLinear(vec3(0.8, 0.78, 0.72));
  // Stone sill below, with dirt streaks washed down from it.
  float sill = boxMask(p, vec2(lo.x - 0.09, lo.y - 0.1), vec2(hi.x + 0.09, lo.y), w);
  s.albedo = mix(s.albedo, trim * 0.9, sill * (1.0 - opening));
  float below = lo.y - p.y;
  if (below > 0.1 && below < 1.8 && abs(p.x - (lo.x + hi.x) * 0.5) < (hi.x - lo.x) * 0.5) {
    float streak = valueNoise(vec2(p.x * 7.0, h * 97.0)) * (1.0 - below / 1.8);
    s.albedo *= 1.0 - 0.3 * streak * detail;
  }
  if (opening <= 0.0) return;

  float mid = (lo.x + hi.x) * 0.5;
  float frameWidth = 0.075;
  float glass = edgeMask(d + frameWidth, max(w.x, w.y));
  float transomY = lo.y + (hi.y - lo.y) * 0.68;
  float bars = max(
    1.0 - smoothstep(0.022 - w.x, 0.022 + w.x, abs(p.x - mid)),
    arched ? 0.0 : 1.0 - smoothstep(0.022 - w.y, 0.022 + w.y, abs(p.y - transomY))
  );
  glass *= 1.0 - bars * detail;

  // The room behind: dark, with curtains or blinds in some windows and a lamp on in a few.
  float t = (p.y - lo.y) / (hi.y - lo.y);
  vec3 room = vec3(0.012, 0.011, 0.01) * (0.7 + 0.6 * t);
  vec3 cloth = srgbToLinear(mix(vec3(0.78, 0.74, 0.64), vec3(0.6, 0.4, 0.32), fract(h * 7.0)));
  if (h > 0.55) {
    float curtains = step((hi.x - lo.x) * 0.3, abs(p.x - mid));
    room = mix(room, cloth * 0.22, curtains);
  } else if (h > 0.35) {
    float blind = step(1.0 - fract(h * 5.3) * 0.5, t);
    room = mix(room, cloth * 0.3 * (0.8 + 0.2 * step(0.5, fract(p.y * 12.0))), blind);
  }
  float lit = step(0.9, fract(h * 3.7 + seed));
  s.emissive += glass * lit * srgbToLinear(vec3(1.0, 0.78, 0.5)) * 0.35 * (0.6 + 0.4 * t);

  vec3 frame = frameColour(seed);
  s.albedo = mix(s.albedo, mix(frame, room, glass), opening);
  s.roughness = mix(s.roughness, mix(0.45, 0.04, glass), opening);
  s.f0 = mix(s.f0, 0.04, opening);
  s.tilt = mix(s.tilt, (vec2(h, fract(h * 17.0)) - 0.5) * 0.06, glass);

  // The reveal is recessed 15 cm: its top and one side throw a sharp shadow into the opening.
  vec3 T = vec3(n.z, 0.0, -n.x);
  float sN = dot(uSunDir, n);
  if (sN > 0.02) {
    const float DEPTH = 0.15;
    float topShadow = DEPTH * uSunDir.y / sN;
    float sT = dot(uSunDir, T);
    float sideShadow = DEPTH * abs(sT) / sN;
    float distTop = hi.y - p.y;
    float distSide = sT > 0.0 ? hi.x - p.x : p.x - lo.x;
    float inShadow = max(1.0 - smoothstep(topShadow - 0.02, topShadow + 0.02, distTop), 1.0 - smoothstep(sideShadow - 0.02, sideShadow + 0.02, distSide));
    s.sunAccess *= 1.0 - inShadow * opening;
  }
  s.occlusion *= mix(1.0, 0.7, opening);
}

// Shopfront across the ground floor: pilasters, a fascia sign with lettering, lit display windows.
void shopfront(inout Surface s, vec2 p, float bayW, float bay, float bays, float groundH, vec2 w, float seed, vec3 n, float detail) {
  float lu = p.x;
  float v = p.y;
  vec3 fasciaColour = shopColour(seed);
  float fasciaLo = groundH - 0.85;
  float fasciaHi = groundH - 0.2;
  float pilaster = step(bayW * 0.5 - 0.22, abs(lu));
  // Fascia board spans the whole front above the windows.
  float fascia = boxMask(vec2(0.0, v), vec2(-1.0, fasciaLo), vec2(1.0, fasciaHi), w);
  if (fascia > 0.0) {
    vec3 board = fasciaColour;
    // Lettering: one line of block capitals in the middle of the board. Each letter is built
    // from stems and bars picked by a hash (E, H, U, L, C, O, T-like shapes), with word gaps,
    // so it reads as a shop name; random dots read as a dot-matrix glitch.
    float textLo = fasciaLo + 0.2;
    float textHi = fasciaHi - 0.2;
    float along = (p.x + bay * bayW) / 0.24;
    float letterIndex = floor(along);
    vec2 g = vec2(fract(along) * 1.25, (v - textLo) / max(textHi - textLo, 0.01));
    float bits = cellHash(vec2(letterIndex, 7.0), seed);
    float stroke = 0.17;
    float leftStem = step(0.25, bits) * step(g.x, stroke);
    float rightStem = step(fract(bits * 7.0), 0.6) * step(1.0 - stroke, g.x) * step(g.x, 1.0);
    float midStem = step(0.85, fract(bits * 13.0)) * step(abs(g.x - 0.5), stroke * 0.5);
    float topBar = step(fract(bits * 3.0), 0.55) * step(1.0 - stroke * 1.2, g.y);
    float midBar = step(0.6, fract(bits * 5.0)) * step(abs(g.y - 0.5), stroke * 0.6);
    float bottomBar = step(fract(bits * 11.0), 0.5) * step(g.y, stroke * 1.2);
    float glyph = max(max(leftStem, rightStem), max(midStem, max(topBar, max(midBar, bottomBar))));
    glyph *= step(g.x, 1.0) * step(0.0, g.y) * step(g.y, 1.0);
    // Roughly one gap in six letters splits the name into words.
    glyph *= step(0.16, cellHash(vec2(letterIndex, 3.0), seed));
    float letters = glyph * step(abs(bay - (bays - 1.0) * 0.5), bays * 0.3) * detail;
    board = mix(board, srgbToLinear(vec3(0.9, 0.85, 0.7)), letters);
    s.albedo = mix(s.albedo, board, fascia);
    s.roughness = mix(s.roughness, 0.35, fascia);
    s.f0 = mix(s.f0, 0.05, fascia);
    return;
  }
  if (v > fasciaLo || pilaster > 0.5) return;
  float doorBay = floor(fract(seed * 3.1) * bays);
  bool door = abs(bay - doorBay) < 0.5;
  vec2 lo = vec2(-bayW * 0.5 + 0.27, door ? 0.04 : 0.55);
  vec2 hi = vec2(bayW * 0.5 - 0.27, fasciaLo - 0.08);
  if (door) {
    lo.x = -0.55;
    hi.x = 0.55;
  }
  float frame = boxMask(p, lo - 0.06, hi + 0.06, w);
  float glass = boxMask(p, lo, hi, w);
  // Stall riser under the display window, in the shop's colour.
  float riser = boxMask(p, vec2(-bayW * 0.5 + 0.22, 0.0), vec2(bayW * 0.5 - 0.22, 0.55), w) * (door ? 0.0 : 1.0);
  s.albedo = mix(s.albedo, fasciaColour * 0.8, max(riser, frame * (1.0 - glass)));
  // The shop behind the glass: a dim room with a display of goods low down and pools of light
  // from the ceiling lamps. Kept dark so the glass reads as glass, its reflection on top.
  float t = (v - lo.y) / max(hi.y - lo.y, 0.1);
  vec2 item = vec2(floor((p.x + bay * bayW) / 0.35), floor(t * 3.0));
  float itemHash = cellHash(item, seed);
  vec3 goods = srgbToLinear(mix(vec3(0.7, 0.55, 0.4), vec3(0.35, 0.45, 0.6), itemHash));
  float display = step(t, 0.38) * step(0.3, itemHash) * step(0.2, fract((p.x + bay * bayW) / 0.35));
  vec3 interior = mix(vec3(0.012, 0.011, 0.01), goods * 0.12, display);
  float ceilingLight = smoothstep(0.55, 1.0, t) * (0.5 + 0.5 * sin((p.x + bay * bayW) * 2.4));
  s.albedo = mix(s.albedo, interior, glass);
  vec3 warm = srgbToLinear(vec3(1.0, 0.84, 0.62));
  s.emissive += glass * (warm * 0.05 * ceilingLight + goods * 0.06 * display) * (door ? 0.5 : 1.0);
  s.roughness = mix(s.roughness, 0.03, glass);
  s.f0 = mix(s.f0, 0.04, glass);
  s.occlusion *= mix(1.0, 0.8, glass);
}

// Front door of a house: painted panels under a small fanlight.
void houseDoor(inout Surface s, vec2 p, vec2 w, float seed) {
  float doorway = boxMask(p, vec2(-0.6, 0.0), vec2(0.6, 2.55), w);
  if (doorway <= 0.0) return;
  vec3 paint = shopColour(seed + 0.37) * 1.2;
  float leaf = boxMask(p, vec2(-0.5, 0.05), vec2(0.5, 2.2), w);
  float panels = boxMask(vec2(abs(p.x) , mod(p.y - 0.05, 0.72)), vec2(0.12, 0.12), vec2(0.4, 0.6), w);
  vec3 door = paint * (1.0 - 0.25 * panels);
  float fanlight = boxMask(p, vec2(-0.45, 2.25), vec2(0.45, 2.5), w);
  vec3 trim = srgbToLinear(vec3(0.8, 0.78, 0.72));
  vec3 colour = mix(trim, door, leaf);
  colour = mix(colour, vec3(0.02), fanlight);
  s.albedo = mix(s.albedo, colour, doorway);
  s.roughness = mix(s.roughness, mix(0.4, 0.05, fanlight), doorway);
  s.occlusion *= mix(1.0, 0.75, leaf);
}

// Clock face on the tower: dial, hour marks and two hands at a fixed hour.
void clockFace(inout Surface s, vec2 p, vec2 centre, float radius, vec2 w) {
  vec2 q = p - centre;
  float r = length(q);
  float aa = max(w.x, w.y);
  float dial = edgeMask(r - radius, aa);
  if (dial <= 0.0) return;
  float ring = edgeMask(abs(r - radius + 0.08) - 0.05, aa);
  float angle = atan(q.x, q.y);
  float tick = step(0.85, cos(angle * 12.0)) * step(radius * 0.78, r) * step(r, radius - 0.15);
  float hourAngle = 0.0 - PI * 0.5 + 0.2;
  float minuteAngle = PI * 0.33;
  vec2 hourDir = vec2(sin(hourAngle), cos(hourAngle));
  vec2 minuteDir = vec2(sin(minuteAngle), cos(minuteAngle));
  float hourHand = edgeMask(abs(q.x * hourDir.y - q.y * hourDir.x) - 0.05, aa) * step(0.0, dot(q, hourDir)) * step(r, radius * 0.5);
  float minuteHand = edgeMask(abs(q.x * minuteDir.y - q.y * minuteDir.x) - 0.035, aa) * step(0.0, dot(q, minuteDir)) * step(r, radius * 0.8);
  vec3 face = srgbToLinear(vec3(0.88, 0.86, 0.8));
  vec3 ink = srgbToLinear(vec3(0.08, 0.08, 0.07));
  vec3 colour = mix(face, ink, max(max(ring, tick), max(hourHand, minuteHand)));
  s.albedo = mix(s.albedo, colour, dial);
  s.roughness = mix(s.roughness, 0.4, dial);
}

void facade(inout Surface s, vec2 uv, vec2 fw, float footprint, vec3 n, bool openings) {
  int wallType = int(vStyle.x + 0.5);
  float storeyH = vStyle.y;
  float groundH = vStyle.z;
  float seed = vStyle.w;
  float top = vMisc.x;
  // aMisc.y = shopfront flag + 2 * balcony code (see BALCONY_CODE in townPlan.js).
  bool shop = mod(vMisc.y, 2.0) > 0.5;
  float balconyCode = floor(vMisc.y * 0.5 + 0.01);
  int special = int(vMisc.z + 0.5);
  float faceW = vFacade.z;
  int faceKind = int(vFacade.w + 0.5);
  vec2 w = fw * 0.75 + 1e-4;
  float u = uv.x;
  float v = uv.y;
  // Fine features (glazing bars, lettering, streaks) fade before they shrink below a pixel.
  float detail = 1.0 - smoothstep(0.03, 0.09, footprint);

  s.albedo = wallMaterial(wallType, uv, fw, footprint, seed);
  s.roughness = 0.9;
  vec3 trim = mix(srgbToLinear(vec3(0.8, 0.78, 0.72)), s.albedo, wallType == 0 ? 0.15 : 0.35);

  // Dark stone plinth at the foot of the wall.
  float plinth = 1.0 - smoothstep(0.5 - w.y, 0.5 + w.y, v);
  vec3 plinthColour = srgbToLinear(vec3(0.4, 0.39, 0.37)) * (0.85 + 0.25 * valueNoise(uv * 3.0));
  s.albedo = mix(s.albedo, plinthColour, plinth * (wallType == 0 ? 1.0 : 0.5));

  // Quoins: alternating dressed blocks up the corners of rendered houses.
  if (wallType == 0 && fract(seed * 5.7) > 0.45 && special == 0) {
    float block = floor(v / 0.34);
    float blockWidth = mod(block, 2.0) < 0.5 ? 0.5 : 0.32;
    float corner = min(u, faceW - u);
    s.albedo = mix(s.albedo, trim, (1.0 - smoothstep(blockWidth - w.x, blockWidth + w.x, corner)) * step(0.5, v));
  }

  if (openings && special == 2) {
    float mid = faceW * 0.5;
    vec2 p = vec2(u, v);
    if (faceKind == 0) {
      window(s, p, vec2(mid - 0.8, 0.0), vec2(mid + 0.8, 3.4), w, 0.2, seed, n, true, detail);
      s.albedo = mix(s.albedo, srgbToLinear(vec3(0.25, 0.16, 0.1)), boxMask(p, vec2(mid - 0.7, 0.0), vec2(mid + 0.7, 2.6), w));
    }
    for (float k = 0.0; k < 2.0; k++) {
      float y = 7.0 + k * 5.5;
      window(s, p, vec2(mid - 0.18, y), vec2(mid + 0.18, y + 1.5), w, 0.1 + k * 0.2, seed, n, true, detail);
    }
    clockFace(s, p, vec2(mid, top - 9.0), 1.15, w);
    // Belfry: twin arched openings with louvres.
    for (float k = -1.0; k <= 1.0; k += 2.0) {
      vec2 lo = vec2(mid + k * 0.85 - 0.5, top - 6.2);
      vec2 hi = vec2(mid + k * 0.85 + 0.5, top - 1.8);
      float d = archDistance(p, lo, hi);
      float opening = edgeMask(d, max(w.x, w.y));
      float louvre = step(0.55, fract(v / 0.22)) * detail;
      s.albedo = mix(s.albedo, mix(vec3(0.01), srgbToLinear(vec3(0.3, 0.28, 0.25)), louvre), opening);
      s.occlusion *= mix(1.0, 0.5, opening);
      s.albedo = mix(s.albedo, trim, edgeMask(abs(d + 0.1) - 0.1, max(w.x, w.y)) * (1.0 - opening));
    }
  } else if (openings && special == 1) {
    vec2 p = vec2(u, v);
    if (faceKind == 1) {
      float bays = max(1.0, floor(faceW / 4.2));
      float bayW = faceW / bays;
      float bay = clamp(floor(u / bayW), 0.0, bays - 1.0);
      vec2 lp = vec2(u - (bay + 0.5) * bayW, v);
      vec2 lo = vec2(-0.65, 2.6);
      vec2 hi = vec2(0.65, top - 1.6);
      float d = archDistance(lp, lo, hi);
      float opening = edgeMask(d, max(w.x, w.y));
      // Stained glass: small leaded panes in deep colours.
      vec2 cell = floor(lp / vec2(0.22, 0.3));
      float c = cellHash(cell, seed);
      vec3 stained = c < 0.33 ? vec3(0.03, 0.05, 0.16) : c < 0.66 ? vec3(0.14, 0.03, 0.02) : vec3(0.15, 0.11, 0.02);
      float lead = max(step(0.88, fract(lp.x / 0.22)), step(0.9, fract(lp.y / 0.3))) * detail;
      s.albedo = mix(s.albedo, mix(stained, vec3(0.02), lead), opening);
      s.emissive += opening * (1.0 - lead) * stained * 0.6;
      s.roughness = mix(s.roughness, 0.1, opening);
      s.albedo = mix(s.albedo, trim, edgeMask(abs(d + 0.12) - 0.12, max(w.x, w.y)) * (1.0 - opening));
    } else if (v > top) {
      // Rose window in the gable.
      vec2 q = p - vec2(faceW * 0.5, top + 2.6);
      float r = length(q);
      float rose = edgeMask(r - 1.5, max(w.x, w.y));
      float spokes = step(0.8, cos(atan(q.x, q.y) * 12.0)) * detail;
      vec3 glass = mix(vec3(0.03, 0.05, 0.16), vec3(0.15, 0.03, 0.03), step(0.8, r));
      s.albedo = mix(s.albedo, mix(glass, trim, max(spokes, edgeMask(abs(r - 1.55) - 0.1, max(w.x, w.y)))), rose);
      s.emissive += rose * (1.0 - spokes) * glass * 0.5;
    } else if (faceKind == 0) {
      window(s, p, vec2(faceW * 0.5 - 1.1, 0.0), vec2(faceW * 0.5 + 1.1, 4.4), w, 0.2, seed, n, true, detail);
      s.albedo = mix(s.albedo, srgbToLinear(vec3(0.22, 0.13, 0.08)), boxMask(p, vec2(faceW * 0.5 - 1.0, 0.0), vec2(faceW * 0.5 + 1.0, 3.3), w));
    }
  } else if (openings && special == 4 && v > top) {
    // Attic window in the front gable.
    vec2 p = vec2(u - faceW * 0.5, v - top);
    window(s, p, vec2(-0.45, 0.6), vec2(0.45, 1.75), w, fract(seed * 9.1), seed, n, fract(seed * 3.3) > 0.5, detail);
  } else if (openings && special == 0 && v < top) {
    float bays = max(1.0, floor(faceW / 3.1 + 0.3));
    float bayW = faceW / bays;
    float bay = clamp(floor(u / bayW), 0.0, bays - 1.0);
    float lu = u - (bay + 0.5) * bayW;
    float upper = v - groundH;
    float halfWidth = min(0.62, bayW * 0.27);
    if (upper > 0.0) {
      float storey = floor(upper / storeyH);
      float lv = upper - storey * storeyH;
      float h = cellHash(vec2(bay, storey + 20.0 + float(faceKind) * 7.0), seed);
      // Party and back walls have fewer windows than the street front.
      float keep = faceKind == 0 ? 1.0 : faceKind == 1 ? step(h, 0.35) : step(h, 0.8);
      if (groundH + (storey + 1.0) * storeyH <= top - 0.45 && keep > 0.5) {
        float winH = min(1.65, storeyH - 1.25);
        bool arched = fract(seed * 4.3) > 0.8;
        // French doors behind the first-floor balconies (facadeLayout() places the balconies).
        bool balconyDoor = faceKind == 0 && storey < 0.5 && (balconyCode > 1.5 || (balconyCode > 0.5 && abs(bay - floor(bays * 0.5)) < 0.5));
        vec2 lo = vec2(-halfWidth, balconyDoor ? 0.05 : 0.85);
        vec2 hi = vec2(halfWidth, balconyDoor ? min(2.35, storeyH - 0.55) : 0.85 + winH);
        window(s, vec2(lu, lv), lo, hi, w, h, seed, n, arched, detail);
      }
    } else if (shop) {
      shopfront(s, vec2(lu, v), bayW, bay, bays, groundH, w, seed, n, detail);
    } else {
      float doorBay = floor(fract(seed * 3.1) * bays);
      float h = cellHash(vec2(bay, 3.0 + float(faceKind)), seed);
      if (faceKind == 0 && abs(bay - doorBay) < 0.5) {
        houseDoor(s, vec2(lu, v), w, seed);
      } else if (faceKind != 1 || h < 0.3) {
        window(s, vec2(lu, v), vec2(-halfWidth, 0.95), vec2(halfWidth, 0.95 + min(1.65, groundH - 1.5)), w, h, seed, n, false, detail);
      }
    }
    // String course between the ground floor and the storeys above.
    if (!shop || faceKind != 0) {
      s.albedo = mix(s.albedo, trim, boxMask(vec2(0.0, v), vec2(-1.0, groundH - 0.14), vec2(1.0, groundH + 0.04), w));
    }
  }

  // Cornice under the eaves, with the shadow line it casts below it.
  float cornice = boxMask(vec2(0.0, v), vec2(-1.0, top - 0.32), vec2(1.0, top), w);
  float corniceShadow = boxMask(vec2(0.0, v), vec2(-1.0, top - 0.42), vec2(1.0, top - 0.32), w);
  if (special != 3) {
    s.albedo = mix(s.albedo, trim, cornice);
    s.albedo *= 1.0 - 0.35 * corniceShadow;
  }

  // Weathering: rain streaks, damp at the foot, grime collected under the cornice.
  float streaks = smoothstep(0.45, 0.95, valueNoise(vec2(u * 2.3, v * 0.12 + seed * 20.0)));
  s.albedo *= 1.0 - 0.13 * streaks * detail;
  s.albedo *= mix(0.68, 1.0, smoothstep(0.0, 1.3, v));
  s.albedo *= 1.0 - 0.15 * smoothstep(top - 1.8, top - 0.45, v) * step(v, top - 0.32);
}

void roofTiles(inout Surface s, vec2 uv, vec2 fw, float footprint, vec3 n) {
  bool slate = vStyle.x > 0.5;
  float seed = vStyle.w;
  float rowHeight = slate ? 0.22 : 0.3;
  float tileWidth = slate ? 0.3 : 0.24;
  float row = floor(uv.y / rowHeight);
  float x = uv.x / tileWidth + 0.5 * mod(row, 2.0);
  float rowF = fract(uv.y / rowHeight);
  float tint = cellHash(vec2(floor(x), row), seed);
  float detail = 1.0 - smoothstep(0.02, 0.06, footprint);
  vec3 colour = vColor * mix(1.0, 0.82 + 0.36 * tint, detail);
  // Each course sits in the shadow of the lip of the course above it.
  float lip = mix(1.0, mix(0.55, 1.0, smoothstep(1.0, 0.7, rowF)), detail);
  float roll = slate ? 1.0 : mix(1.0, 0.78 + 0.3 * sin(fract(x) * PI), detail);
  float gap = slate ? 1.0 - (1.0 - smoothstep(0.0, 0.03 + fw.x, min(fract(x), 1.0 - fract(x)) * tileWidth)) * 0.6 * detail : 1.0;
  colour *= lip * roll * gap;
  // Lichen and moss, thickest toward the eaves and on the side away from the sun.
  float growth = fbmFiltered(uv * 0.9 + seed * 9.0, footprint * 0.9, 4);
  float shade = 1.0 - max(dot(n, uSunDir), 0.0);
  float moss = smoothstep(0.1, 0.6, growth + 0.35 * shade - uv.y * 0.04);
  colour = mix(colour, srgbToLinear(slate ? vec3(0.3, 0.32, 0.26) : vec3(0.34, 0.33, 0.2)), moss * 0.55);
  s.albedo = colour;
  s.roughness = slate ? 0.5 : 0.78;
  s.f0 = slate ? 0.05 : 0.04;
  s.occlusion = 0.85 + 0.15 * lip;
}

void sidewalk(inout Surface s, vec2 uv, vec2 fw, float footprint, vec3 n) {
  float detail = 1.0 - smoothstep(0.03, 0.08, footprint);
  vec3 granite = srgbToLinear(vec3(0.46, 0.45, 0.43)) * (0.85 + 0.2 * valueNoise(uv * 20.0));
  if (n.y < 0.5 || uv.y < 0.32) {
    // Granite kerb stones along the edge and on the vertical faces.
    s.albedo = granite;
    s.roughness = 0.65;
    return;
  }
  vec2 slab = uv / 0.6;
  vec2 f = fract(slab);
  float tint = cellHash(floor(slab), 7.0);
  vec2 jointDist = min(f, 1.0 - f) * 0.6;
  float joint = 1.0 - smoothstep(0.006, 0.012 + fw.x, min(jointDist.x, jointDist.y));
  vec3 colour = vColor * (0.88 + 0.22 * tint);
  float stains = smoothstep(0.2, 0.7, fbmFiltered(uv * 0.7, footprint * 0.7, 3));
  colour *= 1.0 - 0.22 * stains;
  s.albedo = mix(colour, colour * 0.45, joint * detail);
  // Damp from the morning: slightly glossy, glossier in the stained hollows.
  s.roughness = mix(0.6, 0.35, stains);
}

void paving(inout Surface s, vec2 uv, vec2 fw, float footprint) {
  float detail = 1.0 - smoothstep(0.02, 0.06, footprint);
  float row = floor(uv.y / 0.12);
  vec2 sett = vec2(uv.x / 0.14 + 0.5 * mod(row, 2.0), uv.y / 0.12);
  vec2 f = fract(sett);
  float tint = cellHash(floor(sett), 11.0);
  vec2 edge = min(f, 1.0 - f) * vec2(0.14, 0.12);
  float joint = 1.0 - smoothstep(0.004, 0.012 + fw.x, min(edge.x, edge.y));
  // Rounded tops: sett centres catch more light than the edges.
  float dome = smoothstep(0.0, 0.035, min(edge.x, edge.y));
  vec3 colour = vColor * (0.78 + 0.4 * tint);
  s.albedo = mix(colour, mix(colour, srgbToLinear(vec3(0.12, 0.13, 0.09)), joint), detail);
  s.occlusion = mix(1.0, 0.75 + 0.25 * dome, detail);
  s.roughness = 0.55;
}

void main() {
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }
  vec3 n = normalize(vNormal);
  int part = int(vPart + 0.5);
  vec2 uv = vFacade.xy;
  vec2 fw = max(fwidth(uv), vec2(1e-4));
  float footprint = max(fw.x, fw.y);

  Surface s;
  s.albedo = vColor;
  s.roughness = 0.8;
  s.f0 = 0.04;
  s.emissive = vec3(0.0);
  s.occlusion = 1.0;
  s.sunAccess = 1.0;
  s.tilt = vec2(0.0);

  if (part == ${PART.WALL}) {
    facade(s, uv, fw, footprint, n, true);
  } else if (part == ${PART.WALL_PLAIN}) {
    facade(s, uv, fw, footprint, n, false);
  } else if (part == ${PART.ROOF_TILE}) {
    roofTiles(s, uv, fw, footprint, n);
  } else if (part == ${PART.ROOF_FLAT}) {
    float gravel = fbmFiltered(vWorldPos.xz * 3.0, footprint * 3.0, 3);
    s.albedo = srgbToLinear(vec3(0.3, 0.3, 0.29)) * (0.75 + 0.3 * gravel);
    s.roughness = 0.85;
  } else if (part == ${PART.COPING}) {
    s.albedo = vColor * (0.8 + 0.25 * valueNoise(vWorldPos.xz * 2.0 + vWorldPos.y));
    s.roughness = 0.75;
  } else if (part == ${PART.AWNING}) {
    float stripe = step(0.5, fract(uv.x / 0.55)) * step(0.5, vStyle.x);
    s.albedo = mix(vColor, srgbToLinear(vec3(0.85, 0.82, 0.74)), stripe);
    s.roughness = 0.9;
    // Canvas glows with the sun behind it when seen from underneath.
    if (n.y < -0.3) s.emissive = s.albedo * uSunColor * 0.06 * max(uSunDir.y, 0.0);
  } else if (part == ${PART.SIDEWALK}) {
    sidewalk(s, uv, fw, footprint, n);
  } else if (part == ${PART.ASPHALT}) {
    float aggregate = valueNoise(vWorldPos.xz * 9.0);
    float patches = smoothstep(0.3, 0.6, fbmFiltered(vWorldPos.xz * 0.25, footprint * 0.25, 3));
    s.albedo = vColor * (0.7 + 0.35 * aggregate) * (1.0 - 0.3 * patches);
    s.roughness = mix(0.7, 0.4, patches);
  } else if (part == ${PART.PAINT}) {
    float wear = smoothstep(0.35, 0.75, fbmFiltered(vWorldPos.xz * 1.6 + vStyle.w * 40.0, footprint * 1.6, 4));
    s.albedo = mix(vColor, srgbToLinear(vec3(0.16, 0.16, 0.16)), wear * 0.75);
    s.roughness = 0.5;
  } else if (part == ${PART.METAL}) {
    s.roughness = 0.45;
    s.f0 = 0.06;
  } else if (part == ${PART.LAMP_GLASS}) {
    s.roughness = 0.3;
    s.emissive = srgbToLinear(vec3(1.0, 0.85, 0.6)) * 0.05;
  } else if (part == ${PART.CAR_PAINT}) {
    s.roughness = 0.16;
    s.f0 = 0.05;
  } else if (part == ${PART.CAR_GLASS}) {
    s.roughness = 0.04;
  } else if (part == ${PART.TRIM_DARK}) {
    s.roughness = 0.75;
  } else if (part == ${PART.CAR_LIGHT}) {
    s.roughness = 0.15;
    s.emissive = vColor * 0.04;
  } else if (part == ${PART.PAVING}) {
    paving(s, uv, fw, footprint);
  } else if (part == ${PART.SHUTTER}) {
    // Louvred wooden shutters: slats catching the light along their top edges, paint faded and
    // flaking unevenly from leaf to leaf.
    float detail = 1.0 - smoothstep(0.02, 0.06, footprint);
    float slat = fract(uv.y / 0.06);
    float louvre = mix(0.86, 0.58 + 0.42 * smoothstep(0.05, 0.75, slat), detail);
    float fade = fbmFiltered(uv * vec2(2.5, 6.0) + vStyle.w * 37.0, footprint * 6.0, 3);
    s.albedo = mix(vColor, vColor * vec3(1.1, 1.05, 0.9) + 0.03, 0.4 * fade) * louvre;
    s.roughness = 0.62;
    s.occlusion = 0.75 + 0.25 * louvre;
  }
  if (part == ${PART.COPING}) {
    // Dressed stone collects grime on its upper faces and stays clean underneath.
    s.albedo *= n.y > 0.5 ? 0.82 : 1.0;
  }
  s.occlusion *= vOcclusion;

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 T = normalize(vec3(n.z, 0.0, -n.x) + vec3(1e-5));
  vec3 shadingNormal = normalize(n + T * s.tilt.x + vec3(0.0, s.tilt.y, 0.0));
  float NdotV = max(dot(shadingNormal, viewDir), 1e-3);
  float smoothness = 1.0 - s.roughness;
  float fresnel = s.f0 + (max(smoothness * smoothness, s.f0) - s.f0) * pow(1.0 - NdotV, 5.0);

  // The 32-tap shadow lookup is the most expensive thing here: taken once, and only for
  // surfaces that face the sun at all (half the facades in any street do not).
  float NdotL = max(dot(shadingNormal, uSunDir), 0.0);
  float shadow = 0.0;
  if (NdotL > 0.0 && s.sunAccess > 0.0) shadow = sunShadow(vWorldPos) * carSunShadow(vWorldPos) * s.sunAccess;
  vec3 halfVector = normalize(uSunDir + viewDir);
  float NdotH = max(dot(shadingNormal, halfVector), 0.0);
  float alpha = max(s.roughness * s.roughness, 0.004);
  float alpha2 = alpha * alpha;
  float denom = NdotH * NdotH * (alpha2 - 1.0) + 1.0;
  float distribution = alpha2 / (PI * denom * denom);
  float visibility = 0.25 / max(NdotL * NdotV, 0.05);
  vec3 sunSpecular = uSunColor * min(distribution * visibility * fresnel * NdotL, 12.0) * shadow;

  float contact = carContactShadow(vWorldPos);
  float diffuseSun = max(dot(n, uSunDir), 0.0) * shadow;
  // Sunlit paving and the facades across the street throw warm light back up into shaded walls,
  // soffits and balcony undersides: what keeps a street in late sun from going grey.
  float bounceFacing = clamp(0.55 - 0.45 * n.y, 0.0, 1.0);
  vec3 bounce = uSunColor * max(uSunDir.y, 0.0) * vec3(0.3, 0.24, 0.16) * bounceFacing * 0.5;
  vec3 diffuse = s.albedo * (1.0 - fresnel) * ((ambientLight(n) * mix(1.0, contact, 0.7) + bounce) * s.occlusion + uSunColor * diffuseSun);
  vec3 reflection = environment(reflect(-viewDir, shadingNormal)) * fresnel * s.occlusion;
  vec3 color = diffuse + reflection + sunSpecular + s.emissive;

  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

// ---- Assembly ------------------------------------------------------------------------------------

/**
 * @param {{ track: object, heightAt?: (x: number, z: number) => number }} options
 * @returns {{ group: THREE.Group, colliders: object[], contains: (x: number, z: number) => boolean,
 *   plan: object }}
 */
export function createTown({ track, heightAt = null }) {
  const plan = planTown(track, { heightAt });
  const contains = createTownFootprint(track, plan);
  const group = new THREE.Group();
  group.name = 'town';
  if (!plan.section) return { group, colliders: [], contains, plan };

  const structures = new TownMesh();
  for (const building of plan.buildings) {
    buildHouse(structures, building);
    buildAwning(structures, building);
  }
  for (const lamp of plan.lamps) buildLamp(structures, lamp);
  for (const car of plan.parkedCars) buildParkedCar(structures, car);

  const street = new TownMesh();
  buildStreetSurfaces(street, track, plan);

  const material = new THREE.ShaderMaterial({
    uniforms: withShared(),
    vertexShader: townVertexShader,
    fragmentShader: townFragmentShader,
  });

  const structuresMesh = new THREE.Mesh(structures.toGeometry(), material);
  structuresMesh.name = 'townStructures';
  structuresMesh.matrixAutoUpdate = false;
  // Facades are large and bright enough to matter in the wet-road mirror and on the car body.
  structuresMesh.layers.enable(LAYER.SHADOW_CASTER);
  structuresMesh.layers.enable(LAYER.MIRROR);
  structuresMesh.layers.enable(LAYER.PROBE);
  // Drawn before the rest of the world: the facades hide large areas of terrain, trees and
  // mountains, which then fail the depth test instead of being shaded and overdrawn.
  structuresMesh.renderOrder = -1;

  const streetMesh = new THREE.Mesh(street.toGeometry(), material);
  streetMesh.name = 'townStreet';
  streetMesh.matrixAutoUpdate = false;

  group.add(structuresMesh, streetMesh);
  return { group, colliders: plan.colliders, contains, plan };
}

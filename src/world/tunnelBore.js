import * as THREE from 'three';
import { mirrorSegments } from './structureGeometry.js';
import { LINING } from './tunnelMaterial.js';
import { FACING } from './tunnelGeometry.js';
import { BAY, BEAM, BORE, HAUNCH, LAMP_GLASS, LAMP_LATERAL, NICHE, ONCOMING_BORE, TILE_TOP, WALKWAY, every, lampHeight } from './tunnelProfile.js';
import { EXIT_FLAG, LANE_OPEN, PLATE_PATCHES, TELEPHONE, exitSignFor } from './tunnelSigns.js';

const LANES = [-7.4, -3.7, 0, 3.7, 7.4];
const FAN = Object.freeze({ lateral: 1.95, height: 5.72, length: 3.8, radius: 0.5 });

/** A profile up the right-hand wall of a bore, as it runs down the left-hand one. */
function mirrored(profile, { left, right }) {
  return mirrorSegments(profile).map((segment) => ({ ...segment, a: shifted(segment.a, left + right), b: shifted(segment.b, left + right) })).reverse();
}
const shifted = ([lateral, height], by) => [lateral + by, height];

/** From the foot of the right-hand wall up to the ceiling. Above a niche the wall starts at its head. */
function wallProfile(wall, foot, ceiling, niche = false) {
  const spring = ceiling - HAUNCH;
  const tiles = (from, to, ao) => ({ a: [wall, from], b: [wall, to], part: LINING.TILE, ao });
  return [
    ...(niche ? [] : [tiles(foot, NICHE.top, [0.72, 1])]),
    tiles(NICHE.top, TILE_TOP, 1),
    // Capping course over the tiles.
    { a: [wall, TILE_TOP], b: [wall - 0.07, TILE_TOP], part: LINING.TRIM, ao: 0.6 },
    { a: [wall - 0.07, TILE_TOP], b: [wall - 0.07, TILE_TOP + 0.12], part: LINING.TRIM },
    { a: [wall - 0.07, TILE_TOP + 0.12], b: [wall, TILE_TOP + 0.12], part: LINING.TRIM },
    { a: [wall, TILE_TOP + 0.12], b: [wall, spring], part: LINING.WALL, ao: [1, 0.85] },
    { a: [wall, spring], b: [wall - HAUNCH, ceiling], part: LINING.SOFFIT, ao: 0.85 },
  ];
}

const ceilingOf = ({ left, right, ceiling }) => ({ a: [right - HAUNCH, ceiling], b: [left + HAUNCH, ceiling], part: LINING.SOFFIT, ao: 0.9 });

function buildLining(tunnel, length, niches) {
  const { left, right, ceiling } = BORE;
  const ledge = 1.12;
  const leftHalf = [
    ...mirrored(wallProfile(right, ledge, ceiling), BORE),
    { a: [left, ledge], b: [-WALKWAY.edge, ledge], part: LINING.WALKWAY, ao: [0.7, 1] },
    { a: [-WALKWAY.edge, ledge], b: [-WALKWAY.edge, 0.4], part: LINING.WALKWAY, ao: [0.8, 0.3] },
  ];
  const section = (niche) => [
    { a: [WALKWAY.edge, 0.4], b: [WALKWAY.edge, WALKWAY.top], part: LINING.WALKWAY, ao: [0.3, 0.8] },
    { a: [WALKWAY.edge, WALKWAY.top], b: [right, WALKWAY.top], part: LINING.WALKWAY, ao: [1, 0.7] },
    ...wallProfile(right, WALKWAY.top, ceiling, niche), ceilingOf(BORE), ...leftHalf,
  ];
  const ends = niches.flatMap((along) => [along - NICHE.length / 2, along + NICHE.length / 2]);
  const stations = [...new Set([...every(2 * BAY, 0, length), length, ...ends])].sort((a, b) => a - b);
  const [clear, open] = [section(false), section(true)];
  for (let i = 1; i < stations.length; i++) {
    const between = [stations[i - 1], stations[i]];
    const inNiche = niches.some((along) => Math.abs((between[0] + between[1]) / 2 - along) < NICHE.length / 2);
    tunnel.sweep(inNiche ? open : clear, between);
  }
}

/** Concrete beams across the ceiling, between the lamps. */
function buildBeams(tunnel, length, { left, right, ceiling }) {
  for (const along of every(BAY, BAY, length, 2)) {
    tunnel.box([along - BEAM.width / 2, along + BEAM.width / 2], [left, right], [ceiling - BEAM.depth, ceiling], LINING.SOFFIT);
  }
}

/** Two rows of lamps under the cable trays that feed them. Seen only from outside, a bore's lamps are `plain`. */
function buildLamps(tunnel, length, bore, plain = false) {
  const glass = lampHeight(bore);
  const { halfLength, halfWidth } = LAMP_GLASS;
  for (const side of [-1, 1]) {
    const row = bore.centre + side * LAMP_LATERAL;
    const across = (reach) => [row - reach, row + reach];
    for (const along of every(4 * BAY, 0, length, 0)) tunnel.box([along, Math.min(along + 4 * BAY, length)], across(0.16), [glass + 0.21, glass + 0.29], LINING.TRAY);
    for (const along of every(BAY, BAY / 2, length, 0)) {
      const lengthways = (reach) => [along - reach, along + reach];
      tunnel.box(lengthways(halfLength + 0.08), across(halfWidth + 0.05), [glass + 0.05, glass + 0.19], LINING.HOUSING);
      tunnel.box(lengthways(halfLength), across(halfWidth), [glass, glass + 0.05], LINING.GLASS);
      if (plain) continue;
      // Rims either side of the glass, and the rod that holds the tray half way between two beams.
      for (const rim of [row - halfWidth - 0.03, row + halfWidth + 0.03]) tunnel.box(lengthways(halfLength + 0.08), [rim - 0.02, rim + 0.02], [glass - 0.015, glass + 0.05], LINING.HOUSING);
      tunnel.box(lengthways(0.02), [row + 0.1, row + 0.14], [glass + 0.29, bore.ceiling], LINING.DARK_STEEL);
    }
  }
}

/** Cables, conduits and the fire main along the painted wall over the tiles, on brackets. */
function buildServices(tunnel, length) {
  const { left, right } = BORE;
  for (const along of every(4 * BAY, 0, length, 0)) {
    const run = [along, Math.min(along + 4 * BAY, length)];
    tunnel.pipe(run, right - 0.24, 5.2, 0.11, LINING.FIRE_RED, 10);
    for (const height of [4.72, 4.84]) tunnel.pipe(run, right - 0.06, height, 0.035, LINING.TRAY, 6);
    tunnel.box(run, [left + 0.05, left + 0.2], [4.78, 5.16], LINING.CABLES);
    tunnel.pipe(run, left + 0.07, 5.5, 0.045, LINING.TRAY, 6);
  }
  for (const along of every(BAY / 2, BAY / 4, length, 1)) {
    const thick = [along - 0.03, along + 0.03];
    tunnel.box(thick, [right - 0.4, right], [5.03, 5.08], LINING.DARK_STEEL);
    tunnel.box(thick, [right - 0.05, right], [4.62, 5.4], LINING.DARK_STEEL);
    tunnel.box(thick, [left, left + 0.22], [4.7, 4.78], LINING.DARK_STEEL);
  }
}

/** Handrail along the edge of the walkway. */
function buildRailing(tunnel, length) {
  const lateral = WALKWAY.edge + 0.1;
  for (const along of every(4 * BAY, 0, length, 0)) {
    for (const height of [1.5, 2]) tunnel.pipe([along, Math.min(along + 4 * BAY, length)], lateral, height, 0.03, LINING.TRAY, 6);
  }
  for (const along of every(BAY / 3, BAY / 6, length, 0)) {
    tunnel.box([along - 0.025, along + 0.025], [lateral - 0.025, lateral + 0.025], [WALKWAY.top, 2], LINING.TRAY);
  }
}

/** Recess with the door to the emergency stairs, a telephone and an extinguisher. */
function buildNiche(tunnel, along) {
  const wall = BORE.right;
  const back = wall + NICHE.depth;
  const [from, to] = [along - NICHE.length / 2, along + NICHE.length / 2];
  const { top } = NICHE;
  const foot = WALKWAY.top;
  tunnel.face([[from, back, foot], [to, back, foot], [to, back, top], [from, back, top]], [0, -1, 0], LINING.NICHE, null, [0.6, 0.6, 0.8, 0.8]);
  tunnel.face([[from, wall, top], [to, wall, top], [to, back, top], [from, back, top]], [0, 0, -1], LINING.NICHE, null, 0.7);
  tunnel.face([[from, wall, foot], [to, wall, foot], [to, back, foot], [from, back, foot]], [0, 0, 1], LINING.WALKWAY, null, 0.7);
  tunnel.face([[from, wall, foot], [from, back, foot], [from, back, top], [from, wall, top]], [1, 0, 0], LINING.NICHE, null, 0.75);
  tunnel.face([[to, wall, foot], [to, back, foot], [to, back, top], [to, wall, top]], [-1, 0, 0], LINING.NICHE, null, 0.75);
  tunnel.box([along - 0.55, along + 0.55], [back - 0.05, back], [foot, foot + 2.08], LINING.DOOR);
  tunnel.box([along + 0.3, along + 0.45], [back - 0.13, back - 0.05], [foot + 0.98, foot + 1.02], LINING.HOUSING);
  tunnel.sign([along, back - 0.06, foot + 1.55], FACING.LEFT, 0.7, PLATE_PATCHES.exit, LINING.PLATE);
  tunnel.box([along - 0.5, along + 0.5], [back - 0.3, back - 0.12], [top - 0.07, top - 0.01], LINING.GUIDE);
  tunnel.box([from + 0.2, from + 0.62], [back - 0.25, back], [foot + 0.9, foot + 1.55], LINING.ORANGE);
  tunnel.sign([from + 0.41, back - 0.255, foot + 1.24], FACING.LEFT, 0.36, TELEPHONE, LINING.PLATE);
  tunnel.box([to - 0.55, to - 0.2], [back - 0.22, back], [foot + 0.7, foot + 1.4], LINING.FIRE_RED);
  // Sign on an arm over the walkway, to be read from the lanes ahead.
  const [near, far] = [wall - 0.98, wall - 0.08];
  tunnel.box([along - 0.07, along + 0.07], [near, far], [3.42, 4.32], LINING.HOUSING);
  tunnel.box([along - 0.03, along + 0.03], [far, wall], [4.1, 4.16], LINING.DARK_STEEL);
  for (const facing of [FACING.BACK, FACING.AHEAD]) tunnel.sign([along + facing[0] * 0.075, (near + far) / 2, 3.87], facing, 0.84, EXIT_FLAG, LINING.SIGN);
}

/** Hydrant boxes, exit distances and small guide lights along the walls. */
function buildWallFittings(tunnel, length, niches) {
  const { left, right } = BORE;
  for (const along of every(6 * BAY, 3 * BAY, length)) {
    tunnel.box([along - 0.5, along + 0.5], [left, left + 0.24], [1.5, 2.5], LINING.FIRE_RED);
    tunnel.sign([along, left + 0.245, 2.34], FACING.RIGHT, 0.8, PLATE_PATCHES.hose, LINING.PLATE);
  }
  for (const [i, along] of every(3 * BAY, 1.5 * BAY, length).entries()) {
    const next = niches.find((niche) => niche > along) ?? length;
    const last = niches.findLast((niche) => niche <= along) ?? 0;
    if (Math.min(along - last, next - along) < 9) continue;
    const onRight = i % 2 === 0;
    const wall = onRight ? right : left;
    const inward = onRight ? -1 : 1;
    const lateral = [wall, wall + inward * 0.09].sort((a, b) => a - b);
    tunnel.box([along - 0.66, along + 0.66], lateral, [2.36, 2.89], LINING.HOUSING);
    // The nearer exit lies behind, which is on the driver's right hand when facing the right-hand wall.
    const patch = onRight ? exitSignFor(next - along, along - last) : exitSignFor(along - last, next - along);
    tunnel.sign([along, wall + inward * 0.095, 2.625], onRight ? FACING.LEFT : FACING.RIGHT, 1.26, patch, LINING.SIGN);
  }
  for (const along of every(BAY, BAY / 2, length, 2)) {
    if (niches.every((niche) => Math.abs(niche - along) > NICHE.length / 2 + 0.2)) tunnel.box([along - 0.07, along + 0.07], [right - 0.03, right], [1.22, 1.27], LINING.GUIDE);
    tunnel.box([along - 0.07, along + 0.07], [left, left + 0.03], [1.3, 1.35], LINING.GUIDE);
  }
}

/** Jet fan with a flared mouth at each end, hung from the ceiling. */
function buildFan(tunnel, along, lateral) {
  const { length, radius, height } = FAN;
  const half = length / 2;
  const outline = [[0.9, -1], [1.2, -0.97], [1.2, -0.92], [1.04, -0.76], [1.04, 0.76], [1.2, 0.92], [1.2, 0.97], [0.9, 1]];
  const body = new THREE.LatheGeometry(outline.map(([r, y]) => new THREE.Vector2(r * radius, y * half)), 16);
  tunnel.solid(body, along, lateral, height, LINING.HOUSING);
  for (const end of [-1, 1]) {
    const mouth = new THREE.CircleGeometry(0.92 * radius, 16).rotateX(end > 0 ? -Math.PI / 2 : Math.PI / 2);
    tunnel.solid(mouth, along + end * (half - 0.03), lateral, height, LINING.GRILLE);
    // Silencer straps and the hangers that hold them.
    const strap = along + end * half * 0.55;
    tunnel.box([strap - 0.05, strap + 0.05], [lateral - 0.55, lateral + 0.55], [height + 0.42, height + 0.56], LINING.DARK_STEEL);
    for (const side of [-0.42, 0.42]) tunnel.box([strap - 0.03, strap + 0.03], [lateral + side - 0.03, lateral + side + 0.03], [height + 0.5, BORE.ceiling], LINING.DARK_STEEL);
  }
}

/** Signals that open or close a lane, and cameras that watch it. */
function buildOverheadFittings(tunnel, length) {
  const { ceiling } = BORE;
  for (const along of every(12 * BAY, 8 * BAY, length, 20)) for (const side of [-1, 1]) buildFan(tunnel, along, side * FAN.lateral);
  for (const along of every(14 * BAY, 2.5 * BAY, length, 20)) {
    for (const lateral of LANES) {
      tunnel.box([along - 0.09, along + 0.09], [lateral - 0.36, lateral + 0.36], [5.36, 6.08], LINING.DARK_STEEL);
      tunnel.box([along - 0.03, along + 0.03], [lateral - 0.03, lateral + 0.03], [6.08, ceiling], LINING.DARK_STEEL);
      tunnel.sign([along - 0.095, lateral, 5.72], FACING.BACK, 0.62, LANE_OPEN, LINING.SIGN);
    }
  }
  for (const [i, along] of every(11 * BAY, 4 * BAY, length, 20).entries()) {
    const lateral = i % 2 ? 9.2 : -9.2;
    tunnel.box([along - 0.6, along - 0.12], [lateral - 0.09, lateral + 0.09], [6.02, 6.2], LINING.HOUSING);
    tunnel.box([along - 0.62, along - 0.6], [lateral - 0.06, lateral + 0.06], [6.04, 6.17], LINING.DARK_STEEL);
    tunnel.box([along - 0.36, along - 0.3], [lateral - 0.03, lateral + 0.03], [6.2, ceiling], LINING.DARK_STEEL);
  }
}

/** Everything inside a tunnel of the given length, both carriageways. */
export function buildBore(tunnel, length) {
  const niches = every(NICHE.spacing, NICHE.first, length, 20);
  buildLining(tunnel, length, niches);
  buildBeams(tunnel, length, BORE);
  buildLamps(tunnel, length, BORE);
  buildServices(tunnel, length);
  buildRailing(tunnel, length);
  for (const along of niches) buildNiche(tunnel, along);
  buildWallFittings(tunnel, length, niches);
  buildOverheadFittings(tunnel, length);

  // The oncoming bore is only glanced into from outside.
  const { right, ceiling } = ONCOMING_BORE;
  const wall = wallProfile(right, -1.5, ceiling);
  tunnel.sweep([...wall, ceilingOf(ONCOMING_BORE), ...mirrored(wall, ONCOMING_BORE)], [...every(4 * BAY, 0, length), length]);
  buildBeams(tunnel, length, ONCOMING_BORE);
  buildLamps(tunnel, length, ONCOMING_BORE, true);
}

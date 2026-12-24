import * as THREE from 'three';
import { oncomingHeightAt } from '../game/traffic.js';
import { LAMP_ROW, MEDIAN_POSTS, ONCOMING_LAMPS, STREET_LAMPS, lampHangs, lampList, streetLamp, streetLampKind } from '../render/nightLights.js';
import { SIDE_LAMP_LATERAL, SIDE_POSTS, hasSideLamp, lampShiftAt } from './exitLamps.js';
import { EXIT_LENGTH, HOUSTON_EXITS, RAMP, ROAD_EDGE, exitWidthAt, rampAt } from './houstonExits.js';
import { WALL_HEIGHT } from './freewayGround.js';
import { tunnelNear } from './freewayTunnels.js';
import { lampPostName } from './lampPosts.js';
import { BARRIER_LENGTH } from './roadsideParts.js';
import { ONCOMING, frontageAt } from './sideRoads.js';

/** Metres from the edge of the road to the centre of its barriers, whose foot then meets it. */
const BARRIER_FOOT = 0.3;
const BARRIER = ROAD_EDGE + BARRIER_FOOT;
/** Barriers of a ramp stop this short of where its run ends, to stay on their own side of it. */
const INSIDE = 0.01;

/** Stretches of sound wall, where houses would back onto the freeway: [side, from, to]. */
const SOUND_WALLS = [
  [-1, 700, 1500], [1, 3000, 3700], [-1, 6200, 7100], [1, 6700, 7500], [-1, 8800, 9700], [1, 15150, 15900],
  [-1, 15000, 16100], [1, 18600, 19500], [-1, 18900, 19700], [-1, 22100, 23100], [1, 24700, 25700],
  [-1, 24500, 25300], [1, 27300, 28200], [-1, 27700, 28700],
];

const CONCRETE = 0xa29f97;
const STEEL = 0x9a9ea1;
const POST = 0x8e9396;
/** Galvanised steel of the lamp posts, from new and bright to old and dull. */
const LAMP_STEEL = [0x9ba0a3, 0x8e9396, 0x868b8c, 0x7e8180];

const near = (stations, s, margin) => stations.some((station) => Math.abs(station - s) < margin);

export function soundWallAt(side, s) {
  return SOUND_WALLS.some(([wallSide, from, to]) => side === wallSide && s > from - 10 && s < to + 10);
}

/** Whether the right-hand side has an open steel guardrail here rather than a concrete barrier. */
export function guardrailAt(track, crossings, s) {
  const block = Math.floor(s / 480);
  const chosen = Math.abs(Math.sin(block * 12.9898) * 43758.5453) % 1 < 0.5;
  return chosen && exitWidthAt(s) === 0 && exitWidthAt(s + 60) === 0 && exitWidthAt(s - 60) === 0
    && track.lanePose(s, BARRIER).y < WALL_HEIGHT && !tunnelNear(s, 40) && !near(crossings, s, 48);
}

/** The straight piece that joins poseAt() half a `span` before s to half a span after it. */
function stretchBetween(poseAt, s, span) {
  const a = poseAt(s - span / 2);
  const b = poseAt(s + span / 2);
  const flat = Math.hypot(b.x - a.x, b.z - a.z);
  const rise = b.y - a.y;
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: (a.z + b.z) / 2,
    heading: Math.atan2(b.x - a.x, b.z - a.z),
    pitch: -Math.atan2(rise, flat),
    length: Math.hypot(flat, rise),
  };
}

/**
 * Barriers along the right-hand edge of the freeway and both edges of the ramps, as runs
 * { from, to, side, edge(s), onRamp }: `edge` is the edge of the pavement, `side` 1 where that lies to its left.
 */
export function planRightBarriers(track) {
  const runs = [];
  const besideFreeway = { side: 1, edge: () => ROAD_EDGE, onRamp: false };
  const rightOfRamp = { side: 1, edge: (s) => rampAt(s).right, onRamp: true };
  const leftOfRamp = { side: -1, edge: (s) => rampAt(s).left, onRamp: true };
  let open = 0;
  for (const { start } of HOUSTON_EXITS) {
    const end = start + EXIT_LENGTH;
    // Clear of where two pavements are one, for the pieces overlap a little.
    const NOSE = RAMP.NOSE + 0.1;
    const SPLIT = RAMP.SPLIT - 0.1;
    runs.push(
      { from: open, to: start, ...besideFreeway },
      { from: start, to: start + SPLIT, ...rightOfRamp },
      { from: start + NOSE, to: start + SPLIT, ...leftOfRamp },
      { from: start + NOSE, to: end - NOSE, ...besideFreeway },
      { from: end - SPLIT, to: end - NOSE, ...leftOfRamp },
      { from: end - SPLIT, to: end, ...rightOfRamp },
    );
    open = end;
  }
  runs.push({ from: open, to: track.length, ...besideFreeway });
  return runs;
}

/**
 * Barriers, walls and street lamps along the whole loop. Returns the lamps over our lanes, those over
 * the oncoming ones and those of the frontage road, each as a lampList().
 */
export function buildFreewaySides(track, kit, crossings) {
  const lamps = lampList();
  const oncomingLamps = lampList();
  const sideLamps = lampList();

  /** One length of barrier with its reflector, and the wall below it where the road stands on one. */
  function raiseBarrier(i, s, step, side, poseAt, { part, color, lateral, walled }) {
    const steel = part === 'guardrail';
    const pose = stretchBetween(poseAt(0), s, step);
    // Turned so that the traffic is on the part's -x side.
    const options = { station: s, lateral, yaw: side > 0 ? Math.PI : 0, pitch: side > 0 ? -pose.pitch : pose.pitch, scale: [1, 1, pose.length / BARRIER_LENGTH] };
    kit.place(part, pose, { ...options, color });
    if (i % 3 === 0) {
      const face = poseAt(steel ? 0.08 : 0.15)(s);
      kit.place('reflector', { ...face, y: face.y + (steel ? 0.62 : 0.72) }, { station: s, lateral, color: side < 0 ? 0xffa22d : 0xf4f1e4 });
    }
    if (walled && pose.y > WALL_HEIGHT) {
      const wall = stretchBetween(poseAt(-0.44), s, step);
      kit.place('panelWall', { ...wall, y: -0.3 }, { station: s, lateral: lateral + side * 0.44, scale: [1, wall.y + 0.2, wall.length + 0.03], color: 0xa8a090 });
    }
  }

  const count = Math.round(track.length / BARRIER_LENGTH);
  const step = track.length / count;
  for (let i = 0; i < count; i++) {
    const s = i * step;
    const edge = (inset) => (station) => track.lanePose(station, inset - BARRIER);
    raiseBarrier(i, s, step, -1, edge, { part: 'medianBarrier', color: CONCRETE, lateral: -BARRIER, walled: true });
    const outer = stretchBetween((station) => track.lanePose(station, ONCOMING[0] - 0.35), s, step);
    kit.place('barrier', { ...outer, y: oncomingHeightAt(track, s) }, { station: s, lateral: ONCOMING[0], scale: [1, 1, outer.length / BARRIER_LENGTH], color: CONCRETE });
  }
  for (const { from, to, side, edge, onRamp } of planRightBarriers(track)) {
    const pieces = Math.max(1, Math.round((to - from) / BARRIER_LENGTH));
    const length = (to - from) / pieces;
    const poseAt = (inset) => (station) => {
      const s = Math.min(to - INSIDE, Math.max(from + INSIDE, station));
      const lateral = edge(s) + side * (BARRIER_FOOT - inset);
      const pose = track.lanePose(s, lateral);
      return onRamp ? { ...pose, y: track.groundHeightAt(s, edge(s)) } : pose;
    };
    for (let i = 0; i < pieces; i++) {
      const s = from + (i + 0.5) * length;
      const steel = !onRamp && guardrailAt(track, crossings, s);
      raiseBarrier(i, s, length, side, poseAt, {
        part: steel ? 'guardrail' : 'barrier', color: steel ? STEEL : CONCRETE, lateral: edge(s) + side * BARRIER_FOOT - lampShiftAt(s), walled: !onRamp,
      });
    }
  }

  for (let s = 0; s < track.length - STREET_LAMPS.spacing / 2; s += STREET_LAMPS.spacing) {
    if (tunnelNear(s, 4)) continue;
    for (const side of [-1, 1]) {
      const row = side < 0 ? LAMP_ROW.LEFT : LAMP_ROW.RIGHT;
      if (!lampHangs(s, row)) continue;
      const shoulder = side > 0 ? exitWidthAt(s) : 0;
      // A pole here would pass through the bridge; its own lamps light the road.
      if (near(crossings, s, 10)) continue;
      const kind = streetLampKind(s);
      const hang = (list, lateral, lampRow) => {
        const { x, y, z } = track.lanePose(s, lateral);
        list.positions.push(x, y + STREET_LAMPS.height, z);
        list.colors.push(...streetLamp(s, lampRow));
        list.bowls.push(Number(kind === 'sodium'));
      };
      hang(lamps, side * STREET_LAMPS.lateral + shoulder, row);
      if (side < 0) hang(oncomingLamps, ONCOMING_LAMPS, LAMP_ROW.ONCOMING);
      const lateral = -side * MEDIAN_POSTS;
      const foot = track.lanePose(s, lateral + shoulder);
      const post = lampPostName(kind, side < 0);
      const color = LAMP_STEEL[((s / STREET_LAMPS.spacing) * 7) % 5 % LAMP_STEEL.length];
      const options = { station: s, lateral, yaw: side > 0 ? Math.PI : 0 };
      for (const part of [post, `${post}Detail`]) kit.place(part, foot, { ...options, color });
      kit.place('lampFoot', foot, { ...options, color: CONCRETE });
    }
  }

  for (let s = 0; s < track.length; s += STREET_LAMPS.spacing) {
    if (!hasSideLamp(s) || near(crossings, s, 10)) continue;
    const kind = streetLampKind(s);
    const lateral = frontageAt(s)[1] + SIDE_POSTS;
    const foot = { ...track.lanePose(s, lateral), y: oncomingHeightAt(track, s) + 0.1 };
    const post = lampPostName(kind, false);
    for (const part of [post, `${post}Detail`]) kit.place(part, foot, { station: s, lateral: SIDE_LAMP_LATERAL, yaw: Math.PI, color: LAMP_STEEL[0] });
    const { x, z } = track.lanePose(s, lateral - STREET_LAMPS.arm);
    sideLamps.positions.push(x, foot.y + STREET_LAMPS.height, z);
    sideLamps.colors.push(...streetLamp(s, LAMP_ROW.RIGHT));
    sideLamps.bowls.push(Number(kind === 'sodium'));
  }

  for (const [side, from, to] of SOUND_WALLS) {
    for (let s = from; s < to; s += 10) {
      if (near(crossings, s, 26)) continue;
      const pose = stretchBetween((station) => track.lanePose(station, side < 0 ? -36 : frontageAt(station)[1] + 4.5), s, 10);
      const lateral = side * 36;
      kit.place('soundWall', { ...pose, y: -0.3 }, { station: s, lateral, scale: [1.2, 4.9, pose.length], color: 0xa3937b });
      kit.place('soundWall', { ...pose, y: 4.6 }, { station: s, lateral, scale: [2, 0.2, pose.length], color: 0xb3a68f });
    }
  }
  return { lamps, oncomingLamps, sideLamps };
}

/** Overhead sign bridge: two posts and a braced box truss. Returns nothing; signs hang from it. */
export function buildGantry(track, kit, s, right) {
  const left = -11.75;
  const corner = (lateral, y, depth) => {
    const p = track.lanePose(s + depth, lateral);
    return new THREE.Vector3(p.x, track.roadHeightAt(s) + y, p.z);
  };
  const LOW = 6.35;
  const HIGH = 7.95;
  const DEPTH = 0.5;
  for (const lateral of [left, right]) {
    kit.bar(corner(lateral, -0.6, 0), corner(lateral, HIGH + 0.35, 0), 0.23, { station: s, color: POST });
    for (const y of [LOW, HIGH]) kit.bar(corner(lateral, y, -DEPTH), corner(lateral, y, DEPTH), 0.09, { station: s, color: POST });
  }
  const bays = Math.round((right - left) / 1.7);
  const width = (right - left) / bays;
  for (const depth of [-DEPTH, DEPTH]) {
    for (const y of [LOW, HIGH]) kit.bar(corner(left, y, depth), corner(right, y, depth), 0.075, { station: s, color: POST });
    for (let j = 0; j < bays; j++) {
      const x = left + j * width;
      kit.bar(corner(x, j % 2 ? LOW : HIGH, depth), corner(x + width, j % 2 ? HIGH : LOW, depth), 0.036, { station: s, color: POST });
    }
  }
  for (let j = 0; j <= bays; j += 2) {
    const x = left + j * width;
    for (const y of [LOW, HIGH]) kit.bar(corner(x, y, -DEPTH), corner(x, y, DEPTH), 0.036, { station: s, color: POST });
  }
}

import * as THREE from 'three';
import { exitWidthAt } from './houstonExits.js';

/** Metres above the road: bottom of the girders, and the top of the slab they carry. */
export const CLEARANCE = 5.4;
const SLAB = CLEARANCE + 1.22;
const DECK_TOP = SLAB + 0.24;
/** Beyond these lateral distances the street stands on earth between retaining walls. */
const LEFT_END = 33;
const RIGHT_END = 42;
const APPROACH = 75;
/** Arch bridges: distance of the ties from the middle of the street, and depth of the beams between them. */
const TIE = 7.3;
const BEAM_DEPTH = 0.55;
const CONCRETE = 0x99948a;
const GIRDER = 0x8c8880;
const WALL = 0xa29b8c;
const STEEL = 0x7b8084;
const LAMP = 0xffce98;
const ARCH = 0xb9c0c4;

/** The steel arch bridges of the Montrose district, by station, with the streets they carry. */
export const ARCH_STREETS = new Map([[18690, 'Montrose Blvd'], [19420, 'Mandell St'], [20150, 'Dunlavy St'], [20880, 'Hazard St']]);
const ARCH_RISE = 12.5;
const ARCH_SEGMENTS = 22;

/**
 * City streets crossing over the freeway: prestressed girders on round-column bents that keep clear
 * of every lane and ramp, or steel arches that need no bents at all, with walled approaches at both
 * ends. Returns where its street name hangs and the positions of the lamps under it, flattened.
 */
export function buildOverpass(track, kit, station) {
  const road = track.lanePose(station, 0);
  const heading = road.heading + Math.PI / 2 + 0.16 * Math.sin(station);
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  // x runs along the freeway, against the traffic; z along the street, toward the oncoming side.
  const at = (x, y, z) => ({ x: road.x + x * cos + z * sin, y: road.y + y, z: road.z - x * sin + z * cos, heading });
  const point = (x, y, z) => {
    const p = at(x, y, z);
    return new THREE.Vector3(p.x, p.y, p.z);
  };
  const ground = -road.y - 0.3;

  const arched = ARCH_STREETS.has(station);
  const ramp = Math.max(...[-12, 0, 12].map((d) => exitWidthAt(station + d)));
  const bents = arched ? [LEFT_END, -RIGHT_END] : [LEFT_END, 13.4, -(12.7 + ramp), -RIGHT_END];
  for (const [i, z] of bents.entries()) {
    kit.place('cap', at(0, CLEARANCE - 1.15, z), { scale: [13.4, 1.15, 1.3], color: CONCRETE });
    for (const x of [-4.7, 0, 4.7]) kit.place('column', at(x, ground, z), { scale: [1, CLEARANCE - 1.1 - ground, 1], color: CONCRETE });
    kit.bar(point(5.4, ground, z), point(5.4, CLEARANCE - 0.9, z), 0.055, { color: STEEL });
    if (!i || arched) continue;
    const span = bents[i - 1] - z;
    for (let k = 0; k < 6; k++) kit.place('girder', at(-6 + 2.4 * k, CLEARANCE, z + span / 2), { scale: [1, 1, span - 0.06], color: GIRDER });
  }
  kit.place('deck', at(0, SLAB, (LEFT_END - RIGHT_END) / 2), { scale: [1, 1, LEFT_END + RIGHT_END + 1.4], color: CONCRETE });

  if (arched) buildArches(kit, at, point);

  // Approaches: the fill, its slab, and the wall facing the freeway behind the last bent.
  const fall = Math.atan((DECK_TOP - ground) / APPROACH);
  for (const [end, turn] of [[LEFT_END, 1], [-RIGHT_END, -1]]) {
    const middle = end + turn * (APPROACH / 2 + 0.6);
    const yaw = turn > 0 ? 0 : Math.PI;
    kit.place('wedge', at(0, ground, middle), { yaw, scale: [13.4, SLAB - ground, APPROACH], color: WALL });
    const slab = at(0, (SLAB + ground) / 2, middle);
    kit.place('deck', slab, { yaw, pitch: fall, scale: [1, 1, APPROACH / Math.cos(fall)], color: CONCRETE });
  }

  // Pedestrian railing over the traffic.
  for (const x of [-6.9, 6.9]) {
    for (const y of [0.42, 1.12]) kit.bar(point(x, SLAB + 1.06 + y, LEFT_END), point(x, SLAB + 1.06 + y, -RIGHT_END), 0.032, { color: STEEL });
    for (let z = LEFT_END; z >= -RIGHT_END; z -= 3) kit.bar(point(x, SLAB + 1, z), point(x, SLAB + 2.2, z), 0.03, { color: STEEL });
  }
  // Lights under the girders or beams, for the road in the bridge's shadow.
  const lights = [];
  const soffit = arched ? SLAB - BEAM_DEPTH : CLEARANCE;
  for (const z of [-7.4, 0, 7.4]) {
    const fitting = at(0, soffit - 0.12, z);
    kit.place('plate', fitting, { scale: [0.5, 0.16, 0.95], color: STEEL });
    kit.place('lens', { ...fitting, y: fitting.y - 0.09 }, { scale: [0.36, 0.05, 0.8], color: LAMP });
    lights.push(fitting.x, fitting.y - 0.12, fitting.z);
  }
  return { nameSign: { ...at(arched ? TIE + 0.3 : 7.08, SLAB + 0.5, -3.7), street: ARCH_STREETS.get(station) }, lights };
}

/** Two arches that lean toward each other and carry the deck between them on hangers. */
function buildArches(kit, at, point) {
  const middle = (LEFT_END - RIGHT_END) / 2;
  const half = (LEFT_END + RIGHT_END) / 2;
  // Beams across the freeway's axis hold the slab up; the ties along its edges take the arches' thrust.
  for (let z = middle - half + 2.5; z < middle + half; z += 5) kit.place('plate', at(0, SLAB - BEAM_DEPTH / 2, z), { scale: [2 * TIE, BEAM_DEPTH, 0.4], color: ARCH });
  for (const side of [-1, 1]) {
    kit.place('rib', at(side * TIE, SLAB + 0.1, middle), { scale: [0.5, 1.1, 2 * half], color: ARCH });
    const arch = (u) => point(side * (TIE - 1.3 * (1 - u * u)), SLAB + ARCH_RISE * (1 - u * u), middle + u * half);
    for (let k = 0; k < ARCH_SEGMENTS; k++) {
      const u = (k / ARCH_SEGMENTS) * 2 - 1;
      // A little longer than the gap, to close the joints on the outside of the bend.
      kit.bar(arch(u), arch(u + 2.06 / ARCH_SEGMENTS), 0.85, { part: 'rib', color: ARCH });
      if (k) kit.bar(point(side * TIE, SLAB + 0.6, middle + u * half), arch(u), 0.045, { color: STEEL });
    }
  }
}

/** Curved ramps of the interchanges, two levels sweeping over the freeway on single piers. Returns points [x, z] along the decks. */
export function buildFlyovers(track, kit, station) {
  const p = track.lanePose(station, 0);
  const deck = [];
  for (const tier of [0, 1]) {
    const yaw = p.heading + (tier ? -0.91 : 1.29);
    for (let i = -23; i <= 23; i++) {
      const t = i * 10;
      const angle = yaw + t / 420;
      const pose = {
        x: p.x + 420 * (Math.cos(yaw) - Math.cos(angle)),
        y: p.y + 9.6 + tier * 6 + t * 0.014,
        z: p.z + 420 * (Math.sin(angle) - Math.sin(yaw)),
        heading: angle,
      };
      deck.push([pose.x, pose.z]);
      kit.place('flyover', pose, { pitch: -0.014, scale: [1, 1, 10.36], color: CONCRETE });
      if (i % 4 || track.project(pose.x, pose.z).distance <= 35) continue;
      const top = pose.y - 1.9;
      kit.place('cap', { ...pose, y: top - 1.5 }, { scale: [6.4, 1.5, 2.2], color: CONCRETE });
      kit.place('column', { ...pose, y: -0.4 }, { scale: [2, top - 1, 2], color: CONCRETE });
    }
  }
  return deck;
}

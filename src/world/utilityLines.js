import * as THREE from 'three';
import { soundWallAt } from './freewayStructures.js';
import { HOUSTON_EXITS, JUNCTION } from './houstonExits.js';
import { tunnelNear } from './freewayTunnels.js';
import { frontageAt } from './sideRoads.js';

/** Power and telephone lines on wooden poles along the frontage road. */
const SPAN = 43;
/** Metres from the kerb of the frontage road to the poles, and the ground to keep free of trees. */
const SETBACK = 2.1;
const CLEARED = 8;
/** Attachment points on a pole: metres across the line, height, wire radius, and sag in mid-span. */
const WIRES = [[-1.1, 10.95, 0.011, 0.75], [0.35, 10.95, 0.011, 0.75], [1.1, 10.95, 0.011, 0.75], [0.1, 9.1, 0.012, 0.85], [0.14, 7.4, 0.028, 0.95]];
/** Straight pieces per wire and span; enough for the sag to look curved. */
const PIECES = 5;
const WOOD = 0x6f6152;
const WIRE = 0x1d1e1f;
/** Downtown and midtown have their lines under the street. */
const BURIED = [11700, 16900];

const lateralAt = (s) => frontageAt(s)[1] + SETBACK;

/**
 * Lines as lists of pole stations. They stop at tunnels, sound walls and cross streets, and keep
 * away from the interchanges, whose ramps sweep over the ground they would stand on.
 */
export function planUtilityLines(track, crossings, interchanges) {
  const near = (stations, s, margin) => stations.some((station) => Math.abs(station - s) < margin);
  const sideStreets = HOUSTON_EXITS.map(({ start }) => start + JUNCTION);
  const lines = [];
  let line = [];
  for (let s = 20; s < track.length; s += SPAN) {
    const buried = s > BURIED[0] && s < BURIED[1];
    if (!buried && !tunnelNear(s, 40) && !soundWallAt(1, s) && !near(crossings, s, 26) && !near(sideStreets, s, 8) && !near(interchanges, s, 330)) {
      line.push(s);
      continue;
    }
    if (line.length > 3) lines.push(line);
    line = [];
  }
  if (line.length > 3) lines.push(line);
  return lines;
}

/** Puts up the lines. Returns the stations of the poles and a test for ground that must stay clear of trees: isBelow(x, z). */
export function buildUtilityLines(track, kit, crossings, interchanges) {
  const lines = planUtilityLines(track, crossings, interchanges);
  for (const line of lines) {
    const poles = line.map((s) => {
      const { x, z, heading } = track.lanePose(s, lateralAt(s));
      return { s, x, y: 0, z, heading };
    });
    // A wire's end on a pole; across counts to the right.
    const attach = ({ x, z, heading }, across, y) => new THREE.Vector3(x - Math.cos(heading) * across, y, z + Math.sin(heading) * across);
    poles.forEach((pole, i) => {
      const placed = { station: pole.s, lateral: lateralAt(pole.s), color: WOOD };
      kit.place('utilityPole', pole, placed);
      if (i % 4 === 2) kit.place('transformer', pole, { ...placed, color: 0x8f9596 });
      const next = poles[i + 1];
      if (!next) return;
      for (const [across, height, radius, sag] of WIRES) {
        const from = attach(pole, across, height);
        const to = attach(next, across, height);
        const along = (t) => from.clone().lerp(to, t).setY(height - 4 * sag * t * (1 - t));
        for (let k = 0; k < PIECES; k++) kit.bar(along(k / PIECES), along((k + 1) / PIECES), radius, { part: 'wire', station: pole.s, color: WIRE });
      }
    });
  }
  const isBelow = (x, z) => {
    const { s, lateral } = track.project(x, z);
    const fromKerb = lateral - frontageAt(s)[1];
    return fromKerb > 0 && fromKerb < CLEARED && lines.some((line) => s > line[0] - 6 && s < line.at(-1) + 6);
  };
  return { poles: lines.flat(), isBelow };
}

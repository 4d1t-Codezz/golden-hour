import * as THREE from 'three';
import { EDGE_LINE, EXIT_LENGTH, HOUSTON_EXITS, JUNCTION, RAMP, ROAD_EDGE, frontageAt, rampAt } from './houstonExits.js';
import { parkCar } from './parkedCars.js';
import { sceneryRandom } from './random.js';
import { STREET_HALF, sideStreetHeightAt } from './sideRoads.js';

const YELLOW = 0xd9a514;
const STEEL = 0x8e9396;
/** Sand barrels before the point where two barriers part: how many stand side by side, from the point outward. */
const CUSHION = [2, 2, 2, 1, 1];
const BARREL_SPACING = 1.12;
const BARREL_WIDTH = 0.92;

/** The mast that carries the traffic lights: metres past the middle of the side street, and heights. */
export const MAST = Object.freeze({ past: STREET_HALF + 3.2, arm: 6.35, top: 6.9, foot: 0.9 });
/** Cars waiting at the lights in the side street: how many, metres between them, and from the kerb to the first bumper. */
const QUEUE = Object.freeze({ cars: 3, spacing: 6.6, kerb: 1.9, halfLength: 2.45 });

/** Crash cushion before the tip of a gore, standing in its paint. Returns the solid box round it. */
function layCushion(track, kit, tip, lateralAt) {
  CUSHION.forEach((abreast, row) => {
    const s = tip - 0.7 - row * BARREL_SPACING;
    for (let i = 0; i < abreast; i++) {
      const lateral = lateralAt(s) + (i - (abreast - 1) / 2) * BARREL_WIDTH;
      kit.place('sandBarrel', { ...track.lanePose(s, lateral), y: track.groundHeightAt(s, lateral) }, { station: s, lateral, color: YELLOW });
    }
  });
  const halfZ = (CUSHION.length * BARREL_SPACING) / 2;
  const { x, z, heading } = track.lanePose(tip - halfZ, lateralAt(tip - halfZ));
  return { x, z, halfX: BARREL_WIDTH, halfZ, rotY: heading, kind: 'guardrail' };
}

/** Mast with an arm over the frontage road, for the lights that highwaySigns.js hangs on it. */
function raiseMast(track, kit, s) {
  const [near, far] = frontageAt(s);
  const ground = track.groundHeightAt(s, far);
  const point = (lateral, y) => {
    const { x, z } = track.lanePose(s, lateral);
    return new THREE.Vector3(x, ground + y, z);
  };
  const post = far + MAST.foot;
  kit.bar(point(post, -0.2), point(post, MAST.top), 0.13, { station: s, color: STEEL });
  kit.bar(point(post, MAST.arm), point(near - 2.6, MAST.arm + 0.25), 0.075, { station: s, color: STEEL });
}

/** Cars that wait in the side street, nose to the frontage road. */
function queueCars(track, lights) {
  const random = sceneryRandom(lights);
  const cars = [];
  const far = frontageAt(lights)[1];
  for (let i = 0; i < QUEUE.cars; i++) {
    const lateral = far + QUEUE.kerb + QUEUE.halfLength + i * QUEUE.spacing;
    // Coming toward the freeway they keep to their right, the far side of the street.
    const { x, z, heading } = track.lanePose(lights + STREET_HALF / 2, lateral);
    cars.push(parkCar({ x, y: sideStreetHeightAt(track, lights, lateral - far), z, heading: heading + Math.PI / 2, lamp: [x, z] }, [random.next(), random.next()]));
  }
  return cars;
}

/** What stands at the exits besides barriers, lamps and signs. Returns { colliders, cars }. */
export function buildExitFurniture(track, kit) {
  const colliders = [];
  const cars = [];
  for (const { start } of HOUSTON_EXITS) {
    const gore = (s) => {
      const { attached, left, leftLine } = rampAt(s);
      return attached ? (EDGE_LINE + leftLine) / 2 : (ROAD_EDGE + left) / 2;
    };
    colliders.push(layCushion(track, kit, start + RAMP.NOSE, gore));
    raiseMast(track, kit, start + JUNCTION + MAST.past);
    cars.push(...queueCars(track, start + JUNCTION));
    // The barrier between the frontage road and the ramp that leaves it starts here.
    const parting = start + EXIT_LENGTH - RAMP.SPLIT;
    const lateral = frontageAt(parting)[0] - 0.42;
    for (const before of [0.6, 1.7]) {
      const s = parting - before;
      kit.place('sandBarrel', { ...track.lanePose(s, lateral), y: track.groundHeightAt(s, lateral) }, { station: s, lateral, color: YELLOW });
    }
    const { x, z, heading } = track.lanePose(parting - 1.15, lateral);
    colliders.push({ x, z, halfX: BARREL_WIDTH / 2, halfZ: BARREL_SPACING, rotY: heading, kind: 'guardrail' });
  }
  return { colliders, cars };
}

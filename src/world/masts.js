import { exitWidthAt } from './houstonExits.js';
import { tunnelNear } from './freewayTunnels.js';
import { HIGH_MAST_HEIGHT } from './roadsideParts.js';
import { ONCOMING, frontageAt } from './sideRoads.js';

const COLORS = { highMast: 0x9a9ea1, cellTower: 0xa3a6a6 };
/** Metres from the middle of an interchange to its lighting masts. */
const MAST_STATIONS = [-300, -170, -45, 80, 205, 330];
/** Roughly one tower every three kilometres, on either side in turn. */
const TOWER_SPACING = 2900;
/** Clearance from the middle of a ramp 13 m wide. */
const RAMP_CLEARANCE = 12;

/**
 * The tall poles that stand out against the sky: lighting masts at the interchanges and phone towers
 * along the way. `ramps` are points [x, z] along the flyovers. Returns { part, s, x, y, z, heading }.
 */
export function planMasts(track, interchanges, ramps, isBuilt) {
  const masts = [];
  const add = (part, station, laterals) => {
    const s = (station + track.length) % track.length;
    if (tunnelNear(s, 30)) return;
    for (const lateral of laterals) {
      const { x, z, heading } = track.lanePose(s, lateral);
      if (isBuilt(x, z) || ramps.some(([rampX, rampZ]) => Math.hypot(rampX - x, rampZ - z) < RAMP_CLEARANCE)) continue;
      masts.push({ part, s, x, y: 0, z, heading });
      return;
    }
  };
  // Between the freeway and the frontage road where no exit ramp takes the room, else past the other side.
  const beside = (s) => (exitWidthAt(s) ? [ONCOMING[0] - 4.5] : [17.3, ONCOMING[0] - 4.5]);
  for (const middle of interchanges) for (const offset of MAST_STATIONS) add('highMast', middle + offset, beside(middle + offset));
  for (let s = 1650, i = 0; s < track.length; s += TOWER_SPACING, i++) {
    const right = [30, 45, 60].map((beyond) => frontageAt(s)[1] + beyond);
    const left = [30, 45, 60].map((beyond) => ONCOMING[0] - beyond);
    add('cellTower', s, i % 2 ? [...left, ...right] : [...right, ...left]);
  }
  return masts;
}

/** Puts them up. Returns the positions of their lights, flattened. */
export function buildMasts(track, kit, interchanges, ramps, isBuilt) {
  const lights = [];
  for (const { part, ...pose } of planMasts(track, interchanges, ramps, isBuilt)) {
    kit.place(part, pose, { color: COLORS[part] });
    if (part === 'highMast') lights.push(pose.x, HIGH_MAST_HEIGHT - 0.9, pose.z);
  }
  return lights;
}

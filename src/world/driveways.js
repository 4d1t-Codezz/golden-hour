import { oncomingHeightAt } from '../game/traffic.js';
import { STREET_LAMPS } from '../render/nightLights.js';
import { hasSideLamp } from './exitLamps.js';
import { frontageAt } from './houstonExits.js';

/** Half the width of a driveway. */
export const DRIVEWAY_HALF = 3.6;
/** Metres along the road that posts and trees keep from its middle. */
const CLEAR = DRIVEWAY_HALF + 0.9;
/** Metres past a lot's front edge at which its driveway ends, across the pavement there. */
const INTO_LOT = 1.95;
/** Just above that pavement. */
const LOT_LEVEL = 0.145;

/**
 * Driveways from the frontage road to the car parks beside it: { station, reach, section }, with `reach`
 * metres from the kerb. The section starts with a dropped kerb and has points [metres from the kerb, metres
 * above the road]. `posts` are the stations of what stands beside the kerb.
 */
export function planDriveways(track, lots, posts) {
  const isClear = (s) => posts.every((post) => Math.abs(post - s) > CLEAR)
    && !(hasSideLamp(s) && Math.abs(s - Math.round(s / STREET_LAMPS.spacing) * STREET_LAMPS.spacing) < CLEAR);
  const driveways = [];
  for (const lot of lots) {
    if (lot.side < 0 || !lot.cars) continue;
    const room = lot.width / 2 - CLEAR;
    const station = [0, 7, -7, 14, -14].filter((shift) => Math.abs(shift) <= room).map((shift) => lot.station + shift).find(isClear);
    if (station === undefined) continue;
    const street = oncomingHeightAt(track, station);
    const reach = lot.kerb + INTO_LOT - frontageAt(station)[1];
    // Follows the verge on either side of it, a little above.
    const section = [[0, 0], [0.3, 0.03], [1.84, 0.13], [3.04, 0.12], [5.84, 0.08 - street], [reach - INTO_LOT, LOT_LEVEL - street], [reach, LOT_LEVEL - street]];
    driveways.push({ station, reach, section });
  }
  return driveways;
}

/** Metres of the first row of stalls that a driveway leads through. */
const THROUGH_STALLS = 5;

/** Whether a place on the right-hand side must stay free of trees and parked cars for a driveway. */
export const onDriveway = (driveways, s, lateral) => driveways.some(({ station, reach }) => Math.abs(station - s) < CLEAR && lateral < frontageAt(s)[1] + reach + THROUGH_STALLS);

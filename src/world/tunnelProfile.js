import { TUNNEL_LIGHTING, archHeightAt } from '../render/tunnelGlsl.js';

/**
 * Cross-section of the freeway tunnels, in metres right of the road's centre line and above it.
 * Traffic stays between the barriers, 10.6 m either side; behind the right-hand one runs a walkway.
 */
export const BORE = Object.freeze({ left: -11.3, right: 12.4, ceiling: 6.9, centre: 0 });
/** The bore of the oncoming carriageway, which lies a little lower. `centre` is the middle of a bore's lamp rows. */
export const ONCOMING_BORE = Object.freeze({ left: -31.6, right: -15.1, ceiling: 6.5, centre: -23.35 });

/** Tiles reach up to here; painted concrete follows. */
export const TILE_TOP = 4.35;
/** Side of the 45 degree haunch between wall and ceiling. */
export const HAUNCH = 0.7;
export const WALKWAY = Object.freeze({ edge: 11.06, top: 0.95 });
/** One lamp hangs in the middle of every bay, a beam crosses at each end of it. */
export const BAY = TUNNEL_LIGHTING.lampSpacing;
export const BEAM = Object.freeze({ width: 0.7, depth: 0.45 });
/** Lamp rows hang this far either side of the middle of a bore. */
export const LAMP_LATERAL = 5.55;
/** Half the length and width of a lamp's glass. */
export const LAMP_GLASS = Object.freeze({ halfLength: 1.25, halfWidth: 0.13 });

/** Emergency exits in the right-hand wall: first and following ones, metres from the entrance. */
export const NICHE = Object.freeze({ first: 54, spacing: 108, length: 3.4, depth: 1, top: 3.3 });

/** Half of a bore's width as the light model takes it: its walls may stand up to half a metre further out. */
export const lightHalfWidth = ({ left, right }) => (right - left) / 2;

/** Height of the lamps' glass above the road; the light model hangs its lamps at the same height. */
export function lampHeight(bore) {
  return archHeightAt(LAMP_LATERAL, lightHalfWidth(bore), bore.ceiling) - TUNNEL_LIGHTING.lampDrop;
}

/** Stations first, first + spacing, ... that keep `margin` metres clear of the far end. */
export function every(spacing, first, length, margin = 6) {
  const stations = [];
  for (let along = first; along < length - margin; along += spacing) stations.push(along);
  return stations;
}

// How the middle screen's picture is shared out between the navigation, the song and the car's own page.
// Places are [x, y, width, height] from the upper left, in the units the screens are drawn in.

/** The middle screens are drawn in units of this many to the metre, so letters are equally large on all. */
const UNITS_PER_METRE = 2720;
/** Narrower than this, the navigation or a song reads better across the whole screen, one above the other. */
const LEAST_WIDTH = 300;
/** Lower than this, the map stands beside the navigation's words instead of below them. */
const LEAST_HEIGHT = 160;
const { max, min } = Math;
const clamp = (value, low, high) => min(max(value, low), high);

/** Size of a middle screen in its drawing units. */
export const centreUnits = ({ width, height }) => ({ width: width * UNITS_PER_METRE, height: height * UNITS_PER_METRE });

/**
 * Who gets which part of the picture of `centre` (see cockpits/index.js): { page, navigation, song }, null
 * for what does not show.
 */
export function shareOut(centre, hasSong) {
  const { width, height } = centreUnits(centre);
  if (centre.apart) {
    const top = centre.apart * UNITS_PER_METRE;
    const rest = [0, top, width, height - top];
    return { navigation: centre.navigation?.({ width, height: top }) ?? [0, 0, width, top], page: hasSong ? null : rest, song: hasSong ? rest : null };
  }
  const whole = [0, 0, width, height];
  if (!hasSong) return { navigation: centre.navigation?.({ width, height }) ?? whole, page: whole, song: null };
  const left = (centre.hidden ?? 0) * UNITS_PER_METRE;
  const half = (width - left) / 2;
  if (half >= LEAST_WIDTH) return { navigation: [left, 0, half, height], page: null, song: [left + half, 0, half, height] };
  return { navigation: [left, 0, width - left, height / 2], page: null, song: [left, height / 2, width - left, height / 2] };
}

/** The navigation's own places: { words, map, road }; road, the line with the road's name, is part of the words when null. */
export function navigationPlaces([x, y, width, height]) {
  if (height < LEAST_HEIGHT) {
    const words = clamp(width * 0.56, 164, 300);
    return { words: [x, y, words, height], map: [x + words, y, width - words, height], road: null };
  }
  const banner = clamp(height * 0.36, 66, 96);
  const road = clamp(height * 0.12, 26, 32);
  return { words: [x, y, width, banner], map: [x, y + banner, width, height - banner - road], road: [x, y + height - road, width, road] };
}

/** The song's own places: { beside (words beside the picture, not below it), margin, sign, bar }. */
export function songPlaces([x, y, width, height]) {
  const beside = width > height * 1.6;
  const margin = beside ? 12 : 16;
  const left = beside ? x + height + 4 : x + margin;
  const SIGN = 14;
  const foot = y + height - margin;
  return {
    beside,
    margin,
    sign: [left, foot - SIGN, SIGN, SIGN],
    bar: [left + SIGN + 10, foot - SIGN / 2 - 3, x + width - margin - left - SIGN - 10, 6],
  };
}

/** A place on the picture as the shader takes it: [x, y, width, height] in shares from the lower left. */
export function inShares(centre, [x, y, width, height]) {
  const whole = centreUnits(centre);
  return [x / whole.width, 1 - (y + height) / whole.height, width / whole.width, height / whole.height];
}

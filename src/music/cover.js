const SAFE_COVER = /^(https:|blob:|data:image\/)/;

/** The address of a song's picture if it is one the game may load, else null. */
export const safeCover = (url) => (SAFE_COVER.test(url ?? '') ? url : null);

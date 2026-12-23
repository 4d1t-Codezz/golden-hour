import { createRng } from './vegetationNoise.js';

/** Repeatable draws for scenery that is planned once and looks the same on every load. */
export function sceneryRandom(seed) {
  const next = createRng(seed);
  return {
    next,
    between: (low, high) => low + (high - low) * next(),
    chance: (share) => next() < share,
    pick: (list) => list[Math.floor(next() * list.length)],
    /** Picks a key of { key: weight }. */
    weighted(weights) {
      const entries = Object.entries(weights);
      let draw = next() * entries.reduce((sum, [, weight]) => sum + weight, 0);
      for (const [key, weight] of entries) if ((draw -= weight) < 0) return key;
      return entries.at(-1)[0];
    },
  };
}

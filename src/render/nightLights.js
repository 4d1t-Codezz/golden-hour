/**
 * The freeway's street lamps: two rows, one lamp every `spacing` metres, `lateral` metres either
 * side of the centre line. A lamp gives intensity / (distance squared + softening) of irradiance over
 * pi; the softening stands for the size of the lantern.
 */
export const STREET_LAMPS = Object.freeze({
  spacing: 56,
  lateral: 8.26,
  height: 11.75,
  intensity: 90,
  softening: 30,
  color: Object.freeze([1, 0.74, 0.44]),
});

/** Array sizes in sharedLighting.js: lamps that light the player's car, and lamps of one bridge. */
export const LAMP_COUNT = 8;
export const BRIDGE_LAMP_COUNT = 3;
// Metres beyond which a lamp adds nothing visible to a car, and over which it fades in before that.
const LAMP_REACH = 70;
const HANDOVER = 20;

/**
 * Lamps from their flattened positions. One that hangs lower is a weaker model, chosen so that the
 * road under every lamp gets the same light.
 */
export function rateLamps(positions, roadHeightAt) {
  const { height, softening } = STREET_LAMPS;
  const lamps = [];
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.slice(i, i + 3);
    const mounting = Math.min(height, y - roadHeightAt(x, z));
    lamps.push({
      x, y, z,
      strength: (mounting ** 2 + softening) / (height ** 2 + softening),
      underBridge: mounting < height * 0.75,
    });
  }
  return lamps;
}

/**
 * Writes the lamps nearest to a car into `out` as Vector4s: world position plus strength. A lamp
 * fades to nothing toward `reach`, or toward the first lamp left out if that is nearer, so
 * reflections never pop on the paint.
 */
export function nearestLamps(lamps, { x, z }, out, reach = LAMP_REACH) {
  const nearest = [];
  for (const lamp of lamps) {
    const distance = Math.hypot(lamp.x - x, lamp.z - z);
    if (distance >= (nearest[out.length]?.distance ?? reach)) continue;
    nearest.push({ lamp, distance });
    nearest.sort((a, b) => a.distance - b.distance);
    nearest.length = Math.min(nearest.length, out.length + 1);
  }
  const cutoff = nearest[out.length]?.distance ?? reach;
  out.forEach((slot, k) => {
    if (!nearest[k]) return slot.set(0, 0, 0, 0);
    const { lamp, distance } = nearest[k];
    return slot.set(lamp.x, lamp.y, lamp.z, lamp.strength * Math.min(1, (cutoff - distance) / HANDOVER));
  });
}

/**
 * Where the street lamps stand as seen from a vehicle at station `s`, `lateral` metres right of the
 * centre line and driving with (dir 1) or against (dir -1) the road: metres ahead to the next pair
 * of lamps, and metres it is right of the centre line in its own direction of travel.
 */
export function streetLampFrame({ s, lateral, dir }) {
  const { spacing } = STREET_LAMPS;
  const past = ((s % spacing) + spacing) % spacing;
  return dir < 0 ? { ahead: past, across: -lateral } : { ahead: spacing - past, across: lateral };
}

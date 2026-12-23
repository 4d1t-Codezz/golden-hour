/**
 * The freeway's street lamps: two rows, one lamp every `spacing` metres, `lateral` metres either
 * side of the centre line. `intensity` is irradiance over pi times the square of the distance.
 */
export const STREET_LAMPS = Object.freeze({
  spacing: 56,
  lateral: 8.26,
  height: 11.75,
  intensity: 180,
  color: Object.freeze([1, 0.74, 0.44]),
});

/** Street lamps that light the bodywork at once; matches the array size in sharedLighting.js. */
export const LAMP_COUNT = 4;
// Metres over which a lamp hands over to the next one, so reflections never pop on the paint.
const HANDOVER = 20;

/**
 * Writes the lamps nearest to (x, z) into `out` as Vector4s: world position plus a 0..1 weight.
 * A lamp's weight reaches zero at the distance of the first lamp left out.
 */
export function nearestLamps(positions, x, z, out) {
  const nearest = [];
  for (let i = 0; i < positions.length; i += 3) {
    const distance = Math.hypot(positions[i] - x, positions[i + 2] - z);
    if (nearest.length > LAMP_COUNT && distance >= nearest[LAMP_COUNT].distance) continue;
    nearest.push({ i, distance });
    nearest.sort((a, b) => a.distance - b.distance);
    nearest.length = Math.min(nearest.length, LAMP_COUNT + 1);
  }
  const cutoff = nearest[LAMP_COUNT]?.distance ?? Infinity;
  out.forEach((lamp, k) => {
    const found = nearest[k];
    if (!found) return lamp.set(0, 0, 0, 0);
    const { i, distance } = found;
    return lamp.set(positions[i], positions[i + 1], positions[i + 2], Math.min(1, (cutoff - distance) / HANDOVER));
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

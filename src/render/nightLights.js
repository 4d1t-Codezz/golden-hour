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

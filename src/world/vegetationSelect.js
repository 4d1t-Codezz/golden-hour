/**
 * Writes into `out` the indices of instances worth drawing: everything within `nearRadius`,
 * plus anything within `radius` that lies inside a wide cone around the car's heading.
 * `positions` holds x,z pairs. Returns the number of indices written.
 */
export function selectVisible(positions, originX, originZ, forwardX, forwardZ, options, out) {
  const { radius, nearRadius, cosHalfAngle } = options;
  const radiusSq = radius * radius;
  const nearSq = nearRadius * nearRadius;
  let count = 0;
  for (let i = 0, n = positions.length / 2; i < n; i++) {
    const dx = positions[i * 2] - originX;
    const dz = positions[i * 2 + 1] - originZ;
    const distSq = dx * dx + dz * dz;
    if (distSq > radiusSq) continue;
    if (distSq > nearSq && (dx * forwardX + dz * forwardZ) / Math.sqrt(distSq) < cosHalfAngle) continue;
    out[count++] = i;
  }
  return count;
}

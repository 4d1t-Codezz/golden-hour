/** Returns (x, z) => whether any of `points` [x, z] lies within `radius` metres, quick for thousands of both. */
export function nearnessTo(points, radius) {
  const key = (i, j) => `${i},${j}`;
  const cells = Map.groupBy(points, ([x, z]) => key(Math.floor(x / radius), Math.floor(z / radius)));
  return (x, z) => {
    const [i, j] = [Math.floor(x / radius), Math.floor(z / radius)];
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        if (cells.get(key(i + di, j + dj))?.some(([px, pz]) => Math.hypot(px - x, pz - z) < radius)) return true;
      }
    }
    return false;
  };
}

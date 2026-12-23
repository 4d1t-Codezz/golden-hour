import * as T from 'three';

/** A tyre around the x axis, centred on the origin, open in the middle where the rim sits. */
export function createTyre(radius, rimRadius, width) {
  const half = width / 2;
  const wall = radius - rimRadius;
  // Half of the cross-section, from the middle of the tread over the shoulder to the bead.
  const profile = [
    [radius, 0],
    [radius - 0.002, half * 0.66],
    [radius - 0.09 * wall, half * 0.88],
    [radius - 0.3 * wall, half],
    [radius - 0.7 * wall, half * 0.97],
    [rimRadius, half * 0.84],
  ];
  const points = [
    ...profile.slice(1).reverse().map(([r, across]) => new T.Vector2(r, -across)),
    ...profile.map(([r, across]) => new T.Vector2(r, across)),
  ];
  return new T.LatheGeometry(points, 40).rotateZ(Math.PI / 2);
}

import { screenBaseAt } from './cockpitFits.js';
import { roofEdge, withHeadroom } from './cockpitGeometry.js';

const lerp = (from, to, share) => from + (to - from) * share;
const STEP = 0.004;

/**
 * The windscreen of a cockpit's fit (cockpitFits.js) as a surface with coordinates of its own, in metres
 * along the glass: x to the left of the middle, y up from the lower edge. What rain and wipers do is
 * worked out in these; place() says where that is in car space.
 */
export function windscreenShape(carFit) {
  const { screen } = withHeadroom(carFit);
  const { base, baseSide, top, topSide } = screen;
  const height = Math.hypot(top[0] - base[0], top[1] - base[1]);
  /** Half the width of the glass at a height. */
  const half = (y) => lerp(baseSide[0], topSide[0], y / height);
  function place(x, y, target = []) {
    const up = y / height;
    const across = x / half(y);
    const [lowY, lowZ] = screenBaseAt(screen, across * baseSide[0]);
    const high = roofEdge(screen, across * topSide[0]);
    target[0] = x;
    target[1] = lerp(lowY, high.y, up);
    target[2] = lerp(lowZ, high.z, up);
    return target;
  }
  /** The way the glass faces at a point, outward. */
  function normal(x, y) {
    const [at, left, above] = [place(x, y), place(x + STEP, y), place(x, y + STEP)];
    const [a, b] = [left, above].map((point) => point.map((value, i) => value - at[i]));
    const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    // Outward is up and forward.
    const length = Math.hypot(...cross) * (Math.sign(cross[1]) || 1);
    return cross.map((value) => value / length);
  }
  return { height, half, place, normal };
}

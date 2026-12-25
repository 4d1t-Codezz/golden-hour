import * as THREE from 'three';
import { STREET_LAMPS } from '../render/nightLights.js';

const { smoothstep } = THREE.MathUtils;

/**
 * How much of the light from `along` (a direction) reaches the cabin at `from`, 0..1. softness widens the edge of
 * the windows with the distance. panes: as panePlanes() of cockpitGeometry.js makes them; the shader's opening()
 * does the same for one point of a surface.
 */
export function openingShare(panes, from, along, softness) {
  let through = 0;
  for (const [own, ...edges] of panes) {
    const toward = own.x * along.x + own.y * along.y + own.z * along.z;
    if (Math.abs(toward) < 1e-5) continue;
    const travel = -(own.x * from.x + own.y * from.y + own.z * from.z + own.w) / toward;
    if (travel <= 0) continue;
    const [x, y, z] = ['x', 'y', 'z'].map((axis) => from[axis] + along[axis] * travel);
    const inside = Math.min(...edges.map((edge) => edge.x * x + edge.y * y + edge.z * z + edge.w));
    const edge = 0.004 + softness * travel;
    through = Math.max(through, smoothstep(inside, -edge, edge));
  }
  return through;
}

const towardLamp = new THREE.Vector3();
const from = new THREE.Vector3();
const toCar = new THREE.Matrix4();

/**
 * Light of the street lamps that comes in through the glass and then fills the cabin, into `out` (a Color), and the
 * way it mostly comes from into `whence` (car space, shorter the more it comes from all sides). It is much the same
 * everywhere inside, so it is worked out here once a frame, not for every pixel.
 * lamps: uStreetLamps; eye: the driver's, in car space.
 */
export function lampFill(lamps, bodyMatrix, eye, panes, out, whence) {
  out.setRGB(0, 0, 0);
  whence.set(0, 0, 0);
  let total = 0;
  toCar.copy(bodyMatrix).invert();
  from.copy(eye).applyMatrix4(bodyMatrix);
  for (const { at, color } of lamps) {
    if (at.w <= 0) continue;
    towardLamp.set(at.x - from.x, at.y - from.y, at.z - from.z);
    const square = towardLamp.lengthSq();
    towardLamp.normalize();
    // As streetLampIrradiance() of sharedLighting.js.
    const falls = (at.w * STREET_LAMPS.intensity * smoothstep(towardLamp.y, 0.08, 0.5)) / (square + STREET_LAMPS.softening);
    if (falls <= 1e-3) continue;
    const share = falls * openingShare(panes, eye, towardLamp.transformDirection(toCar), 0.8);
    whence.addScaledVector(towardLamp, share);
    total += share;
    out.r += color.x * share;
    out.g += color.y * share;
    out.b += color.z * share;
  }
  if (total > 0) whence.divideScalar(total);
  return out;
}

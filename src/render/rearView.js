import * as THREE from 'three';
import { LAYER, PASS, sharedUniforms } from './sharedLighting.js';

// The inside mirror is some 300 pixels wide on screen, and the road behind changes slowly in it.
const WIDTH = 448;
// The door mirrors reach farther up and down than the inside one.
const HEIGHT = 160;
const INSIDE_HEIGHT = 112;
const FRAMES_PER_UPDATE = 3;
// Degrees across: a little wider than a flat mirror, as the slightly curved ones in cars are.
const ACROSS = 36;
// Car space, metres: behind the tail and looking back over it, so the car itself is not in the way.
const CAMERA_AT = [0, 1.15, -2.4];
const LOOK_AT = [0, 0.95, -20];
const slopeAcross = Math.tan(THREE.MathUtils.degToRad(ACROSS / 2));

/**
 * What the picture covers, for those who show a part of it: how far it reaches to the side and up from
 * its middle, and how far down it looks, all as slopes; and the share of its height for the inside mirror.
 */
export const REAR_VIEW = Object.freeze({
  slopeAcross,
  slopeUp: (slopeAcross * HEIGHT) / WIDTH,
  down: (CAMERA_AT[1] - LOOK_AT[1]) / (CAMERA_AT[2] - LOOK_AT[2]),
  insideShare: INSIDE_HEIGHT / HEIGHT,
});

/**
 * What the rear-view mirrors show: a small picture of the road behind, drawn from the simplified
 * scene the reflections use. `texture` holds linear radiance, as seen by a camera facing backward.
 */
export function createRearView(renderer) {
  const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType, format: THREE.RGBAFormat });
  target.texture.name = 'rearView';
  target.texture.colorSpace = THREE.NoColorSpace;
  const camera = new THREE.PerspectiveCamera(2 * THREE.MathUtils.radToDeg(Math.atan(REAR_VIEW.slopeUp)), WIDTH / HEIGHT, 0.3, 8000);
  camera.layers.set(LAYER.PROBE);
  // Traffic takes no part in the probe.
  camera.layers.enable(LAYER.MIRROR);
  camera.layers.enable(LAYER.WET_MIRROR);
  const lookAt = new THREE.Vector3();
  let frame = 0;

  /** Call once per frame while the mirror is in view. Returns false on the frames that keep the last picture. */
  function update(scene, bodyMatrix) {
    if (frame++ % FRAMES_PER_UPDATE) return false;
    camera.position.fromArray(CAMERA_AT).applyMatrix4(bodyMatrix);
    camera.lookAt(lookAt.fromArray(LOOK_AT).applyMatrix4(bodyMatrix));
    camera.updateMatrixWorld();
    const previousPass = sharedUniforms.uPass.value;
    const previousAutoClear = renderer.autoClear;
    // Unmapped light, so that the cockpit can take it like any other reflection.
    sharedUniforms.uPass.value = PASS.PROBE;
    renderer.autoClear = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.autoClear = previousAutoClear;
    sharedUniforms.uPass.value = previousPass;
    return true;
  }

  return { texture: target.texture, size: `${WIDTH}x${HEIGHT}`, update };
}

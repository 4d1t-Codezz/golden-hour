import * as THREE from 'three';
import { PASS, LAYER, sharedUniforms } from './sharedLighting.js';
import { CubeFaceCycler } from '../core/schedule.js';

// The probe rides just above the road, so the near plane must be small enough not to cut the
// asphalt under the car out of the downward face.
const PROBE_NEAR = 0.1;
const PROBE_FAR = 8000;

/**
 * Car environment cube map, refreshed one face per frame. Six faces cost a sixth each, and at
 * driving speeds the one-frame-per-face lag is invisible in a glossy reflection.
 *
 * Texels hold what finalColor() wrote: gamma-encoded rgb with the material tag in alpha.
 */
export function createReflectionProbe(renderer, size = 256) {
  const target = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  target.texture.name = 'carReflectionProbe';
  target.texture.colorSpace = THREE.NoColorSpace;

  const cubeCamera = new THREE.CubeCamera(PROBE_NEAR, PROBE_FAR, target);
  // The six child cameras share this Layers instance, so this restricts all of them.
  cubeCamera.layers.set(LAYER.PROBE);
  // Orient the children for WebGL cube face conventions once, instead of letting
  // CubeCamera.update() do it, because faces are rendered individually here.
  cubeCamera.coordinateSystem = renderer.coordinateSystem;
  cubeCamera.updateCoordinateSystem();

  const faceCycler = new CubeFaceCycler();

  function moveTo(position) {
    cubeCamera.position.set(position.x, position.y, position.z);
    cubeCamera.updateMatrixWorld(true);
  }

  function renderFaces(scene, faces) {
    const previousTarget = renderer.getRenderTarget();
    const previousCubeFace = renderer.getActiveCubeFace();
    const previousMipLevel = renderer.getActiveMipmapLevel();
    const previousAutoClear = renderer.autoClear;
    const previousPass = sharedUniforms.uPass.value;
    const generateMipmaps = target.texture.generateMipmaps;

    sharedUniforms.uPass.value = PASS.PROBE;
    renderer.autoClear = false;

    faces.forEach((face, index) => {
      // The renderer rebuilds the whole mip chain after each render into the cube, so only let
      // it do that after the last face of this batch.
      target.texture.generateMipmaps = generateMipmaps && index === faces.length - 1;
      renderer.setRenderTarget(target, face);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear(true, true, false);
      renderer.render(scene, cubeCamera.children[face]);
    });

    target.texture.generateMipmaps = generateMipmaps;
    renderer.setRenderTarget(previousTarget, previousCubeFace, previousMipLevel);
    renderer.autoClear = previousAutoClear;
    sharedUniforms.uPass.value = previousPass;
  }

  /** Refreshes exactly one face, round-robin. */
  function update(scene, position) {
    moveTo(position);
    renderFaces(scene, [faceCycler.next()]);
  }

  /** Fills every face, e.g. before the first frame or after a teleport. */
  function renderAll(scene, position) {
    moveTo(position);
    renderFaces(scene, [0, 1, 2, 3, 4, 5]);
  }

  return { texture: target.texture, update, renderAll };
}

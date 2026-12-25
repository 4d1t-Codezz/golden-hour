import * as THREE from 'three';
import { PASS, LAYER, sharedUniforms } from './sharedLighting.js';

// Bias from clip space [-1,1] to texture space [0,1], for textureProj lookups.
const CLIP_TO_TEXTURE = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, 0.5, 0, 0.5,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1,
);

const PLANE_NORMAL = new THREE.Vector3(0, 1, 0);

const scratch = {
  cameraPosition: new THREE.Vector3(),
  rotation: new THREE.Matrix4(),
  lookAt: new THREE.Vector3(),
  view: new THREE.Vector3(),
  target: new THREE.Vector3(),
  plane: new THREE.Plane(),
  clipPlane: new THREE.Vector4(),
  q: new THREE.Vector4(),
  planePoint: new THREE.Vector3(),
};

/**
 * Places `virtualCamera` as the reflection of `camera` in the horizontal plane y = planeY, writes the
 * world -> projective-uv matrix into `textureMatrix`, then bends the virtual projection's near
 * plane onto the ground (Lengyel oblique clipping) so nothing below the road is reflected.
 *
 * Follows the pattern of three's Reflector: the virtual camera is built with lookAt from a
 * reflected position, target and up vector, so it is a proper rotation (no handedness flip) and
 * triangle winding stays correct. The image is mirrored relative to a true reflection, which is
 * harmless because the road samples it through `textureMatrix` from the same virtual camera.
 *
 * Returns false (and leaves everything untouched) when the camera is at or below the plane.
 */
export function updateMirrorCamera(camera, virtualCamera, textureMatrix, clipBias = 0, planeY = 0) {
  const { cameraPosition, rotation, lookAt, view, target, plane, clipPlane, q } = scratch;
  const PLANE_POINT = scratch.planePoint.set(0, planeY, 0);

  camera.updateMatrixWorld();
  cameraPosition.setFromMatrixPosition(camera.matrixWorld);
  if (cameraPosition.y <= PLANE_POINT.y) return false;

  rotation.extractRotation(camera.matrixWorld);

  view.subVectors(PLANE_POINT, cameraPosition).reflect(PLANE_NORMAL).negate().add(PLANE_POINT);

  lookAt.set(0, 0, -1).applyMatrix4(rotation).add(cameraPosition);
  target.subVectors(PLANE_POINT, lookAt).reflect(PLANE_NORMAL).negate().add(PLANE_POINT);

  virtualCamera.position.copy(view);
  virtualCamera.up.set(0, 1, 0).applyMatrix4(rotation).reflect(PLANE_NORMAL);
  virtualCamera.lookAt(target);
  virtualCamera.near = camera.near;
  virtualCamera.far = camera.far;
  virtualCamera.updateMatrixWorld();
  // Copying the projection keeps any TAA jitter: the road samples this texture through the same
  // jittered matrix, so the jitter stays consistent and the reflection gets anti-aliased too.
  virtualCamera.projectionMatrix.copy(camera.projectionMatrix);

  textureMatrix
    .copy(CLIP_TO_TEXTURE)
    .multiply(virtualCamera.projectionMatrix)
    .multiply(virtualCamera.matrixWorldInverse);

  // Oblique near plane, see http://www.terathon.com/lengyel/Lengyel-Oblique.pdf
  plane.setFromNormalAndCoplanarPoint(PLANE_NORMAL, PLANE_POINT);
  plane.applyMatrix4(virtualCamera.matrixWorldInverse);
  clipPlane.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);

  const projection = virtualCamera.projectionMatrix.elements;
  q.x = (Math.sign(clipPlane.x) + projection[8]) / projection[0];
  q.y = (Math.sign(clipPlane.y) + projection[9]) / projection[5];
  q.z = -1.0;
  q.w = (1.0 + projection[10]) / projection[14];

  clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
  projection[2] = clipPlane.x;
  projection[6] = clipPlane.y;
  projection[10] = clipPlane.z + 1.0 - clipBias;
  projection[14] = clipPlane.w;
  virtualCamera.projectionMatrixInverse.copy(virtualCamera.projectionMatrix).invert();

  return true;
}

/** Mirror resolution relative to the render resolution on a wet road, per quality tier. */
export const MIRROR_SCALE_BY_TIER = Object.freeze({ low: 0.35, auto: 0.5, high: 0.55, ultra: 0.6 });
// Dry pavement returns under 2% of what it mirrors, so drawing the scene twice for it is wasted.
export const DRY_WETNESS = 0.05;
// A merely damp road blurs its reflection over some thirty pixels, which half the size still holds.
const SOAKED_WETNESS = 0.7;

/** Mirror resolution relative to the render resolution; 0 when the road is too dry to need one. */
export function mirrorScale(tier, wetness) {
  if (wetness < DRY_WETNESS) return 0;
  return MIRROR_SCALE_BY_TIER[tier] * (wetness < SOAKED_WETNESS ? 0.5 : 1);
}

/**
 * Planar reflection of the scene in the ground plane, for the wet road. Rendered at reduced
 * resolution (the integrator calls setSize, see mirrorScale).
 *
 * Half float, so the low sun's glow and sunlit clouds keep their brightness in puddles instead of
 * clipping to a flat white; mipmapped, so the road can blur damp asphalt by reading coarser
 * levels instead of scattering taps that shimmer under TAA.
 *
 * Texels hold what finalColor() wrote: gamma-encoded rgb with the material tag in alpha.
 */
export function createPlanarMirror(renderer) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: true,
  });
  target.texture.name = 'groundMirror';
  target.texture.colorSpace = THREE.NoColorSpace;

  const virtualCamera = new THREE.PerspectiveCamera();
  virtualCamera.layers.set(LAYER.MIRROR);
  const textureMatrix = new THREE.Matrix4();

  function setSize(width, height) {
    target.setSize(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  }

  // planeY: road height under the car. The track climbs and dips, and a plane left at y = 0 would
  // reflect the wrong part of the scene (or clip everything) once the road leaves sea level.
  // wet: the road is wet all over, rather than dry with puddles.
  function render(scene, camera, planeY = 0, wet = true) {
    if (!updateMirrorCamera(camera, virtualCamera, textureMatrix, 0, planeY)) return;

    if (wet) virtualCamera.layers.enable(LAYER.WET_MIRROR);
    else virtualCamera.layers.disable(LAYER.WET_MIRROR);

    const previousTarget = renderer.getRenderTarget();
    const previousCubeFace = renderer.getActiveCubeFace();
    const previousMipLevel = renderer.getActiveMipmapLevel();
    const previousAutoClear = renderer.autoClear;
    const previousPass = sharedUniforms.uPass.value;

    sharedUniforms.uPass.value = PASS.MIRROR;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    // The depth mask may have been left off by a depthWrite:false material; clear needs it on.
    renderer.state.buffers.depth.setMask(true);
    renderer.clear(true, true, false);
    renderer.render(scene, virtualCamera);

    renderer.setRenderTarget(previousTarget, previousCubeFace, previousMipLevel);
    renderer.autoClear = previousAutoClear;
    sharedUniforms.uPass.value = previousPass;
  }

  return { texture: target.texture, textureMatrix, setSize, render };
}

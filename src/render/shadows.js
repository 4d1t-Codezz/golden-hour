import * as THREE from 'three';
import { MOONLIT, PASS, LAYER, sharedUniforms } from './sharedLighting.js';
import { TravelTrigger } from '../core/schedule.js';

// 9 cm of ground per texel at noon: a lamp post's shadow is only about twice as wide.
export const TILE_SIZE = 2048;
const ATLAS_WIDTH = TILE_SIZE * 2;
const ATLAS_HEIGHT = TILE_SIZE;

// Ground radius (metres) the tile must cover around the focus point.
const COVER_RADIUS = 90;
const RERENDER_DISTANCE = 25;
const FADE_SECONDS = 0.5;

// The camera sits this far up the sun ray from the focus. Near/far bracket hills and tall trees
// on either side of the focus; the range is kept tight because the depth bias in LIGHTING_GLSL is
// in [0,1] units, so a 560 m range means ~0.34 m of world-space bias.
const CAMERA_DISTANCE = 300;
const CAMERA_NEAR = 20;
const CAMERA_FAR = 580;

// Bias from clip space [-1,1] to texture space [0,1]; depth textures store window depth in [0,1].
const CLIP_TO_TEXTURE = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, 0.5, 0, 0.5,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1,
);

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Light-space frame for one shadow tile: an orthonormal basis looking down the sun ray and a
 * centre snapped to the texel grid, so consecutive tiles sample casters at identical positions
 * and the cross-fade between them never shimmers.
 *
 * The tile is rectangular in light space: with a low sun, ground distance along the sun's
 * azimuth shrinks by sin(elevation) when projected, so a square tile would waste most of its
 * texels on ground far behind and in front of the focus.
 */
export function shadowCameraFrame(sunDir, focusX, focusZ, focusY = 0) {
  const toSun = sunDir.clone().normalize();
  const right = new THREE.Vector3().crossVectors(WORLD_UP, toSun);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  right.normalize();
  const up = new THREE.Vector3().crossVectors(toSun, right).normalize();

  // Extra height margin keeps receivers on gentle hills (lifted along the up axis) inside the tile.
  const sinElevation = Math.max(toSun.y, 0.3);
  const halfWidth = COVER_RADIUS;
  const halfHeight = COVER_RADIUS * sinElevation + 10;

  const texelX = (2 * halfWidth) / TILE_SIZE;
  const texelY = (2 * halfHeight) / TILE_SIZE;
  // The road climbs to ~85 m: a focus pinned at y = 0 would slide the tile off the car.
  const focus = new THREE.Vector3(focusX, focusY, focusZ);
  const snappedX = Math.round(focus.dot(right) / texelX) * texelX;
  const snappedY = Math.round(focus.dot(up) / texelY) * texelY;
  const depth = focus.dot(toSun);

  const center = new THREE.Vector3()
    .addScaledVector(right, snappedX)
    .addScaledVector(up, snappedY)
    .addScaledVector(toSun, depth);

  return { right, up, toSun, center, halfWidth, halfHeight };
}

/**
 * Bookkeeping for the two atlas tiles. Slot 0 is the older tile, slot 1 the newer one, and
 * uShadowFade is the weight of slot 1, matching sunShadow() in LIGHTING_GLSL.
 */
export class ShadowTileRotation {
  constructor(uniforms, fadeSeconds = FADE_SECONDS) {
    this.uniforms = uniforms;
    this.fadeSeconds = fadeSeconds;
    this.newestTile = -1;
  }

  get fading() {
    return this.uniforms.uShadowFade.value < 1;
  }

  advance(dt) {
    const fade = this.uniforms.uShadowFade;
    fade.value = Math.min(1, fade.value + Math.max(dt, 0) / this.fadeSeconds);
  }

  /** The tile to draw into next: always the one not holding the newest shadows. */
  targetTile() {
    return this.newestTile < 0 ? 0 : 1 - this.newestTile;
  }

  commit(tile, matrix) {
    const { uShadowMatrix, uShadowTile, uShadowFade } = this.uniforms;
    if (this.newestTile < 0) {
      // Nothing to fade from yet, so both slots show the first tile at full weight.
      uShadowMatrix.value[0].copy(matrix);
      uShadowMatrix.value[1].copy(matrix);
      uShadowTile.value.set(tile, tile);
      uShadowFade.value = 1;
    } else {
      uShadowMatrix.value[0].copy(uShadowMatrix.value[1]);
      uShadowMatrix.value[1].copy(matrix);
      uShadowTile.value.set(this.newestTile, tile);
      uShadowFade.value = 0;
    }
    this.newestTile = tile;
  }
}

/**
 * Amortised sun shadows: one 4096x2048 depth atlas holding two 2048 tiles. A tile is only
 * re-rendered after the focus travels RERENDER_DISTANCE metres; the fresh tile is cross-faded in
 * over the old one so the update is invisible.
 */
export function createShadowAtlas(renderer) {
  const depthTexture = new THREE.DepthTexture(ATLAS_WIDTH, ATLAS_HEIGHT, THREE.UnsignedIntType);
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;

  // Only the depth attachment is sampled; a colour attachment is still needed for a complete
  // framebuffer, so keep it as small as the format allows.
  const target = new THREE.WebGLRenderTarget(ATLAS_WIDTH, ATLAS_HEIGHT, {
    format: THREE.RedFormat,
    type: THREE.UnsignedByteType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    depthBuffer: true,
    depthTexture,
  });
  target.texture.name = 'shadowAtlasColor';
  depthTexture.name = 'shadowAtlasDepth';

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, CAMERA_NEAR, CAMERA_FAR);
  camera.layers.set(LAYER.SHADOW_CASTER);

  const trigger = new TravelTrigger(RERENDER_DISTANCE);
  const rotation = new ShadowTileRotation(sharedUniforms);
  const lastSunDir = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const shadowMatrix = new THREE.Matrix4();

  // Shadows stay off until the first tile exists; a settled fade lets that first render happen.
  sharedUniforms.uShadowMap.value = depthTexture;
  sharedUniforms.uShadowTexel.value = 1 / TILE_SIZE;
  sharedUniforms.uShadowEnabled.value = 0;
  sharedUniforms.uShadowFade.value = 1;

  function placeCamera(frame) {
    camera.left = -frame.halfWidth;
    camera.right = frame.halfWidth;
    camera.bottom = -frame.halfHeight;
    camera.top = frame.halfHeight;
    camera.updateProjectionMatrix();

    camera.position.copy(frame.center).addScaledVector(frame.toSun, CAMERA_DISTANCE);
    // Build the orientation from the exact basis used for texel snapping (camera looks down -z).
    basis.makeBasis(frame.right, frame.up, frame.toSun);
    camera.quaternion.setFromRotationMatrix(basis);
    camera.updateMatrixWorld(true);
  }

  function renderTile(scene, tile) {
    const previousTarget = renderer.getRenderTarget();
    const previousCubeFace = renderer.getActiveCubeFace();
    const previousMipLevel = renderer.getActiveMipmapLevel();
    const previousAutoClear = renderer.autoClear;
    const previousPass = sharedUniforms.uPass.value;

    // Viewport and scissor on the render target restrict both the clear and the draw to one half.
    target.viewport.set(tile * TILE_SIZE, 0, TILE_SIZE, TILE_SIZE);
    target.scissor.set(tile * TILE_SIZE, 0, TILE_SIZE, TILE_SIZE);
    target.scissorTest = true;

    sharedUniforms.uPass.value = PASS.SHADOW;
    // Every material binds uShadowMap even if the shadow pass never samples it. Binding the depth
    // texture that is also attached to the target is a feedback loop, and WebGL then skips the draw.
    sharedUniforms.uShadowMap.value = null;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear(false, true, false);
    renderer.render(scene, camera);

    renderer.setRenderTarget(previousTarget, previousCubeFace, previousMipLevel);
    renderer.autoClear = previousAutoClear;
    sharedUniforms.uShadowMap.value = depthTexture;
    sharedUniforms.uPass.value = previousPass;
  }

  function update(scene, focusX, focusZ, dt, focusY = 0) {
    rotation.advance(dt);

    const sunDir = sharedUniforms.uSunDir.value;
    if (lastSunDir.distanceToSquared(sunDir) > 1e-8) {
      lastSunDir.copy(sunDir);
      trigger.force();
    }

    // No shader reads the atlas now. Skipping the trigger keeps the request pending until dawn.
    if (sharedUniforms.uNight.value > MOONLIT) return false;
    // Wait for the running cross-fade to finish: overwriting the older tile now would pop the
    // part of it that is still visible. Skipping the trigger keeps the request pending.
    if (rotation.fading) return false;
    if (!trigger.update(focusX, focusZ)) return false;

    placeCamera(shadowCameraFrame(sunDir, focusX, focusZ, focusY));
    const tile = rotation.targetTile();
    renderTile(scene, tile);

    shadowMatrix
      .copy(CLIP_TO_TEXTURE)
      .multiply(camera.projectionMatrix)
      .multiply(camera.matrixWorldInverse);
    rotation.commit(tile, shadowMatrix);
    sharedUniforms.uShadowEnabled.value = 1;
    return true;
  }

  return { update, target };
}

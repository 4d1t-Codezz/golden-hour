import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TILE_SIZE, shadowCameraFrame, ShadowTileRotation, createShadowAtlas } from '../src/render/shadows.js';
import { sharedUniforms, PASS } from '../src/render/sharedLighting.js';

const LOW_SUN = sharedUniforms.uSunDir.value.clone();

function freshUniforms() {
  return {
    uShadowMatrix: { value: [new THREE.Matrix4(), new THREE.Matrix4()] },
    uShadowTile: { value: new THREE.Vector2(0, 1) },
    uShadowFade: { value: 1 },
  };
}

/** Records what the atlas asks of the renderer; no WebGL is available under node. */
function recordingRenderer() {
  const calls = [];
  let current = null;
  return {
    calls,
    autoClear: true,
    state: { buffers: { depth: { setMask() {} } } },
    getRenderTarget: () => current,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(target) {
      current = target;
    },
    clear() {},
    render(scene, camera) {
      calls.push({ viewportX: current.viewport.x, pass: sharedUniforms.uPass.value, shadowMap: sharedUniforms.uShadowMap.value, camera });
    },
  };
}

test('shadow frame is an orthonormal basis looking down the sun ray', () => {
  const frame = shadowCameraFrame(LOW_SUN, 10, -20);
  assert.ok(Math.abs(frame.right.length() - 1) < 1e-9);
  assert.ok(Math.abs(frame.up.length() - 1) < 1e-9);
  assert.ok(Math.abs(frame.right.dot(frame.up)) < 1e-9);
  assert.ok(Math.abs(frame.right.dot(frame.toSun)) < 1e-9);
  assert.ok(frame.toSun.distanceTo(LOW_SUN) < 1e-9);
});

test('shadow frame centre is snapped to the texel grid near the focus', () => {
  const a = shadowCameraFrame(LOW_SUN, 100, 50);
  const focus = new THREE.Vector3(100, 0, 50);
  const texelX = (2 * a.halfWidth) / TILE_SIZE;
  const texelY = (2 * a.halfHeight) / TILE_SIZE;

  // Whole-texel offsets across the light plane keep caster rasterisation identical between tiles.
  const offTexelGrid = (value, texel) => Math.abs(value / texel - Math.round(value / texel));
  assert.ok(offTexelGrid(a.center.dot(a.right), texelX) < 1e-6);
  assert.ok(offTexelGrid(a.center.dot(a.up), texelY) < 1e-6);

  assert.ok(Math.abs(focus.dot(a.right) - a.center.dot(a.right)) <= texelX / 2 + 1e-9);
  assert.ok(Math.abs(focus.dot(a.up) - a.center.dot(a.up)) <= texelY / 2 + 1e-9);
});

test('shadow frame centres on an elevated focus, so a road high in the hills stays in the tile', () => {
  const frame = shadowCameraFrame(LOW_SUN, 40, -30, 84);
  const focus = new THREE.Vector3(40, 84, -30);
  const texelY = (2 * frame.halfHeight) / TILE_SIZE;
  assert.ok(Math.abs(focus.dot(frame.up) - frame.center.dot(frame.up)) <= texelY / 2 + 1e-9);
  assert.ok(Math.abs(focus.dot(frame.toSun) - frame.center.dot(frame.toSun)) < 1e-6);
});

test('shadow frame does not degenerate for an overhead sun', () => {
  const frame = shadowCameraFrame(new THREE.Vector3(0, 1, 0), 0, 0);
  assert.ok(Number.isFinite(frame.center.x));
  assert.ok(Math.abs(frame.right.length() - 1) < 1e-9);
});

test('tile rotation shows the first tile in both slots, then fades new tiles in', () => {
  const uniforms = freshUniforms();
  const rotation = new ShadowTileRotation(uniforms, 0.5);
  const first = new THREE.Matrix4().makeTranslation(1, 0, 0);
  const second = new THREE.Matrix4().makeTranslation(2, 0, 0);

  assert.equal(rotation.targetTile(), 0);
  rotation.commit(0, first);
  assert.deepEqual(uniforms.uShadowTile.value.toArray(), [0, 0]);
  assert.equal(uniforms.uShadowFade.value, 1);
  assert.ok(uniforms.uShadowMatrix.value[0].equals(first));
  assert.ok(uniforms.uShadowMatrix.value[1].equals(first));

  assert.equal(rotation.targetTile(), 1);
  rotation.commit(1, second);
  assert.deepEqual(uniforms.uShadowTile.value.toArray(), [0, 1]);
  assert.ok(uniforms.uShadowMatrix.value[0].equals(first));
  assert.ok(uniforms.uShadowMatrix.value[1].equals(second));
  assert.equal(uniforms.uShadowFade.value, 0);
  assert.equal(rotation.fading, true);

  rotation.advance(0.25);
  assert.ok(Math.abs(uniforms.uShadowFade.value - 0.5) < 1e-9);
  rotation.advance(1);
  assert.equal(uniforms.uShadowFade.value, 1);
  assert.equal(rotation.fading, false);

  // The next render overwrites the older tile (slot 0's tile).
  assert.equal(rotation.targetTile(), 0);
  rotation.commit(0, first);
  assert.deepEqual(uniforms.uShadowTile.value.toArray(), [1, 0]);
});

test('atlas renders on first update, then only after 25 m of travel and a finished fade', () => {
  const renderer = recordingRenderer();
  const atlas = createShadowAtlas(renderer);
  const scene = new THREE.Scene();

  assert.equal(atlas.update(scene, 0, 0, 0.016), true);
  assert.equal(renderer.calls.length, 1);
  assert.equal(renderer.calls[0].viewportX, 0);
  assert.equal(renderer.calls[0].pass, PASS.SHADOW);
  // Sampling the depth texture that is being rendered into is a WebGL feedback loop (draw skipped).
  assert.notEqual(renderer.calls[0].shadowMap, atlas.target.depthTexture);
  assert.equal(sharedUniforms.uPass.value, PASS.MAIN, 'pass is restored');
  assert.equal(sharedUniforms.uShadowEnabled.value, 1);
  assert.equal(sharedUniforms.uShadowMap.value, atlas.target.depthTexture);

  assert.equal(atlas.update(scene, 10, 0, 0.016), false);
  assert.equal(atlas.update(scene, 26, 0, 0.016), true);
  assert.equal(renderer.calls[1].viewportX, TILE_SIZE, 'second render goes to the other tile');
  assert.equal(sharedUniforms.uShadowFade.value, 0);

  // Still fading: a further 25 m is deferred rather than dropped.
  assert.equal(atlas.update(scene, 60, 0, 0.1), false);
  assert.equal(atlas.update(scene, 60, 0, 0.5), true);
  assert.equal(renderer.calls[2].viewportX, 0);
});

test('no shadows are drawn by moonlight, and the sun has fresh ones as soon as it is back', (t) => {
  t.after(() => (sharedUniforms.uNight.value = 0));
  const atlas = createShadowAtlas(recordingRenderer());
  sharedUniforms.uNight.value = 1;
  for (let z = 0; z <= 200; z += 25) assert.equal(atlas.update(new THREE.Scene(), 0, z, 1), false);
  sharedUniforms.uNight.value = 0.9;
  assert.equal(atlas.update(new THREE.Scene(), 0, 200, 1), true);
});

test('shadow matrix maps the focus to the tile centre with depth inside the range', () => {
  const renderer = recordingRenderer();
  const atlas = createShadowAtlas(renderer);
  atlas.update(new THREE.Scene(), 300, -120, 0.016);

  const projected = new THREE.Vector4(300, 0, -120, 1).applyMatrix4(sharedUniforms.uShadowMatrix.value[1]);
  assert.ok(Math.abs(projected.x / projected.w - 0.5) < 0.01);
  assert.ok(Math.abs(projected.y / projected.w - 0.5) < 0.01);
  const depth = projected.z / projected.w;
  assert.ok(depth > 0 && depth < 1);

  // A tree top towards the sun is closer to the light than the ground under the focus.
  const treeTop = new THREE.Vector4(300 + LOW_SUN.x * 20, 15, -120 + LOW_SUN.z * 20, 1)
    .applyMatrix4(sharedUniforms.uShadowMatrix.value[1]);
  assert.ok(treeTop.z / treeTop.w < depth);
});

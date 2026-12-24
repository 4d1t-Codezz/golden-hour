import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPost } from '../src/render/post.js';
import { LAYER, sharedUniforms } from '../src/render/sharedLighting.js';

/** Runs one frame of the chain without WebGL and returns the last pass's uniforms and the pass count. */
function develop({ night, sunBeams, contactShading }) {
  sharedUniforms.uNight.value = night;
  sharedUniforms.uSunBeams.value = sunBeams;
  const passes = [];
  const fullscreen = { render: (renderer, material) => passes.push(material) };
  // Read back at once (meterSync), so the meter's queries are only created.
  const scenes = [];
  const renderer = {
    getContext: () => ({ createQuery: () => ({}) }),
    readRenderTargetPixels() {},
    render: (scene, { layers }) => scenes.push({ scene, layers: layers.mask }),
  };
  const post = createPost(renderer, fullscreen);
  post.setSize(1280, 720);
  if (contactShading !== undefined) post.setContactShading(contactShading);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 5000);
  post.render({
    scene,
    colorTexture: new THREE.Texture(),
    depthTexture: new THREE.DepthTexture(1280, 720),
    camera,
    invViewProj: new THREE.Matrix4(),
    prevViewProj: new THREE.Matrix4(),
    sunUv: new THREE.Vector2(0.5, 0.5),
    sunVisible: 1,
    time: 0,
    motionBlur: 1,
    grain: 0,
    meterSync: true,
  });
  return { uniforms: passes.at(-1).uniforms, count: passes.length, scenes, camera };
}

test('sun beams light the evening air and lamps the night, and neither costs anything at midday', (t) => {
  t.after(() => {
    sharedUniforms.uNight.value = 0;
    sharedUniforms.uSunBeams.value = 1;
  });
  const evening = develop({ night: 0, sunBeams: 1 });
  assert.ok(evening.uniforms.uVolumetricGain.value > 0);
  assert.equal(evening.uniforms.uSunVisible.value, 1);
  assert.equal(evening.scenes.length, 0, 'no lamps by day');

  const midday = develop({ night: 0, sunBeams: 0 });
  assert.equal(midday.uniforms.uVolumetricGain.value, 0);
  assert.equal(midday.uniforms.uSunVisible.value, 0);
  assert.ok(midday.count < evening.count, 'the march is skipped');
  assert.equal(midday.scenes.length, 0);

  const night = develop({ night: 1, sunBeams: 1 });
  assert.ok(night.uniforms.uVolumetricGain.value > 0);
  assert.equal(night.uniforms.uSunVisible.value, 0, 'the moon has no beams');
  assert.deepEqual(night.scenes.map(({ layers }) => layers), [1 << LAYER.AIR], 'only the lamps are drawn again');
  assert.equal(night.camera.layers.mask, 1 << LAYER.MAIN, 'the camera sees the scene again');
});

test('contact shading darkens what touches, and costs nothing when it is off', (t) => {
  t.after(() => {
    sharedUniforms.uSunBeams.value = 1;
  });
  const hour = { night: 0, sunBeams: 0 };
  const shaded = develop({ ...hour, contactShading: 0.9 });
  const plain = develop({ ...hour, contactShading: 0 });
  assert.ok(shaded.uniforms.tOcclusion.value, 'the last pass receives the shading');
  assert.equal(plain.uniforms.tOcclusion.value, null);
  assert.equal(shaded.count, plain.count + 2, 'the search and its average are skipped');
});

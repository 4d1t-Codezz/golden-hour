import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPost } from '../src/render/post.js';
import { sharedUniforms } from '../src/render/sharedLighting.js';

/** Runs one frame of the chain without WebGL and returns the last pass's uniforms and the pass count. */
function develop({ night, sunBeams, contactShading }) {
  sharedUniforms.uNight.value = night;
  sharedUniforms.uSunBeams.value = sunBeams;
  const passes = [];
  const fullscreen = { render: (renderer, material) => passes.push(material) };
  // Read back at once (meterSync), so the meter's queries are only created.
  const renderer = { getContext: () => ({ createQuery: () => ({}) }), readRenderTargetPixels() {} };
  const post = createPost(renderer, fullscreen);
  post.setSize(1280, 720);
  if (contactShading !== undefined) post.setContactShading(contactShading);
  post.render({
    colorTexture: new THREE.Texture(),
    depthTexture: new THREE.DepthTexture(1280, 720),
    camera: new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 5000),
    invViewProj: new THREE.Matrix4(),
    prevViewProj: new THREE.Matrix4(),
    sunUv: new THREE.Vector2(0.5, 0.5),
    sunVisible: 1,
    time: 0,
    motionBlur: 1,
    grain: 0,
    meterSync: true,
  });
  return { uniforms: passes.at(-1).uniforms, count: passes.length };
}

test('sun beams light the evening air, and cost nothing at midday or at night', (t) => {
  t.after(() => {
    sharedUniforms.uNight.value = 0;
    sharedUniforms.uSunBeams.value = 1;
  });
  const evening = develop({ night: 0, sunBeams: 1 });
  assert.ok(evening.uniforms.uVolumetricColor.value.r > 0);
  assert.equal(evening.uniforms.uSunVisible.value, 1);
  for (const hour of [{ night: 0, sunBeams: 0 }, { night: 1, sunBeams: 1 }]) {
    const { uniforms, count } = develop(hour);
    assert.equal(uniforms.uVolumetricColor.value.r, 0);
    assert.equal(uniforms.uSunVisible.value, 0);
    assert.ok(count < evening.count, 'the march is skipped');
  }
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

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPost } from '../src/render/post.js';
import { sharedUniforms } from '../src/render/sharedLighting.js';

/** Runs one frame of the chain without WebGL and returns the last pass's uniforms and the pass count. */
function develop({ night, sunBeams }) {
  sharedUniforms.uNight.value = night;
  sharedUniforms.uSunBeams.value = sunBeams;
  const passes = [];
  const fullscreen = { render: (renderer, material) => passes.push(material) };
  // Read back at once (meterSync), so the meter's queries are only created.
  const renderer = { getContext: () => ({ createQuery: () => ({}) }), readRenderTargetPixels() {} };
  const post = createPost(renderer, fullscreen);
  post.setSize(1280, 720);
  post.render({
    colorTexture: new THREE.Texture(),
    depthTexture: new THREE.Texture(),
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

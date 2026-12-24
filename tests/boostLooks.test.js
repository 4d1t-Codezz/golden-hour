import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BOOST_LOOKS, boostLookFrom, createBoostEnvelope, vanishingPoint } from '../src/render/boostLooks.js';
import { createPost } from '../src/render/post.js';

test('a look is only chosen together with ?debug', () => {
  assert.equal(boostLookFrom('?debug&boostlook=2'), BOOST_LOOKS.glass);
  for (const search of ['', '?boostlook=2', '?debug', '?debug&boostlook=9', '?debug&boostlook=1.5', '?debug&boostlook=x']) {
    assert.equal(boostLookFrom(search), BOOST_LOOKS.current, search);
  }
});

test('the boost surges when it fires, holds, and ends without a second surge or a jump', () => {
  const envelope = createBoostEnvelope();
  const run = (active, seconds) => {
    const frames = [];
    for (let t = 0; t < seconds; t += 1 / 60) {
      envelope.update(active, 1 / 60);
      frames.push({ level: envelope.level, kick: envelope.kick });
    }
    return frames;
  };
  const firing = run(true, 3);
  const surge = Math.max(...firing.map((frame) => frame.kick));
  assert.ok(surge > 0.8 && surge <= 1, `surge ${surge}`);
  assert.ok(firing.at(-1).level > 0.99 && firing.at(-1).kick < 0.02);
  const ending = run(false, 2);
  assert.ok(ending.every((frame) => frame.kick < 0.02));
  assert.ok(ending.at(-1).level < 0.001);
  const all = [{ level: 0, kick: 0 }, ...firing, ...ending];
  for (let i = 1; i < all.length; i++) {
    assert.ok(Math.abs(all[i].level - all[i - 1].level) < 0.2);
    assert.ok(Math.abs(all[i].kick - all[i - 1].kick) < 0.3);
  }
});

test('the road runs to the horizon, which rises on the screen as the camera looks down', () => {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 5000);
  camera.position.set(40, 3, -900);
  camera.lookAt(40, 3, -800);
  camera.updateMatrixWorld();
  const level = vanishingPoint(camera, new THREE.Vector2()).clone();
  assert.ok(level.distanceTo(new THREE.Vector2(0.5, 0.5)) < 1e-3);
  camera.lookAt(40, 0, -885);
  camera.updateMatrixWorld();
  assert.ok(vanishingPoint(camera, new THREE.Vector2()).y > 0.6);
});

test('the warp draws its own passes only while boosting', () => {
  const passes = [];
  const renderer = { getContext: () => ({ createQuery: () => ({}) }), readRenderTargetPixels() {} };
  const post = createPost(renderer, { render: (_, material) => passes.push(material) });
  post.setSize(1280, 720);
  const count = (look, boost) => {
    passes.length = 0;
    post.setBoostLook(look);
    post.render({
      colorTexture: new THREE.Texture(),
      depthTexture: new THREE.DepthTexture(1280, 720),
      camera: new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 5000),
      invViewProj: new THREE.Matrix4(),
      prevViewProj: new THREE.Matrix4(),
      sunUv: new THREE.Vector2(0.5, 0.5),
      sunVisible: 0,
      time: 0,
      motionBlur: 1,
      grain: 0,
      boost,
      meterSync: true,
    });
    return passes.length;
  };
  const plain = count(BOOST_LOOKS.warp, 0);
  assert.equal(count(BOOST_LOOKS.warp, 1), plain + 2);
  for (const look of [BOOST_LOOKS.glass, BOOST_LOOKS.flame, BOOST_LOOKS.lines]) assert.equal(count(look, 1), plain);
});

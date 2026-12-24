import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createBoostEnvelope, vanishingPoint } from '../src/render/boostEdges.js';

const FRAME = 1 / 60;

function run(envelope, active, seconds, speed = 60) {
  const frames = [];
  for (let t = 0; t < seconds; t += FRAME) {
    envelope.update(active, speed, FRAME);
    const { level, kick, flow } = envelope;
    frames.push({ level, kick, flow });
  }
  return frames;
}

test('the boost surges when it fires, calms within half a second, and ends without a jump', () => {
  const envelope = createBoostEnvelope();
  const firing = run(envelope, true, 3);
  const strongest = firing.reduce((best, frame, i) => (frame.kick > firing[best].kick ? i : best), 0);
  assert.ok(firing[strongest].kick > 0.9 && strongest * FRAME < 0.3, `${firing[strongest].kick} at frame ${strongest}`);
  assert.ok(firing[36].kick < 0.25);
  assert.ok(firing.at(-1).level > 0.99 && firing.at(-1).kick < 0.01);
  const ending = run(envelope, false, 2);
  assert.ok(ending.every((frame) => frame.kick < 0.01), 'no second surge');
  assert.ok(ending.at(-1).level < 0.001);
  const all = [{ level: 0, kick: 0 }, ...firing, ...ending];
  for (let i = 1; i < all.length; i++) {
    assert.ok(Math.abs(all[i].level - all[i - 1].level) < 0.2);
    assert.ok(Math.abs(all[i].kick - all[i - 1].kick) < 0.4);
  }
});

test('the streaks run faster with speed, never jump, and rest while nothing shows', () => {
  const envelope = createBoostEnvelope();
  assert.equal(run(envelope, false, 1).at(-1).flow, 0);
  const pace = (speed) => {
    const before = envelope.flow;
    return run(envelope, true, 1, speed).at(-1).flow - before;
  };
  const slow = pace(40);
  const fast = pace(80);
  assert.ok(fast > slow * 1.5);
  assert.ok(pace(0) > 0, 'boosting at a crawl still moves');
  assert.ok(pace(500) < 2);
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

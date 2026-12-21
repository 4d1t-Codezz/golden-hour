import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector4 } from 'three';
import { LAMP_COUNT, nearestLamps } from '../src/render/nightLights.js';

const slots = () => Array.from({ length: LAMP_COUNT }, () => new Vector4());

test('the nearest lamps are picked and fade out before another replaces them', () => {
  const row = [0, 50, 100, 150, 200, 250].flatMap((z) => [0, 12, z]);
  const lamps = slots();
  nearestLamps(row, 0, 0, lamps);
  assert.deepEqual(lamps.map((lamp) => lamp.z), [0, 50, 100, 150]);
  assert.equal(lamps[0].w, 1);
  // Level with the swap point, the outgoing and incoming lamps are equally far away.
  nearestLamps(row, 0, 100, lamps);
  assert.equal(lamps[3].w, 0);
});

test('missing lamps give no light', () => {
  const lamps = slots();
  nearestLamps([1, 2, 3], 0, 0, lamps);
  assert.deepEqual(lamps.map((lamp) => lamp.w), [1, 0, 0, 0]);
});

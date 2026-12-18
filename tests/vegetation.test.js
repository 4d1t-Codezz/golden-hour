import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectVisible } from '../src/world/vegetationSelect.js';

const positions = new Float32Array([
  0, 10, // ahead, near
  0, -10, // behind, near
  0, 500, // ahead, far but inside radius
  0, -500, // behind, far
  0, 2000, // beyond radius
]);
const options = { radius: 900, nearRadius: 60, cosHalfAngle: Math.cos((100 * Math.PI) / 180) };

test('keeps everything near the car and things ahead within the radius', () => {
  const out = new Uint32Array(5);
  const count = selectVisible(positions, 0, 0, 0, 1, options, out);
  assert.deepEqual(Array.from(out.subarray(0, count)), [0, 1, 2]);
});

test('drops far instances behind the car', () => {
  const out = new Uint32Array(5);
  const count = selectVisible(positions, 0, 0, 0, -1, options, out);
  assert.deepEqual(Array.from(out.subarray(0, count)), [0, 1, 3]);
});

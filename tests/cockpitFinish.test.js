import test from 'node:test';
import assert from 'node:assert/strict';
import { FINISH, finishPixels } from '../src/world/cockpitFinish.js';

const { size } = FINISH;
const pixels = finishPixels();
const channel = (c) => Array.from({ length: size * size }, (_, i) => pixels[i * 4 + c]);
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

test('from afar the relief averages out to a flat surface', () => {
  for (const c of [0, 1]) assert.ok(Math.abs(mean(channel(c)) - 127.5) < 1, `slope ${c}: ${mean(channel(c))}`);
  assert.ok(Math.abs(mean(channel(3)) - 127.5) < 2);
});

test('the relief has creases and tops', () => {
  const heights = channel(2).sort((a, b) => a - b);
  const at = (share) => heights[Math.floor(share * (heights.length - 1))];
  assert.ok(at(0.05) < 60 && at(0.8) > 170, `${at(0.05)} to ${at(0.8)}`);
});

test('the texture repeats without a seam', () => {
  const heights = channel(2);
  const step = (x0, x1) => mean(Array.from({ length: size }, (_, y) => Math.abs(heights[y * size + x0] - heights[y * size + x1])));
  // Compared with other borders between two pebbles' cells, where most creases run.
  const inside = mean([64, 128, 192, 256, 320, 384, 448].map((x) => step(x - 1, x)));
  assert.ok(step(size - 1, 0) < inside * 1.25, `${step(size - 1, 0)} against ${inside}`);
});

test('it is the same on every start', () => {
  assert.deepEqual(finishPixels(), pixels);
});

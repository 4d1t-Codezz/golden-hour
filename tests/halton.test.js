import { test } from 'node:test';
import assert from 'node:assert/strict';
import { halton, jitterSequence } from '../src/core/halton.js';

test('halton base 2 produces the van der Corput sequence', () => {
  assert.deepEqual([1, 2, 3, 4].map((i) => halton(i, 2)), [0.5, 0.25, 0.75, 0.125]);
});

test('halton base 3 produces thirds then ninths', () => {
  const values = [1, 2, 3].map((i) => halton(i, 3));
  assert.ok(Math.abs(values[0] - 1 / 3) < 1e-12);
  assert.ok(Math.abs(values[1] - 2 / 3) < 1e-12);
  assert.ok(Math.abs(values[2] - 1 / 9) < 1e-12);
});

test('jitter sequence has 8 distinct sub-pixel offsets centred on zero', () => {
  const offsets = jitterSequence(8);
  assert.equal(offsets.length, 8);
  for (const [x, y] of offsets) {
    assert.ok(x > -0.5 && x < 0.5 && y > -0.5 && y < 0.5);
  }
  assert.equal(new Set(offsets.map((o) => o.join(','))).size, 8);
});

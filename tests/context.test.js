import test from 'node:test';
import assert from 'node:assert/strict';
import { openGraphics } from '../src/render/context.js';

function mockCanvas(attempts, calls) {
  return {
    getContext(type, options) {
      calls.push([type, options.powerPreference]);
      return attempts.shift();
    },
    cloneNode: () => mockCanvas(attempts, calls),
    replaceWith() {},
  };
}

test('use a working WebGL 2 context without extra requests', async () => {
  const calls = [],
    gl = { isContextLost: () => false };
  const original = mockCanvas([gl], calls);
  const result = await openGraphics(original);
  assert.equal(result.context, gl);
  assert.equal(result.canvas, original);
  assert.deepEqual(calls, [['webgl2', 'default']]);
});

test('recover on a different GPU preference after rejected and lost contexts', async () => {
  const calls = [],
    gl = { isContextLost: () => false };
  const original = mockCanvas([null, { isContextLost: () => true }, gl], calls);
  const result = await openGraphics(original, () => {});
  assert.equal(result.context, gl);
  assert.notEqual(result.canvas, original);
  assert.deepEqual(
    calls.map((c) => c[1]),
    ['default', 'low-power', 'high-performance'],
  );
});

test('leave a fresh canvas for 2D when all WebGL 2 requests fail', async () => {
  const calls = [],
    original = mockCanvas([], calls);
  const result = await openGraphics(original, () => {});
  assert.equal(result.context, null);
  assert.notEqual(result.canvas, original);
  assert.equal(calls.length, 3);
});

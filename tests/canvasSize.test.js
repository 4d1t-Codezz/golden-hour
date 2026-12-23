import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasPixelSize } from '../src/render/canvasSize.js';

test('the CSS size is scaled by the pixel ratio', () => {
  assert.deepEqual(canvasPixelSize(1280, 720, 2, 2), { width: 2560, height: 1440 });
});

test('the pixel ratio is capped', () => {
  assert.deepEqual(canvasPixelSize(1000, 500, 3, 2), { width: 2000, height: 1000 });
});

test('fractional CSS sizes round to the nearest pixel instead of falling a pixel short', () => {
  assert.deepEqual(canvasPixelSize(1279.75, 719.6, 2, 2), { width: 2560, height: 1439 });
});

test('the device-pixel box wins over CSS size times ratio, under the same cap', () => {
  const deviceBox = { inlineSize: 2559, blockSize: 1441 };
  assert.deepEqual(canvasPixelSize(1279.6, 720.4, 2, 2, deviceBox), { width: 2559, height: 1441 });
  assert.deepEqual(canvasPixelSize(1000, 500, 3, 2, { inlineSize: 3000, blockSize: 1500 }), { width: 2000, height: 1000 });
});

test('a collapsed canvas still gets a one-pixel buffer', () => {
  assert.deepEqual(canvasPixelSize(0, 0, 2, 2), { width: 1, height: 1 });
  assert.deepEqual(canvasPixelSize(0, 0, 0, 2, { inlineSize: 0, blockSize: 0 }), { width: 1, height: 1 });
});

test('a canvas over the pixel budget shrinks evenly to fit it', () => {
  const { width, height } = canvasPixelSize(1512, 982, 2, 2, null, 3.7e6);
  assert.ok(width * height <= 3.7e6 * 1.001, `${width}x${height}`);
  assert.ok(width * height > 3.7e6 * 0.99, `${width}x${height}`);
  assert.ok(Math.abs(width / height - 1512 / 982) < 0.002);
  assert.deepEqual(canvasPixelSize(1512, 982, 2, 2, { inlineSize: 3024, blockSize: 1964 }, 3.7e6), { width, height });
});

test('a canvas inside the pixel budget keeps every device pixel', () => {
  assert.deepEqual(canvasPixelSize(1280, 720, 2, 2, null, 3.7e6), { width: 2560, height: 1440 });
});

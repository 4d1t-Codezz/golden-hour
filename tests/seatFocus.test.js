import test from 'node:test';
import assert from 'node:assert/strict';
import { SEAT_FOCUS, focusRadius } from '../src/render/seatFocus.js';

test('from the seat the nearest parts are the softest, and the road beyond the car is sharp', () => {
  const [rim, dashboard, bonnet] = [0.45, 0.85, 1.6].map((metres) => focusRadius(metres));
  assert.ok(rim > dashboard && dashboard > bonnet && bonnet > 0);
  assert.equal(focusRadius(SEAT_FOCUS.sharpFrom), 0);
  assert.equal(focusRadius(40), 0);
  assert.equal(focusRadius(0.05), SEAT_FOCUS.widest);
});

test('the blur is barely felt at the wheel, where leather and stitches must stay visible', () => {
  // On a picture 1290 pixels high.
  const pixels = focusRadius(0.45) * 1290;
  assert.ok(pixels > 0.5 && pixels < 2, `${pixels} pixels`);
});

test('the instruments are sharp', () => {
  assert.equal(focusRadius(0.75, true), 0);
  assert.equal(focusRadius(0.3, true), 0);
});

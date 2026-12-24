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

test('the instruments stay easy to read', () => {
  // Their smallest text is some 14 pixels high on a picture of 1290.
  assert.ok(focusRadius(0.75, true) * 1290 < 1.5);
});

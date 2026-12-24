import test from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../src/game/input.js';
import { createVehicle, stepVehicle } from '../src/game/vehicle.js';
import { upcomingBend } from '../src/game/bends.js';

test('a tap between frames registers once and recentres', () => {
  globalThis.HTMLElement = class {};
  try {
    const handlers = {};
    const input = createInput({
      addEventListener: (name, fn) => {
        handlers[name] = fn;
      },
    });
    const event = { code: 'KeyD', preventDefault() {} };
    handlers.keydown(event);
    handlers.keyup(event);
    // Back to the centre without a jump, yet soon: within 0.15 s.
    const steers = Array.from({ length: 9 }, () => input.controls(1 / 60, 20).steer);
    assert.ok(steers[0] > 0);
    assert.ok(steers.every((steer, i) => i === 0 || steer === 0 || steer < steers[i - 1]), steers.join(' '));
    assert.equal(steers.at(-1), 0);
    handlers.keydown(event);
    handlers.blur();
    assert.equal(input.controls().steer, 0);
  } finally {
    delete globalThis.HTMLElement;
  }
});

test('keyboard steering turns the car both ways at road speed', () => {
  for (const sign of [-1, 1]) {
    const car = createVehicle(0, 0, 0);
    for (let i = 0; i < 180; i++) stepVehicle(car, { throttle: 1 }, 1 / 60);
    assert.ok(car.speed > 15);
    for (let i = 0; i < 30; i++) stepVehicle(car, { steer: sign }, 1 / 60);
    assert.ok(-sign * car.heading > 0.1);
    assert.ok(-sign * car.x > 0.4);
  }
});

test('bend advice wraps over the line, accounts for speed and respects turn direction', () => {
  const track = {
    length: 1000,
    pieces: [
      { start: 10, radius: 50, angle: -45 },
      { start: 120, radius: 100, angle: 80 },
    ],
  };
  assert.equal(upcomingBend(track, 990, 0), null);
  assert.equal(upcomingBend(track, 990, 15).brake, false);
  assert.deepEqual(upcomingBend(track, 990, 30), { distance: 20, target: 20, left: false, brake: true });
  assert.equal(upcomingBend(track, 70, 28).left, true);
});

test('touch pedals and steering can be held together, then cleared on pause', () => {
  const input = createInput({ addEventListener() {} });
  input.touch('KeyA', true);
  input.touch('KeyW', true);
  const controls = input.controls();
  assert.ok(controls.steer < 0 && controls.throttle > 0);
  input.reset();
  assert.equal(input.isDriving(), false);
});

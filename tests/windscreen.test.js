import test from 'node:test';
import assert from 'node:assert/strict';
import { createRaindrops, runningSpeed } from '../src/game/raindrops.js';
import { alongArm, armAngle, createWipers, wiperLayout } from '../src/game/wipers.js';
import { COCKPITS } from '../src/world/cockpits/index.js';
import { windscreenShape } from '../src/world/windscreenShape.js';

const FRAME = 1 / 60;
const PARKED = { arms: [], travel: 0, previous: 0 };
const cars = Object.entries(COCKPITS).filter(([, { fit }]) => !fit.open);
const shape = windscreenShape(COCKPITS.c8.fit);

/** The same numbers every time. */
function dice(seed = 1) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}
const living = ({ radius }) => [...radius.keys()].filter((i) => radius[i] > 0);

test('the glass of every car spans its fit and faces up and forward', () => {
  for (const [name, { fit }] of cars) {
    const glass = windscreenShape(fit);
    const { base, baseSide } = fit.screen;
    const near = (a, b) => assert.ok(a.every((value, i) => Math.abs(value - b[i]) < 0.02), `${name}: ${a} is not ${b}`);
    near(glass.place(0, 0), [0, ...base]);
    near(glass.place(baseSide[0], 0), baseSide);
    near(glass.place(-baseSide[0], 0), [-baseSide[0], baseSide[1], baseSide[2]]);
    const [, up, ahead] = glass.normal(0.2, glass.height / 2);
    assert.ok(up > 0.3 && ahead > 0.1, `${name}: outward`);
  }
});

test('the wipers of every car stay on the glass and clear the driver\'s view', () => {
  for (const [name, { fit }] of cars) {
    const glass = windscreenShape(fit);
    const arms = wiperLayout(glass, fit.wipers);
    for (const arm of arms) {
      for (const travel of [0, 0.25, 0.5, 0.75, 1]) {
        const [x, y] = alongArm(arm, armAngle(arm, travel), arm.to);
        assert.ok(y < glass.height && Math.abs(x) < glass.half(Math.max(0, y)), `${name}: tip at ${x}, ${y}`);
      }
    }
    // Straight ahead of the eyes, on the glass.
    let y = 0;
    while (glass.place(fit.eye[0], y)[1] < fit.eye[1] - 0.03) y += 0.005;
    const isSwept = arms.some((arm) => {
      const [across, up] = [arm.pivot[0] - fit.eye[0], y - arm.pivot[1]];
      const [away, angle] = [Math.hypot(across, up), Math.atan2(up, across)];
      return away > arm.from && away < arm.to && angle > arm.park && angle < arm.end;
    });
    assert.ok(isSwept, `${name}: the driver looks through swept glass`);
  }
});

test('the wipers rest while it is dry, sweep in rain, faster the harder it falls, and finish their stroke', () => {
  const sweeps = (rain, seconds) => {
    const wipers = createWipers();
    let count = 0;
    for (let t = 0; t < seconds; t += FRAME) {
      const before = wipers.state.travel;
      if (wipers.update(FRAME, rain).travel > 0.5 && before <= 0.5) count++;
    }
    return count;
  };
  assert.equal(sweeps(0, 30), 0);
  assert.ok(sweeps(0.2, 30) >= 3);
  assert.ok(sweeps(1, 30) > 2 * sweeps(0.2, 30));

  const wipers = createWipers();
  while (wipers.state.travel < 0.5) wipers.update(FRAME, 1);
  let highest = 0;
  for (let i = 0; i < 120; i++) highest = Math.max(highest, wipers.update(FRAME, 0).travel);
  assert.ok(highest > 0.99, 'it goes on to the top');
  assert.equal(wipers.state.travel, 0, 'and comes to rest');
});

test('drops stick while small, run down at a standstill and up the glass at speed', () => {
  assert.equal(runningSpeed(0.001, 0), 0);
  assert.ok(runningSpeed(0.004, 0) < 0);
  assert.ok(runningSpeed(0.002, 40) > 0.1);
  assert.equal(runningSpeed(0.004, 17), 0, 'wind and weight cancel');
});

test('rain gathers on the glass up to a limit, and dries off it when it stops', () => {
  const rain = createRaindrops(shape, 600, dice());
  const step = (amount, seconds) => {
    for (let t = 0; t < seconds; t += FRAME) rain.update(FRAME, { rain: amount, speed: 30, ...PARKED });
    return living(rain.drops);
  };
  assert.equal(step(0, 1).length, 0);
  const wet = step(1, 1);
  assert.ok(wet.length > 200);
  for (const i of step(1, 6)) {
    assert.ok(rain.drops.y[i] >= 0 && rain.drops.y[i] <= shape.height && Math.abs(rain.drops.x[i]) <= shape.half(rain.drops.y[i]));
  }
  assert.ok(living(rain.drops).length <= 600);
  assert.equal(step(0, 16).length, 0);
});

test('a drop that runs takes in those in its way and leaves smaller ones behind', () => {
  const rain = createRaindrops(shape, 400, dice(7));
  for (let i = 0; i < 90; i++) rain.update(FRAME, { rain: 1, speed: 38, ...PARKED });
  const { radius, vy } = rain.drops;
  const running = living(rain.drops).filter((i) => vy[i] > 0.05);
  assert.ok(running.length > 0, 'some run up');
  const mean = (list) => list.reduce((sum, i) => sum + radius[i], 0) / list.length;
  assert.ok(mean(running) > 1.5 * mean(living(rain.drops).filter((i) => vy[i] === 0)));
});

test('a wiper takes every drop between its two places and none beyond its reach', () => {
  const rain = createRaindrops(shape, 900, dice(3));
  for (let i = 0; i < 60; i++) rain.update(FRAME, { rain: 1, speed: 17, ...PARKED });
  const [arm] = wiperLayout(shape, 'single');
  const polar = (i) => [Math.hypot(arm.pivot[0] - rain.drops.x[i], rain.drops.y[i] - arm.pivot[1]), Math.atan2(rain.drops.y[i] - arm.pivot[1], arm.pivot[0] - rain.drops.x[i])];
  const beyond = living(rain.drops).filter((i) => polar(i)[0] > arm.to + 0.01).length;
  rain.update(0, { rain: 0, speed: 17, arms: [arm], travel: 0.6, previous: 0.1 });
  const [low, high] = [armAngle(arm, 0.1), armAngle(arm, 0.6)];
  const left = living(rain.drops).map(polar);
  assert.ok(!left.some(([away, angle]) => away > arm.from && away < arm.to && angle > low && angle < high));
  assert.equal(left.filter(([away]) => away > arm.to + 0.01).length, beyond);
});

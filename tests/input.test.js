import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDeadzone, controlsFromGamepad, controlsFromKeys, filterControls, mergeControls, rumbleFor } from '../src/game/input.js';

test('no keys held means no controls', () => {
  assert.deepEqual(controlsFromKeys(new Set()), { throttle: 0, brake: 0, steer: 0, handbrake: false });
});

test('WASD and arrows map to the same controls; right steers positive', () => {
  assert.deepEqual(controlsFromKeys(new Set(['KeyW', 'KeyD'])), { throttle: 1, brake: 0, steer: 1, handbrake: false });
  assert.deepEqual(controlsFromKeys(new Set(['ArrowDown', 'ArrowLeft', 'Space'])), {
    throttle: 0,
    brake: 1,
    steer: -1,
    handbrake: true,
  });
});

test('opposite steering keys cancel out', () => {
  assert.equal(controlsFromKeys(new Set(['KeyA', 'ArrowRight'])).steer, 0);
});

const pad = ({ stick = 0, rt = 0, lt = 0, a = false, connected = true } = {}) => ({
  connected,
  axes: [stick, 0, 0, 0],
  buttons: Array.from({ length: 16 }, (_, i) => {
    const value = i === 7 ? rt : i === 6 ? lt : i === 0 && a ? 1 : 0;
    return { value, pressed: value > 0.5 };
  }),
});

test('deadzone removes stick noise and still reaches full scale', () => {
  assert.equal(applyDeadzone(0.05, 0.12), 0);
  assert.equal(applyDeadzone(-1, 0.12), -1);
  assert.ok(Math.abs(applyDeadzone(0.56, 0.12) - 0.5) < 1e-9);
});

test('gamepad maps stick to steer, triggers to pedals and A to handbrake', () => {
  assert.equal(controlsFromGamepad(pad()), null, 'an idle pad does not take over');
  assert.equal(controlsFromGamepad(pad({ rt: 1, connected: false })), null);
  const controls = controlsFromGamepad(pad({ stick: 1, rt: 0.8, lt: 0.3, a: true }));
  assert.equal(controls.steer, 1);
  assert.ok(controls.throttle > 0.75 && controls.throttle <= 0.8);
  assert.ok(controls.brake > 0.2 && controls.brake <= 0.3);
  assert.equal(controls.handbrake, true);
  const gentle = controlsFromGamepad(pad({ stick: -0.5 }));
  assert.ok(gentle.steer < 0 && gentle.steer > -0.45, 'centre of the stick is finer than linear');
});

test('keyboard and gamepad merge: larger pedal wins, the stick steers when no key does', () => {
  const keys = { throttle: 0, brake: 1, steer: 0, handbrake: false };
  const merged = mergeControls(keys, { throttle: 0.6, brake: 0.2, steer: -0.4, handbrake: true });
  assert.deepEqual(merged, { throttle: 0.6, brake: 1, steer: -0.4, handbrake: true, analogSteer: true });
  assert.equal(mergeControls({ ...keys, steer: 1 }, { throttle: 0, brake: 0, steer: -0.4, handbrake: false }).steer, 1);
  assert.equal(mergeControls(keys, null).analogSteer, false);
});

const settle = (raw, seconds, speed = 0, start = { throttle: 0, brake: 0, steer: 0 }) => {
  let state = start;
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) state = filterControls(state, raw, 1 / 60, speed);
  return state;
};

test('keyboard steering ramps in, more slowly at speed, and recentres faster', () => {
  const right = { throttle: 0, brake: 0, steer: 1, handbrake: false, analogSteer: false };
  const parked = settle(right, 0.1, 0);
  const fast = settle(right, 0.1, 60);
  assert.ok(parked.steer > 0.3 && parked.steer < 1);
  assert.ok(fast.steer < parked.steer * 0.6);
  assert.equal(settle(right, 1, 0).steer, 1);

  const centre = { ...right, steer: 0 };
  const released = settle(centre, 0.1, 60, { throttle: 0, brake: 0, steer: 1 });
  assert.ok(1 - released.steer > fast.steer, 'unwinding is quicker than winding on');
});

test('a released key lets the wheel run back to the middle and settle there, instead of snapping', () => {
  const centre = { throttle: 0, brake: 0, steer: 0, handbrake: false, analogSteer: false };
  let state = { throttle: 0, brake: 0, steer: 1 };
  const steps = [];
  for (let i = 0; i < 60; i++) {
    const next = filterControls(state, centre, 1 / 60, 45);
    steps.push(state.steer - next.steer);
    state = next;
  }
  assert.ok(Math.max(...steps) < 0.11, 'no jerk');
  const lastMoves = steps.filter((step) => step > 0).slice(-4);
  assert.ok(lastMoves.every((step) => step < 0.04), 'it slows down before the middle');
  assert.equal(state.steer, 0);
  assert.ok(steps.findIndex((step) => step === 0) < 0.5 * 60, 'but it is back within half a second');
});

test('keyboard pedals take a short ramp; analogue stick is lightly smoothed', () => {
  const floor = { throttle: 1, brake: 0, steer: 0, handbrake: false, analogSteer: false };
  const first = filterControls({ throttle: 0, brake: 0, steer: 0 }, floor, 1 / 60);
  assert.ok(first.throttle > 0 && first.throttle < 0.2);
  assert.equal(settle(floor, 0.3).throttle, 1);

  const stick = { throttle: 0, brake: 0, steer: 0.5, handbrake: false, analogSteer: true };
  const smoothed = settle(stick, 0.3);
  assert.ok(Math.abs(smoothed.steer - 0.5) < 0.01);
});

test('rumble: nothing when the car is clean, a strong kick for a crash, a light buzz for a scrape', () => {
  assert.equal(rumbleFor(0, 0), null);
  assert.equal(rumbleFor(0.3, 0.2), null, 'contact noise stays silent');
  const crash = rumbleFor(20, 0);
  assert.equal(crash.strong, 1);
  assert.ok(crash.duration >= 150);
  const tap = rumbleFor(4, 0);
  assert.ok(tap.strong > 0 && tap.strong < crash.strong);
  const scrape = rumbleFor(0, 12);
  assert.equal(scrape.strong, 0);
  assert.ok(scrape.weak > 0 && scrape.weak <= 1);
  assert.ok(scrape.duration < crash.duration);
});

test('rumble: gripping tyres are silent, sliding ones buzz faintly and more the further they slide', () => {
  assert.equal(rumbleFor(0, 0, 0.2), null);
  const braking = rumbleFor(0, 0, 0.35);
  const slide = rumbleFor(0, 0, 0.9);
  assert.equal(braking.strong, 0);
  assert.ok(braking.weak > 0 && braking.weak < slide.weak && slide.weak < 0.5);
  assert.deepEqual(rumbleFor(20, 0, 0.9), rumbleFor(20, 0), 'a crash is not masked by the tyres');
});

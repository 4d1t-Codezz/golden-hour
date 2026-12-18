import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLapTimer } from '../src/ui/lapTimer.js';

const LENGTH = 1000;

/** Drives the timer forward at `speed` m/s from `s0` for `seconds`, in 0.1 s steps. */
function drive(timer, { from, speed, seconds, startTime }) {
  let s = from;
  let t = startTime;
  for (let i = 0; i < Math.round(seconds * 10); i++) {
    t += 0.1;
    s = (((s + speed * 0.1) % LENGTH) + LENGTH) % LENGTH;
    timer.update(s, t);
  }
  return { s, t };
}

test('a standing start just after the line times the first lap', () => {
  const timer = createLapTimer(LENGTH);
  timer.update(5, 0);
  assert.equal(timer.state(0).outLap, false);
  drive(timer, { from: 5, speed: 50, seconds: 20.2, startTime: 0 });
  const state = timer.state(20.2);
  assert.equal(state.lap, 2);
  assert.ok(Math.abs(state.lastLap - 20) < 0.25, String(state.lastLap));
  assert.equal(state.bestLap, state.lastLap);
});

test('starting mid-track gives an untimed out lap until the line', () => {
  const timer = createLapTimer(LENGTH);
  timer.update(500, 0);
  assert.equal(timer.state(0).outLap, true);
  const { s, t } = drive(timer, { from: 500, speed: 50, seconds: 11, startTime: 0 });
  const state = timer.state(t);
  assert.equal(state.outLap, false);
  assert.equal(state.lastLap, null);
  assert.ok(state.current < 1.5, String(state.current));
  drive(timer, { from: s, speed: 50, seconds: 20, startTime: t });
  assert.ok(Math.abs(timer.state(t + 20).lastLap - 20) < 0.25);
});

test('reversing over the line does not count a lap', () => {
  const timer = createLapTimer(LENGTH);
  timer.update(10, 0);
  let { s, t } = drive(timer, { from: 10, speed: -20, seconds: 2, startTime: 0 });
  ({ s, t } = drive(timer, { from: s, speed: 20, seconds: 2, startTime: t }));
  assert.equal(timer.state(t).lastLap, null);
  assert.equal(timer.state(t).lap, 1);
});

test('a teleport (reset to track) is ignored rather than counted as progress', () => {
  const timer = createLapTimer(LENGTH);
  timer.update(5, 0);
  timer.update(990, 1);
  timer.update(10, 2);
  assert.equal(timer.state(2).lastLap, null);
});

test('best lap keeps the fastest and penalties add to the running lap', () => {
  const timer = createLapTimer(LENGTH);
  timer.update(1, 0);
  let { s, t } = drive(timer, { from: 1, speed: 50, seconds: 20, startTime: 0 });
  timer.addPenalty(5);
  ({ s, t } = drive(timer, { from: s, speed: 50, seconds: 20, startTime: t }));
  const state = timer.state(t);
  assert.ok(Math.abs(state.lastLap - 25) < 0.25, String(state.lastLap));
  assert.ok(Math.abs(state.bestLap - 20) < 0.25, String(state.bestLap));
});

test('reset clears the session but keeps the best lap', () => {
  const timer = createLapTimer(LENGTH);
  timer.update(1, 0);
  drive(timer, { from: 1, speed: 50, seconds: 21, startTime: 0 });
  const best = timer.state(21).bestLap;
  timer.reset();
  timer.update(400, 30);
  const state = timer.state(30);
  assert.equal(state.lap, 1);
  assert.equal(state.lastLap, null);
  assert.equal(state.bestLap, best);
  assert.equal(state.outLap, true);
});

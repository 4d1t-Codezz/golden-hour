import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TravelTrigger, CubeFaceCycler } from '../src/core/schedule.js';

test('travel trigger fires on the first update and then every step metres', () => {
  const trigger = new TravelTrigger(5.5);
  assert.equal(trigger.update(0, 0), true);
  assert.equal(trigger.update(5, 0), false);
  assert.equal(trigger.update(5.6, 0), true);
  assert.equal(trigger.update(8, 0), false);
});

test('travel trigger can be forced', () => {
  const trigger = new TravelTrigger(25);
  trigger.update(0, 0);
  trigger.force();
  assert.equal(trigger.update(0, 0), true);
});

test('cube face cycler visits all six faces in order', () => {
  const cycler = new CubeFaceCycler();
  assert.deepEqual(Array.from({ length: 7 }, () => cycler.next()), [0, 1, 2, 3, 4, 5, 0]);
});

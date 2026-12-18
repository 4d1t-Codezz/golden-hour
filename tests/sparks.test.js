import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPARKS, createSparkPool, createSparks, emitSparks, sparkCount, sparkHeat, stepSparks } from '../src/render/sparks.js';

const seeded = (seed = 7) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const car = { y: 10, vx: 40, vz: 0 };
const scrape = (slideSpeed, speed = 0) => ({ pointX: 5, pointZ: 2, normalX: 0, normalZ: -1, slideSpeed, speed });

test('a gentle touch sheds nothing; a fast slide sheds a stream that grows with speed', () => {
  assert.equal(sparkCount(SPARKS.slideThreshold * 0.8, 0, 1 / 60), 0);
  const slow = sparkCount(10, 0, 1);
  const fast = sparkCount(40, 0, 1);
  assert.ok(slow > 0 && fast > slow);
  assert.ok(sparkCount(1000, 0, 1) <= SPARKS.maxRate);
  // A hard hit adds a burst on top.
  assert.ok(sparkCount(0, 10, 1 / 60) >= 40);
});

test('fractional counts carry over, so a slow stream still emits over several steps', () => {
  const pool = createSparkPool();
  const random = seeded();
  let total = 0;
  for (let i = 0; i < 60; i++) total += emitSparks(pool, scrape(SPARKS.slideThreshold + 1), car, 1 / 60, random);
  assert.equal(total, Math.floor(SPARKS.perSlideSpeed * 1 + 1e-9));
});

test('sparks trail along with the car, rise, fall under gravity and die out', () => {
  const pool = createSparkPool();
  const random = seeded();
  const emitted = emitSparks(pool, scrape(30), car, 0.1, random);
  assert.ok(emitted > 0);
  for (let i = 0; i < emitted; i++) {
    assert.ok(pool.velocity[i * 3] > 0, 'carried in the direction of travel');
    assert.ok(pool.velocity[i * 3 + 1] > 0, 'thrown upward');
    assert.ok(Math.abs(pool.position[i * 3 + 1] - car.y - SPARKS.contactHeight) < 0.1);
  }
  const startY = pool.velocity[1];
  stepSparks(pool, 0.1);
  assert.ok(pool.velocity[1] < startY, 'gravity');
  let alive = emitted;
  for (let t = 0; t < 1 && alive > 0; t += 1 / 60) alive = stepSparks(pool, 1 / 60, () => car.y);
  assert.equal(alive, 0);
  for (let i = 0; i < emitted; i++) assert.ok(pool.position[i * 3 + 1] >= car.y - 1e-6, 'never below the ground');
});

test('heat runs from white-hot to nothing over a spark life', () => {
  assert.equal(sparkHeat(0, 0.5), 1);
  assert.ok(sparkHeat(0.25, 0.5) > 0 && sparkHeat(0.25, 0.5) < 1);
  assert.equal(sparkHeat(0.5, 0.5), 0);
});

test('the point cloud only draws while sparks are alive', () => {
  const sparks = createSparks();
  assert.equal(sparks.mesh.visible, false);
  sparks.emit(scrape(30), car, 0.1);
  sparks.update(1 / 60, 1080);
  assert.equal(sparks.mesh.visible, true);
  for (let i = 0; i < 60; i++) sparks.update(1 / 60, 1080);
  assert.equal(sparks.mesh.visible, false);
});

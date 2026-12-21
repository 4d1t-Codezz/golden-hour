import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { createTraffic } from '../src/game/traffic.js';
import { sessionSettings, clockLabel } from '../src/game/session.js';
import { createCollision, reflectVelocity } from '../src/game/collision.js';

const track = createHoustonTrack();
test('Houston defaults to dusk and handles invalid or out of range saved settings', () => {
  assert.equal(clockLabel(sessionSettings(null).hour), '19:00');
  assert.deepEqual(sessionSettings({ hour: 24, density: -10, sky: 'bad', pace: 137 }), {
    hour: 23.5,
    density: 0,
    sky: 'clear',
    pace: 135,
  });
  assert.equal(clockLabel(0.5), '00:30');
});
test('Houston loop uses five through lanes with a clear spawn and an empty-road option', () => {
  assert.equal(track.sections.length, 3);
  assert.ok(track.length > 29500 && track.length < 30100);
  assert.equal(createTraffic(track, 20, true, { density: 0 }).cars.length, 0);
  const fleet = createTraffic(track, 20, true, { density: 100 });
  assert.equal(new Set(fleet.cars.map((c) => c.lane)).size, 5);
  for (const c of fleet.cars) {
    assert.ok(Math.abs(c.lateral) + c.halfX < track.boundsAt(c.s).left);
    assert.ok(Math.abs(c.s - 20) > 15);
  }
});
test('a close pass scores once and a collision ends the chain', () => {
  const fleet = createTraffic(track, 20, true);
  const c = fleet.cars.find((c) => c.lane === 2);
  const player = { ...track.lanePose(c.s - 1, 3.7), speed: 40 };
  fleet.update(0, player);
  Object.assign(player, track.lanePose(c.s + 1, 3.7));
  fleet.update(0.016, player);
  const score = fleet.score();
  assert.equal(score.chain, 1);
  assert.ok(score.points > 0);
  fleet.update(0.016, player);
  assert.equal(fleet.score().points, score.points);
  fleet.crash();
  assert.equal(fleet.score().chain, 0);
});
test('rear-end impact responds to relative speed', () => {
  const collision = createCollision({ applyImpulse: reflectVelocity });
  const player = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: 30, speed: 30, lateralSpeed: 0 };
  const other = { x: 0, y: 0, z: 4, heading: 0, vx: 0, vz: 20, speed: 20, halfX: 0.91, halfZ: 2.23, kind: 'traffic' };
  const impacts = collision.step(player, 1 / 60, [other]);
  assert.equal(impacts.length, 1);
  assert.ok(player.speed > 15 && player.speed <= 20);
});

test('Houston exit widens only the right side and rejoins the mainline smoothly', () => {
  const start = 12860;
  assert.equal(track.boundsAt(start).right, track.halfWidth);
  assert.equal(track.boundsAt(start + 220).right, track.halfWidth + 12);
  assert.equal(track.boundsAt(start + 220).left, track.halfWidth);
  assert.equal(track.boundsAt(start + 530).right, track.halfWidth);
  const exitPose = track.lanePose(start + 250, track.halfWidth + 8);
  const point = track.project(exitPose.x, exitPose.z);
  assert.ok(Math.abs(point.lateral) > track.halfWidth);
  assert.ok(point.lateral < track.boundsAt(point.s).right);
  assert.ok(Math.abs(point.height - exitPose.y) < 0.08);
});

test('room traffic agrees across clients regardless of their local position and tick history', () => {
  const one = createTraffic(track, 13000, true);
  const two = createTraffic(track, 13000, true);
  one.update(0.016, { ...track.lanePose(12990), speed: 24 }, 8.12);
  const a = one.update(0.017, { ...track.lanePose(13000), speed: 33 }, 8.64);
  const b = two.update(0.042, { ...track.lanePose(13038), speed: 44 }, 8.64);
  const shared = a.filter((car) => b.some((other) => other.id === car.id));
  assert.ok(shared.length > 15);
  for (const car of shared) {
    const other = b.find((other) => other.id === car.id);
    assert.equal(other.s, car.s);
    assert.equal(other.x, car.x);
    assert.equal(other.z, car.z);
  }
});

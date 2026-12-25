import test from 'node:test';
import assert from 'node:assert/strict';
import { MOUNTS, createDriverHead, createSeat, createSteeringWheel, dialRpmFor, driverFov, instrumentReading, steeringWheelAngle } from '../src/game/driverView.js';

const FRAME = 1 / 60;
const sameView = (a, b) => Object.keys(b).every((key) => a[key] === b[key]);
const settle = (head, vehicle, pitch = 0, roll = 0) => {
  let view;
  for (let i = 0; i < 300; i++) view = head.update(vehicle, pitch, roll, FRAME);
  return { ...view };
};

test('the view at the wheel follows the setting but never gets cramped or fish-eyed', () => {
  assert.equal(driverFov(42), 53);
  assert.ok(driverFov(50) > driverFov(42));
  assert.equal(driverFov(35) >= 50, true);
  assert.equal(driverFov(75), 56);
});

test('the driver looks into the bend and the head sways out of it', () => {
  const right = settle(createDriverHead(), { yawRate: 0.3, latG: 1 });
  assert.ok(right.yaw < -0.03, 'yaw is to the left, so a right-hand bend turns it negative');
  assert.ok(right.x > 0.005 && right.x <= 0.03, 'the head goes left');
  const left = settle(createDriverHead(), { yawRate: -0.3, latG: -1 });
  assert.equal(left.yaw, -right.yaw);
  assert.ok(Math.abs(settle(createDriverHead(), { yawRate: 9 }).yaw) < 0.12, 'a spin does not turn the head right round');
});

test('braking carries the head forward, acceleration presses it back', () => {
  assert.ok(settle(createDriverHead(), { longG: -1 }).z > 0.01);
  assert.ok(settle(createDriverHead(), { longG: 0.6 }).z < -0.005);
});

test('the neck damps a jolt of the body and follows it when it lasts', () => {
  const head = createDriverHead();
  const level = head.update({}, 0, 0, FRAME).pitch;
  const jolted = head.update({}, 0.04, 0.04, FRAME);
  assert.ok(jolted.pitch - level < 0.04 * 0.25);
  const lasting = settle(head, {}, 0.04, 0.04);
  assert.ok(Math.abs(lasting.pitch - level - 0.04) < 1e-9);
  assert.ok(lasting.roll > 0 && lasting.roll < 0.04, 'part of the roll shows as the cabin tilting');
});

test('at rest the view stands perfectly still, and after a reset it starts there', () => {
  const head = createDriverHead();
  settle(head, { yawRate: 0.3, latG: 1 });
  const rest = settle(head, {});
  assert.ok(sameView(head.update({}, 0, 0, FRAME), rest));
  settle(head, { yawRate: 0.3, latG: 1 });
  head.reset();
  assert.ok(sameView(head.update({}, 0, 0, FRAME), rest));
});

/** Turns a wheel for so many seconds; returns its angle after each frame. */
const turnFor = (wheel, steerAngle, speed, seconds) =>
  Array.from({ length: Math.round(seconds * 60) }, () => wheel.update({ steerAngle, speed }, 1 / 60));
const quickest = (angles) => Math.max(...angles.slice(1).map((angle, i) => Math.abs(angle - angles[i]) * 60));

test('the steering wheel is turned by hands: never in a jerk, neither in nor back', () => {
  const wheel = createSteeringWheel();
  const wound = turnFor(wheel, 0.147, 45, 1.2);
  const back = turnFor(wheel, 0, 45, 1.2);
  // A quick driver turns a wheel by about a turn a second.
  assert.ok(quickest([0, ...wound]) < 2 * Math.PI, `winds on at ${quickest(wound)} rad/s`);
  assert.ok(quickest([wound.at(-1), ...back]) < 2 * Math.PI, `lets go at ${quickest(back)} rad/s`);
  const firstStep = Math.max(wound[0], wound.at(-1) - back[0]) * 60;
  assert.ok(firstStep < 0.5 * quickest(wound), 'it gathers speed instead of starting with it');
  assert.ok(wound.every((angle) => angle <= wound.at(-1) + 0.01) && back.every((angle) => angle > -0.01), 'without swinging past');
  assert.ok(Math.abs(back.at(-1)) < 0.01, 'and it comes back to the middle');
});

test('the faster the car, the less its driver turns the wheel for the same bend of the front wheels', () => {
  const [parked, fast] = [0, 45].map((speed) => turnFor(createSteeringWheel(), 0.1, speed, 2).at(-1));
  assert.ok(parked > 1.2 && fast < parked * 0.65 && fast > 0.3, `${parked} and ${fast}`);
});

test('the steering wheel turns with the front wheels, up to its lock', () => {
  assert.equal(steeringWheelAngle(0), 0);
  assert.ok(steeringWheelAngle(0.1) > 1);
  assert.equal(steeringWheelAngle(-0.1), -steeringWheelAngle(0.1));
  assert.ok(steeringWheelAngle(5) < 8);
});

test('the instruments read whole mph, the gear and the revs', () => {
  assert.deepEqual(instrumentReading({ speed: 44.704, gear: 4, rpm: 4500 }, 9000), { speed: '100', gear: '4', revs: 0.5 });
  assert.equal(instrumentReading({ speed: -2, gear: -1, rpm: 900 }, 9000).gear, 'R');
  assert.equal(instrumentReading({ speed: 0, gear: 0, rpm: 99999 }, 9000).gear, 'N');
  assert.equal(instrumentReading({ speed: 0, gear: 0, rpm: 99999 }, 9000).revs, 1);
  const electric = { speed: 20, gear: 1, rpm: 6000, spec: { electric: {}, gears: 1, peakTorque: 1000, peakPower: 200000 * Math.PI } };
  assert.deepEqual(instrumentReading({ ...electric, engineLoad: 0.5 }, 9000), { speed: '45', gear: 'D', revs: 0.5 });
  assert.equal(instrumentReading({ ...electric, engineLoad: -0.3 }, 9000).revs, 0, 'no power while it brakes itself');
});

test('the rev counter ends on a whole thousand past the redline', () => {
  for (const redline of [6600, 7200, 8000, 8700, 9000, 11000]) {
    assert.equal(dialRpmFor(redline) % 1000, 0);
    assert.ok(dialRpmFor(redline) > redline && dialRpmFor(redline) < redline + 1700);
  }
});

test('the seat shakes a little more the faster the car goes, by millimetres, and stands still with it', () => {
  const range = (vehicle) => {
    const seat = createSeat();
    let most = 0;
    for (let i = 0; i < 600; i++) most = Math.max(most, Math.abs(seat.update(vehicle, FRAME)));
    return most;
  };
  const [slow, fast] = [range({ speed: 12 }), range({ speed: 55 })];
  assert.equal(range({ speed: 0, rpm: 900, redline: 9000 }), 0);
  assert.ok(slow > 0 && fast > 2 * slow, `${slow} and ${fast}`);
  assert.ok(fast > 0.0004 && fast < 0.003, `${fast} m`);
});

test('the seat gives way when the body jumps, and comes back', () => {
  const seat = createSeat();
  seat.update({ body: { heave: 0 } }, FRAME);
  assert.ok(seat.update({ body: { heave: 0.03 } }, FRAME) < 0, 'the body comes up under the driver');
  let y;
  for (let i = 0; i < 300; i++) y = seat.update({ body: { heave: 0.03 } }, FRAME);
  assert.equal(y, 0);
});

test('a steady head neither sways nor shakes', () => {
  const head = createDriverHead();
  const still = { ...head.update({}, 0, 0, FRAME, true) };
  for (let i = 0; i < 60; i++) assert.ok(sameView(head.update({ speed: 50, yawRate: 0.3, latG: 1, longG: -1, body: { heave: 0.01 * (i % 2) } }, 0, 0, FRAME, true), still));
});

test('a camera that nobody holds swings further than the driver\'s head, past its place and back', () => {
  const right = { yawRate: 0.2, latG: 1, longG: -1 };
  const [head, camera] = [createDriverHead(), createDriverHead(MOUNTS.cabin)];
  head.update({}, 0, 0, FRAME);
  camera.update({}, 0, 0, FRAME);
  const swing = Array.from({ length: 120 }, () => camera.update(right, 0, 0, FRAME).x);
  const rest = settle(camera, right);
  assert.ok(Math.max(...swing) > rest.x * 1.1 && Math.min(...swing.slice(20)) < rest.x, 'it overshoots and comes back');
  const driver = settle(head, right);
  for (const key of ['x', 'z']) assert.ok(rest[key] > driver[key] * 1.5, `${key}: ${rest[key]} and ${driver[key]}`);
  assert.ok(rest.yaw > 0, 'the car turns away under it');
  assert.ok(rest.pitch < driver.pitch - 0.01, 'and it nods as the car brakes');
  const still = settle(camera, right);
  assert.ok(sameView(camera.update(right, 0, 0, FRAME), still));
});

test('a camera bolted to the car stays where it is, and so does a steady one', () => {
  const hard = { yawRate: 0.3, latG: 2, longG: -4 };
  const steady = createDriverHead(MOUNTS.cabin);
  for (let i = 0; i < 60; i++) steady.update(hard, 0, 0, FRAME, true);
  for (const [view, turn] of [[settle(createDriverHead(MOUNTS.mast), hard), 0], [steady.update(hard, 0, 0, FRAME, true), MOUNTS.cabin.turn]]) {
    assert.ok(Math.abs(view.x) + Math.abs(view.z) + Math.abs(view.yaw - turn) + Math.abs(view.roll) < 1e-9);
  }
});

test('the camera in the cabin tips several degrees with each quick change of lanes', () => {
  const head = createDriverHead(MOUNTS.cabin);
  const swerve = (i) => ({ speed: 60, yawRate: 0, longG: 0, latG: 1.1 * Math.sin((2 * Math.PI * i * FRAME) / 1.3) });
  const rolls = Array.from({ length: 300 }, (_, i) => Math.abs(head.update(swerve(i), 0, 0, FRAME).roll)).slice(120);
  const most = (Math.max(...rolls) * 180) / Math.PI;
  assert.ok(most > 5 && most < 8, `${most} degrees`);
});

test('the camera in the cabin rocks to the outside as a bend begins and comes back to level within it', () => {
  const head = createDriverHead(MOUNTS.cabin);
  const right = { speed: 40, yawRate: 0, latG: 1, longG: 0 };
  head.update({ ...right, latG: 0 }, 0, 0, FRAME);
  const rolls = Array.from({ length: 240 }, () => head.update(right, 0, 0, FRAME).roll);
  assert.ok(Math.min(...rolls) < -0.015);
  assert.ok(Math.abs(rolls.at(-1)) < 1e-4);
});

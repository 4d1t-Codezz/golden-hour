import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCollision, reflectVelocity, carVelocity, CAR_HALF_LENGTH, CAR_HALF_WIDTH } from '../src/game/collision.js';
import { createVehicle } from '../src/game/vehicle.js';

// A straight road running along +z. Travelling +z, the driver's right is world -x, so a point's
// lateral offset (+ = right of travel) is -x.
function straightTrack({ left = 6, right = 6, kind = 'guardrail' } = {}) {
  return {
    length: 100000,
    project: (x, z) => ({ s: z, index: Math.round(z / 2), lateral: -x, height: 0 }),
    pointAt: (s) => ({ x: 0, y: 0, z: s }),
    tangentAt: () => ({ x: 0, z: 1 }),
    roadHeightAt: () => 0,
    boundsAt: () => ({ left, right, kind }),
    sectionAt: () => ({ kind: 'forest', start: 0, end: 100000 }),
  };
}

// heading 0 drives toward +z; a negative heading turns right, toward world -x.
function movingCar(x, z, heading, speed) {
  return { x, z, heading, speed, vx: Math.sin(heading) * speed, vz: Math.cos(heading) * speed, steerAngle: 0 };
}

function cornerLaterals(car) {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const rx = -fz;
  const rz = fx;
  const laterals = [];
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const x = car.x + rx * sx * CAR_HALF_WIDTH + fx * sz * CAR_HALF_LENGTH;
    laterals.push(-x);
  }
  return laterals;
}

test('a car driven into the right guardrail is pushed back out and its velocity reflected', () => {
  const collision = createCollision({ track: straightTrack(), applyImpulse: reflectVelocity });
  const car = movingCar(-5.2, 100, -0.4, 25);
  // Seed the "inside the rail" memory with a step from the road centre.
  collision.step(movingCar(0, 90, 0, 25), 1 / 60);
  const impacts = collision.step(car, 1 / 60);

  assert.equal(impacts.length, 1);
  const [impact] = impacts;
  assert.equal(impact.kind, 'guardrail');
  // The rail pushes the car to its left of travel, world +x.
  assert.ok(impact.normalX > 0.99);
  assert.ok(impact.localX > 0 && impact.localZ > 0, 'contact is on the front-right of the car');
  assert.ok(impact.speed > 5 && impact.speed < 25 * 1.01);

  for (const lateral of cornerLaterals(car)) assert.ok(lateral <= 6 + 1e-6, `corner at ${lateral}`);
  assert.ok(car.vx >= 0, 'no velocity left toward the rail');
  assert.ok(car.vz > 0, 'keeps sliding along the road');
});

test('with the real vehicle model the rail pushes the car out and absorbs its closing speed', () => {
  const collision = createCollision({ track: straightTrack() });
  collision.step(movingCar(0, 90, 0, 25), 1 / 60);
  const car = createVehicle(-5.2, 100, -0.4);
  car.speed = 25;
  car.vx = Math.sin(car.heading) * 25;
  car.vz = Math.cos(car.heading) * 25;
  const impacts = collision.step(car, 1 / 60);
  assert.equal(impacts.length, 1);
  assert.ok(impacts[0].speed > 5);
  for (const lateral of cornerLaterals(car)) assert.ok(lateral <= 6 + 1e-6);
  // A rigid body hit on one corner also spins, so the centre may keep some drift toward the rail;
  // it must still lose most of the closing speed it arrived with.
  assert.ok(carVelocity(car)[0] > 0.7 * Math.sin(-0.4) * 25, 'closing speed toward the rail is reduced');
});

test('the left barrier mirrors the right one', () => {
  const collision = createCollision({ track: straightTrack({ kind: 'wall' }), applyImpulse: reflectVelocity });
  collision.step(movingCar(0, 90, 0, 20), 1 / 60);
  const car = movingCar(5.2, 100, 0.4, 20);
  const [impact] = collision.step(car, 1 / 60);
  assert.equal(impact.kind, 'wall');
  assert.ok(impact.normalX < -0.99);
  assert.ok(impact.localX < 0, 'contact is on the left of the car');
  for (const lateral of cornerLaterals(car)) assert.ok(lateral >= -6 - 1e-6);
});

test('a car in the middle of the road touches nothing', () => {
  const collision = createCollision({ track: straightTrack() });
  const car = movingCar(0, 50, 0.1, 30);
  assert.deepEqual(collision.step(car, 1 / 60), []);
  assert.equal(car.x, 0);
});

test('curbs and open edges are drive-over', () => {
  for (const kind of ['curb', 'none']) {
    const collision = createCollision({ track: straightTrack({ kind }), applyImpulse: reflectVelocity });
    collision.step(movingCar(0, 90, 0, 20), 1 / 60);
    const car = movingCar(-5.8, 100, -0.4, 20);
    assert.deepEqual(collision.step(car, 1 / 60), [], kind);
    assert.equal(car.x, -5.8);
  }
});

test('a car that has driven off beyond the rail is kept outside it, not teleported back', () => {
  const collision = createCollision({ track: straightTrack(), applyImpulse: reflectVelocity });
  // Rolling along just outside the right rail, angled back toward the road.
  collision.step(movingCar(-8, 95, 0, 10), 1 / 60);
  const car = movingCar(-7, 100, 0.4, 10);
  const [impact] = collision.step(car, 1 / 60);
  assert.ok(impact, 'touches the back of the rail');
  assert.ok(impact.normalX < 0, 'pushed further out, away from the road');
  for (const lateral of cornerLaterals(car)) assert.ok(lateral >= 6 - 1e-6);
});

test('a fast car cannot tunnel through the rail in one step', () => {
  const collision = createCollision({ track: straightTrack(), applyImpulse: reflectVelocity });
  collision.step(movingCar(-4.5, 99, -0.8, 60), 1 / 20);
  // One long frame later the whole car is past the rail.
  const car = movingCar(-7.5, 100, -0.8, 60);
  const impacts = collision.step(car, 1 / 20);
  assert.equal(impacts.length, 1);
  for (const lateral of cornerLaterals(car)) assert.ok(lateral <= 6 + 1e-6);
});

test('barriers of a road far above or below the car are ignored', () => {
  const collision = createCollision({ track: straightTrack() });
  const car = { ...movingCar(-5.8, 100, -0.4, 20), y: -12 };
  assert.deepEqual(collision.step(car, 1 / 60), []);
});

test('tree trunks stop the car and report a frontal impact', () => {
  const collision = createCollision({
    track: straightTrack({ left: 50, right: 50 }),
    extraColliders: { circles: [{ x: 0.2, z: 102.6, r: 0.4 }] },
    applyImpulse: reflectVelocity,
  });
  const car = movingCar(0, 100, 0, 15);
  const [impact] = collision.step(car, 1 / 60);
  assert.equal(impact.kind, 'tree');
  assert.ok(impact.normalZ < -0.99, 'pushed straight back');
  assert.ok(Math.abs(impact.localZ - CAR_HALF_LENGTH) < 1e-6, 'contact on the nose');
  assert.ok(impact.speed > 14);
  assert.ok(car.z + CAR_HALF_LENGTH <= 102.6 - 0.4 + 1e-6);
  assert.ok(car.vz <= 0);
});

test('rotated buildings are solid oriented boxes', () => {
  const building = { x: -3, z: 100, halfX: 1.5, halfZ: 6, rotY: Math.PI / 2 };
  const collision = createCollision({
    track: straightTrack({ left: 50, right: 50 }),
    extraColliders: { boxes: [building] },
    applyImpulse: reflectVelocity,
  });
  // rotY = 90 degrees lays the 12 m long side along world x: the building spans x -9..3, z 98.5..101.5.
  const clear = movingCar(0, 96, 0, 10);
  assert.deepEqual(collision.step(clear, 1 / 60), []);
  const car = movingCar(0, 96.5, 0, 10);
  const [impact] = collision.step(car, 1 / 60);
  assert.equal(impact.kind, 'building');
  assert.ok(impact.normalZ < -0.99);
  assert.ok(car.z + CAR_HALF_LENGTH <= 98.5 + 1e-6);
});

test('colliders added after creation are found by the spatial grid', () => {
  const collision = createCollision({ track: straightTrack({ left: 50, right: 50 }), applyImpulse: reflectVelocity });
  collision.addColliders([{ x: 200, z: 300, r: 0.5 }]);
  const car = movingCar(200, 297.6, 0, 10);
  assert.equal(collision.step(car, 1 / 60)[0].kind, 'tree');
});

test('reflectVelocity reports the closing speed and ignores separating contacts', () => {
  const car = movingCar(0, 0, 0, 10);
  assert.equal(reflectVelocity(car, { normalX: 0, normalZ: 1, restitution: 0.3, friction: 0.5 }), 0);
  const closing = reflectVelocity(car, { normalX: 0, normalZ: -1, restitution: 0.3, friction: 0.5 });
  assert.ok(Math.abs(closing - 10) < 1e-9);
  assert.ok(Math.abs(car.vz + 3) < 1e-9, 'bounces back at restitution times the closing speed');
});

test('collision impacts feed the damage model: a glancing rail scrape is cosmetic, a tree at 60 km/h is not', async () => {
  const { createDamage } = await import('../src/game/damage.js');

  const scraped = createDamage();
  const rail = createCollision({ track: straightTrack(), applyImpulse: reflectVelocity });
  rail.step(movingCar(-4.9, 95, 0, 25), 1 / 60);
  // A 6 degree drift into the rail at 90 km/h: fast, but under 10 km/h of closing speed.
  for (const impact of rail.step(movingCar(-5.1, 100, -0.1, 25), 1 / 60)) scraped.applyImpact(impact);
  const scrapeReport = scraped.report();
  assert.ok(scrapeReport.length > 0);
  assert.ok(scrapeReport.every((entry) => entry.label === 'Minor' && entry.zone === 'bodyRight'));

  const crashed = createDamage();
  const trees = createCollision({
    track: straightTrack({ left: 50, right: 50 }),
    extraColliders: [{ x: 0, z: 102.5, r: 0.35 }],
    applyImpulse: reflectVelocity,
  });
  for (const impact of trees.step(movingCar(0, 100, 0, 60 / 3.6), 1 / 60)) crashed.applyImpact(impact);
  assert.ok(crashed.report().some((entry) => entry.zone === 'front' && entry.severity >= 0.5));
  assert.ok(crashed.report().some((entry) => /a tree/.test(entry.detail)));
  assert.ok(crashed.modifiers().powerScale < 1);
});

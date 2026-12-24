import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import { CAR_MODELS } from '../src/world/carModels.js';
import { createVehicle, stepVehicle } from '../src/game/vehicle.js';
import { filterControls } from '../src/game/input.js';

const DT = 1 / 60;

/** Metres to stop from `kmh` once the brake key goes down, with everything else in `held` kept down. */
function stoppingDistance(spec, kmh, { throttle = 0, steer = 0, wetness = 0 } = {}) {
  const car = createVehicle(0, 0, 0, spec);
  car.speed = kmh / 3.6;
  car.gear = Math.min(kmh > 150 ? 5 : 3, spec.gears);
  let pedals = { throttle, brake: 0, steer: 0 };
  let metres = 0;
  for (let t = 0; car.speed > 0.05 && t < 40; t += DT) {
    pedals = filterControls(pedals, { throttle, brake: 1, steer, analogSteer: false }, DT, car.speed);
    stepVehicle(car, { ...pedals, handbrake: false }, DT, 1, { wetness });
    metres += Math.hypot(car.vx, car.vz) * DT;
  }
  return metres;
}

for (const [id, spec] of Object.entries(CAR_SPECS)) {
  test(`${id} stops hard and at once on the brake key`, () => {
    const fromHundred = stoppingDistance(spec, 100);
    // Slicks and wings spare a racing car a third of the road.
    const [least, most] = CAR_MODELS[id]?.printed ? [16, 22] : [26, 34];
    assert.ok(fromHundred > least && fromHundred < most, `${fromHundred.toFixed(1)} m from 100 km/h`);
    // Twice the speed needs four times the road, less what the downforce adds up there.
    const fromTwoHundred = stoppingDistance(spec, 200);
    assert.ok(fromTwoHundred < 4 * fromHundred, `${fromTwoHundred.toFixed(0)} m from 200 km/h`);
  });

  test(`${id} obeys the brake even while the throttle is still held`, () => {
    assert.ok(stoppingDistance(spec, 100, { throttle: 1 }) < 1.12 * stoppingDistance(spec, 100));
    assert.ok(stoppingDistance(spec, 200, { throttle: 1 }) < 1.06 * stoppingDistance(spec, 200));
  });

  test(`${id} needs more road in the wet, but it is no ice`, () => {
    const ratio = stoppingDistance(spec, 100, { wetness: 1 }) / stoppingDistance(spec, 100);
    assert.ok(ratio > 1.05 && ratio < 1.2, `${ratio.toFixed(2)} times the dry distance`);
  });

  test(`${id} still steers under full braking`, () => {
    const car = createVehicle(0, 0, 0, spec);
    car.speed = 30;
    car.gear = Math.min(3, spec.gears);
    for (let t = 0; t < 1.2; t += DT) stepVehicle(car, { throttle: 0, brake: 1, steer: 1, handbrake: false }, DT);
    assert.ok(car.heading < -0.15, `turned ${(-car.heading * 57.3).toFixed(0)} degrees`);
  });
}

test('pressing the brake harder never slows the car less', () => {
  for (const spec of Object.values(CAR_SPECS)) {
    let weaker = 0;
    for (const brake of [0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
      const car = createVehicle(0, 0, 0, spec);
      car.speed = 40;
      car.gear = Math.min(4, spec.gears);
      for (let t = 0; t < 1; t += DT) stepVehicle(car, { throttle: 0, brake, steer: 0, handbrake: false }, DT);
      const slowed = 40 - car.speed;
      assert.ok(slowed > weaker - 0.05, `${spec.name}: ${brake} of the pedal takes off ${slowed.toFixed(2)} m/s, less took ${weaker.toFixed(2)}`);
      weaker = slowed;
    }
  }
});

test('both pedals at a standstill hold the car on its brakes', () => {
  const car = createVehicle(0, 0, 0);
  for (let t = 0; t < 3; t += DT) stepVehicle(car, { throttle: 1, brake: 1, steer: 0, handbrake: false }, DT);
  assert.equal(car.speed, 0);
  assert.notEqual(car.gear, -1);
});

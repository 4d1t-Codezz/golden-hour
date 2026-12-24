import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAR_SPECS, DEFAULT_SPEC, carSpec } from '../src/game/carSpecs.js';
import { createVehicle, engineRpmForGear, setVehicleSpec, stepVehicle, torqueAt } from '../src/game/vehicle.js';
import { roadTest } from '../scripts/roadTest.mjs';

const DT = 1 / 60;
const TURNED_OFF = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const cars = Object.entries(CAR_SPECS);

function rolling(spec, speed, gear = 0) {
  const car = createVehicle(0, 0, 0, spec);
  car.speed = car.vz = speed;
  car.gear = Math.min(gear, spec.gears);
  return car;
}

function drive(car, seconds, input, each = () => {}) {
  for (let t = DT; t <= seconds; t += DT) {
    stepVehicle(car, { ...TURNED_OFF, ...input(t) }, DT);
    each(car, t);
  }
  return car;
}

// How far the simulation may be from a published figure. Magazines disagree by about this much
// about one and the same car (surface, driver, rollout, tyres).
const TOLERANCE = {
  zeroToSixty: 0.08,
  zeroToHundredMph: 0.13,
  zeroTo100: 0.16,
  zeroTo200: 0.06,
  zeroTo300: 0.09,
  quarterMile: 0.04,
  trapMph: 0.04,
  topMph: 0.02,
  brakingMetres: 0.06,
  lateralG: 0.07,
};

for (const [id, spec] of cars) {
  test(`${id} reproduces its published road-test figures`, () => {
    const measured = roadTest(spec);
    for (const [key, tolerance] of Object.entries(TOLERANCE)) {
      const published = spec.published[key];
      if (published === undefined) continue;
      const error = Math.abs(measured[key] / published - 1);
      assert.ok(error <= tolerance, `${key}: simulated ${measured[key].toFixed(2)}, published ${published}`);
    }
  });

  // Tesla gives the torque at the wheels instead.
  if (spec.published.wheelTorque) {
    test(`${id} puts its published torque down`, () => {
      const wheelTorque = spec.peakTorque * spec.ratios[0] * spec.finalDrive * spec.drivetrainEfficiency;
      assert.ok(Math.abs(wheelTorque / spec.published.wheelTorque - 1) < 0.05, `${wheelTorque.toFixed(0)} Nm`);
    });
  } else test(`${id} makes its published power`, () => {
    const watts = Math.max(...spec.torque.map(([rpm]) => (torqueAt(rpm, spec) * rpm * 2 * Math.PI) / 60));
    const hp = (watts + (spec.frontMotors?.power ?? 0)) / 745.7;
    assert.ok(Math.abs(hp / spec.published.hp - 1) < 0.13, `${hp.toFixed(0)} hp`);
  });

  test(`${id} never spins under keyboard steering with the driver aids on`, () => {
    const swerves = [() => 1, (t) => (t < 0.5 ? 1 : t < 1 ? -1 : 0), (t) => (t < 0.4 ? 0 : t < 0.9 ? 1 : t < 1.4 ? -1 : 0)];
    for (const speed of [15, 30, 50, 75]) {
      for (const pedals of [{ throttle: 1 }, { brake: 1 }, {}]) {
        for (const amount of [0.3, 1]) {
          for (const steer of swerves) {
            const car = rolling(spec, Math.min(speed, spec.topSpeed));
            drive(car, 3, (t) => (car.speed > 2 ? { ...pedals, steer: amount * steer(t) } : {}), () => {
              if (car.speed < 6) return;
              const sideslip = Math.abs(Math.atan2(car.lateralSpeed, car.speed));
              assert.ok(sideslip < 0.52, `${(sideslip * 57.3).toFixed(0)} deg at ${speed} m/s, ${JSON.stringify(pedals)}, steer ${amount}`);
            });
          }
        }
      }
    }
  });

  test(`${id} works its way up the gears and settles`, () => {
    for (const throttle of [0.25, 0.6]) {
      const car = rolling(spec, 0);
      drive(car, 40, () => ({ throttle }));
      const { shiftEvent } = car;
      drive(car, 10, () => ({ throttle }));
      assert.ok(car.shiftEvent - shiftEvent <= 1, `keeps shifting at ${throttle} throttle`);
      assert.ok(car.gear >= Math.min(4, spec.gears) && car.rpm < spec.redline, `gear ${car.gear} at ${car.rpm.toFixed(0)} rpm`);
    }
  });
}

test('a car without a specification drives like the GT3 RS', () => {
  assert.equal(carSpec('some-future-car'), CAR_SPECS.gt3);
  assert.equal(carSpec('constructor'), CAR_SPECS.gt3);
  assert.equal(carSpec(undefined), DEFAULT_SPEC);
  assert.equal(carSpec('svj'), CAR_SPECS.svj);
});

test('changing the car keeps its place, speed and damage but takes the new engine and gears', () => {
  const car = drive(rolling(CAR_SPECS.gt3, 40, 4), 1, () => ({ throttle: 1 }));
  car.modifiers = { powerScale: 0.5, gripScale: [1, 1, 1, 1], steerPull: 0, maxSpeedScale: 1, brakeScale: 1 };
  const { x, z, heading, speed, modifiers } = car;
  setVehicleSpec(car, CAR_SPECS.c8);
  assert.deepEqual([car.x, car.z, car.heading, car.modifiers], [x, z, heading, modifiers]);
  assert.ok(Math.abs(car.speed - speed) < 1e-9);
  assert.deepEqual([car.idleRpm, car.redline, car.maxRpm], [600, 6600, 6900]);
  drive(car, 2.5, () => ({ throttle: 1 }));
  assert.ok(car.gear > 0 && car.rpm <= car.maxRpm);
  assert.ok(Math.abs(engineRpmForGear(car.speed, car.gear, car.spec) - car.rpm) < 400, 'the engine turns with the new gears');
});

test('a turbocharged car takes a moment to build its push, the GT3 RS answers at once', () => {
  const timeToFullLoad = (spec) => {
    const car = drive(rolling(spec, 30, 3), 1, () => ({ throttle: 0.1 }));
    let time = null;
    drive(car, 3, () => ({ throttle: 1 }), (_, t) => {
      if (time === null && car.engineLoad * spec.peakTorque > 0.93 * torqueAt(car.rpm, spec)) time = t;
    });
    return time;
  };
  assert.ok(timeToFullLoad(CAR_SPECS.gt3) < 0.1);
  assert.ok(timeToFullLoad(CAR_SPECS['720s']) > timeToFullLoad(CAR_SPECS.gt3) + 0.4);
});

test('all-wheel drive pulls with the front wheels too', () => {
  const launch = (spec) => drive(rolling(spec, 0), 1.5, () => ({ throttle: 1 })).speed;
  const rearOnly = { ...CAR_SPECS.svj, frontDrive: 0 };
  assert.ok(launch(CAR_SPECS.svj) > 1.08 * launch(rearOnly));
  const noMotors = { ...CAR_SPECS.amgone, frontMotors: null };
  assert.ok(launch(CAR_SPECS.amgone) > 1.1 * launch(noMotors));
});

test('the single-clutch gearbox interrupts the push longer than the torque converter', () => {
  const leastPush = (spec) => {
    let lowest = Infinity;
    drive(rolling(spec, 0), 6, () => ({ throttle: 1 }), (car, t) => {
      if (t > 1) lowest = Math.min(lowest, car.longG);
    });
    return lowest;
  };
  assert.ok(leastPush(CAR_SPECS.svj) < 0.1);
  assert.ok(leastPush(CAR_SPECS.m4) > 0.2);
});

test('an electric car needs neither gears nor revs: full push from rest to a silent stop', () => {
  const spec = CAR_SPECS.roadster;
  const car = drive(rolling(spec, 0), 0.5, () => ({}));
  assert.equal(car.rpm, 0, 'nothing turns at a standstill');
  let hardest = 0;
  drive(car, 1, () => ({ throttle: 1 }), ({ longG }, t) => {
    if (t < 0.25) hardest = Math.max(hardest, longG);
  });
  assert.ok(hardest > 1, `${hardest.toFixed(2)} g within a quarter of a second`);
  let limited = false;
  drive(car, 40, () => ({ throttle: 1 }), ({ limiterCut }) => (limited ||= limiterCut));
  assert.deepEqual([car.gear, car.shiftEvent, limited], [1, 0, false]);
  assert.ok(car.rpm < spec.redline);
});

test('an electric car slows itself down when the throttle closes, and then rolls on', () => {
  const slowing = (id, speed) => drive(rolling(CAR_SPECS[id], speed, 6), 1, () => ({})).longG;
  assert.ok(slowing('roadster', 25) < slowing('gt3', 25) - 0.05);
  assert.ok(slowing('roadster', 25) > -0.35, 'gentler than the brakes');
  assert.ok(slowing('roadster', 1.5) > -0.1);
});

test('an electric car backs up like the others', () => {
  const car = drive(rolling(CAR_SPECS.roadster, 0), 2.5, () => ({ brake: 1 }));
  assert.ok(car.gear === -1 && car.speed < -2, `${car.speed.toFixed(1)} m/s`);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyImpulse, createVehicle, resetVehicle, stepVehicle } from '../src/game/vehicle.js';

const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const run = (vehicle, input, seconds, surfaceGrip = 1) => {
  for (let t = 0; t < seconds; t += 1 / 60) stepVehicle(vehicle, input, 1 / 60, surfaceGrip);
};

test('throttle accelerates the car forward along its heading', () => {
  const car = createVehicle(0, 0, 0);
  run(car, { ...idle, throttle: 1 }, 2);
  assert.ok(car.speed > 5);
  assert.ok(car.z > 1, 'heading 0 drives toward +z');
  assert.ok(Math.abs(car.x) < 1e-9);
});

test('braking stops a moving car without throwing it into reverse', () => {
  const car = createVehicle(0, 0, 0);
  car.speed = 20;
  car.gear = 2;
  while (car.speed > 0) stepVehicle(car, { ...idle, brake: 1 }, 1 / 60);
  // Still on the pedal well after the stop, as at a hairpin or a junction.
  run(car, { ...idle, brake: 1 }, 0.8);
  assert.equal(car.speed, 0);
  assert.notEqual(car.gear, -1);
});

test('keeping the brake held after a stop backs the car out after a short pause', () => {
  // The way out of a head-on: hold the brake key and the car reverses once it has paused.
  const car = createVehicle(0, 0, 0);
  car.speed = 20;
  car.gear = 2;
  let stoppedFor = 0;
  while (stoppedFor < 0.5) {
    stepVehicle(car, { ...idle, brake: 1 }, 1 / 60);
    stoppedFor = car.speed === 0 ? stoppedFor + 1 / 60 : 0;
  }
  assert.equal(car.speed, 0, 'still waiting half a second after the stop');
  run(car, { ...idle, brake: 1 }, 1.5);
  assert.equal(car.gear, -1);
  assert.ok(car.speed < -0.5, `reversing at ${car.speed.toFixed(2)} m/s`);
});

test('holding brake from rest reverses slowly', () => {
  const car = createVehicle(0, 0, 0);
  run(car, { ...idle, brake: 1 }, 0.5);
  run(car, { ...idle, brake: 1 }, 2);
  assert.ok(car.speed < 0 && car.speed > -12);
});

test('steering turns the heading while moving but not at rest', () => {
  const parked = createVehicle(0, 0, 0);
  run(parked, { ...idle, steer: 1 }, 1);
  assert.equal(parked.heading, 0);

  const moving = createVehicle(0, 0, 0);
  moving.speed = 15;
  run(moving, { ...idle, steer: 1, throttle: 0.3 }, 1);
  assert.ok(Math.abs(moving.heading) > 0.2);
});

test('top speed is capped near 300 km/h on the flat', () => {
  const car = createVehicle(0, 0, 0);
  run(car, { ...idle, throttle: 1 }, 120);
  const kmh = car.speed * 3.6;
  assert.ok(kmh > 280 && kmh < 310, `top speed ${kmh.toFixed(1)} km/h`);
});

test('low grip surfaces slow the car down', () => {
  const road = createVehicle(0, 0, 0);
  const grass = createVehicle(0, 0, 0);
  run(road, { ...idle, throttle: 1 }, 6, 1);
  run(grass, { ...idle, throttle: 1 }, 6, 0.4);
  assert.ok(grass.speed < road.speed);
});

// ---- Powertrain, chassis and collision behaviour ----

const full = { ...idle, throttle: 1 };

function launch(seconds, input = full, onFrame = () => {}) {
  const car = createVehicle(0, 0, 0);
  for (let t = 0; t < seconds; t += 1 / 60) {
    stepVehicle(car, input, 1 / 60, 1);
    onFrame(car, t);
  }
  return car;
}

test('0-100 km/h takes about three to four seconds', () => {
  let reached = null;
  launch(6, full, (car, t) => {
    if (reached === null && car.speed >= 100 / 3.6) reached = t;
  });
  assert.ok(reached !== null && reached > 2.8 && reached < 4.2, `0-100 in ${reached}`);
});

test('gear selection is monotonic with speed under full throttle and reaches top gear', () => {
  let previousGear = 0;
  launch(40, full, (car) => {
    assert.ok(car.gear >= previousGear, `gear dropped from ${previousGear} to ${car.gear}`);
    previousGear = car.gear;
  });
  assert.equal(previousGear, 7);
});

/** Engine rpm at the moment each upshift begins. */
function upshiftRpms(input, seconds) {
  const rpms = [];
  let wasShifting = false;
  launch(seconds, input, (car) => {
    if (car.shifting && !wasShifting && car.gear >= 1) rpms.push(car.rpm);
    wasShifting = car.shifting;
  });
  return rpms;
}

test('full throttle shifts up near the redline, light throttle shifts early', () => {
  const flatOut = upshiftRpms(full, 30);
  assert.ok(flatOut.length >= 5);
  for (const rpm of flatOut) assert.ok(rpm > 8000 && rpm <= 9000, `full-throttle shift at ${rpm.toFixed(0)}`);

  const cruising = upshiftRpms({ ...idle, throttle: 0.25 }, 30);
  assert.ok(cruising.length >= 3);
  for (const rpm of cruising) assert.ok(rpm < 4500, `light-throttle shift at ${rpm.toFixed(0)}`);
});

test('each shift is a discrete event with a short torque interruption', () => {
  let shiftingFrames = 0;
  const car = launch(12, full, (c) => {
    if (c.shifting) shiftingFrames++;
  });
  assert.ok(car.shiftEvent >= 4);
  const secondsPerShift = shiftingFrames / 60 / car.shiftEvent;
  assert.ok(secondsPerShift > 0.06 && secondsPerShift < 0.17, `${secondsPerShift.toFixed(3)} s per shift`);
});

test('flooring the throttle at low revs kicks down more than one gear', () => {
  const car = launch(25, { ...idle, throttle: 0.2 });
  const cruisingGear = car.gear;
  assert.ok(cruisingGear >= 5, `cruising in gear ${cruisingGear}`);
  let lowest = cruisingGear;
  for (let i = 0; i < 30; i++) {
    stepVehicle(car, full, 1 / 60, 1);
    lowest = Math.min(lowest, car.gear);
  }
  assert.ok(lowest <= cruisingGear - 2, `kicked down from ${cruisingGear} to ${lowest}`);
});

const rearHeight = (car) => car.body.heave - Math.sin(car.body.pitch) * car.spec.cgToRear;

test('an upshift under power lifts the rear during the cut, then visibly squats it', () => {
  let shiftStartHeight = null;
  let liftDuringCut = -Infinity;
  let dipAfterShift = Infinity;
  let watchFrames = 0;
  let wasShifting = false;
  launch(4, full, (car) => {
    if (car.shifting && !wasShifting && shiftStartHeight === null) shiftStartHeight = rearHeight(car);
    if (car.shifting && shiftStartHeight !== null && watchFrames === 0) liftDuringCut = Math.max(liftDuringCut, rearHeight(car));
    if (!car.shifting && wasShifting && shiftStartHeight !== null && watchFrames === 0) watchFrames = 30;
    if (watchFrames > 0) {
      dipAfterShift = Math.min(dipAfterShift, rearHeight(car));
      watchFrames--;
    }
    wasShifting = car.shifting;
  });
  assert.ok(shiftStartHeight !== null);
  // Seen from the chase camera a few millimetres is under a pixel: the nod has to be a
  // centimetre or more to read as a gear change.
  assert.ok(liftDuringCut > shiftStartHeight + 0.004, `rear lifts ${shiftStartHeight} -> ${liftDuringCut}`);
  assert.ok(dipAfterShift < shiftStartHeight - 0.01, `rear squats ${shiftStartHeight} -> ${dipAfterShift}`);
});

test('throttle squats the body and braking pitches the nose down', () => {
  const car = launch(1.5, full);
  assert.ok(car.body.pitch > 0.005, `accelerating pitch ${car.body.pitch}`);
  car.speed = 30;
  run(car, { ...idle, brake: 1 }, 0.6);
  assert.ok(car.body.pitch < -0.008, `braking pitch ${car.body.pitch}`);
  assert.ok(car.longG < -0.9, `braking ${car.longG} g`);
  assert.ok(car.wheelCompression[0] > car.wheelCompression[2], 'front wheels carry the braking load');
});

test('cornering rolls the body toward the outside of the turn', () => {
  const car = createVehicle(0, 0, 0);
  car.speed = 25;
  run(car, { ...idle, throttle: 0.4, steer: 1 }, 2);
  assert.ok(car.latG > 0.6, `lateral ${car.latG} g`);
  assert.ok(car.body.roll < -0.008, `right turn rolls left side down: ${car.body.roll}`);
  assert.ok(car.wheelCompression[0] > car.wheelCompression[1], 'outside front is loaded');
});

test('random inputs and frame spikes never produce NaN or runaway speeds', () => {
  let seed = 12345;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const car = createVehicle(0, 0, 0);
  const dts = [1 / 60, 1 / 144, 0, 0.25, 1 / 30, 2, 1 / 60];
  for (let i = 0; i < 6000; i++) {
    const input = {
      throttle: random() < 0.6 ? random() : 0,
      brake: random() < 0.2 ? random() : 0,
      steer: random() * 2 - 1,
      handbrake: random() < 0.05,
    };
    stepVehicle(car, input, dts[i % dts.length], 0.3 + random() * 0.7, { slope: random() * 0.2 - 0.1, bank: 0 });
    if (i % 97 === 0) applyImpulse(car, { normalX: random() - 0.5, normalZ: random() - 0.5, restitution: 0.3, friction: 0.5 });
    for (const key of ['x', 'z', 'heading', 'speed', 'lateralSpeed', 'yawRate', 'rpm', 'steerAngle', 'longG', 'latG']) {
      assert.ok(Number.isFinite(car[key]), `${key} became ${car[key]} at step ${i}`);
    }
    assert.ok(Object.values(car.body).every(Number.isFinite));
    assert.ok(car.wheelSlip.every((s) => s >= 0 && s <= 1));
    assert.ok(Math.hypot(car.speed, car.lateralSpeed) < 100);
    assert.ok(car.rpm <= car.maxRpm);
  }
});

test('handbrake locks the rear and rotates the car into a slide', () => {
  const turn = (handbrake) => {
    const car = createVehicle(0, 0, 0);
    car.speed = 20;
    car.gear = 3;
    run(car, { ...idle, steer: 1, handbrake }, 0.8);
    return car;
  };
  const withHandbrake = turn(true);
  const without = turn(false);
  assert.ok(Math.abs(withHandbrake.heading) > Math.abs(without.heading), 'handbrake tightens the turn');
  assert.ok(withHandbrake.wheelSlip[2] > 0.5 && withHandbrake.wheelSlip[3] > 0.5, 'rear tyres slide');
  assert.ok(withHandbrake.speed < without.speed, 'locked wheels scrub speed');
});

test('damage modifiers cut power, top speed, brakes and pull the car to one side', () => {
  const weak = createVehicle(0, 0, 0);
  weak.modifiers.powerScale = 0.5;
  run(weak, full, 4);
  const healthy = launch(4);
  assert.ok(weak.speed < healthy.speed * 0.85);

  const limited = createVehicle(0, 0, 0);
  limited.modifiers.maxSpeedScale = 0.5;
  run(limited, full, 30);
  assert.ok(limited.speed < 46, `limited to ${limited.speed}`);

  const brakeTest = (scale) => {
    const car = createVehicle(0, 0, 0);
    car.speed = 30;
    car.modifiers.brakeScale = scale;
    run(car, { ...idle, brake: 1 }, 1);
    return car.speed;
  };
  assert.ok(brakeTest(0.3) > brakeTest(1) + 5);

  const pulled = createVehicle(0, 0, 0);
  pulled.speed = 25;
  pulled.modifiers.steerPull = 0.1;
  run(pulled, { ...idle, throttle: 0.3 }, 2);
  assert.ok(pulled.heading < -0.05, 'a positive pull drifts the car to the right');

  const lopsided = createVehicle(0, 0, 0);
  lopsided.speed = 30;
  lopsided.modifiers.gripScale = [0.4, 1, 0.4, 1];
  run(lopsided, { ...idle, brake: 1 }, 0.8);
  assert.ok(lopsided.heading < -0.01, 'braking pulls toward the grippier right side');
});

test('applyImpulse bounces the car off a barrier and reports the closing speed', () => {
  const car = createVehicle(0, 0, 0);
  car.speed = 20;
  const impact = applyImpulse(car, { normalX: 0, normalZ: -1, restitution: 0.25, friction: 0.4 });
  assert.ok(Math.abs(impact - 20) < 1e-9);
  assert.ok(Math.abs(car.speed + 5) < 1e-9, `rebounds at 25 %: ${car.speed}`);
  assert.equal(car.impactCount, 1);

  assert.equal(applyImpulse(car, { normalX: 0, normalZ: -1, restitution: 0.25, friction: 0.4 }), 0, 'already separating');

  const glancing = createVehicle(0, 0, 0);
  glancing.speed = 30;
  // Barrier on the car's right (-x) with its normal pointing back toward the road (+x).
  const hit = applyImpulse(glancing, { normalX: 1, normalZ: -0.2, restitution: 0.1, friction: 0.3, contactX: -0.8, contactZ: 2 });
  assert.ok(hit > 0 && hit < 10, `glancing hit ${hit}`);
  assert.ok(glancing.speed < 30 && glancing.speed > 20, 'friction scrubs some speed');
  assert.ok(glancing.yawRate !== 0, 'a front-corner hit spins the car');
});

test('resetVehicle puts the car at rest but keeps its damage modifiers', () => {
  const car = launch(3);
  car.modifiers.powerScale = 0.7;
  resetVehicle(car, 5, 6, 1);
  assert.deepEqual([car.x, car.z, car.heading, car.speed, car.lateralSpeed, car.yawRate], [5, 6, 1, 0, 0, 0]);
  assert.equal(car.modifiers.powerScale, 0.7);
  assert.equal(car.shifting, false);
});

test('gravity slows the car uphill and a steep bank pulls it down the slope', () => {
  const climb = (slope) => {
    const car = createVehicle(0, 0, 0);
    for (let t = 0; t < 5; t += 1 / 60) stepVehicle(car, full, 1 / 60, 1, { slope, bank: 0 });
    return car.speed;
  };
  assert.ok(climb(0.15) < climb(0) - 2);
  assert.ok(climb(-0.15) > climb(0) + 2);

  const banked = createVehicle(0, 0, 0);
  banked.speed = 20;
  for (let t = 0; t < 2; t += 1 / 60) stepVehicle(banked, { ...idle, throttle: 0.3 }, 1 / 60, 1, { slope: 0, bank: 0.5 });
  assert.ok(banked.heading < -0.02 || banked.lateralSpeed > 0.1, 'drifts toward the low (right) side');

  const parked = createVehicle(0, 0, 0);
  for (let t = 0; t < 3; t += 1 / 60) stepVehicle(parked, idle, 1 / 60, 1, { slope: 0.1, bank: 0.05 });
  assert.equal(parked.speed, 0, 'a stationary car holds on a hill');
});

test('a dead engine stops turning and pushes no more; a misfiring one still limps along', () => {
  const run = (modifiers) => {
    const car = createVehicle(0, 0, 0);
    car.modifiers = modifiers;
    for (let i = 0; i < 300; i++) stepVehicle(car, { throttle: 1, brake: 0, steer: 0 }, 1 / 60);
    return car;
  };
  const dead = run({ powerScale: 0, engineDead: true });
  assert.ok(dead.rpm < 1);
  assert.ok(Math.abs(dead.speed) < 0.1);
  const sound = run({});
  const misfiring = run({ misfire: true });
  assert.ok(misfiring.speed > 5 && misfiring.speed < 0.92 * sound.speed);
});

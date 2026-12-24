// Scripted driving tests: the numbers a road-test magazine would measure, plus the behaviour a
// player feels (keyboard steering, wall scrapes, crests). Each drives the real vehicle model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVehicle, engineRpmForGear, stepVehicle } from '../src/game/vehicle.js';
import { createCollision, CAR_HALF_LENGTH, CAR_HALF_WIDTH } from '../src/game/collision.js';
import { filterControls } from '../src/game/input.js';

const DT = 1 / 60;
const KMH = 1 / 3.6;
const DEG = 180 / Math.PI;
const idle = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const sideslip = (car) => Math.atan2(car.lateralSpeed, Math.max(1, Math.abs(car.speed)));

function carAt(speedKmh, gear) {
  const car = createVehicle(0, 0, 0);
  car.speed = speedKmh * KMH;
  car.vz = car.speed;
  car.gear = gear;
  return car;
}

/** Throttle that holds a speed, as a driver would on a skidpad. */
const holdSpeed = (car, kmh) => Math.max(0, Math.min(1, 0.3 + (kmh * KMH - car.speed) * 0.5));

/** Keyboard driving: digital keys through the real input filter. */
function keyboardDriver() {
  let filtered = { throttle: 0, brake: 0, steer: 0 };
  return (car, keys) => {
    filtered = filterControls(filtered, { ...idle, ...keys, analogSteer: false }, DT, car.speed);
    return { ...filtered, handbrake: Boolean(keys.handbrake) };
  };
}

test('0-100 km/h takes 3.0-3.6 s', () => {
  const car = createVehicle(0, 0, 0);
  let t = 0;
  while (car.speed < 100 * KMH && t < 10) {
    stepVehicle(car, { ...idle, throttle: 1 }, DT);
    t += DT;
  }
  assert.ok(t >= 3.0 && t <= 3.6, `0-100 in ${t.toFixed(2)} s`);
});

test('100-0 km/h stops in 29-33 m with the nose pitched ~1.5 deg down', () => {
  const car = carAt(100, 4);
  let pitch = 0;
  while (car.speed > 0) {
    stepVehicle(car, { ...idle, brake: 1 }, DT);
    pitch = Math.min(pitch, car.body.pitch);
  }
  assert.ok(car.z > 29 && car.z < 33, `stopped in ${car.z.toFixed(1)} m`);
  assert.ok(pitch * DEG < -1.1 && pitch * DEG > -2.2, `braking pitch ${(pitch * DEG).toFixed(2)} deg`);
});

test('skidpad at 80 km/h holds 1.1-1.3 g with ~2-3 deg of body roll', () => {
  const car = carAt(80, 3);
  let latG = 0;
  for (let t = 0; t < 6; t += DT) {
    stepVehicle(car, { ...idle, throttle: holdSpeed(car, 80), steer: 1 }, DT);
    if (t > 3) latG = Math.max(latG, car.latG);
  }
  assert.ok(latG > 1.1 && latG < 1.3, `lateral ${latG.toFixed(2)} g`);
  const rollPerG = Math.abs(car.body.roll * DEG) / latG;
  assert.ok(rollPerG > 1.8 && rollPerG < 3, `roll ${rollPerG.toFixed(2)} deg/g`);
  assert.ok(Math.abs(sideslip(car)) * DEG < 4, 'the car corners on its tyres, not sideways');
});

test('a sub-limit step steer settles quickly without oscillating', () => {
  for (const kmh of [80, 160]) {
    const car = carAt(kmh, 0);
    const yaw = [];
    for (let i = 0; i < 180; i++) {
      stepVehicle(car, { ...idle, steer: i >= 6 ? 0.12 : 0 }, DT);
      yaw.push(car.yawRate);
    }
    const final = yaw[yaw.length - 1];
    const peak = Math.max(...yaw);
    assert.ok(final > 0.05, `turns at ${kmh} km/h`);
    assert.ok(peak / final < 1.12, `${kmh} km/h overshoot ${(peak / final).toFixed(3)}`);
    // Within 1 s of the input the yaw rate is within 5 % of its final value and stays there.
    const settled = yaw.slice(66).every((r) => Math.abs(r - final) < 0.05 * final);
    assert.ok(settled, `${kmh} km/h settles`);
  }
});

test('a keyboard slalom at 100 km/h stays planted and settles once the keys are released', () => {
  const car = carAt(100, 4);
  const drive = keyboardDriver();
  let maxSlip = 0;
  for (let t = 0; t < 9; t += DT) {
    const side = Math.floor(t / 0.8) % 2 ? 1 : -1;
    const keys = { throttle: car.speed < 100 * KMH ? 1 : 0, steer: t < 6.4 ? side : 0 };
    stepVehicle(car, drive(car, keys), DT);
    maxSlip = Math.max(maxSlip, Math.abs(sideslip(car)));
  }
  assert.ok(maxSlip * DEG < 5, `max sideslip ${(maxSlip * DEG).toFixed(1)} deg`);
  assert.ok(Math.abs(car.yawRate) < 0.01, `still yawing at ${car.yawRate}`);
  assert.ok(car.speed > 90 * KMH, 'keeps its speed');
});

test('full keyboard lock at 250 km/h turns the car without a spin', () => {
  const car = carAt(250, 7);
  const drive = keyboardDriver();
  let maxSlip = 0;
  for (let t = 0; t < 3; t += DT) {
    stepVehicle(car, drive(car, { throttle: 1, steer: t < 1.5 ? 1 : 0 }), DT);
    maxSlip = Math.max(maxSlip, Math.abs(sideslip(car)));
  }
  assert.ok(Math.abs(car.heading) > 0.2, 'it does turn');
  assert.ok(maxSlip * DEG < 4, `max sideslip ${(maxSlip * DEG).toFixed(1)} deg`);
  assert.ok(Math.abs(car.yawRate) < 0.05, 'and straightens up again');
});

test('lifting off mid-corner tightens the line but is caught, not spun', () => {
  const run = (lift) => {
    const car = carAt(90, 3);
    let maxSlip = 0;
    for (let t = 0; t < 4; t += DT) {
      stepVehicle(car, { ...idle, throttle: t < 2 || !lift ? holdSpeed(car, 90) : 0, steer: 0.8 }, DT);
      if (t > 2) maxSlip = Math.max(maxSlip, Math.abs(sideslip(car)));
      if (t > 2 && t < 2.6) car.peakYaw = Math.max(car.peakYaw ?? 0, car.yawRate);
    }
    return { car, maxSlip };
  };
  const lifted = run(true);
  const held = run(false);
  assert.ok(lifted.car.peakYaw > held.car.peakYaw, 'lift-off rotates the car into the corner');
  assert.ok(lifted.maxSlip * DEG < 8, `slide stays catchable: ${(lifted.maxSlip * DEG).toFixed(1)} deg`);
  assert.ok(Math.abs(lifted.car.yawRate) < 2, 'no spin');
});

test('the handbrake swings the car round a hairpin', () => {
  const car = carAt(50, 2);
  for (let t = 0; t < 1; t += DT) stepVehicle(car, { ...idle, steer: 1, handbrake: t < 0.5 }, DT);
  assert.ok(-car.heading * DEG > 60, `turned ${(-car.heading * DEG).toFixed(0)} deg`);
});

test('a parked car never creeps or slides, even with the wheel being turned', () => {
  const car = createVehicle(0, 0, 0);
  for (let i = 0; i < 300; i++) stepVehicle(car, { ...idle, steer: Math.sin(i / 10) }, DT, 1, { slope: 0.08, bank: 0.04, height: 0 });
  assert.deepEqual([car.x, car.z, car.heading, car.speed, car.lateralSpeed], [0, 0, 0, 0, 0]);
});

test('braking downshifts blip the throttle to match revs, and steady throttle never hunts gears', () => {
  const car = createVehicle(0, 0, 0);
  while (car.speed < 200 * KMH) stepVehicle(car, { ...idle, throttle: 1 }, DT);
  let downshifts = 0;
  let gear = car.gear;
  let rpmBefore = 0;
  while (car.speed > 40 * KMH) {
    stepVehicle(car, { ...idle, brake: 0.8 }, DT);
    if (car.gear < gear) {
      downshifts++;
      const matched = engineRpmForGear(car.speed, car.gear);
      assert.ok(Math.abs(rpmBefore - matched) < 400, `revs ${rpmBefore.toFixed(0)} met gear ${car.gear} at ${matched.toFixed(0)}`);
    }
    gear = car.gear;
    rpmBefore = car.rpm;
  }
  assert.ok(downshifts >= 3, `${downshifts} downshifts`);

  // Hunting would show as a downshift while the pedal is held still and the car gathers speed.
  for (const throttle of [0.15, 0.35, 0.6]) {
    const cruiser = createVehicle(0, 0, 0);
    let highest = 0;
    for (let t = 0; t < 45; t += DT) {
      stepVehicle(cruiser, { ...idle, throttle }, DT);
      assert.ok(cruiser.gear >= highest, `hunting at throttle ${throttle}: ${highest} -> ${cruiser.gear}`);
      highest = cruiser.gear;
    }
  }
});

test('a hairpin on the keyboard is taken in one gear: no short-shift while feathering, no kickdown on the exit', () => {
  const car = carAt(120, 3);
  car.throttleMemory = 1;
  const drive = keyboardDriver();
  while (car.speed > 75 * KMH) stepVehicle(car, drive(car, { brake: 1 }), DT);
  while (car.speed > 58 * KMH) stepVehicle(car, drive(car, { brake: 1, steer: 0.5 }), DT);
  const gears = new Set();
  // Mid-corner the driver taps the throttle to hold ~55 km/h, then floors it on the way out.
  for (let t = 0; t < 2; t += DT) {
    stepVehicle(car, drive(car, { steer: 1, throttle: car.speed < 55 * KMH ? 1 : 0 }), DT);
    gears.add(car.gear);
  }
  for (let t = 0; t < 1.2; t += DT) {
    stepVehicle(car, drive(car, { steer: 0.6, throttle: 1 }), DT);
    gears.add(car.gear);
  }
  assert.deepEqual([...gears], [2], `gears used: ${[...gears].join(', ')}`);
  assert.ok(car.rpm > 5000, `in the power band on the exit (${car.rpm.toFixed(0)} rpm)`);
});

test('the car goes light over a crest and heavy in a compression', () => {
  const loadOver = (curvature) => {
    const car = carAt(120, 5);
    let extreme = 1;
    for (let t = 0; t < 1.5; t += DT) {
      const x = car.z;
      // Road height as a parabola along the path: curvature < 0 is a crest.
      stepVehicle(car, { ...idle, throttle: holdSpeed(car, 120) }, DT, 1, { slope: 0, bank: 0, height: 0.5 * curvature * x * x });
      if (t > 0.5) extreme = curvature < 0 ? Math.min(extreme, car.verticalLoad) : Math.max(extreme, car.verticalLoad);
    }
    return { car, extreme };
  };
  // A 0.002 1/m crest at 33 m/s pulls ~2.2 m/s^2 out from under the car.
  const crest = loadOver(-0.002);
  const dip = loadOver(0.002);
  assert.ok(crest.extreme < 0.85 && crest.extreme > 0.65, `crest load ${crest.extreme.toFixed(2)}`);
  assert.ok(dip.extreme > 1.15 && dip.extreme < 1.35, `compression load ${dip.extreme.toFixed(2)}`);
  assert.ok(crest.car.body.heave > dip.car.body.heave, 'the body rises over the crest and squats in the dip');
});

// ---- Collisions with the real vehicle model ----

function straightWall(kind = 'guardrail', limit = 6) {
  return {
    length: 100000,
    project: (x, z) => ({ s: z, lateral: -x, height: 0 }),
    pointAt: (s) => ({ x: 0, y: 0, z: s }),
    tangentAt: () => ({ x: 0, z: 1 }),
    roadHeightAt: () => 0,
    boundsAt: () => ({ left: limit, right: limit, kind, leftKind: kind, rightKind: kind }),
  };
}

/** Drives the car (no inputs) for `seconds` with collisions; returns the impacts seen. */
function driveWithCollisions(car, collision, seconds, onFrame = () => {}) {
  const impacts = [];
  for (let t = 0; t < seconds; t += DT) {
    stepVehicle(car, idle, DT);
    impacts.push(...collision.step(car, DT));
    onFrame(car);
  }
  return impacts;
}

function cornerLaterals(car) {
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  return [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([sx, sz]) => -(car.x - fz * sx * CAR_HALF_WIDTH + fx * sz * CAR_HALF_LENGTH));
}

test('a 20 deg hit on the rail at 100 km/h scrapes along it, keeping most of its speed', () => {
  for (const kind of ['guardrail', 'wall']) {
    const collision = createCollision({ track: straightWall(kind) });
    const heading = -20 / DEG; // toward the right-hand rail (world -x)
    const car = createVehicle(-1, 0, heading);
    car.speed = 100 * KMH;
    car.gear = 4;
    collision.step(car, DT);
    let maxYawRate = 0;
    const impacts = driveWithCollisions(car, collision, 1.2, (c) => {
      maxYawRate = Math.max(maxYawRate, Math.abs(c.yawRate));
      for (const lateral of cornerLaterals(c)) assert.ok(lateral < 6.05, `${kind}: corner through the rail at ${lateral}`);
    });
    assert.ok(impacts.some((impact) => impact.speed > 5), `${kind}: the hit registers`);
    const speed = Math.hypot(car.vx, car.vz);
    assert.ok(speed > 0.6 * 100 * KMH, `${kind}: kept ${((speed / (100 * KMH)) * 100).toFixed(0)} % of its speed`);
    assert.ok(car.vz > 0.9 * speed, `${kind}: deflected to run along the rail`);
    assert.ok(car.vx > -1, `${kind}: no longer driving into it`);
    assert.ok(maxYawRate < 2.5, `${kind}: kicked, not spun (${maxYawRate.toFixed(2)} rad/s)`);
  }
});

test('a head-on hit at 50 km/h stops at the wall without passing through it', () => {
  const collision = createCollision({ track: straightWall('wall') });
  const car = createVehicle(-1, 0, -Math.PI / 2); // facing world -x, straight at the right wall
  car.speed = 50 * KMH;
  car.gear = 2;
  collision.step(car, DT);
  const impacts = driveWithCollisions(car, collision, 1.5, (c) => {
    for (const lateral of cornerLaterals(c)) assert.ok(lateral < 6.05, `corner through the wall at ${lateral}`);
  });
  const [first] = impacts.filter((impact) => impact.speed > 5);
  assert.ok(first && first.speed > 12, 'reports the full closing speed');
  assert.ok(Math.hypot(car.vx, car.vz) < 3, 'the car is stopped (or bouncing gently) after the hit');
  assert.ok(car.impactCount <= 3, `one hit, not a stream of them (${car.impactCount})`);
});

test('sliding along a wall with the nose pressed against it is a quiet scrape, not repeated hits', () => {
  const collision = createCollision({ track: straightWall('wall') });
  const car = createVehicle(-4.9, 0, -0.05);
  car.speed = 25;
  car.gear = 3;
  collision.step(car, DT);
  for (let t = 0; t < 2; t += DT) {
    stepVehicle(car, { ...idle, throttle: 0.3, steer: 0.3 }, DT);
    collision.step(car, DT);
  }
  assert.ok(car.impactCount <= 2, `${car.impactCount} impacts while scraping`);
  assert.ok(car.speed > 15, 'keeps moving along the wall');
});

test('random inputs, road profiles and wall hits never produce NaN', () => {
  let seed = 99;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const collision = createCollision({ track: straightWall('guardrail') });
  const car = createVehicle(0, 0, 0);
  let height = 0;
  for (let i = 0; i < 5000; i++) {
    height += (random() - 0.5) * (random() < 0.01 ? 5 : 0.1);
    const input = {
      throttle: random() < 0.6 ? random() : 0,
      brake: random() < 0.2 ? random() : 0,
      steer: random() * 2 - 1,
      handbrake: random() < 0.05,
    };
    const env = { slope: random() * 0.2 - 0.1, bank: random() * 0.1 - 0.05, height: random() < 0.002 ? Number.NaN : height };
    stepVehicle(car, input, [DT, 1 / 144, 0.05, 0][i % 4], 0.3 + random() * 0.7, env);
    collision.step(car, DT);
    for (const key of ['x', 'z', 'heading', 'speed', 'lateralSpeed', 'yawRate', 'rpm', 'verticalLoad']) {
      assert.ok(Number.isFinite(car[key]), `${key} became ${car[key]} at step ${i}`);
    }
    assert.ok(Object.values(car.body).every(Number.isFinite));
    assert.ok(car.tyreSlip.every(Number.isFinite));
  }
});

test('a rolling reset preserves a 20 mph forward velocity', async () => {
  const { resetVehicle, RECOVERY_SPEED } = await import('../src/game/vehicle.js');
  const car = createVehicle();
  resetVehicle(car, 10, 20, Math.PI / 2, RECOVERY_SPEED);
  assert.equal(car.speed / .44704, 20);
  assert.ok(Math.abs(car.vx - RECOVERY_SPEED) < 1e-10);
  assert.ok(Math.abs(car.vz) < 1e-10);
});

test('held boost adds acceleration, drains the charge and recovers when released', () => {
  const boosted = carAt(65, 2);
  const stock = carAt(65, 2);
  for (let i = 0; i < 90; i++) {
    stepVehicle(boosted, { throttle: 1, boost: true }, 1 / 60);
    stepVehicle(stock, { throttle: 1 }, 1 / 60);
  }
  assert.ok(boosted.speed > stock.speed + 1);
  const remaining = boosted.boostCharge;
  assert.ok(remaining < .8 && remaining > 0);
  stepVehicle(boosted, { throttle: 0 }, .04);
  assert.ok(boosted.boostCharge > remaining);
  assert.equal(boosted.boostActive, false);
});

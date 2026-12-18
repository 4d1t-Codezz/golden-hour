import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  IDLE_RPM,
  firingFrequency,
  cycleFrequency,
  cycleEvents,
  EVENT_EXHAUST,
  EVENT_INTAKE,
  EVENT_VALVE_SEAT,
  FIRING_ORDER,
  bankOf,
  rpmFraction,
  crankSeconds,
  pipeDelaySamples,
  idleCombustion,
  combustionLoad,
  exhaustPulse,
  intakePulse,
  combustionVariation,
  throttleReflection,
  overrunIntensity,
  limiterEngaged,
  exhaustCutoff,
  gearWhine,
  createRandom,
} from '../src/audio/engineModel.js';

test('a six-cylinder four-stroke fires three times per crank revolution', () => {
  assert.equal(firingFrequency(6000), 300);
  assert.equal(firingFrequency(900), 45);
});

test('the engine cycle (two revolutions) is the half-order fundamental', () => {
  assert.equal(cycleFrequency(6000), 50);
});

test('each cycle has one blowdown, one intake stroke and two valve seatings per cylinder', () => {
  const events = cycleEvents();
  assert.equal(events.length, 24);
  assert.equal(events.filter((e) => e.type === EVENT_EXHAUST).length, 6);
  assert.equal(events.filter((e) => e.type === EVENT_INTAKE).length, 6);
  assert.equal(events.filter((e) => e.type === EVENT_VALVE_SEAT).length, 12);
  for (let i = 0; i < events.length; i++) {
    assert.ok(events[i].angle >= 0 && events[i].angle < 720);
    if (i > 0) assert.ok(events[i].angle >= events[i - 1].angle, 'sorted by crank angle');
  }
});

test('blowdowns are spaced about 120 degrees apart and alternate between the banks', () => {
  const exhaust = cycleEvents()
    .filter((e) => e.type === EVENT_EXHAUST)
    .sort((a, b) => a.slot - b.slot);
  for (let i = 1; i < exhaust.length; i++) {
    const spacing = (exhaust[i].angle - exhaust[i - 1].angle + 720) % 720;
    assert.ok(Math.abs(spacing - 120) < 6, `spacing ${spacing}`);
    assert.notEqual(exhaust[i].bank, exhaust[i - 1].bank);
  }
  assert.deepEqual(FIRING_ORDER.map(bankOf), [0, 1, 0, 1, 0, 1]);
});

test('rpmFraction maps idle to 0 and the redline to 1', () => {
  assert.equal(rpmFraction(IDLE_RPM, 9000), 0);
  assert.equal(rpmFraction(9000, 9000), 1);
  assert.equal(rpmFraction(20000, 9000), 1);
  assert.equal(rpmFraction(0, 9000), 0);
});

test('crank timing and pipe delays scale as physics says', () => {
  assert.ok(Math.abs(crankSeconds(6000, 360) - 0.01) < 1e-12, 'one revolution at 6000 rpm is 10 ms');
  assert.equal(pipeDelaySamples(1, 48000, 500), 96);
  assert.equal(pipeDelaySamples(0, 48000, 500), 1, 'never a zero-length delay');
});

test('the engine fuels at idle but cuts fuel on the overrun', () => {
  assert.ok(idleCombustion(IDLE_RPM) > 0.1);
  assert.equal(idleCombustion(4000), 0);
  assert.equal(combustionLoad(5000, 0), 0);
  assert.equal(combustionLoad(5000, 0.7), 0.7);
  assert.ok(combustionLoad(IDLE_RPM, 0) > 0);
});

test('blowdown pulses shorten with revs and grow and sharpen with load', () => {
  const low = exhaustPulse(2000, 1, 9500);
  const high = exhaustPulse(8000, 1, 9500);
  assert.ok(high.attack < low.attack && high.decay < low.decay);
  const coasting = exhaustPulse(6000, 0, 9500);
  const pulling = exhaustPulse(6000, 1, 9500);
  assert.ok(pulling.amplitude > coasting.amplitude * 3);
  assert.ok(pulling.attack < coasting.attack);
  assert.ok(coasting.amplitude > 0, 'a motored cylinder still pumps air');
  // Even at a crawl the pulses keep an edge rather than becoming a slow swell.
  assert.ok(exhaustPulse(300, 0.2, 9500).attack < 0.002);
});

test('intake pulses are suction and follow the throttle plate', () => {
  assert.ok(intakePulse(5000, 1, 9500).amplitude < 0);
  assert.ok(Math.abs(intakePulse(5000, 1, 9500).amplitude) > 4 * Math.abs(intakePulse(5000, 0, 9500).amplitude));
});

test('combustion is least regular at idle', () => {
  assert.ok(combustionVariation(0, 0.2) > 3 * combustionVariation(1, 1));
});

test('a closed throttle reflects like a closed pipe end, an open one like an open end', () => {
  assert.ok(throttleReflection(0) > 0.5);
  assert.ok(throttleReflection(1) < -0.5);
});

test('overrun pops need a high-rpm lift-off and die away after it', () => {
  assert.equal(overrunIntensity({ rpmFrac: 0.9, throttle: 1, secondsSinceLift: 0 }), 0, 'never on throttle');
  assert.equal(overrunIntensity({ rpmFrac: 0.2, throttle: 0, secondsSinceLift: 0 }), 0, 'never at low rpm');
  const fresh = overrunIntensity({ rpmFrac: 0.9, throttle: 0, secondsSinceLift: 0.1 });
  const later = overrunIntensity({ rpmFrac: 0.9, throttle: 0, secondsSinceLift: 3 });
  assert.ok(fresh > 0.3);
  assert.ok(later < fresh * 0.2);
  assert.ok(fresh <= 1);
});

test('the limiter engages only at the redline with the throttle down', () => {
  assert.equal(limiterEngaged(8950, 9000, 1), true);
  assert.equal(limiterEngaged(8950, 9000, 0.1), false);
  assert.equal(limiterEngaged(8000, 9000, 1), false);
});

test('the muffler stays mellow at idle and opens up at high rpm under load', () => {
  assert.ok(exhaustCutoff(0, 0.1) < 2000);
  assert.ok(exhaustCutoff(1, 1) > exhaustCutoff(1, 0));
  assert.ok(exhaustCutoff(1, 1) > 4000);
});

test('gear whine is a high-rpm sound', () => {
  assert.equal(gearWhine(0.2, 1), 0);
  assert.ok(gearWhine(1, 1) > gearWhine(0.6, 1));
});

test('createRandom is deterministic per seed and stays in [0, 1)', () => {
  const a = createRandom(7);
  const b = createRandom(7);
  for (let i = 0; i < 100; i++) {
    const value = a();
    assert.equal(value, b());
    assert.ok(value >= 0 && value < 1);
  }
});

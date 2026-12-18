import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  firingFrequency,
  cycleFrequency,
  harmonicCount,
  orderLevels,
  orderOfHarmonic,
  rpmFraction,
  engineLoudness,
  intakeHowl,
  overrunIntensity,
  limiterEngaged,
  exhaustCutoff,
  createRandom,
} from '../src/audio/engineModel.js';

const levelOfOrder = (levels, order) => levels[Math.round(order * 2) - 1];
const energy = (levels) => levels.reduce((sum, a) => sum + a * a, 0);

test('a six-cylinder four-stroke fires three times per crank revolution', () => {
  assert.equal(firingFrequency(6000), 300);
  assert.equal(firingFrequency(900), 45);
});

test('the engine cycle (two revolutions) is the half-order fundamental', () => {
  assert.equal(cycleFrequency(6000), 50);
  assert.equal(orderOfHarmonic(1), 0.5);
  assert.equal(orderOfHarmonic(6), 3);
});

test('harmonic count keeps every partial below the ceiling and Nyquist', () => {
  for (const rpm of [800, 3000, 9000]) {
    const count = harmonicCount(rpm, 48000);
    assert.ok(count >= 1);
    assert.ok(count * cycleFrequency(rpm) <= 7000 + 1e-9);
  }
  assert.ok(harmonicCount(9000, 8000) * cycleFrequency(9000) < 4000);
  assert.ok(harmonicCount(100, 48000) <= 192, 'the table size bounds very low rpm');
});

test('firing order 3 dominates the low orders at mid rpm', () => {
  const levels = orderLevels({ rpm: 5000, load: 0.6, maxRpm: 9000 }, harmonicCount(5000, 48000));
  const firing = levelOfOrder(levels, 3);
  for (const order of [0.5, 1, 1.5, 2, 2.5]) assert.ok(firing > levelOfOrder(levels, order), `order ${order}`);
});

test('the bank orders (1.5, 4.5) of a flat-six sit above their unrelated neighbours', () => {
  const levels = orderLevels({ rpm: 4000, load: 0.8, maxRpm: 9000 }, harmonicCount(4000, 48000));
  assert.ok(levelOfOrder(levels, 1.5) > levelOfOrder(levels, 2));
  assert.ok(levelOfOrder(levels, 4.5) > levelOfOrder(levels, 4));
  assert.ok(levelOfOrder(levels, 0.5) > 0, 'cylinder imbalance keeps a half-order rumble');
});

test('levels are normalised to constant energy so loudness is a separate control', () => {
  for (const [rpm, load] of [[900, 0], [4500, 0.5], [9000, 1]]) {
    const levels = orderLevels({ rpm, load, maxRpm: 9000 }, harmonicCount(rpm, 48000));
    assert.ok(Math.abs(energy(levels) - 1) < 1e-4, `${rpm}/${load}`);
    assert.ok(levels.every((a) => Number.isFinite(a) && a >= 0));
  }
});

test('load brightens the spectrum: more energy above 1.5 kHz on throttle', () => {
  const rpm = 7000;
  const count = harmonicCount(rpm, 48000);
  const highShare = (levels) => {
    let high = 0;
    levels.forEach((a, k) => {
      if ((k + 1) * cycleFrequency(rpm) > 1500) high += a * a;
    });
    return high;
  };
  const coasting = orderLevels({ rpm, load: 0, maxRpm: 9000 }, count);
  const pulling = orderLevels({ rpm, load: 1, maxRpm: 9000 }, count);
  assert.ok(highShare(pulling) > highShare(coasting) * 1.5);
});

test('orderLevels writes into a supplied buffer and zeroes unused slots', () => {
  const out = new Float32Array(200).fill(9);
  const result = orderLevels({ rpm: 3000, load: 0.3, maxRpm: 9000 }, 40, out);
  assert.equal(result, out);
  assert.equal(out[40], 0);
  assert.equal(out[199], 0);
});

test('rpmFraction maps idle to 0 and the redline to 1', () => {
  assert.equal(rpmFraction(900, 9000), 0);
  assert.equal(rpmFraction(9000, 9000), 1);
  assert.equal(rpmFraction(20000, 9000), 1);
  assert.equal(rpmFraction(0, 9000), 0);
});

test('engine loudness grows with both rpm and load but never falls silent', () => {
  assert.ok(engineLoudness(0, 0) > 0.05);
  assert.ok(engineLoudness(1, 1) > engineLoudness(1, 0));
  assert.ok(engineLoudness(1, 1) > engineLoudness(0, 1));
  assert.ok(engineLoudness(1, 1) <= 1);
});

test('intake howl opens with throttle and rises in pitch with rpm', () => {
  assert.equal(intakeHowl(0.8, 0).gain, 0);
  assert.ok(intakeHowl(0.8, 1).gain > intakeHowl(0.2, 1).gain);
  assert.ok(intakeHowl(0.9, 1).frequency > intakeHowl(0.1, 1).frequency);
});

test('overrun pops need a high-rpm lift-off and die away after it', () => {
  assert.equal(overrunIntensity({ rpmFrac: 0.9, throttle: 1, secondsSinceLift: 0 }), 0, 'never on throttle');
  assert.equal(overrunIntensity({ rpmFrac: 0.2, throttle: 0, secondsSinceLift: 0 }), 0, 'never at low rpm');
  const fresh = overrunIntensity({ rpmFrac: 0.9, throttle: 0, secondsSinceLift: 0.1 });
  const later = overrunIntensity({ rpmFrac: 0.9, throttle: 0, secondsSinceLift: 3 });
  assert.ok(fresh > 0.3);
  assert.ok(later < fresh * 0.5);
  assert.ok(fresh <= 1);
});

test('the limiter engages only at the redline with the throttle down', () => {
  assert.equal(limiterEngaged(8950, 9000, 1), true);
  assert.equal(limiterEngaged(8950, 9000, 0.1), false);
  assert.equal(limiterEngaged(8000, 9000, 1), false);
});

test('the exhaust stays mellow at idle and opens up at high rpm under load', () => {
  assert.ok(exhaustCutoff(0, 0.1) < 2000);
  assert.ok(exhaustCutoff(1, 1) > exhaustCutoff(1, 0));
  assert.ok(exhaustCutoff(1, 1) > 4000);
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

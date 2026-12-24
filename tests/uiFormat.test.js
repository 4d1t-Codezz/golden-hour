import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import {
  carFigures,
  damageToastText,
  formatDistance,
  formatLapTime,
  revFraction,
  sectionLabel,
  shiftLightLevel,
  speedInUnits,
  zoneSeverities,
} from '../src/ui/format.js';

test('speed converts metres per second to the chosen unit', () => {
  assert.equal(speedInUnits(10, 'kmh'), 36);
  assert.equal(Math.round(speedInUnits(10, 'mph')), 22);
  assert.equal(speedInUnits(-10, 'kmh'), 36);
});

test('lap times read as m:ss.mmm and blank when missing', () => {
  assert.equal(formatLapTime(83.4567), '1:23.457');
  assert.equal(formatLapTime(5.05), '0:05.050');
  assert.equal(formatLapTime(null), '-:--.---');
  assert.equal(formatLapTime(NaN), '-:--.---');
});

test('every track section kind has a readable name', () => {
  for (const kind of ['forest', 'mountain', 'bridge', 'tunnel', 'town', 'lakeside', 'valley']) {
    const label = sectionLabel(kind);
    assert.ok(label && label[0] === label[0].toUpperCase(), kind);
  }
  assert.equal(sectionLabel(undefined), '');
  assert.equal(sectionLabel('quarry'), 'Quarry');
});

test('rev fraction runs from idle to the limiter', () => {
  assert.equal(revFraction(950, 950, 9500), 0);
  assert.equal(revFraction(9500, 950, 9500), 1);
  assert.equal(revFraction(20000, 950, 9500), 1);
});

test('the shift light comes on in stages approaching the redline', () => {
  assert.equal(shiftLightLevel(6000, 9000), 0);
  assert.ok(shiftLightLevel(8000, 9000) > 0);
  assert.ok(shiftLightLevel(8000, 9000) < shiftLightLevel(8800, 9000));
  assert.equal(shiftLightLevel(9000, 9000), 3);
});

test('damage events become short toasts; other events none', () => {
  assert.equal(
    damageToastText({ type: 'damage', title: 'Front-left suspension bent', label: 'Moderate' }),
    'Front-left suspension bent — Moderate',
  );
  assert.equal(damageToastText({ type: 'impact', speedKmh: 40 }), null);
  assert.equal(damageToastText({ type: 'repaired' }), 'Car repaired');
});

test('report entries collapse onto the silhouette zones by their worst severity', () => {
  const zones = zoneSeverities([
    { zone: 'front', severity: 0.4 },
    { zone: 'suspensionFL', severity: 0.2 },
    { zone: 'tyreFL', severity: 0.6 },
    { zone: 'engine', severity: 0.1 },
  ]);
  assert.equal(zones.front, 0.4);
  assert.equal(zones.wheelFL, 0.6);
  assert.equal(zones.engine, 0.1);
  assert.equal(zones.rear, 0);
  assert.equal(zones.wheelRR, 0);
});

test('the garage line gives power, sprint and top speed, and nothing for a car without figures', () => {
  assert.equal(carFigures(CAR_SPECS.svj), '759 hp · 0–60 mph in 2.5 s · 217 mph');
  assert.equal(carFigures(CAR_SPECS.amgone), '1,049 hp · 0–62 mph in 2.9 s · 219 mph');
  assert.equal(carFigures(undefined), '');
  assert.equal(carFigures(CAR_SPECS.roadster), '10,000 Nm · 0–60 mph in 1.9 s · 250 mph');
  for (const spec of Object.values(CAR_SPECS)) assert.match(carFigures(spec), /^[\d,]+ (hp|Nm) · 0–6[02] mph in \d\.\d s · \d+ mph$/);
});

test('distances on the road read as on its signs: tenths far away, round feet or metres close by', () => {
  assert.equal(formatDistance(1609.344 * 1.24, 'mph'), '1.2 mi');
  assert.equal(formatDistance(1609.344 * 0.25, 'mph'), '0.3 mi');
  assert.equal(formatDistance(270, 'mph'), '900 ft');
  assert.equal(formatDistance(3, 'mph'), '0 ft');
  assert.equal(formatDistance(1609.344 * 0.194, 'mph'), '1000 ft');
  assert.equal(formatDistance(1240, 'kmh'), '1.2 km');
  assert.equal(formatDistance(960, 'kmh'), '950 m');
  assert.equal(formatDistance(999, 'kmh'), '1.0 km');
  assert.equal(formatDistance(20, 'kmh'), '0 m');
});

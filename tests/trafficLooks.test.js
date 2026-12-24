import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Color } from 'three';
import { FIRST_HEAVY_LANE, TRAFFIC_TYPES, trafficModel } from '../src/game/trafficTypes.js';
import { trafficLook } from '../src/world/trafficLooks.js';

const cars = Array.from({ length: 6000 }, (_, id) => ({ id, model: trafficModel(id, FIRST_HEAVY_LANE) }))
  .map((car) => ({ ...car, look: trafficLook(car.id, car.model) }));
const shareOf = (list, is) => list.filter(is).length / list.length;
const hslOf = ({ look }) => new Color(look.paint).getHSL({}, 'srgb');

test('a vehicle looks the same whenever it is asked for', () => {
  for (const { id, model, look } of cars.slice(0, 200)) assert.deepEqual(trafficLook(id, model), look);
});

test('private cars wear the colours of real traffic: mostly white, black, grey and silver', () => {
  const special = new Set(['taxi', 'classic', 'van', 'truck', 'bus', 'semi']);
  const own = cars.filter(({ model }) => !special.has(model));
  const plain = shareOf(own, (car) => hslOf(car).s < 0.15);
  assert.ok(plain > 0.68 && plain < 0.86, `${plain} without colour`);
  const white = shareOf(own, (car) => hslOf(car).s < 0.15 && hslOf(car).l > 0.8);
  const black = shareOf(own, (car) => hslOf(car).s < 0.25 && hslOf(car).l < 0.12);
  assert.ok(white > 0.18 && white < 0.32, `${white} white`);
  assert.ok(black > 0.14 && black < 0.28, `${black} black`);
  const hues = new Set(own.map(({ look }) => look.paint));
  assert.ok(hues.size >= 14, `${hues.size} paints`);
  const metallic = shareOf(own, ({ look }) => look.flake > 0.2);
  assert.ok(metallic > 0.4 && metallic < 0.9, `${metallic} metallic`);
});

test('taxis are yellow or white', () => {
  const taxis = cars.filter(({ model }) => model === 'taxi').map(hslOf);
  assert.ok(taxis.every(({ h, s, l }) => l > 0.8 || (s > 0.6 && h > 0.09 && h < 0.17)));
});

test('some of a kind carry extra parts, and most private cars do not', () => {
  for (const model of ['suv', 'minivan', 'pickup', 'large-suv']) {
    const plain = shareOf(cars.filter((car) => car.model === model), ({ look }) => look.option === 0);
    assert.ok(plain > 0.5 && plain < 0.95, `${model}: ${plain} plain`);
  }
});

test('two vehicles of one kind near each other rarely look the same', () => {
  for (const model of Object.keys(TRAFFIC_TYPES)) {
    const row = cars.filter((car) => car.model === model).map(({ look }) => JSON.stringify(look));
    const twins = shareOf(row.slice(1), (look, i) => look === row[i]);
    assert.ok(twins < 0.3, `${model}: ${twins}`);
  }
});

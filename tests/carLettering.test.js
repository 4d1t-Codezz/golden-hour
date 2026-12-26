import test from 'node:test';
import assert from 'node:assert/strict';
import { CAR_MODELS } from '../src/world/carModels.js';
import { LETTERING_SHAPES } from '../src/world/carLetteringShapes.js';
import { maskSize } from '../src/world/carLettering.js';

const lettered = Object.entries(CAR_MODELS).filter(([, car]) => car.lettering);
const names = Object.entries(CAR_MODELS).flatMap(([name, { lettering, wingLettering }]) => [lettering, wingLettering].filter(Boolean).map(({ word }) => [name, word]));

test('the GT3 RS and the SVJ wear their own names', () => {
  assert.deepEqual(Object.fromEntries(lettered.map(([name, car]) => [name, car.lettering.word])), { gt3: 'GT3 RS', svj: 'SVJ' });
});

test('every name on a car has a drawn shape that fits its box', () => {
  assert.ok(names.some(([, word]) => word === 'PORSCHE'));
  for (const [name, word] of names) {
    const { size, path } = LETTERING_SHAPES[word];
    const pairs = path.match(/-?[\d.]+/g).map(Number);
    assert.ok(pairs.length > 20, `${name} has an empty shape`);
    assert.ok(Math.min(...pairs) >= 0 && Math.max(...pairs) <= size[0], `${name} leaves its box`);
  }
});

test('the mask is a little larger than the decal, for its empty border', () => {
  const [long, tall] = maskSize([1.44, 0.16]);
  assert.ok(long > 1.44 && long < 1.5);
  assert.ok(tall > 0.16 && tall < 0.18);
});

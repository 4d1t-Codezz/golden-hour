import test from 'node:test';
import assert from 'node:assert/strict';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import { factoryLivery, sanitizeLivery } from '../src/game/livery.js';
import { CAR_MODELS } from '../src/world/carModels.js';

test('every car in the garage has its own physics and engine', () => {
  assert.deepEqual(Object.keys(CAR_MODELS).filter((id) => !Object.hasOwn(CAR_SPECS, id)), []);
});

test('no two cars leave the factory in the same paint', () => {
  const paints = Object.keys(CAR_MODELS).map((id) => sanitizeLivery(factoryLivery(id)).paint);
  assert.equal(new Set(paints).size, paints.length);
});

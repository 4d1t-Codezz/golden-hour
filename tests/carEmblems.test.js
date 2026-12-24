import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMBLEMS } from '../src/world/carEmblems.js';
import { CAR_MODELS } from '../src/world/carModels.js';

test('every garage car has its maker\'s sign for the steering wheel', () => {
  for (const name of Object.keys(CAR_MODELS)) assert.equal(typeof EMBLEMS[name], 'function', name);
});

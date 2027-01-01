import assert from 'node:assert/strict';
import test from 'node:test';
import { rankDrivers } from '../src/ui/roomBoard.js';
import { loadName } from '../src/ui/roomPanel.js';

test('the board puts the best score first and keeps level drivers in the order they joined', () => {
  const drivers = [
    { id: 2, name: 'Jordan', points: 50 },
    { id: 0, name: 'Max', points: 50 },
    { id: 1, name: 'Sam', points: 900 },
  ];
  assert.deepEqual(rankDrivers(drivers).map(({ name }) => name), ['Sam', 'Max', 'Jordan']);
  assert.equal(drivers[0].name, 'Jordan');
});

test('a saved name is cleaned, and a missing or blocked one is empty', () => {
  const storage = (value) => ({ getItem: () => value });
  assert.equal(loadName(storage('  Sam ')), 'Sam');
  assert.equal(loadName(storage('x'.repeat(50))).length, 14);
  assert.equal(loadName(storage(null)), '');
  assert.equal(loadName(undefined), '');
  assert.equal(loadName({ getItem() { throw new Error('blocked'); } }), '');
});

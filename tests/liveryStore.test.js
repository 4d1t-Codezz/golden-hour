import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLivery, randomLivery, saveLivery } from '../src/ui/liveryStore.js';
import { DEFAULT_LIVERY, sanitizeLivery } from '../src/game/livery.js';

function memoryStorage() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) };
}

test('a saved livery loads back sanitized', () => {
  const storage = memoryStorage();
  const livery = { ...DEFAULT_LIVERY, paint: '#112233', stripes: 'twin', number: '7' };
  saveLivery(storage, livery);
  assert.deepEqual(loadLivery(storage), sanitizeLivery(livery));
});

test('nothing stored, or junk stored, gives the default livery', () => {
  assert.deepEqual(loadLivery(memoryStorage()), sanitizeLivery(DEFAULT_LIVERY));
  const storage = memoryStorage();
  storage.setItem('drive.livery.v1', 'nope{');
  assert.deepEqual(loadLivery(storage), sanitizeLivery(DEFAULT_LIVERY));
  assert.deepEqual(loadLivery(undefined), sanitizeLivery(DEFAULT_LIVERY));
});

test('random liveries are valid and depend only on the random source', () => {
  let seed = 1;
  const rng = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 50; i++) {
    const livery = randomLivery(rng);
    assert.deepEqual(sanitizeLivery(livery), livery);
  }
  const fixed = () => 0.5;
  assert.deepEqual(randomLivery(fixed), randomLivery(fixed));
});

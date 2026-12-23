import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLivery, randomLivery, saveLivery } from '../src/ui/liveryStore.js';
import { DEFAULT_LIVERY, factoryLivery, sanitizeLivery } from '../src/game/livery.js';

function memoryStorage() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) };
}

test('a saved livery loads back sanitized', () => {
  const storage = memoryStorage();
  const livery = { ...DEFAULT_LIVERY, paint: '#112233', stripes: 'twin', number: '7' };
  saveLivery(storage, livery, 'gt3');
  assert.deepEqual(loadLivery(storage, 'gt3'), sanitizeLivery(livery));
});

test('every car keeps its own livery', () => {
  const storage = memoryStorage();
  saveLivery(storage, { ...DEFAULT_LIVERY, paint: '#112233' }, 'gt3');
  saveLivery(storage, { ...DEFAULT_LIVERY, paint: '#445566' }, 'm4');
  assert.equal(loadLivery(storage, 'gt3').paint, '#112233');
  assert.equal(loadLivery(storage, 'm4').paint, '#445566');
  assert.deepEqual(loadLivery(storage, '720s'), sanitizeLivery(factoryLivery('720s')));
});

test('a livery saved when all cars shared one stays with the car that was in use', () => {
  const storage = memoryStorage();
  storage.setItem('drive.livery.v1', JSON.stringify({ ...DEFAULT_LIVERY, paint: '#112233' }));
  storage.setItem('drive.model', 'svj');
  assert.equal(loadLivery(storage, 'svj').paint, '#112233');
  assert.deepEqual(loadLivery(storage, 'gt3'), sanitizeLivery(factoryLivery('gt3')));
  // Neither taking another car nor saving its paint moves it.
  storage.setItem('drive.model', 'm4');
  assert.deepEqual(loadLivery(storage, 'm4'), sanitizeLivery(factoryLivery('m4')));
  saveLivery(storage, { ...DEFAULT_LIVERY, paint: '#445566' }, 'm4');
  assert.equal(loadLivery(storage, 'svj').paint, '#112233');
});

test('nothing stored, or junk stored, gives the factory paint', () => {
  const factory = sanitizeLivery(factoryLivery('gt3'));
  assert.deepEqual(loadLivery(memoryStorage(), 'gt3'), factory);
  for (const junk of ['nope{', 'null', '[1]', '"x"', '{"gt3":4}']) {
    const storage = memoryStorage();
    storage.setItem('drive.livery.v1', junk);
    storage.setItem('drive.liveries.v2', junk);
    const loaded = loadLivery(storage, 'gt3');
    assert.deepEqual(sanitizeLivery(loaded), loaded, junk);
  }
  assert.deepEqual(loadLivery(undefined, 'gt3'), factory);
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

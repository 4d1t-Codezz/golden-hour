import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, FOV_RANGE, loadSettings, sanitizeSettings, saveSettings } from '../src/ui/settingsStore.js';
import { QUALITY_TIERS } from '../src/core/quality.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    data,
  };
}

test('defaults are valid and use an existing quality tier', () => {
  assert.deepEqual(sanitizeSettings(DEFAULT_SETTINGS), { ...DEFAULT_SETTINGS });
  assert.ok(QUALITY_TIERS[DEFAULT_SETTINGS.quality]);
});

test('malformed values fall back field by field', () => {
  const settings = sanitizeSettings({
    quality: 'insane',
    motionBlur: 'yes',
    steerLean: 1,
    fov: 400,
    units: 'furlongs',
    masterVolume: -2,
    engineVolume: '0.3',
    effectsVolume: NaN,
    menuVolume: 7,
    showStats: true,
    extra: 1,
  });
  assert.equal(settings.quality, DEFAULT_SETTINGS.quality);
  assert.equal(settings.motionBlur, DEFAULT_SETTINGS.motionBlur);
  assert.equal(settings.steerLean, DEFAULT_SETTINGS.steerLean);
  assert.equal(settings.fov, FOV_RANGE.max);
  assert.equal(settings.units, DEFAULT_SETTINGS.units);
  assert.equal(settings.masterVolume, 0);
  assert.equal(settings.engineVolume, 0.3);
  assert.equal(settings.effectsVolume, DEFAULT_SETTINGS.effectsVolume);
  assert.equal(settings.menuVolume, 1);
  assert.equal(settings.showStats, true);
  assert.equal('extra' in settings, false);
});

test('garbage input gives the defaults', () => {
  for (const junk of [null, undefined, 3, 'x', []]) assert.deepEqual(sanitizeSettings(junk), { ...DEFAULT_SETTINGS });
});

test('menu sounds can be switched off, and settings saved before they existed get them', () => {
  assert.equal(sanitizeSettings({ menuVolume: 0 }).menuVolume, 0);
  assert.equal(sanitizeSettings({ masterVolume: 0.5 }).menuVolume, DEFAULT_SETTINGS.menuVolume);
});

test('settings round-trip through storage', () => {
  const storage = memoryStorage();
  const changed = { ...DEFAULT_SETTINGS, quality: 'high', units: 'mph', fov: 55, motionBlur: false };
  saveSettings(storage, changed);
  assert.deepEqual(loadSettings(storage), changed);
});

test('unreadable or failing storage never throws', () => {
  assert.deepEqual(loadSettings(memoryStorage({ 'drive.settings.v1': '{not json' })), { ...DEFAULT_SETTINGS });
  assert.deepEqual(loadSettings(null), { ...DEFAULT_SETTINGS });
  const throwing = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('quota');
    },
  };
  assert.deepEqual(loadSettings(throwing), { ...DEFAULT_SETTINGS });
  assert.doesNotThrow(() => saveSettings(throwing, DEFAULT_SETTINGS));
});

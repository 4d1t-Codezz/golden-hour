// Player settings: plain data persisted in localStorage. Everything read back is sanitized
// field by field, because an older build or a hand-edited value must never break start-up.
import { QUALITY_TIERS } from '../core/quality.js';
import { MUSIC_SOURCES } from '../music/musicPlayer.js';

export const STORAGE_KEY = 'drive.settings.v1';
export const FOV_RANGE = Object.freeze({ min: 35, max: 75, step: 1 });
export const UNITS = Object.freeze(['mph']);

export const DEFAULT_SETTINGS = Object.freeze({
  quality: 'auto',
  motionBlur: true,
  // Matches the long lens main.js has always used.
  fov: 42,
  units: 'mph',
  // The view and the car lean into the corners.
  steerLean: true,
  masterVolume: 0.8,
  engineVolume: 1,
  effectsVolume: 0.85,
  menuVolume: 0.7,
  // Where the music comes from: a key of MUSIC_SOURCES, or 'off'.
  music: 'off',
  showStats: false,
});

function unit(value, fallback) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
}

function fov(value) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) return DEFAULT_SETTINGS.fov;
  return Math.round(Math.min(FOV_RANGE.max, Math.max(FOV_RANGE.min, number)));
}

const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

export function sanitizeSettings(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const d = DEFAULT_SETTINGS;
  return {
    quality: Object.hasOwn(QUALITY_TIERS, source.quality) ? source.quality : d.quality,
    motionBlur: bool(source.motionBlur, d.motionBlur),
    fov: fov(source.fov),
    units: UNITS.includes(source.units) ? source.units : d.units,
    steerLean: bool(source.steerLean, d.steerLean),
    masterVolume: unit(source.masterVolume, d.masterVolume),
    engineVolume: unit(source.engineVolume, d.engineVolume),
    effectsVolume: unit(source.effectsVolume, d.effectsVolume),
    menuVolume: unit(source.menuVolume, d.menuVolume),
    music: Object.hasOwn(MUSIC_SOURCES, source.music) ? source.music : d.music,
    showStats: bool(source.showStats, d.showStats),
  };
}

/** Storage may be missing, blocked (private mode) or full: settings then live for the session only. */
export function loadSettings(storage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return sanitizeSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizeSettings(null);
  }
}

export function saveSettings(storage, settings) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
  } catch {
    // Ignored on purpose, see loadSettings.
  }
}

// Persistence and randomisation for the livery editor. The schema and its validation belong to
// src/game/livery.js; this module only stores what sanitizeLivery accepts.
import { FINISHES, STRIPE_STYLES, factoryLivery, sanitizeLivery } from '../game/livery.js';
import { carModelOrDefault } from '../world/carModels.js';

const STORAGE_KEY = 'drive.liveries.v2';
/** Held one livery for all cars. */
const SHARED_LIVERY_KEY = 'drive.livery.v1';

function parse(storage, key) {
  try {
    const value = JSON.parse(storage?.getItem(key) ?? 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Saved liveries by car. One saved for all cars moves, once, to the car it was last seen on. */
function savedLiveries(storage) {
  const saved = parse(storage, STORAGE_KEY);
  if (saved) return saved;
  const shared = parse(storage, SHARED_LIVERY_KEY);
  if (!shared) return {};
  const moved = { [carModelOrDefault(storage.getItem('drive.model'))]: shared };
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(moved));
  } catch {
    // Storage is full or read-only: it is found again next time.
  }
  return moved;
}

export function loadLivery(storage, model) {
  const saved = savedLiveries(storage);
  return sanitizeLivery(Object.hasOwn(saved, model) ? saved[model] : factoryLivery(model));
}

export function saveLivery(storage, livery, model) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify({ ...savedLiveries(storage), [model]: sanitizeLivery(livery) }));
    return true;
  } catch {
    return false;
  }
}

function hslToHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const channel = (n) => {
    const value = l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

const pick = (random, list) => list[Math.min(list.length - 1, Math.floor(random() * list.length))];

/**
 * A coherent random livery: colours are drawn in HSL so the result looks designed (one hue
 * family plus a contrasting accent) rather than like five unrelated swatches.
 */
export function randomLivery(random = Math.random) {
  const hue = random() * 360;
  const neutral = random() < 0.3;
  const paint = neutral ? hslToHex(hue, 0.04, pick(random, [0.08, 0.5, 0.86])) : hslToHex(hue, 0.55 + random() * 0.35, 0.3 + random() * 0.25);
  const accentHue = (hue + 150 + random() * 60) % 360;
  const accent = hslToHex(accentHue, 0.7, 0.5);
  const stripes = pick(random, STRIPE_STYLES);
  const dark = pick(random, ['#111214', '#1c1d20', '#2a2b2f']);
  return sanitizeLivery({
    paint,
    finish: pick(random, FINISHES),
    flake: Math.round(random() * 100) / 100,
    accent: random() < 0.5 ? paint : accent,
    stripes,
    stripeColor: random() < 0.5 ? accent : '#f2f2ee',
    number: random() < 0.5 ? String(1 + Math.floor(random() * 99)) : '',
    numberColor: dark,
    wheelColor: random() < 0.6 ? dark : hslToHex(hue, 0.05, 0.72),
    caliperColor: accent,
    windowTint: Math.round((0.3 + random() * 0.6) * 100) / 100,
  });
}

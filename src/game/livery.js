// Car livery: the paint scheme a player picks in the livery editor. Plain data, so it can be
// stored in localStorage and shared; car.setLivery() turns it into shader uniforms.

export const FINISHES = Object.freeze(['gloss', 'metallic', 'pearl', 'matte', 'satin', 'crystal']);
export const STRIPE_STYLES = Object.freeze(['none', 'center', 'twin', 'side', 'hood']);
export const PATTERNS = Object.freeze(['none', 'blossom']);
export const MAX_NUMBER_LENGTH = 3;

/** A blue-grey metallic, for whatever a stored livery leaves out. */
export const DEFAULT_LIVERY = Object.freeze({
  paint: '#7d868b',
  finish: 'metallic',
  flake: 0.6,
  accent: '#7d868b',
  stripes: 'none',
  stripeColor: '#f2f2ee',
  number: '',
  numberColor: '#111111',
  wheelColor: '#65666a',
  caliperColor: '#98342b',
  windowTint: 0.55,
  pattern: 'none',
  // Bumpers, sills and arches of black plastic, and black rubber.
  trimColor: '#1d1d1d',
  tyreColor: '#343434',
  // The maker's name across the rear wing, on cars that have one.
  wingName: false,
  // Bonnet, roof and wing panels of carbon fibre without paint, on cars that have them.
  bareCarbon: true,
});

const preset = (id, name, overrides) => Object.freeze({ id, name, livery: Object.freeze({ ...DEFAULT_LIVERY, ...overrides }) });

export const LIVERY_PRESETS = Object.freeze([
  preset('ice-grey', 'Ice Grey Metallic', {}),
  preset('chalk', 'Chalk', {
    paint: '#bdb9ae',
    finish: 'gloss',
    flake: 0,
    accent: '#18191b',
    wheelColor: '#1d1e20',
    caliperColor: '#b3141c',
  }),
  preset('guards-red', 'Guards Red', {
    paint: '#b8121c',
    finish: 'gloss',
    flake: 0,
    accent: '#b8121c',
    wheelColor: '#161618',
    caliperColor: '#e8b100',
  }),
  preset('shark-blue', 'Shark Blue', {
    paint: '#1e57c2',
    finish: 'gloss',
    flake: 0.1,
    accent: '#121315',
    wheelColor: '#18191b',
    caliperColor: '#c9a227',
  }),
  preset('python-green', 'Python Green', {
    paint: '#4f9e2f',
    finish: 'gloss',
    flake: 0.05,
    accent: '#121315',
    wheelColor: '#141416',
    caliperColor: '#151515',
  }),
  preset('obsidian', 'Obsidian & Gold', {
    paint: '#0c0d10',
    finish: 'metallic',
    flake: 0.7,
    accent: '#0c0d10',
    wheelColor: '#a3823f',
    caliperColor: '#1b1b1d',
    windowTint: 0.8,
  }),
  preset('champagne', 'Champagne & Burgundy', {
    paint: '#c9bbaf',
    finish: 'satin',
    flake: 0.45,
    accent: '#4a0f1a',
    stripes: 'side',
    stripeColor: '#8f1420',
    wheelColor: '#4d101b',
    caliperColor: '#1b1b1d',
    windowTint: 0.7,
  }),
  preset('heritage', 'Heritage Stripes', {
    paint: '#ecebe5',
    finish: 'gloss',
    flake: 0,
    accent: '#ecebe5',
    stripes: 'twin',
    stripeColor: '#16295a',
    wheelColor: '#c9cacc',
    caliperColor: '#16295a',
    windowTint: 0.4,
  }),
  preset('endurance', 'Endurance #47', {
    paint: '#10233f',
    finish: 'satin',
    flake: 0.2,
    accent: '#f08a00',
    stripes: 'side',
    stripeColor: '#f08a00',
    number: '47',
    numberColor: '#111111',
    wheelColor: '#18191b',
    caliperColor: '#f08a00',
  }),
  preset('crystal-blue', 'Crystal Blue', {
    paint: '#27427c',
    finish: 'crystal',
    flake: 0,
    accent: '#dfe9f6',
    stripeColor: '#dfe9f6',
    wheelColor: '#121315',
    caliperColor: '#1b1b1d',
    windowTint: 0.1,
    trimColor: '#30415f',
  }),
  preset('sakura', 'Sakura', {
    paint: '#efecee',
    finish: 'gloss',
    flake: 0,
    accent: '#a81f63',
    stripes: 'side',
    stripeColor: '#a81f63',
    wheelColor: '#a81f63',
    caliperColor: '#efecee',
    windowTint: 0.25,
    pattern: 'blossom',
    bareCarbon: false,
    trimColor: '#a81f63',
    tyreColor: '#d9ccd3',
  }),
  preset('matte-black-red', 'Matte Black & Red', {
    paint: '#1b1c1e',
    finish: 'matte',
    flake: 0,
    accent: '#121315',
    stripes: 'side',
    stripeColor: '#d8121b',
    wheelColor: '#d8121b',
    caliperColor: '#1b1b1d',
    windowTint: 0.6,
    wingName: true,
  }),
  preset('star-ruby', 'Star Ruby', {
    paint: '#b1166f',
    finish: 'gloss',
    flake: 0.1,
    accent: '#121315',
    stripes: 'side',
    stripeColor: '#0f1012',
    wheelColor: '#18191b',
    caliperColor: '#1b1b1d',
    windowTint: 0.75,
  }),
  preset('white-weissach', 'White Weissach', {
    paint: '#ecebe5',
    finish: 'gloss',
    flake: 0,
    accent: '#121315',
    stripes: 'side',
    stripeColor: '#0f1012',
    wheelColor: '#121315',
    caliperColor: '#c9cacc',
    windowTint: 0.95,
    trimColor: '#ecebe5',
    wingName: true,
  }),
  preset('pearl-turquoise', 'Pearl Turquoise', {
    paint: '#35c0d6',
    finish: 'pearl',
    flake: 0.45,
    accent: '#35c0d6',
    stripes: 'side',
    stripeColor: '#0f1012',
    wheelColor: '#121315',
    caliperColor: '#e8c400',
    windowTint: 0.75,
  }),
]);

const paintJob = (paint, overrides) => Object.freeze({ ...DEFAULT_LIVERY, paint, accent: paint, wheelColor: '#1b1c1f', ...overrides });

/** The colour each car is known for, in which it stands in the garage until it is repainted. */
const FACTORY_LIVERIES = Object.freeze({
  gt3: paintJob('#17489b', { finish: 'gloss', flake: 0.1, caliperColor: '#c9a227' }),
  m4: paintJob('#073f31', { flake: 0.5, caliperColor: '#1e57c2' }),
  svj: paintJob('#5fa51f', { finish: 'pearl', flake: 0.4, caliperColor: '#151515' }),
  '720s': paintJob('#e0600c', { flake: 0.6, caliperColor: '#151515' }),
  amgone: paintJob('#989b9f', { flake: 0.85, caliperColor: '#0f9e8e', wheelColor: '#4a4c50' }),
  488: paintJob('#b80f0a', { finish: 'gloss', flake: 0, caliperColor: '#e8b100', wheelColor: '#3a3b3f' }),
  chiron: paintJob('#1f57b8', { accent: '#0b1428', flake: 0.4, caliperColor: '#1f57b8', wheelColor: '#4b4e53' }),
  huayra: paintJob('#12376f', { flake: 0.5, caliperColor: '#c9a227', wheelColor: '#8b8e93' }),
  rb22: paintJob('#0b1230', { finish: 'matte', flake: 0, caliperColor: '#1a1a1c', wheelColor: '#1a1a1c' }),
  sf26: paintJob('#a50f16', { finish: 'matte', flake: 0, caliperColor: '#1a1a1c', wheelColor: '#1a1a1c' }),
  c8: paintJob('#e8b400', { flake: 0.3, caliperColor: '#b3141c' }),
  supra: paintJob('#b5121b', { finish: 'gloss', flake: 0, caliperColor: '#2a2b2e', wheelColor: '#b9bcc0' }),
  sf90: paintJob('#b80d10', { finish: 'gloss', flake: 0, caliperColor: '#e8b100', wheelColor: '#2a2b2e' }),
  one1: paintJob('#d8dadb', { finish: 'gloss', flake: 0, caliperColor: '#e0600c' }),
  gt500: paintJob('#0b4fa8', { flake: 0.45, stripes: 'twin', stripeColor: '#f2f3f4', caliperColor: '#b3141c' }),
  roadster: paintJob('#8a0d14', { flake: 0.35, caliperColor: '#b3141c', wheelColor: '#2a2b2e' }),
  gtr: paintJob('#c4500e', { finish: 'pearl', flake: 0.55, caliperColor: '#b8860b', wheelColor: '#3a3b3f' }),
  r8: paintJob('#b4b8bc', { accent: '#15171a', flake: 0.8, caliperColor: '#151515', wheelColor: '#7f8387' }),
});

/** The paint a car has before anyone changes it. */
export const factoryLivery = (model) => (Object.hasOwn(FACTORY_LIVERIES, model) ? FACTORY_LIVERIES[model] : DEFAULT_LIVERY);

const HEX_COLOR = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;

/** '#rrggbb' in lower case for a valid '#rgb' / '#rrggbb' (hash optional), else the fallback. */
export function sanitizeColor(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const match = HEX_COLOR.exec(value.trim());
  if (!match) return fallback;
  const digits = match[1].length === 3 ? [...match[1]].map((d) => d + d).join('') : match[1];
  return `#${digits.toLowerCase()}`;
}

function sanitizeUnit(value, fallback) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
}

const sanitizeChoice = (value, choices, fallback) => (choices.includes(value) ? value : fallback);

/** Race number: upper-case letters and digits only (the decal font has nothing else), max 3. */
export function sanitizeNumber(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, MAX_NUMBER_LENGTH);
}

/**
 * A complete, valid livery from anything (typically JSON read back from localStorage, which a
 * user or an older version may have left malformed). Each bad or missing field falls back to
 * DEFAULT_LIVERY's value; unknown fields are dropped.
 */
export function sanitizeLivery(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const d = DEFAULT_LIVERY;
  const paint = sanitizeColor(source.paint, d.paint);
  return {
    paint,
    finish: sanitizeChoice(source.finish, FINISHES, d.finish),
    flake: sanitizeUnit(source.flake, d.flake),
    // A livery saved before accents existed keeps one colour all over.
    accent: sanitizeColor(source.accent, paint),
    stripes: sanitizeChoice(source.stripes, STRIPE_STYLES, d.stripes),
    stripeColor: sanitizeColor(source.stripeColor, d.stripeColor),
    number: sanitizeNumber(source.number),
    numberColor: sanitizeColor(source.numberColor, d.numberColor),
    wheelColor: sanitizeColor(source.wheelColor, d.wheelColor),
    caliperColor: sanitizeColor(source.caliperColor, d.caliperColor),
    windowTint: sanitizeUnit(source.windowTint, d.windowTint),
    pattern: sanitizeChoice(source.pattern, PATTERNS, d.pattern),
    trimColor: sanitizeColor(source.trimColor, d.trimColor),
    tyreColor: sanitizeColor(source.tyreColor, d.tyreColor),
    wingName: source.wingName === true,
    bareCarbon: source.bareCarbon !== false,
  };
}

/**
 * Clear-coat and pigment parameters for a finish, as the paint shader consumes them.
 *  coat: strength of the clear coat's reflection (0 = none).
 *  coatRoughness: blur of that reflection; matte and satin scatter it into a broad sheen.
 *  flake: weight of the metallic flake layer; solid finishes only get what the player dialled in.
 *  pearl: strength of the angle-dependent colour shift of mica pigment.
 */
export function finishParams(livery) {
  const { finish, flake } = sanitizeLivery(livery);
  switch (finish) {
    case 'gloss':
    case 'crystal':
      return { coat: 1, coatRoughness: 0.03, flake: flake * 0.5, pearl: 0 };
    case 'metallic':
      return { coat: 1, coatRoughness: 0.03, flake, pearl: 0 };
    case 'pearl':
      return { coat: 1, coatRoughness: 0.03, flake: Math.max(flake, 0.3), pearl: 1 };
    case 'satin':
      return { coat: 0.55, coatRoughness: 0.32, flake, pearl: 0 };
    case 'matte':
      return { coat: 0.25, coatRoughness: 0.6, flake: flake * 0.6, pearl: 0 };
    default:
      throw new Error(`Unknown finish ${finish}`);
  }
}

/**
 * The share of red, green and blue that one crystal panel of this colour lets through, as the
 * gamma-encoded factors the blend applies to what is behind it. Clear resin is a filter: its
 * strongest channel passes nearly whole, however deep the colour, and the others in proportion.
 */
export function crystalTint(hex) {
  const value = parseInt(sanitizeColor(hex, '#000000').slice(1), 16);
  const channels = [16, 8, 0].map((shift) => ((value >> shift) & 255) / 255);
  const strongest = Math.max(...channels);
  // Black has no strongest channel: smoked resin.
  if (strongest < 0.15) return channels;
  return channels.map((channel) => (0.92 * channel) / strongest);
}

/** Relative luminance (0..1) of an sRGB '#rrggbb' colour. */
export function luminance(hex) {
  const value = parseInt(sanitizeColor(hex, '#000000').slice(1), 16);
  const channel = (shift) => (((value >> shift) & 255) / 255) ** 2.2;
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

/** The model name on a car's flanks: part of the side stripes if there are any, or else plain against the paint. */
export function letteringColor({ paint, stripes, stripeColor }) {
  return stripes === 'side' ? stripeColor : plainLettering(paint);
}

const plainLettering = (background) => (luminance(background) > 0.4 ? '#101113' : '#d5d8da');

/** The maker's name on the rear wing: like the side stripes, unless they would vanish on it. */
export function wingNameColor({ accent, stripes, stripeColor }) {
  const [darker, lighter] = [luminance(accent), luminance(stripeColor)].sort((a, b) => a - b);
  const shows = (lighter + 0.05) / (darker + 0.05) > 1.8;
  return stripes === 'side' && shows ? stripeColor : plainLettering(accent);
}

/** The disc behind a race number: off-white under dark digits, near-black under light ones. */
export function roundelColor(numberColor) {
  return luminance(numberColor) > 0.35 ? '#141414' : '#f1f0ea';
}

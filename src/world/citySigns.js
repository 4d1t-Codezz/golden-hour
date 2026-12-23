import * as THREE from 'three';
import { contrast } from './contrast.js';
import { cellOf, paintedTexture, texturePatch } from './signAtlas.js';

/**
 * Every sign in the city, painted into one small atlas. The trades and places are generic words on
 * purpose: no sign may carry the name or mark of a real company.
 */
const SIZE = [1024, 512];

/**
 * Letters fixed straight on the shop front: the wall shows between them. Half are pale, for dark
 * walls, and half are deep colours, for pale ones. [text, colour, font]
 */
const FASCIAS = [
  ['TILE & STONE', '#f4f1e8', '700'], ['MATTRESSES', '#0c3f96', '900'], ['TAQUERIA', '#a81a10', 'italic 800'],
  ['NAIL SPA', '#8e1450', '600'], ['SELF STORAGE', '#ffd9a0', '900'], ['DENTAL CARE', '#0b4a86', '600'],
  ['FURNITURE', '#f7f7f2', '800'], ['AUTO PARTS', '#b01217', '900'], ['LAUNDRY', '#c4ecff', '800'],
  ['GYM', '#ffe14d', 'italic 900'], ['PHARMACY', '#ab1219', '800'], ['DONUTS', '#ffd5e6', '900'],
  ['LIGHTING & FANS', '#fff2cf', '700'], ['TIRES', '#ffd400', '900'], ['NOODLE HOUSE', '#8a1c12', '700'],
  ['PARTY SUPPLY', '#c7f36b', '800'], ['PET CLINIC', '#0f5a35', '700'], ['BBQ PIT', '#7c1f10', '900'],
  ['HOTEL', '#f8fbff', '800'], ['SUITES', '#12305f', '600'], ['MEDICAL PLAZA', '#12405a', '600'],
  ['GROCERY', '#0d5f2c', '900'], ['CARPETS', '#ffffff', '800'], ['PAWN & LOAN', '#ffe45c', '800'],
];

/** Lit cabinets on poles beside the freeway. [lines, background, text] */
const PYLONS = [
  [['GAS', 'REG 2.79'], '#c9202b', '#ffffff'], [['INN', 'POOL · WIFI'], '#0f5f8a', '#fff3c4'],
  [['DINER', 'OPEN 24H'], '#f0b323', '#7a1410'], [['STORAGE', '1ST MONTH $1'], '#d9540b', '#ffffff'],
  [['TACOS', 'DRIVE THRU'], '#1f7a4d', '#ffe9a8'], [['CAR WASH', '$8'], '#1a4fb5', '#ffffff'],
  [['BURGERS', '& SHAKES'], '#ffffff', '#c22'], [['MOTEL', 'VACANCY'], '#5a2a83', '#ffd9ff'],
];

/** [headline, small print, background, text] */
const BILLBOARDS = [
  ['FRESH KOLACHES', 'NEXT EXIT · TURN LEFT', '#f7c948', '#5b1a10'],
  ['HURT YOUR BACK?', 'STRETCH.', '#12355b', '#ffffff'],
  ['TEXAS-SIZE SOFAS', 'WAREHOUSE SALE THIS WEEKEND', '#b3202a', '#fff4d6'],
  ['YOUR AD HERE', 'ASK ANYONE', '#eef1f2', '#1c2b33'],
];

const FASCIA = { width: 256, height: 48, columns: 4, top: 0 };
const PYLON = { width: 128, height: 128, columns: 8, top: 288 };
const BILLBOARD = { width: 256, height: 80, columns: 4, top: 420 };

const cellGlsl = ({ width, height, top }) => `fract((texel - vec2(0.0, ${top.toFixed(1)})) / vec2(${width.toFixed(1)}, ${height.toFixed(1)}))`;

/**
 * How signs are lit at night. Cabinets have their lamps inside: acrylic glows brightest in front of
 * them, and where less light comes through, its colour is deeper. Billboards are lit from lamps
 * along their foot. Loose letters are too thin to show any of this.
 */
export const SIGN_LIGHT_GLSL = /* glsl */ `
// Light through acrylic of this colour; glow is one where the lamps behind it are at their mean.
vec3 throughAcrylic(vec3 colour, float glow) {
  return pow(colour, vec3(1.0 + 0.9 * max(1.0 - glow, 0.0))) * glow;
}

// uv: the place in the atlas; ink: what is painted there.
vec3 signLight(vec2 uv, vec4 ink) {
  vec2 texel = vec2(uv.x, 1.0 - uv.y) * vec2(${SIZE.map((side) => side.toFixed(1)).join(', ')});
  if (texel.y < ${PYLON.top.toFixed(1)}) return ink.rgb * ink.a;
  if (texel.y < ${BILLBOARD.top.toFixed(1)}) {
    // Three upright tubes behind the face; none of them reaches quite into the edges.
    vec2 at = ${cellGlsl(PYLON)};
    float tube = (fract(at.x * 3.0) - 0.5) * 3.2;
    vec2 edge = min(at, 1.0 - at);
    float glow = (0.8 + 0.5 * exp(-tube * tube)) * (0.45 + 0.55 * smoothstep(0.0, 0.15, edge.x)) * (0.45 + 0.55 * smoothstep(0.0, 0.2, edge.y));
    return throughAcrylic(ink.rgb, glow);
  }
  vec2 at = ${cellGlsl(BILLBOARD)};
  vec2 fromLamp = vec2((fract(at.x * 3.0) - 0.5) * 1.07, 1.12 - at.y);
  return ink.rgb * (0.4 + 1.5 * exp(-2.6 * dot(fromLamp, fromLamp)));
}
`;

/** Share of the light that a painted sign gives back by day, next to the colour in the atlas. */
export const SIGN_ALBEDO = 0.62;
/** Letters can be read from the road when they stand this far apart from what is behind them. */
const LEGIBLE = 3;
const daylight = (colour) => new THREE.Color(colour).multiplyScalar(SIGN_ALBEDO).toArray();

/** Signs with the colours they show by day: `ink` of the letters, `ground` of the board they bring along, if any. */
const patches = (layout, list, coloursOf) => Object.freeze(list.map((entry, index) => {
  const { ink, ground } = coloursOf(entry);
  return Object.freeze({ ...texturePatch(SIZE, layout, index), ink: daylight(ink), ground: ground && daylight(ground) });
}));
export const FASCIA_SIGNS = patches(FASCIA, FASCIAS, ([, ink]) => ({ ink }));
export const PYLON_SIGNS = patches(PYLON, PYLONS, ([, ground, ink]) => ({ ground, ink }));
export const BILLBOARD_SIGNS = patches(BILLBOARD, BILLBOARDS, ([, , ground, ink]) => ({ ground, ink }));

/** Panels behind letters that would be lost on the bare wall. */
const BOARDS = [[0.035, 0.037, 0.042], [0.56, 0.56, 0.54]];

/** Picks one of `signs` for a wall and says what colour goes behind it: the wall's own wherever a sign can be read on it. */
export function signOn(wall, signs, random) {
  const legibleOn = (board) => signs.filter(({ ink }) => contrast(ink, board) >= LEGIBLE);
  const board = [wall, ...(random.chance(0.5) ? BOARDS : [...BOARDS].reverse())].find((colour) => legibleOn(colour).length > 0);
  return { sign: random.pick(legibleOn(board)), board };
}

const fasciasFor = (words) => Object.freeze(words.map((word) => FASCIA_SIGNS[FASCIAS.findIndex(([text]) => text === word)]));
export const HOTEL_SIGNS = fasciasFor(['HOTEL', 'SUITES']);
/** Trades that fill a whole big store. */
export const STORE_SIGNS = fasciasFor(['FURNITURE', 'GROCERY', 'MATTRESSES', 'TILE & STONE', 'LIGHTING & FANS', 'PARTY SUPPLY', 'CARPETS', 'SELF STORAGE']);
export const SHOP_SIGNS = Object.freeze(FASCIA_SIGNS.filter((sign) => !HOTEL_SIGNS.includes(sign)));
export const SIGN_WORDS = Object.freeze([...FASCIAS.map(([text]) => text), ...PYLONS.flatMap(([lines]) => lines), ...BILLBOARDS.flatMap(([a, b]) => [a, b])]);

export function createSignTexture() {
  return paintedTexture(SIZE, (g) => {
    const write = (text, x, y, width, size, colour, style) => {
      g.font = `${style} ${size}px "Helvetica Neue", Arial, sans-serif`;
      g.fillStyle = colour;
      g.fillText(text, x, y, width);
    };
    for (const [index, [text, colour, style]] of FASCIAS.entries()) {
      const { x, y, width, height } = cellOf(FASCIA, index);
      write(text, x + width / 2, y + height / 2 + 1, width - 12, 38, colour, style);
    }
    for (const [index, [[name, detail], background, colour]] of PYLONS.entries()) {
      const { x, y, width, height } = cellOf(PYLON, index);
      g.fillStyle = background;
      g.fillRect(x, y, width, height);
      g.fillStyle = '#16181a';
      g.fillRect(x, y + 84, width, 44);
      write(name, x + width / 2, y + 44, width - 14, 46, colour, '900');
      write(detail, x + width / 2, y + 107, width - 14, 24, '#ffb03a', '700');
    }
    for (const [index, [headline, detail, background, colour]] of BILLBOARDS.entries()) {
      const { x, y, width, height } = cellOf(BILLBOARD, index);
      g.fillStyle = background;
      g.fillRect(x, y, width, height);
      write(headline, x + width / 2, y + 32, width - 16, 34, colour, '900');
      write(detail, x + width / 2, y + 62, width - 24, 15, colour, '600');
    }
  });
}

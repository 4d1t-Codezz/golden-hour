import * as THREE from 'three';

/**
 * Every sign in the city, painted into one small atlas. The trades and places are generic words on
 * purpose: no sign may carry the name or mark of a real company.
 */
const WIDTH = 1024;
const HEIGHT = 512;

/** Letters fixed straight on the shop front: the wall shows between them. [text, colour, font] */
const FASCIAS = [
  ['TILE & STONE', '#f4f1e8', '700'], ['MATTRESSES', '#ffd23e', '900'], ['TAQUERIA', '#ff5a3c', 'italic 800'],
  ['NAIL SPA', '#ff8fc0', '600'], ['SELF STORAGE', '#ff8a2a', '900'], ['DENTAL CARE', '#8fd4ff', '600'],
  ['FURNITURE', '#f7f7f2', '800'], ['AUTO PARTS', '#ff3b30', '900'], ['LAUNDRY', '#7fd8ff', '800'],
  ['GYM', '#ffe14d', 'italic 900'], ['PHARMACY', '#ff4a42', '800'], ['DONUTS', '#ffb3d1', '900'],
  ['LIGHTING & FANS', '#fff2cf', '700'], ['TIRES', '#ffd400', '900'], ['NOODLE HOUSE', '#ff6a4d', '700'],
  ['PARTY SUPPLY', '#c7f36b', '800'], ['PET CLINIC', '#a8e6b0', '700'], ['BBQ PIT', '#ff7a35', '900'],
  ['HOTEL', '#f8fbff', '800'], ['SUITES', '#dff0ff', '600'], ['MEDICAL PLAZA', '#e8f4ff', '600'],
  ['GROCERY', '#6fdc6f', '900'], ['CARPETS', '#ffffff', '800'], ['PAWN & LOAN', '#ffe45c', '800'],
];

/** Lit cabinets on poles beside the freeway. [lines, background, text] */
const PYLONS = [
  [['GAS', 'REG 2.79'], '#c9202b', '#ffffff'], [['INN', 'POOL · WIFI'], '#0f5f8a', '#fff3c4'],
  [['DINER', 'OPEN 24H'], '#f0b323', '#7a1410'], [['STORAGE', '1ST MONTH $1'], '#f26a1b', '#ffffff'],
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

function cell({ width, height, columns, top }, index) {
  return { x: (index % columns) * width, y: top + Math.floor(index / columns) * height, width, height };
}

/** Where a sign sits in the texture. Inset by a texel so neighbours never bleed in. */
function texturePatch(layout, index) {
  const { x, y, width, height } = cell(layout, index);
  return {
    aspect: width / height,
    left: (x + 1) / WIDTH,
    right: (x + width - 1) / WIDTH,
    bottom: 1 - (y + height - 1) / HEIGHT,
    top: 1 - (y + 1) / HEIGHT,
  };
}

const patches = (layout, list) => Object.freeze(list.map((_, index) => texturePatch(layout, index)));
export const FASCIA_SIGNS = patches(FASCIA, FASCIAS);
export const PYLON_SIGNS = patches(PYLON, PYLONS);
export const BILLBOARD_SIGNS = patches(BILLBOARD, BILLBOARDS);
const fasciasFor = (words) => Object.freeze(words.map((word) => FASCIA_SIGNS[FASCIAS.findIndex(([text]) => text === word)]));
export const HOTEL_SIGNS = fasciasFor(['HOTEL', 'SUITES']);
/** Trades that fill a whole big store. */
export const STORE_SIGNS = fasciasFor(['FURNITURE', 'GROCERY', 'MATTRESSES', 'TILE & STONE', 'LIGHTING & FANS', 'PARTY SUPPLY', 'CARPETS', 'SELF STORAGE']);
export const SHOP_SIGNS = Object.freeze(FASCIA_SIGNS.filter((sign) => !HOTEL_SIGNS.includes(sign)));
export const SIGN_WORDS = Object.freeze([...FASCIAS.map(([text]) => text), ...PYLONS.flatMap(([lines]) => lines), ...BILLBOARDS.flatMap(([a, b]) => [a, b])]);

export function createSignTexture() {
  if (typeof document === 'undefined') {
    const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    blank.needsUpdate = true;
    return blank;
  }
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const write = (text, x, y, width, size, colour, style) => {
    g.font = `${style} ${size}px "Helvetica Neue", Arial, sans-serif`;
    g.fillStyle = colour;
    g.fillText(text, x, y, width);
  };
  for (const [index, [text, colour, style]] of FASCIAS.entries()) {
    const { x, y, width, height } = cell(FASCIA, index);
    write(text, x + width / 2, y + height / 2 + 1, width - 12, 38, colour, style);
  }
  for (const [index, [[name, detail], background, colour]] of PYLONS.entries()) {
    const { x, y, width, height } = cell(PYLON, index);
    g.fillStyle = background;
    g.fillRect(x, y, width, height);
    g.fillStyle = '#16181a';
    g.fillRect(x, y + 84, width, 44);
    write(name, x + width / 2, y + 44, width - 14, 46, colour, '900');
    write(detail, x + width / 2, y + 107, width - 14, 24, '#ffb03a', '700');
  }
  for (const [index, [headline, detail, background, colour]] of BILLBOARDS.entries()) {
    const { x, y, width, height } = cell(BILLBOARD, index);
    g.fillStyle = background;
    g.fillRect(x, y, width, height);
    write(headline, x + width / 2, y + 32, width - 16, 34, colour, '900');
    write(detail, x + width / 2, y + 62, width - 24, 15, colour, '600');
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

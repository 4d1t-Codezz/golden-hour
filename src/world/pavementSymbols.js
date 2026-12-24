import * as THREE from 'three';
import { HOUSTON_EXITS } from './houstonExits.js';
import { arrow, shield, text } from './signPainting.js';

/**
 * Route shields and arrows painted on the lanes. The road shader draws them as part of its surface,
 * so they wear, get wet and take shadows like the lane lines. Sizes are metres, stretched along the
 * road to read right from a driver's low seat.
 */
const LENGTH = 6.4;
const WIDTH = 2.3;
const TEXELS_PER_METRE = 100;
/** Shields go in the three middle lanes; what follows them only in the lane that opens for an exit. */
const PICTURES = ['610', '10', '69', 'ARROW', 'ONLY'];
const SHIELDS = 3;

function draw(g, picture) {
  if (picture === 'ARROW') {
    g.scale(1, 2.6);
    arrow(g, 1.75, 0.1, 1.15, 0.6);
    g.fillRect(0.98, 0.98, 0.3, 1.4);
  } else if (picture === 'ONLY') {
    g.translate(0, 4.6);
    g.scale(1, 3.4);
    text(g, picture, WIDTH / 2, 0, 0.95, { align: 'center', max: WIDTH - 0.1, weight: 700 });
  } else {
    g.translate(0, 0.4);
    g.scale(1, 2.65);
    shield(g, picture, WIDTH / 2, 0, 2.1);
  }
}

/** Where each picture starts: { s, picture }, in no particular order. */
export function planPavementSymbols(track) {
  const routeOf = ({ kind }) => PICTURES.indexOf(kind.match(/\d+/)[0]);
  const symbols = [];
  for (const section of track.sections) {
    // Twice before the interchange, and once after it.
    for (const offset of [-620, -330, 420]) symbols.push({ s: (section.start + offset + track.length) % track.length, picture: routeOf(section) });
  }
  for (const { start } of HOUSTON_EXITS) {
    [88, 116, 144].forEach((offset, i) => symbols.push({ s: start + offset, picture: SHIELDS + (i % 2) }));
  }
  return symbols;
}

/** Beyond this many metres from a symbol there is nothing to paint; more than the road's ring spacing. */
const MARGIN = 4;

/** [metres past the start of the nearest symbol, its picture, or -1 when none is close]. */
export function nearestSymbol(symbols, s, length) {
  let best = [length, -1];
  for (const symbol of symbols) {
    const past = ((s - symbol.s + length * 1.5) % length) - length / 2;
    const close = past > -MARGIN && past < LENGTH + MARGIN;
    if (Math.abs(past) < Math.abs(best[0])) best = [past, close ? symbol.picture : -1];
  }
  return best;
}

/** All pictures side by side, seen from above with the direction of travel up. */
export function symbolTexture() {
  if (typeof document === 'undefined') return new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * TEXELS_PER_METRE * PICTURES.length;
  canvas.height = LENGTH * TEXELS_PER_METRE;
  const g = canvas.getContext('2d');
  PICTURES.forEach((picture, i) => {
    g.setTransform(TEXELS_PER_METRE, 0, 0, TEXELS_PER_METRE, i * WIDTH * TEXELS_PER_METRE, 0);
    g.fillStyle = '#eceae2';
    draw(g, picture);
  });
  const texture = new THREE.CanvasTexture(canvas);
  // Otherwise the bare background would darken the edges when the picture is scaled down.
  texture.premultiplyAlpha = true;
  texture.anisotropy = 8;
  return texture;
}

/** Needs the pavement and its paint from PAVEMENT_GLSL. `symbol` comes from nearestSymbol(). */
export const SYMBOLS_GLSL = /* glsl */ `
uniform sampler2D uSymbols;

// Returns how much of the pixel is painted.
float paintSymbol(inout Pavement p, vec2 symbol, vec2 road, float fromLane, vec2 pixel) {
  float across = road.x;
  const vec2 SIZE = vec2(${WIDTH.toFixed(1)}, ${LENGTH.toFixed(1)});
  const float PICTURES = ${PICTURES.length.toFixed(1)};
  // Taken before any branch, and from values that run on from lane to lane.
  vec2 scale = uPixelScale / vec2(SIZE.x * PICTURES, SIZE.y);
  vec2 dx = vec2(dFdx(across), dFdx(symbol.x)) * scale, dy = vec2(dFdy(across), dFdy(symbol.x)) * scale;
  bool here = symbol.y < ${(SHIELDS - 0.5).toFixed(1)} ? abs(across) < 1.5 * LANE_WIDTH : abs(across - 3.0 * LANE_WIDTH) < 0.5 * LANE_WIDTH;
  vec2 at = vec2(fromLane / SIZE.x + 0.5, symbol.x / SIZE.y);
  if (!here || symbol.y < 0.0 || min(at.x, at.y) < 0.01 || max(at.x, at.y) > 0.99) return 0.0;
  vec4 texel = textureGrad(uSymbols, vec2((floor(symbol.y + 0.5) + at.x) / PICTURES, at.y), dx, dy);
  if (texel.a < 0.02) return 0.0;
  // The edge is somewhere in the picture; well inside is close enough.
  return paintMarking(p, srgbToLinear(texel.rgb / texel.a) * 0.82, vec2(texel.a, 1.0), road, pixel);
}
`;

import * as THREE from 'three';

// The model name that some cars wear on their flanks or tail. Drawn once per word into a canvas as a mask;
// the paint shader (car.js) lays it on the body and colours it.

const WIDTH = 1024;
const HEIGHT = 256;
// Empty border, which the clamped edges of the texture repeat over the rest of the body.
const BORDER = 12;

/** Porsche's: wide, upright and heavy. */
function wideLetters(context, word) {
  context.font = `800 ${HEIGHT * 1.24}px "Helvetica Neue", Arial, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.translate(WIDTH / 2, HEIGHT - BORDER - 4);
  context.scale((WIDTH - 4 * BORDER) / context.measureText(word).width, 1);
  context.fillText(word, 0, 0);
}

// Lines of the letters in a unit square, y down.
const EDGED = Object.freeze({
  S: [[1, 0], [0, 0], [0, 0.5], [1, 0.5], [1, 1], [0, 1]],
  V: [[0, 0], [0.5, 1], [1, 0]],
  J: [[1, 0], [1, 1], [0, 1], [0, 0.66]],
});

/** Lamborghini's: all edges, leaning forward. */
function edgedLetters(context, word) {
  const thickness = 46;
  const slant = 0.32;
  const top = BORDER + thickness / 2;
  const tall = HEIGHT - 2 * top;
  const room = WIDTH - 2 * BORDER - slant * HEIGHT;
  const pitch = room / word.length;
  context.lineWidth = thickness;
  context.lineJoin = 'miter';
  context.miterLimit = 6;
  context.transform(1, 0, -slant, 1, slant * HEIGHT + BORDER, 0);
  // The point of the V stays within the line.
  context.beginPath();
  context.rect(-WIDTH, BORDER, 3 * WIDTH, HEIGHT - 2 * BORDER);
  context.clip();
  [...word].forEach((letter, i) => {
    context.beginPath();
    for (const [x, y] of EDGED[letter]) context.lineTo(i * pitch + thickness / 2 + x * (pitch - 1.7 * thickness), top + y * tall);
    context.stroke();
  });
}

const STYLES = { wide: wideLetters, edged: edgedLetters };

/** Browsers only: without a DOM (the unit tests) there is no lettering, and the shader skips it. */
export function createLettering() {
  if (typeof document === 'undefined') return null;
  const textures = new Map();
  return {
    /** The mask of a word: white letters on black. */
    of({ word, style }) {
      if (!textures.has(word)) {
        const canvas = document.createElement('canvas');
        canvas.width = WIDTH;
        canvas.height = HEIGHT;
        const context = canvas.getContext('2d');
        context.fillStyle = '#000';
        context.fillRect(0, 0, WIDTH, HEIGHT);
        context.fillStyle = context.strokeStyle = '#fff';
        STYLES[style](context, word);
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.NoColorSpace;
        texture.anisotropy = 8;
        textures.set(word, texture);
      }
      return textures.get(word);
    },
  };
}

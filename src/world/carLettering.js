import * as THREE from 'three';
import { LETTERING_SHAPES } from './carLetteringShapes.js';

// The model name that some cars wear on their flanks. Drawn once per word into a canvas as a mask; the paint
// shader (car.js) lays it on the body and colours it.

const WIDTH = 2048;
const HEIGHT = 512;
// Empty border, which the clamped edges of the texture repeat over the rest of the body.
const BORDER = 24;

/** The box around a decal of `size` metres that the whole mask covers, its border included. */
export const maskSize = ([long, tall]) => [(long * WIDTH) / (WIDTH - 2 * BORDER), (tall * HEIGHT) / (HEIGHT - 2 * BORDER)];

/** Browsers only: without a DOM (the unit tests) there is no lettering, and the shader skips it. */
export function createLettering() {
  if (typeof document === 'undefined') return null;
  const textures = new Map();
  return {
    /** The mask of a word: white letters on black. */
    of({ word }) {
      if (!textures.has(word)) {
        const canvas = document.createElement('canvas');
        canvas.width = WIDTH;
        canvas.height = HEIGHT;
        const context = canvas.getContext('2d');
        context.fillStyle = '#000';
        context.fillRect(0, 0, WIDTH, HEIGHT);
        const { size, path } = LETTERING_SHAPES[word];
        context.translate(BORDER, BORDER);
        context.scale((WIDTH - 2 * BORDER) / size[0], (HEIGHT - 2 * BORDER) / size[1]);
        context.fillStyle = '#fff';
        context.fill(new Path2D(path), 'evenodd');
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.NoColorSpace;
        texture.anisotropy = 16;
        textures.set(word, texture);
      }
      return textures.get(word);
    },
  };
}

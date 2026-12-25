import * as THREE from 'three';

// The fine relief of what a cabin is made of, as one tiling texture: the pebbles of leather and moulded
// plastic, and noise for brushed metal, worn patches and cloth. A texture rather than sums in the shader: its
// mipmaps average the relief out where a pixel covers more than a pebble, so that nothing shimmers in motion.

/** Pebbles across the texture, and its width in pixels. */
export const FINISH = Object.freeze({ pebbles: 40, size: 512, steepest: 4 });

/** Numbers from 0 to 1 that are the same on every start. */
function createRandom(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Height of the pebbled surface, 0 in the creases to about 1, for each pixel of a tile that repeats. */
function pebbleHeights({ pebbles, size }, random) {
  const middles = Array.from({ length: pebbles * pebbles }, () => [0.1 + 0.8 * random(), 0.1 + 0.8 * random(), 0.65 + 0.35 * random()]);
  const wrapped = (cell) => (cell + pebbles) % pebbles;
  const heights = new Float32Array(size * size);
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const [x, y] = [column, row].map((at) => (at / size) * pebbles);
      const [cellX, cellY] = [Math.floor(x), Math.floor(y)];
      let [nearest, second, tall] = [9, 9, 1];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [mx, my, height] = middles[wrapped(cellY + dy) * pebbles + wrapped(cellX + dx)];
          const away = Math.hypot(cellX + dx + mx - x, cellY + dy + my - y);
          if (away < nearest) [second, nearest, tall] = [nearest, away, height];
          else second = Math.min(second, away);
        }
      }
      // Round shoulders down into a narrow crease.
      const inside = Math.min((second - nearest) / 0.55, 1);
      heights[row * size + column] = tall * (1 - (1 - inside) ** 2);
    }
  }
  return heights;
}

/**
 * The pixels: red and green the slope of the pebbles along x and y (their height over their width, -steepest to
 * steepest), blue their height, alpha even noise.
 */
export function finishPixels({ pebbles, size, steepest } = FINISH) {
  const random = createRandom(7);
  const heights = pebbleHeights({ pebbles, size }, random);
  const at = (x, y) => heights[((y + size) % size) * size + ((x + size) % size)];
  const perPebble = size / pebbles / 2;
  const slope = (difference) => Math.round(127.5 + 127.5 * Math.min(Math.max((difference * perPebble) / steepest, -1), 1));
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      pixels.set([slope(at(x + 1, y) - at(x - 1, y)), slope(at(x, y + 1) - at(x, y - 1)), Math.round(255 * at(x, y)), Math.floor(256 * random())], (y * size + x) * 4);
    }
  }
  return pixels;
}

export function createFinishTexture() {
  const texture = new THREE.DataTexture(finishPixels(), FINISH.size, FINISH.size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

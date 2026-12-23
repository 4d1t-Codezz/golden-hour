import * as THREE from 'three';

/**
 * Photographed wall and ground finishes, packed into one image by
 * scripts/pack-facade-textures.py and used as the layers of a texture array. Each layer holds a
 * photo divided by its average colour, so the colour itself always comes from the facade record.
 */
export const SURFACE = Object.freeze({
  FORMED: 0,
  AGED: 1,
  SIDING: 2,
  BRICK: 3,
  RED_BRICK: 4,
  STUCCO: 5,
  METAL: 6,
  GRANITE: 7,
  ASPHALT: 8,
  PAVING: 9,
  GRAVEL: 10,
  SHINGLE: 11,
  GROUND: 12,
  PLASTER: 13,
  LIMESTONE: 14,
  STAINED: 15,
});

/** Side of the square each photo covers, in metres. */
export const SURFACE_METRES = Object.freeze([2.71, 2, 1.96, 2.01, 1.4, 1.8, 2, 1.8, 30, 1.8, 2, 8, 15, 4, 2, 2]);

/** Must match DETAIL_RANGE in the packing script. */
export const DETAIL_RANGE = 2.5;

const TILE = 512;
const GRID = 4;
const LAYERS = GRID * GRID;

function arrayTexture(data, size) {
  const texture = new THREE.DataArrayTexture(data, size, size, LAYERS);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  // Walls are seen along the road at grazing angles.
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** Every layer at its average: what the city shows if the image cannot be loaded. */
export function plainSurfaces() {
  const average = Math.round(255 * (1.055 * (1 / DETAIL_RANGE) ** (1 / 2.4) - 0.055));
  return arrayTexture(new Uint8Array(LAYERS * 4).fill(average), 1);
}

export async function loadFacadeSurfaces() {
  if (typeof document === 'undefined') return plainSurfaces();
  try {
    const url = new URL('../../assets/surfaces/facades.jpg', import.meta.url).href;
    const image = await new THREE.ImageLoader().loadAsync(url);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const data = new Uint8Array(LAYERS * TILE * TILE * 4);
    for (let layer = 0; layer < LAYERS; layer++) {
      const left = (layer % GRID) * TILE;
      const top = Math.floor(layer / GRID) * TILE;
      context.drawImage(image, left, top, TILE, TILE, 0, 0, TILE, TILE);
      data.set(context.getImageData(0, 0, TILE, TILE).data, layer * TILE * TILE * 4);
    }
    const texture = arrayTexture(data, TILE);
    // The pixels live on the GPU from the first upload on; keep only the size here.
    texture.onUpdate = () => {
      texture.image = { data: null, width: TILE, height: TILE, depth: LAYERS };
      texture.onUpdate = null;
    };
    return texture;
  } catch (error) {
    console.warn('City surfaces unavailable', error);
    return plainSurfaces();
  }
}

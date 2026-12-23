import * as THREE from 'three';

/** Signs painted at load into one small texture. A layout is a block of equal cells in it: { width, height, columns, top }. */

export function cellOf({ width, height, columns, top }, index) {
  return { x: (index % columns) * width, y: top + Math.floor(index / columns) * height, width, height };
}

/** Where a cell sits in a texture of the given size. Inset by a texel so neighbours never bleed in. */
export function texturePatch([textureWidth, textureHeight], layout, index) {
  const { x, y, width, height } = cellOf(layout, index);
  return {
    aspect: width / height,
    left: (x + 1) / textureWidth,
    right: (x + width - 1) / textureWidth,
    bottom: 1 - (y + height - 1) / textureHeight,
    top: 1 - (y + 1) / textureHeight,
  };
}

/** The texture that `paint` draws on a clear canvas; plain white where there is no canvas to draw on. */
export function paintedTexture([width, height], paint) {
  if (typeof document === 'undefined') {
    const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    blank.needsUpdate = true;
    return blank;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  paint(g);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

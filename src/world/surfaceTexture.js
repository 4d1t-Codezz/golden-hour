import * as THREE from 'three';

const textures = new Map();
export function surfaceTexture(file) {
  if (textures.has(file)) return textures.get(file);
  const texture =
    typeof document === 'undefined'
      ? new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1)
      : new THREE.TextureLoader().load(new URL('../../assets/surfaces/' + file, import.meta.url).href);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  if (typeof document === 'undefined') texture.needsUpdate = true;
  textures.set(file, texture);
  return texture;
}

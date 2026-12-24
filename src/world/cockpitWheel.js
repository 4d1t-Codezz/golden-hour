import * as THREE from 'three';
import { COCKPIT_PART as PART, DISPLAY } from './cockpitParts.js';
import { asPrint } from './cockpitCabin.js';
import { merge } from './cockpitShapes.js';

// Steering wheels modelled after the real ones, in assets/cockpit (scripts/prepare-car.py makes them). Each
// mesh of such a file is named by its material after a COCKPIT_PART, or 'BADGE' for a sign that is a picture.

const SIGN = 'BADGE';

/** Where a file of assets/cockpit is, for loadCarModel(). */
export const cockpitFileUrl = (file) => new URL(`../../assets/cockpit/${file}`, import.meta.url).href;

/**
 * What a loaded wheel (GLTF scene) consists of: { wheel, badge, picture, print }: both geometries in the wheel's own
 * frame, the picture of the badge, and the texture of its PICTURE parts.
 */
export function readWheel(scene) {
  const parts = [];
  let badge = null;
  let picture = null;
  let print = null;
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    if (!object.isMesh) return;
    const { name, map } = object.material;
    const isSign = name === SIGN;
    if (!isSign && !Object.hasOwn(PART, name)) throw new Error(`Steering wheel: unknown part ${name}`);
    const { index, attributes: { position, normal, uv } } = object.geometry;
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex([...index.array]);
    geometry.setAttribute('position', position.clone());
    geometry.setAttribute('normal', normal.clone());
    geometry.setAttribute('uv', uv.clone());
    geometry.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(position.count).fill(isSign ? DISPLAY.BADGE : PART[name]), 1));
    geometry.applyMatrix4(object.matrixWorld);
    if (!isSign) {
      parts.push(geometry);
      if (name === 'PICTURE') print = asPrint(map);
      return;
    }
    // glTF counts from the top of a picture, the displays from its bottom.
    const { uv: at } = geometry.attributes;
    for (let i = 0; i < at.count; i++) at.setY(i, 1 - at.getY(i));
    badge = geometry;
    picture = map.image;
  });
  return { wheel: merge(parts), badge, picture, print };
}

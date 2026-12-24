import * as THREE from 'three';
import { COCKPIT_PART as PART } from './cockpitParts.js';
import { merge } from './cockpitShapes.js';

// Cabins modelled after the real ones, in assets/cockpit (scripts/prepare-car.py makes them): what the driver
// sees from the seat, in car space. Each mesh of such a file is named by its material after a COCKPIT_PART, and
// its vertex colours hold the light from outside that reaches it, as bakeOpenness() finds it for a built cabin.

/** An attribute as plain numbers: the files pack them. */
function unpacked(attribute, size, read = (value) => value) {
  const array = new Float32Array(attribute.count * size);
  for (let i = 0; i < attribute.count; i++) for (let c = 0; c < size; c++) array[i * size + c] = read(attribute.getComponent(i, c), c);
  return new THREE.BufferAttribute(array, size);
}

/** The texture of a PICTURE part, for the cabin's shader, which decodes it like every other picture here. */
export function asPrint(map) {
  map.colorSpace = THREE.NoColorSpace;
  map.anisotropy = 4;
  return map;
}

/** What a loaded cabin (GLTF scene) consists of: { cabin, picture }, the geometry and the texture of its PICTURE parts. */
export function readCabin(scene) {
  const parts = [];
  let picture = null;
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    if (!object.isMesh) return;
    const { name, map } = object.material;
    if (!Object.hasOwn(PART, name)) throw new Error(`Cabin: unknown part ${name}`);
    const { index, attributes: { position, normal, uv, color } } = object.geometry;
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex([...index.array]);
    geometry.setAttribute('position', unpacked(position, 3));
    geometry.setAttribute('normal', unpacked(normal, 3));
    geometry.setAttribute('uv', unpacked(uv, 2));
    geometry.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(position.count).fill(PART[name]), 1));
    // The direction is stored as 0..1.
    geometry.setAttribute('aOpen', unpacked(color, 4, (value, c) => (c < 3 ? value * 2 - 1 : value)));
    parts.push(geometry.applyMatrix4(object.matrixWorld));
    if (name === 'PICTURE') picture = asPrint(map);
  });
  return { cabin: merge(parts), picture };
}

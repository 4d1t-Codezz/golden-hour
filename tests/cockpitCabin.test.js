import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildCockpit } from '../src/world/cockpitGeometry.js';
import { readCabin } from '../src/world/cockpitCabin.js';
import { COCKPIT_PART, DISPLAY, displayFace, facing } from '../src/world/cockpitParts.js';
import { COCKPITS } from '../src/world/cockpits/index.js';

/** A panel as a loaded file has it: numbers packed into whole ones, and its place in the node above. */
function panel(material, { openness = [255, 128, 128, 51], map = null } = {}) {
  const geometry = new THREE.PlaneGeometry(0.2, 0.1);
  const count = geometry.attributes.position.count;
  const packed = new Int8Array(count * 3).map((_, i) => (i % 3 === 2 ? 127 : 0));
  geometry.setAttribute('normal', new THREE.BufferAttribute(packed, 3, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(count * 4).map((_, i) => openness[i % 4]), 4, true));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ name: material, map }));
  mesh.position.set(0, 0.8, 0.6);
  return mesh;
}

test('a cabin from a file keeps its place, its parts and the light that reaches it', () => {
  const picture = new THREE.Texture();
  const { cabin, picture: found } = readCabin(new THREE.Group().add(panel('LEATHER'), panel('PICTURE', { map: picture })));
  assert.deepEqual([...new Set(cabin.attributes.aPart.array)], [COCKPIT_PART.LEATHER, COCKPIT_PART.PICTURE]);
  assert.equal(found, picture);
  cabin.computeBoundingBox();
  assert.ok(Math.abs(cabin.boundingBox.min.y - 0.75) < 1e-6 && Math.abs(cabin.boundingBox.min.z - 0.6) < 1e-6);
  const { aOpen, normal } = cabin.attributes;
  assert.ok(Math.abs(aOpen.getX(0) - 1) < 0.01 && Math.abs(aOpen.getY(0)) < 0.01, 'the direction the light comes from');
  assert.ok(Math.abs(aOpen.getW(0) - 0.2) < 0.01, 'the share of it');
  assert.ok(Math.abs(normal.getZ(0) - 1) < 0.01);
});

test('a part the shader does not know is refused', () => {
  assert.throws(() => readCabin(new THREE.Group().add(panel('MARBLE'))), /MARBLE/);
});

test('a modelled cabin takes the place of the built one, and the car says where its screens are', () => {
  const { cabin } = readCabin(new THREE.Group().add(panel('LEATHER')));
  const screen = (shows, y) => displayFace({ width: 0.1, height: 0.05, radius: 0.01, shows }, facing([0.3, y, 0.6]));
  const car = { ...COCKPITS.m4, interior: () => ({ displays: [screen(DISPLAY.CLUSTER, 0.9), screen(DISPLAY.CENTRE, 0.8), screen(DISPLAY.MIRROR, 1.2)] }) };
  const wheel = { wheel: screen(DISPLAY.CLUSTER, 0), badge: null };
  const built = buildCockpit(car, wheel, cabin);
  const parts = (geometry) => new Set(geometry.attributes.aPart.array);
  assert.deepEqual([...parts(built.cabin)].sort(), [COCKPIT_PART.LEATHER, COCKPIT_PART.SOFT].sort(), 'only the plain floor is added to it');
  const mirrorless = buildCockpit({ ...car, interior: () => ({ displays: car.interior().displays.slice(0, 2) }) }, wheel, cabin);
  assert.ok(mirrorless.displays.attributes.aPart.array.includes(DISPLAY.MIRROR), 'a cabin without a mirror gets one');
  assert.ok(mirrorless.cabin.attributes.position.count > built.cabin.attributes.position.count, 'with its housing');
  const mirror = [...built.displays.attributes.aPart.array].filter((shows) => shows === DISPLAY.MIRROR).length;
  assert.equal(mirror, screen(DISPLAY.MIRROR, 1.2).attributes.position.count, 'one mirror, the car\'s own');
});

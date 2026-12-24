import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROLE } from '../src/world/coachwork.js';
import { createBusGeometry, createSemiGeometry } from '../src/world/commercialVehicles.js';
import { createClassicGeometry } from '../src/world/roadVehicles.js';
import { TRAFFIC_TYPES } from '../src/game/trafficTypes.js';
import { detailLevels, withoutOptions } from '../src/world/vehicleDetail.js';

/** The body that scripts/prepare-traffic.py made, its materials told apart as in src/world/fleet.js. */
async function bodyOf(name) {
  const { buffer, byteOffset, byteLength } = readFileSync(new URL(`../assets/traffic/${name}.glb`, import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(buffer.slice(byteOffset, byteOffset + byteLength), '');
  const roles = { paint: ROLE.PAINT, glass: ROLE.GLASS, trim: ROLE.TRIM, alloy: ROLE.ALLOY, tail: ROLE.RED, lamps: ROLE.WHITE, amber: ROLE.AMBER, chrome: ROLE.CHROME };
  const parts = [];
  scene.updateMatrixWorld(true);
  scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    assert.ok(mesh.material.name in roles, `unknown part ${mesh.material.name}`);
    const part = mesh.geometry.toNonIndexed().applyMatrix4(mesh.matrixWorld);
    for (const attribute of Object.keys(part.attributes)) if (attribute !== 'position' && attribute !== 'normal') part.deleteAttribute(attribute);
    const { count } = part.attributes.position;
    part.setAttribute('role', new THREE.Float32BufferAttribute(new Float32Array(count).fill(roles[mesh.material.name]), 1));
    part.setAttribute('axle', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    parts.push(part);
  });
  return mergeGeometries(parts);
}

// `farthest`: the triangles its copy for 120 m and beyond may have.
for (const [name, body, create, axles, farthest] of [
  ['semi', 'tractor', createSemiGeometry, 5, 11000],
  ['bus', 'bus', createBusGeometry, 2, 8000],
  ['classic', 'classic', createClassicGeometry, 2, 8000],
]) {
  test(`the ${name} fills the size of the simulation and rolls on ${axles} axles`, async () => {
    const geometry = create(await bodyOf(body));
    const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES[name];
    const { position, role, axle } = geometry.attributes;
    const box = new THREE.Box3().setFromBufferAttribute(position);
    assert.ok(Math.abs(box.min.y) < 0.02, `lowest point ${box.min.y}`);
    assert.ok(Math.abs(box.max.z - halfZ) < 0.06 && Math.abs(box.min.z + halfZ) < 0.06, `${box.min.z} to ${box.max.z}`);
    assert.ok(box.max.x > halfX - 0.02 && box.max.x < halfX + 0.25);
    const hubs = new Set();
    const lamps = { red: 0, white: 0 };
    for (let i = 0; i < position.count; i++) {
      if (role.getX(i) === ROLE.RUBBER) {
        hubs.add(axle.getY(i));
        assert.ok(Math.hypot(position.getY(i) - axle.getX(i), position.getZ(i) - axle.getY(i)) < wheelRadius + 1e-3);
      }
      if (role.getX(i) === ROLE.RED) lamps.red += Number(position.getZ(i) < -halfZ + 0.3);
      if (role.getX(i) === ROLE.WHITE) lamps.white += Number(position.getZ(i) > halfZ - 0.3);
    }
    assert.equal(hubs.size, axles);
    assert.ok(lamps.red > 0 && lamps.white > 0);
    const [near, middle, far = 0] = detailLevels(geometry).map((level) => withoutOptions(level).index.count / 3);
    assert.ok(near < 30000 && !(middle > 20000) && far < farthest, `${near}, ${middle}, ${far} triangles`);
  });
}

test('both sides of the old coupe have glass that faces outward', async () => {
  const { position, normal, role } = createClassicGeometry(await bodyOf('classic')).attributes;
  const seen = { left: 0, right: 0 };
  for (let i = 0; i < position.count; i++) {
    if (role.getX(i) === ROLE.GLASS && normal.getX(i) * position.getX(i) > 0.3) seen[position.getX(i) > 0 ? 'left' : 'right']++;
  }
  assert.ok(seen.left > 0);
  assert.equal(seen.right, seen.left);
});

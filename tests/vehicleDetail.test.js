import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { coarsen, detailLevels, levelAt } from '../src/world/vehicleDetail.js';

/** A vehicle part as the fleet loads it: unindexed, with its role and wheel hub on every vertex. */
function part(geometry, role = 0, axle = [0, 0, 0]) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const { count } = g.attributes.position;
  g.deleteAttribute('uv');
  g.setAttribute('role', new THREE.Float32BufferAttribute(new Float32Array(count).fill(role), 1));
  g.setAttribute('axle', new THREE.Float32BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => axle[i % 3]), 3));
  return g;
}

const triangles = (g) => g.index.count / 3;
const corner = (attribute, g, i) => new THREE.Vector3().fromBufferAttribute(g.attributes[attribute], g.index.getX(i));

test('a panel that is larger than the cell keeps its shape, and its corners are shared', () => {
  const box = coarsen(part(new THREE.BoxGeometry(2, 1, 4)), 0.05);
  assert.equal(triangles(box), 12);
  assert.equal(box.attributes.position.count, 24, 'four corners for each face');
  box.computeBoundingBox();
  assert.deepEqual(box.boundingBox.getSize(new THREE.Vector3()).toArray(), [2, 1, 4]);
});

test('hard edges stay hard', () => {
  const box = coarsen(part(new THREE.BoxGeometry(2, 1, 4)), 0.05);
  for (let i = 0; i < box.index.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => corner('position', box, i + j));
    const facing = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (let j = 0; j < 3; j++) assert.ok(corner('normal', box, i + j).distanceTo(facing) < 1e-6);
  }
});

test('details smaller than the cell go, and nothing moves farther than across one cell', () => {
  const cell = 0.1;
  const ball = coarsen(part(new THREE.SphereGeometry(1, 128, 64)), cell);
  assert.ok(triangles(ball) < 6000, `${triangles(ball)} triangles`);
  for (let i = 0; i < ball.index.count; i++) {
    assert.ok(Math.abs(corner('position', ball, i).length() - 1) < cell * Math.sqrt(3));
    assert.ok(Math.abs(corner('normal', ball, i).length() - 1) < 1e-6);
  }
});

test('a round surface has no holes after it is simplified', () => {
  const ball = coarsen(part(new THREE.SphereGeometry(1, 128, 64)), 0.1);
  const place = (i) => corner('position', ball, i).toArray().map((v) => v.toFixed(5)).join();
  const open = new Set();
  for (let i = 0; i < ball.index.count; i += 3) {
    for (let j = 0; j < 3; j++) {
      const [from, to] = [place(i + j), place(i + ((j + 1) % 3))];
      if (!open.delete(to + ' ' + from)) open.add(from + ' ' + to);
    }
  }
  assert.equal(open.size, 0);
});

test('parts and wheels that touch are not joined', () => {
  const paint = part(new THREE.PlaneGeometry(1, 1), 0);
  const trim = part(new THREE.PlaneGeometry(1, 1).translate(0, 0, 0.01), 2);
  const wheel = part(new THREE.PlaneGeometry(1, 1).translate(0, 0, 0.02), 2, [0.3, 1.4, 1]);
  const all = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['role', 1], ['axle', 3]]) {
    all.setAttribute(name, new THREE.Float32BufferAttribute([paint, trim, wheel].flatMap((g) => [...g.attributes[name].array]), size));
  }
  const joined = coarsen(all, 0.2);
  assert.equal(triangles(joined), 6);
  const { role, axle, position } = joined.attributes;
  const kinds = new Set();
  for (let i = 0; i < position.count; i++) kinds.add([role.getX(i), axle.getZ(i), position.getZ(i).toFixed(3)].join(' '));
  assert.deepEqual([...kinds].sort(), ['0 0 0.000', '2 0 0.010', '2 1 0.020']);
});

test('a model gets one lighter copy for each distance, and a light model keeps all its details', () => {
  const counts = detailLevels(part(new THREE.SphereGeometry(1, 256, 128))).map(triangles);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
  assert.ok(counts.at(-1) < counts[0] / 4, counts.join(' '));
  assert.equal(detailLevels(part(new THREE.SphereGeometry(1, 48, 24))).length, 1);
});

test('the level follows the distance, before and behind the player alike', () => {
  assert.deepEqual([0, 30, 40, 110, 130, 320].map((distance) => levelAt(distance)), [0, 0, 1, 1, 2, 2]);
  assert.deepEqual([-30, -40, -130].map((distance) => levelAt(distance)), [0, 1, 2]);
});

test('a car that hovers around a switch distance does not flicker between levels', () => {
  for (const [near, far] of [[34.5, 35.5], [119, 121]]) {
    const start = levelAt(near);
    const simpler = levelAt(far, start);
    assert.equal(simpler, start + 1);
    assert.equal(levelAt(near, simpler), simpler, 'stays until it is clearly closer');
    assert.equal(levelAt(near * 0.9, simpler), start);
  }
  assert.equal(levelAt(5, 2), 0, 'a car that jumps close is drawn in full at once');
});

/** A traffic model as one geometry, its materials told apart as in src/world/fleet.js. */
async function trafficGeometry(name) {
  const { buffer, byteOffset, byteLength } = readFileSync(new URL(`../assets/traffic/${name}.glb`, import.meta.url));
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer.slice(byteOffset, byteOffset + byteLength), '');
  scene.updateMatrixWorld(true);
  const parts = [];
  const materials = [];
  scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    if (!materials.includes(mesh.material.name)) materials.push(mesh.material.name);
    const part = new THREE.BufferGeometry();
    for (const attribute of ['position', 'normal']) {
      const packed = mesh.geometry.attributes[attribute];
      const values = Array.from({ length: packed.count * 3 }, (_, i) => packed.getComponent(Math.floor(i / 3), i % 3));
      part.setAttribute(attribute, new THREE.Float32BufferAttribute(values, 3));
    }
    const { count } = part.attributes.position;
    part.setAttribute('role', new THREE.Float32BufferAttribute(new Float32Array(count).fill(materials.indexOf(mesh.material.name)), 1));
    part.setAttribute('axle', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    parts.push(part.setIndex(mesh.geometry.index.clone()).applyMatrix4(mesh.matrixWorld));
  });
  return mergeGeometries(parts);
}

test('no car in traffic costs much, and less with distance', async () => {
  for (const name of ['suv', 'electric', 'm4-coupe']) {
    const [near, middle, far] = detailLevels(await trafficGeometry(name)).map((level) => level.index.count / 3);
    assert.ok(near < 35000 && middle < 25000 && far < 8000, `${name}: ${near}, ${middle}, ${far} triangles`);
  }
});

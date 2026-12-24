import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { reprojection } from '../src/render/taa.js';

/** A camera looking along the car `far` metres from the origin, and the matrices of two frames. */
function twoFrames({ travel, jitter }) {
  const carAt = (z) => new THREE.Matrix4().makeRotationY(0.7).setPosition(9000, 12, -11000 + z);
  const frame = (car, offset) => {
    const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.15, 8000);
    camera.position.set(0.37, 1.1, -0.2).applyMatrix4(car);
    camera.lookAt(new THREE.Vector3(0.37, 1, 5).applyMatrix4(car));
    camera.updateMatrixWorld();
    camera.projectionMatrix.elements[8] += offset;
    return new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  };
  const [previousCar, car] = [carAt(0), carAt(travel)];
  const params = {
    viewProjUnjittered: frame(car, 0),
    prevViewProjUnjittered: frame(previousCar, 0),
    invViewProjJittered: frame(car, jitter).invert(),
    carMatrixInv: car.clone().invert(),
    prevCarMatrix: previousCar,
  };
  const [unjitter, worldMotion, carMotion] = Array.from({ length: 3 }, () => new THREE.Matrix4());
  reprojection(params, unjitter, worldMotion, carMotion);
  // The shader has 32 bits per number.
  const single = (matrix) => matrix.fromArray(new Float32Array(matrix.elements));
  const jittered = frame(car, jitter);
  return {
    car,
    previousCar,
    params,
    screen: (matrix, world) => {
      const clip = new THREE.Vector4(...world.toArray(), 1).applyMatrix4(jittered);
      const at = new THREE.Vector4(...new Float32Array([clip.x / clip.w, clip.y / clip.w, clip.z / clip.w]), 1).applyMatrix4(single(matrix));
      return [at.x / at.w, at.y / at.w];
    },
    unjitter, worldMotion, carMotion,
  };
}
const project = (matrix, world) => new THREE.Vector4(...world.toArray(), 1).applyMatrix4(matrix).divideScalar(1).toArray();
const HALF_PIXEL = 1 / 2560;

test('the dashboard keeps its place in the history far from the origin and at speed', () => {
  const { car, screen, carMotion, unjitter } = twoFrames({ travel: 1, jitter: 0.0007 });
  for (const point of [[0.5, 0.85, 0.5], [0.2, 0.9, 0.35], [-0.4, 0.8, 0.6]]) {
    const world = new THREE.Vector3(...point).applyMatrix4(car);
    const [then, now] = [screen(carMotion, world), screen(unjitter, world)];
    then.forEach((value, axis) => assert.ok(Math.abs(value - now[axis]) < HALF_PIXEL * 0.2, `${then} against ${now}`));
  }
});

test('the road is found where it was in the last frame', () => {
  const { params, screen, worldMotion } = twoFrames({ travel: 1, jitter: 0.0007 });
  const world = new THREE.Vector3(9012, 11, -10985);
  const [x, y, , w] = project(params.prevViewProjUnjittered, world);
  const [thenX, thenY] = screen(worldMotion, world);
  assert.ok(Math.abs(thenX - x / w) < HALF_PIXEL && Math.abs(thenY - y / w) < HALF_PIXEL);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { updateMirrorCamera, mirrorScale } from '../src/render/mirror.js';

function drivingCamera() {
  const camera = new THREE.PerspectiveCamera(55, 4 / 3, 0.25, 8000);
  camera.position.set(3, 2.2, -7);
  camera.lookAt(5, 0.8, 10);
  camera.updateMatrixWorld();
  return camera;
}

function projectToUv(matrix, point) {
  const p = new THREE.Vector4(point.x, point.y, point.z, 1).applyMatrix4(matrix);
  return new THREE.Vector2(p.x / p.w, p.y / p.w);
}

test('virtual camera sits at the mirror image of the camera', () => {
  const camera = drivingCamera();
  const virtualCamera = new THREE.PerspectiveCamera();
  assert.equal(updateMirrorCamera(camera, virtualCamera, new THREE.Matrix4()), true);
  assert.ok(virtualCamera.position.distanceTo(new THREE.Vector3(3, -2.2, -7)) < 1e-9);
});

test('a road point and the object reflected there share one mirror texture uv', () => {
  const camera = drivingCamera();
  const virtualCamera = new THREE.PerspectiveCamera();
  const textureMatrix = new THREE.Matrix4();
  updateMirrorCamera(camera, virtualCamera, textureMatrix);

  // Ray from the camera to a road point, bounced off y = 0, reaches an object further along.
  const roadPoint = new THREE.Vector3(4.5, 0, 12);
  const incoming = roadPoint.clone().sub(camera.position).normalize();
  const bounced = incoming.clone().reflect(new THREE.Vector3(0, 1, 0));
  const reflectedObject = roadPoint.clone().addScaledVector(bounced, 9);

  const roadUv = projectToUv(textureMatrix, roadPoint);
  const objectUv = projectToUv(textureMatrix, reflectedObject);
  assert.ok(roadUv.distanceTo(objectUv) < 1e-6);
  assert.ok(roadUv.x > 0 && roadUv.x < 1 && roadUv.y > 0 && roadUv.y < 1);
});

test('oblique near plane clips geometry below the road and keeps geometry above it', () => {
  const camera = drivingCamera();
  const virtualCamera = new THREE.PerspectiveCamera();
  updateMirrorCamera(camera, virtualCamera, new THREE.Matrix4());
  const viewProjection = new THREE.Matrix4()
    .multiplyMatrices(virtualCamera.projectionMatrix, virtualCamera.matrixWorldInverse);

  const clipZ = (point) => {
    const p = new THREE.Vector4(point.x, point.y, point.z, 1).applyMatrix4(viewProjection);
    return p.z / p.w;
  };
  assert.ok(clipZ(new THREE.Vector3(4, 3, 30)) > -1, 'a tree above the plane is kept');
  assert.ok(clipZ(new THREE.Vector3(4, 3, 30)) < 1);
  assert.ok(clipZ(new THREE.Vector3(4, -0.5, 30)) < -1, 'terrain below the plane is clipped');
});

test('no reflection is rendered from below the plane', () => {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, -1, 0);
  assert.equal(updateMirrorCamera(camera, new THREE.PerspectiveCamera(), new THREE.Matrix4()), false);
});

test('a raised mirror plane reflects about its own height, for roads on hills and bridges', () => {
  const camera = drivingCamera();
  camera.position.y += 40;
  camera.lookAt(5, 40.8, 10);
  camera.updateMatrixWorld();
  const virtualCamera = new THREE.PerspectiveCamera();
  const textureMatrix = new THREE.Matrix4();
  assert.equal(updateMirrorCamera(camera, virtualCamera, textureMatrix, 0, 40), true);
  assert.ok(virtualCamera.position.distanceTo(new THREE.Vector3(3, 40 - 2.2, -7)) < 1e-9);

  const roadPoint = new THREE.Vector3(4.5, 40, 12);
  const bounced = roadPoint.clone().sub(camera.position).normalize().reflect(new THREE.Vector3(0, 1, 0));
  const reflectedObject = roadPoint.clone().addScaledVector(bounced, 9);
  assert.ok(projectToUv(textureMatrix, roadPoint).distanceTo(projectToUv(textureMatrix, reflectedObject)) < 1e-6);
  assert.equal(updateMirrorCamera(camera, virtualCamera, textureMatrix, 0, 50), false, 'camera below a plane above it');
});

test('a dry road needs no mirror, and a damp one a smaller image than a wet one', () => {
  for (const tier of ['low', 'auto', 'high', 'ultra']) {
    assert.equal(mirrorScale(tier, 0), 0, tier);
    assert.ok(mirrorScale(tier, 0.4) > 0, tier);
    assert.ok(mirrorScale(tier, 0.4) < mirrorScale(tier, 1), tier);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { VOLUMETRIC, henyeyGreenstein } from '../src/render/scattering.js';
import { cameraPositionFromInverseViewProjection } from '../src/render/volumetrics.js';
import { CAR_FOOTPRINT, CAR_SHADOW_SLICES } from '../src/render/sharedLighting.js';

function integrateOverSphere(phase) {
  // Integral of p(cos theta) over the sphere = 2 pi * integral over cos theta in [-1, 1].
  const steps = 20000;
  let sum = 0;
  for (let i = 0; i < steps; i++) sum += phase(-1 + ((i + 0.5) / steps) * 2);
  return 2 * Math.PI * sum * (2 / steps);
}

test('the Henyey-Greenstein phase function conserves energy for any anisotropy', () => {
  for (const g of [0, 0.3, VOLUMETRIC.anisotropy, -0.4]) {
    assert.ok(Math.abs(integrateOverSphere((c) => henyeyGreenstein(c, g)) - 1) < 1e-3, `g = ${g}`);
  }
});

test('forward scattering makes beams brightest looking toward the sun', () => {
  const g = VOLUMETRIC.anisotropy;
  assert.ok(henyeyGreenstein(1, g) > 10 * henyeyGreenstein(0, g));
  assert.ok(henyeyGreenstein(0, g) > henyeyGreenstein(-1, g));
});

test('the camera position is recovered from the inverse view-projection matrix', () => {
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.25, 6000);
  camera.position.set(312.5, 41.2, -87.3);
  camera.lookAt(330, 39, -40);
  camera.updateMatrixWorld();
  const viewProjection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const recovered = cameraPositionFromInverseViewProjection(viewProjection.clone().invert(), new THREE.Vector3());
  assert.ok(recovered.distanceTo(camera.position) < 1e-3, `off by ${recovered.distanceTo(camera.position)}`);
});

test('the analytic car shadow covers the 4.57 m x 1.90 m car and tapers toward the roof', () => {
  const length = 2 * CAR_FOOTPRINT.halfZ;
  const width = 2 * CAR_FOOTPRINT.halfX;
  assert.ok(Math.abs(length - 4.57) < 0.05, `footprint length ${length}`);
  assert.ok(Math.abs(width - 1.9) < 0.05, `footprint width ${width}`);
  for (const slice of CAR_SHADOW_SLICES) {
    assert.ok(slice.halfX <= CAR_FOOTPRINT.halfX + 1e-9);
    assert.ok(Math.abs(slice.centreZ) + slice.halfZ <= CAR_FOOTPRINT.halfZ + Math.abs(CAR_FOOTPRINT.centreZ) + 1e-9);
  }
  for (let i = 1; i < CAR_SHADOW_SLICES.length; i++) {
    assert.ok(CAR_SHADOW_SLICES[i].height > CAR_SHADOW_SLICES[i - 1].height);
  }
  const roof = CAR_SHADOW_SLICES[CAR_SHADOW_SLICES.length - 1];
  assert.ok(roof.halfX < 0.75 && roof.halfZ < 1.2, 'the cabin is narrower and shorter than the body');
});

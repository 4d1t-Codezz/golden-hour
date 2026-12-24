import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { LAYER } from '../src/render/sharedLighting.js';
import { createVehicleLamps } from '../src/world/vehicleLamps.js';

const HEAD = [0.7, 0.65, 2];
const TAIL = [0.7, 0.85, -2.2];

/** The lamps as drawn: where they are, where they shine, and candela toward the eye and in the beam. */
function lampsOf(...pairs) {
  const lamps = createVehicleLamps(8);
  const body = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(100, 5, 50);
  for (const pair of pairs) lamps.add(body, ...pair);
  lamps.finish();
  const [glare, beams] = lamps.group.children;
  assert.equal(beams.count, glare.count, 'the beams belong to the same lamps');
  return Array.from({ length: glare.count }, (_, i) => {
    const matrix = new THREE.Matrix4();
    glare.getMatrixAt(i, matrix);
    const { candela } = glare.geometry.attributes;
    return {
      at: new THREE.Vector3().setFromMatrixPosition(matrix),
      shines: new THREE.Vector3(0, 0, 1).transformDirection(matrix),
      candela: candela.getX(i),
      beam: candela.getY(i),
    };
  });
}

test('headlamps shine ahead of their vehicle and tail lamps behind it, one on either side', () => {
  const [left, right, tail] = lampsOf(['led', HEAD], ['tail', TAIL]);
  // The vehicle faces +x, so its left is -z.
  assert.ok(left.at.distanceTo(new THREE.Vector3(102, 5.65, 49.3)) < 1e-5);
  assert.ok(right.at.distanceTo(new THREE.Vector3(102, 5.65, 50.7)) < 1e-5);
  assert.ok(left.shines.x > 0.999 && tail.shines.x < -0.999);
  assert.ok(left.beam > 0);
  assert.equal(tail.beam, 0, 'a tail lamp throws no beam');
});

test('the brakes light the tail lamps up', () => {
  const [rolling] = lampsOf(['tail', TAIL]);
  const [stopping] = lampsOf(['tail', TAIL, { stopping: 1 }]);
  assert.ok(stopping.candela > 5 * rolling.candela);
});

test('a broken lamp has neither glare nor beam, and the one beside it keeps both', () => {
  const [left, right] = lampsOf(['led', HEAD, { levels: [0, 1] }]);
  assert.deepEqual([left.candela, left.beam], [0, 0]);
  assert.ok(right.candela > 0 && right.beam > 0);
});

test('vehicles beyond the capacity go without lamps', () => {
  assert.equal(lampsOf(...Array(6).fill(['led', HEAD])).length, 8);
});

test('beams are drawn in the air alone, glare in the picture and in the wet road', () => {
  const [glare, beams] = createVehicleLamps(2).group.children;
  const drawnIn = (mesh) => Object.keys(LAYER).filter((name) => mesh.layers.isEnabled(LAYER[name]));
  assert.deepEqual(drawnIn(beams), ['AIR']);
  assert.deepEqual(drawnIn(glare), ['MAIN', 'MIRROR']);
});

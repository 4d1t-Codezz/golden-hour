import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createRoadsideKit, showNearCells } from '../src/world/roadsideKit.js';

test('small roadside parts are drawn only near the eye, large ones at any distance', () => {
  const kit = createRoadsideKit();
  for (const x of [0, 5000]) {
    kit.place('reflector', { x, y: 0.7, z: 0, heading: 0 }, { station: x, lateral: 0 });
    kit.place('barrier', { x, y: 0, z: 0, heading: 0 }, { station: x, lateral: 0 });
  }
  const roadside = kit.finish();
  showNearCells(roadside, new Vector3(0, 1.5, 0));
  const shown = roadside.children.filter((cell) => cell.visible).map((cell) => `${cell.name} ${Math.round(cell.position.x)}`);
  assert.ok(shown.includes('reflector 0'), `${shown}`);
  assert.ok(!shown.includes('reflector 5000'), `${shown}`);
  assert.ok(shown.includes('barrier 0'), `${shown}`);
});

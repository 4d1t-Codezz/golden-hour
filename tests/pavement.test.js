import assert from 'node:assert/strict';
import test from 'node:test';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { CONCRETE_STRETCHES, isConcreteAt } from '../src/world/pavement.js';
import { ONCOMING, createSideRoads, frontageAt } from '../src/world/sideRoads.js';

const track = createHoustonTrack();

test('the loop has long stretches of both concrete and asphalt', () => {
  let concrete = 0;
  for (let s = 0; s < track.length; s += 10) concrete += isConcreteAt(s) ? 10 : 0;
  assert.ok(concrete > track.length * 0.3 && concrete < track.length * 0.8);
  for (const [start, end] of CONCRETE_STRETCHES) assert.ok(isConcreteAt(start) && !isConcreteAt(end));
});

test('the surface does not change where the loop closes', () => {
  assert.equal(isConcreteAt(0), isConcreteAt(track.length - 1));
});

test('the frontage road and the oncoming carriageway stay beside the freeway', () => {
  for (let s = 0; s < track.length; s += 50) assert.ok(frontageAt(s)[0] > track.halfWidth + 10);
  assert.ok(ONCOMING[0] < ONCOMING[1] && ONCOMING[1] < -track.halfWidth - 2);
});

test('side roads face up', () => {
  for (const { geometry } of createSideRoads(track).children) {
    geometry.computeVertexNormals();
    const { normal } = geometry.attributes;
    for (let i = 0; i < normal.count; i++) assert.ok(normal.getY(i) > 0.9 || Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) === 0);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showcaseCameraPose } from '../src/ui/showcaseCamera.js';

const car = { x: 10, y: 2, z: -5, heading: 0.3 };
const horizontal = (pose) => Math.hypot(pose.position.x - car.x, pose.position.z - car.z);

test('the title camera orbits the car at a constant distance', () => {
  const a = showcaseCameraPose({ screen: 'title', time: 0, car });
  const b = showcaseCameraPose({ screen: 'title', time: 20, car });
  assert.ok(Math.abs(horizontal(a) - horizontal(b)) < 1e-9);
  assert.notDeepEqual(a.position, b.position);
  assert.equal(a.target.y, car.y + 0.55);
  // The aim point is offset sideways only, so the car stays the same distance from the frame centre.
  const offset = (pose) => Math.hypot(pose.target.x - car.x, pose.target.z - car.z);
  assert.ok(Math.abs(offset(a) - offset(b)) < 1e-9);
});

test('garage drag turns and zooms the view', () => {
  const base = showcaseCameraPose({ screen: 'garage', time: 0, car });
  const turned = showcaseCameraPose({ screen: 'garage', time: 0, car, view: { yaw: 1, pitch: 0, zoom: 1 } });
  const zoomed = showcaseCameraPose({ screen: 'garage', time: 0, car, view: { yaw: 0, pitch: 0, zoom: 0.5 } });
  assert.notDeepEqual(base.position, turned.position);
  assert.ok(horizontal(zoomed) < horizontal(base));
  // The garage does not drift with time: the player is studying the paint.
  assert.deepEqual(showcaseCameraPose({ screen: 'garage', time: 50, car }), base);
});

test('the camera never goes below the ground plus clearance', () => {
  const pose = showcaseCameraPose({ screen: 'title', time: 0, car, groundAt: () => 100 });
  assert.ok(pose.position.y >= 100.6);
});

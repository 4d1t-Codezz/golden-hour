import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector4 } from 'three';
import { LAMP_COUNT, STREET_LAMPS, nearestLamps, rateLamps, streetLampFrame } from '../src/render/nightLights.js';

const slots = () => Array.from({ length: LAMP_COUNT }, () => new Vector4());
const level = () => 0;
// Street lamps along z with a bridge between two pairs and three lamps under it.
const BRIDGE = 25;
const road = [];
for (let z = -560; z <= 560; z += STREET_LAMPS.spacing)
  for (const side of [-1, 1]) road.push(side * STREET_LAMPS.lateral, STREET_LAMPS.height, z);
for (const x of [-7.4, 0, 7.4]) road.push(x, 5.3, BRIDGE);
const lamps = rateLamps(road, level);

test('every lamp near the car shines at full strength, also where a bridge adds more of them', () => {
  for (let z = -60; z <= 110; z += 1) {
    const out = slots();
    nearestLamps(lamps, { x: 3.7, z }, out);
    for (const lamp of lamps) {
      if (Math.hypot(lamp.x - 3.7, lamp.z - z) > 45) continue;
      const slot = out.find(({ x, y, z: at }) => x === lamp.x && y === lamp.y && at === lamp.z);
      assert.ok(slot && Math.abs(slot.w - lamp.strength) < 1e-9, `lamp at ${lamp.x}, ${lamp.z} seen from ${z}`);
    }
  }
});

test('no lamp switches on or off while driving', () => {
  let before = null;
  for (let z = -100; z <= 150; z += 1) {
    const out = slots();
    nearestLamps(lamps, { x: 3.7, z }, out);
    const now = new Map(out.map((lamp) => [`${lamp.x},${lamp.z}`, lamp.w]));
    for (const key of before ? new Set([...before.keys(), ...now.keys()]) : [])
      assert.ok(Math.abs((now.get(key) ?? 0) - (before.get(key) ?? 0)) < 0.11, `lamp ${key} jumps at ${z}`);
    before = now;
  }
});

test('a lamp under a bridge lights the road below it like a street lamp, and is known as one', () => {
  const hill = (x, z) => (z === BRIDGE ? 4 : 0);
  const [street, bridge] = rateLamps([0, STREET_LAMPS.height, 0, 0, 9.3, BRIDGE], hill);
  const below = ({ strength }, height) => (strength * STREET_LAMPS.intensity) / (height ** 2 + STREET_LAMPS.softening);
  assert.equal(street.strength, 1);
  assert.ok(Math.abs(below(bridge, 5.3) / below(street, STREET_LAMPS.height) - 1) < 1e-9);
  assert.deepEqual([street.underBridge, bridge.underBridge], [false, true]);
});

test('missing lamps give no light', () => {
  const out = slots();
  nearestLamps(rateLamps([1, STREET_LAMPS.height, 3], level), { x: 0, z: 0 }, out);
  assert.deepEqual(out.map((lamp) => lamp.w), [1, ...Array(LAMP_COUNT - 1).fill(0)]);
});

test('traffic finds the lamps ahead of it whichever way it drives', () => {
  const { spacing } = STREET_LAMPS;
  assert.deepEqual(streetLampFrame({ s: 3 * spacing + 10, lateral: 3.7, dir: 1 }), { ahead: spacing - 10, across: 3.7 });
  // Against the road the next lamp is the one behind that station, and left and right swap.
  assert.deepEqual(streetLampFrame({ s: 3 * spacing + 10, lateral: -19.5, dir: -1 }), { ahead: 10, across: 19.5 });
});

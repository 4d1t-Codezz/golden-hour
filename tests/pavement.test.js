import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { EXIT_LENGTH, HOUSTON_EXITS, RAMP } from '../src/world/houstonExits.js';
import { CONCRETE_STRETCHES, isConcreteAt } from '../src/world/pavement.js';
import { nearestSymbol, planPavementSymbols } from '../src/world/pavementSymbols.js';
import { KIND, ONCOMING, createSideRoads, frontageAt } from '../src/world/sideRoads.js';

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

test('side roads face up, and no kerb overhangs', () => {
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const kinds = new Set();
  for (const { geometry } of createSideRoads(track).children) {
    const { index } = geometry;
    const { position, build, road } = geometry.attributes;
    for (let i = 0; i < index.count; i += 3) {
      const corners = [0, 1, 2].map((k) => index.getX(i + k));
      [a, b, c].forEach((corner, k) => corner.fromBufferAttribute(position, corners[k]));
      const normal = b.sub(a).cross(c.sub(a));
      if (normal.length() < 1e-4) continue;
      const kind = build.getX(corners[0]);
      kinds.add(kind);
      const up = normal.normalize().y;
      assert.ok(up > (kind === KIND.KERB ? -1e-3 : 0.9), `a surface of kind ${kind} at ${road.getY(corners[0]).toFixed(0)} faces ${up.toFixed(2)}`);
    }
  }
  assert.equal(kinds.size, Object.keys(KIND).length);
});

test('painted symbols keep apart, and the lane of every exit has its arrows', () => {
  const symbols = planPavementSymbols(track);
  const stations = symbols.map(({ s }) => s).sort((a, b) => a - b);
  assert.ok(stations[0] >= 0 && stations.at(-1) < track.length);
  for (let i = 1; i < stations.length; i++) assert.ok(stations[i] - stations[i - 1] > 20, `symbols overlap at ${stations[i]}`);
  for (const { start } of HOUSTON_EXITS) {
    const within = stations.filter((s) => s > start && s < start + EXIT_LENGTH);
    assert.ok(within.filter((s) => s > start + RAMP.TAPER && s < start + RAMP.PAINT).length >= 2, `no arrows in the lane at ${start}`);
  }
});

test('the nearest symbol is found across the seam of the loop', () => {
  const symbols = [{ s: 995, picture: 2 }, { s: 400, picture: 1 }];
  assert.deepEqual(nearestSymbol(symbols, 1, 1000), [6, 2]);
  assert.deepEqual(nearestSymbol(symbols, 398, 1000), [-2, 1]);
  assert.ok(nearestSymbol([], 5, 1000)[1] < 0);
});

test('nothing is painted where the road turns from one symbol to the next', () => {
  // The shader interpolates between rings, so a jump back would squeeze a whole symbol between two.
  const symbols = planPavementSymbols(track);
  let before = nearestSymbol(symbols, 0, track.length);
  for (let s = 3; s < track.length; s += 3) {
    const here = nearestSymbol(symbols, s, track.length);
    if (here[0] < before[0]) assert.ok(here[1] < 0 && before[1] < 0, `a squeezed symbol at ${s}`);
    before = here;
  }
});

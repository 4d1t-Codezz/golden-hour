import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { sharedUniforms } from '../src/render/sharedLighting.js';
import { createDippedBeams } from '../src/world/dippedBeams.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { oncomingHeightAt } from '../src/game/traffic.js';
import { ONCOMING } from '../src/world/sideRoads.js';

const track = createHoustonTrack();
const WHITE = new T.Color(1, 1, 1);
const { uNight } = sharedUniforms;
const daylight = uNight.value;
afterEach(() => {
  uNight.value = daylight;
});

/** The corners of the pools that are drawn, on the road: { ahead, lateral, above }. */
function pools(vehicles) {
  const beams = createDippedBeams(track);
  beams.begin();
  for (const { s, lateral, dir, distance = 40, overhang = 0 } of vehicles) {
    const pose = track.lanePose(s, lateral);
    beams.add({ ...pose, heading: pose.heading + (dir < 0 ? Math.PI : 0), distance }, { s, lateral, dir }, overhang, WHITE);
  }
  beams.finish();
  const { attributes, index, drawRange } = beams.mesh.geometry;
  const drawn = new Set(index.array.slice(0, drawRange.count));
  return [...drawn].map((corner) => {
    const point = new T.Vector3().fromBufferAttribute(attributes.position, corner);
    const { s, lateral } = track.project(point.x, point.z);
    const [{ s: from, dir }] = vehicles;
    return { ahead: (s - from) * dir, lateral, above: point.y - (dir > 0 ? track.surfaceHeightAt(s, lateral) : oncomingHeightAt(track, s)) };
  });
}

test('a pool lies on the road ahead of its vehicle, in bends, on slopes and both ways', () => {
  uNight.value = 1;
  for (let s = 300; s < track.length - 300; s += 1700) {
    for (const [lateral, dir, [left, right]] of [[-7.4, 1, [-10.6, 10.6]], [3.7, 1, [-10.6, 10.6]], [-19.5, -1, ONCOMING]]) {
      const corners = pools([{ s, lateral, dir }]);
      assert.ok(corners.length > 4);
      for (const corner of corners) {
        assert.ok(corner.ahead > 0 && corner.ahead < 42, `${corner.ahead.toFixed(1)} m ahead at ${s}`);
        assert.ok(corner.lateral > left - 0.05 && corner.lateral < right + 12.05, `${corner.lateral.toFixed(1)} m across at ${s}`);
        assert.ok(corner.above > 0.01 && corner.above < 0.06, `${corner.above.toFixed(3)} m above the road at ${s}`);
      }
    }
  }
});

test('the lamps of a long vehicle light the road ahead of its nose', () => {
  uNight.value = 1;
  const nearest = (overhang) => Math.min(...pools([{ s: 5000, lateral: 0, dir: 1, overhang }]).map(({ ahead }) => ahead));
  assert.ok(Math.abs(nearest(3) - nearest(0) - 3) < 0.05);
});

test('no pools by day, far ahead or from vehicles too far behind to reach the player', () => {
  const car = { s: 5000, lateral: 0, dir: 1 };
  uNight.value = 0;
  assert.equal(pools([car]).length, 0);
  uNight.value = 1;
  assert.equal(pools([{ ...car, distance: 200 }]).length, 0);
  assert.equal(pools([{ ...car, distance: -60 }]).length, 0);
  assert.ok(pools([{ ...car, distance: -30 }]).length > 0);
});

test('heavy traffic never overruns the pools', () => {
  uNight.value = 1;
  assert.doesNotThrow(() => pools(Array.from({ length: 200 }, (_, i) => ({ s: 5000 + i, lateral: 0, dir: 1 }))));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRST_HEAVY_LANE, TRAFFIC_TYPES, trafficModel } from '../src/game/trafficTypes.js';

const LANES = [0, 1, 2, 3, 4];
const models = Object.keys(TRAFFIC_TYPES);
const stream = (lane, count = 3000, from = 0) => Array.from({ length: count }, (_, i) => trafficModel(from + i, lane));
const shareOf = (list, is) => list.filter(is).length / list.length;

test('the traffic is made of many kinds, and no kind takes over', () => {
  const seen = LANES.flatMap((lane) => stream(lane));
  assert.ok(models.length >= 10);
  for (const model of models) {
    const share = shareOf(seen, (other) => other === model);
    assert.ok(share > 0.002 && share < 0.16, `${model}: ${share}`);
  }
});

test('vehicles that follow each other in a lane are of different kinds', () => {
  for (const lane of LANES) {
    // Oncoming vehicles count from 50000, and every second one is in the same lane.
    for (const from of [0, 50000]) {
      const row = stream(lane, 1500, from);
      row.forEach((model, i) => {
        for (const back of [1, 2, 3]) assert.ok(i < back || row[i - back] !== model, `lane ${lane}: ${model} at ${i} and ${i - back}`);
      });
    }
  }
});

test('lanes do not repeat the order of the lane beside them', () => {
  for (const lane of LANES.slice(1)) {
    const [left, right] = [stream(lane - 1, 1000), stream(lane, 1000)];
    for (let shift = -40; shift <= 40; shift++) {
      const same = shareOf(right.slice(50, 900), (model, i) => left[50 + i + shift] === model);
      assert.ok(same < 0.25, `lanes ${lane - 1} and ${lane}, ${shift} apart: ${same}`);
    }
  }
});

test('heavy vehicles keep out of the fast lanes', () => {
  const heavy = (model) => TRAFFIC_TYPES[model].heavy;
  assert.ok(models.some(heavy));
  for (const lane of LANES) assert.equal(stream(lane).some(heavy), lane >= FIRST_HEAVY_LANE, `lane ${lane}`);
});

test('the kind depends on the id and the lane alone', () => {
  const first = stream(3, 400);
  stream(1, 77);
  assert.deepEqual(stream(3, 400), first);
});

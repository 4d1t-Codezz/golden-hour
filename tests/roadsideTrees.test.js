import assert from 'node:assert/strict';
import test from 'node:test';
import { FREEWAY_TUNNELS } from '../src/world/freewayTunnels.js';
import { exitWidthAt } from '../src/world/houstonExits.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { plantTrees } from '../src/world/roadsideTrees.js';
import { ONCOMING, frontageAt } from '../src/world/sideRoads.js';

const track = createHoustonTrack();
const crossings = [440, 13200, 23070];
const plants = plantTrees(track, crossings);

test('nothing grows where a building stands', () => {
  const built = (x) => x > 0;
  const kept = plantTrees(track, crossings, built);
  assert.ok(kept.length > 0 && kept.length < plants.length);
  assert.ok(kept.every(({ x }) => x <= 0));
});

test('nothing grows on a road', () => {
  assert.ok(plants.length > 5000);
  for (const { s, lateral, species } of plants) {
    const [near, far] = frontageAt(s);
    const where = `${species} at station ${s.toFixed(0)}, ${lateral.toFixed(1)} m from the middle`;
    assert.ok(lateral < ONCOMING[0] - 1 || lateral > ONCOMING[1] + 1, `${where} is on the oncoming road`);
    assert.ok(lateral < -11 || lateral > 11 + exitWidthAt(s), `${where} is on the freeway`);
    assert.ok(lateral < near - 1 || lateral > far + 1, `${where} is on the frontage road`);
  }
});

test('nothing grows inside a tunnel or under a bridge', () => {
  for (const { s, lateral } of plants) {
    if (Math.abs(lateral) < 20) assert.ok(!FREEWAY_TUNNELS.some(({ start, end }) => s > start - 2 && s < end + 2));
    if (Math.abs(lateral) > 11) assert.ok(crossings.every((station) => Math.abs(s - station) > 4));
  }
});

test('planting is the same on every visit', () => {
  assert.deepEqual(plantTrees(track, crossings).slice(0, 50), plants.slice(0, 50));
});

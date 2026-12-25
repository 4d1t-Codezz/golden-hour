import assert from 'node:assert/strict';
import test from 'node:test';
import { planLotIslands } from '../src/world/cityLots.js';
import { soundWallAt } from '../src/world/freewayStructures.js';
import { FREEWAY_TUNNELS } from '../src/world/freewayTunnels.js';
import { HOUSTON_EXITS, JUNCTION, carriagewaysAt, exitWidthAt } from '../src/world/houstonExits.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { SPECIES, plantRoadside } from '../src/world/roadsidePlanting.js';
import { ONCOMING, SIDEWALK_EDGE, STREET_HALF, frontageAt } from '../src/world/sideRoads.js';

const track = createHoustonTrack();
const crossings = [440, 13200, 23070];
const plants = plantRoadside(track, crossings);
const crown = ({ species, size }) => SPECIES[species].half * size;
const top = ({ species, size, y }) => y + SPECIES[species].height * size;
const where = ({ species, s, lateral }) => `${species} at station ${s.toFixed(0)}, ${lateral.toFixed(1)} m from the middle`;

test('nothing grows where a building stands', () => {
  const built = (x) => x > 0;
  const kept = plantRoadside(track, crossings, { isBuilt: built });
  assert.ok(kept.length > 0 && kept.length < plants.length);
  assert.ok(kept.every(({ x }) => x <= 0));
});

test('nothing grows on a road', () => {
  assert.ok(plants.length > 5000);
  for (const plant of plants) {
    const { s, lateral } = plant;
    const [near, far] = frontageAt(s);
    assert.ok(lateral < ONCOMING[0] - 1 || lateral > ONCOMING[1] + 1, `${where(plant)} is on the oncoming road`);
    assert.ok(lateral < -11 || lateral > 11 + exitWidthAt(s), `${where(plant)} is on the freeway`);
    assert.ok(lateral < near - 1 || lateral > far + 1, `${where(plant)} is on the frontage road`);
  }
});

test('nothing low reaches over the edge of a road, and no crown over the freeway', () => {
  for (const plant of plants) {
    const { s, lateral, species } = plant;
    const roads = [...carriagewaysAt(s), { left: ONCOMING[0], right: ONCOMING[1] }];
    const room = Math.min(...roads.map(({ left, right }) => Math.max(left - lateral, lateral - right)));
    const allowed = SPECIES[species].tree ? 3.2 : -0.1;
    assert.ok(crown(plant) - room <= allowed, `${where(plant)} reaches ${(crown(plant) - room).toFixed(1)} m into a road`);
    if (Math.abs(lateral) < 30) assert.ok(Math.abs(lateral) - crown(plant) > 10.6, `${where(plant)} hangs over the freeway`);
  }
});

test('nothing grows on a sidewalk, in a side street or through a sound wall', () => {
  for (const plant of plants) {
    const { s, lateral } = plant;
    const beyond = lateral - frontageAt(s)[1];
    if (beyond > 0) {
      assert.ok(beyond > SIDEWALK_EDGE, `${where(plant)} is on the sidewalk`);
      assert.ok(HOUSTON_EXITS.every(({ start }) => Math.abs(start + JUNCTION - s) > STREET_HALF + SIDEWALK_EDGE), `${where(plant)} is in a side street`);
    }
    const side = Math.sign(lateral);
    if (soundWallAt(side, s) && (side < 0 ? lateral < ONCOMING[0] : beyond > 0)) assert.ok(SPECIES[plant.species].tree, `${where(plant)} is hidden by or stuck in a sound wall`);
  }
});

test('nothing grows inside a tunnel or under a bridge', () => {
  for (const { s, lateral } of plants) {
    if (Math.abs(lateral) < 20) assert.ok(!FREEWAY_TUNNELS.some(({ start, end }) => s > start - 2 && s < end + 2));
    if (Math.abs(lateral) > 11) assert.ok(crossings.every((station) => Math.abs(s - station) > 4));
  }
});

test('traffic signs stay in view', () => {
  const sign = { s: 5200, lateral: 12.1, y: 2.75, sign: { size: [1, 1.2] } };
  const kept = plantRoadside(track, crossings, { signs: [sign] });
  const inTheWay = (plant) => plant.s > sign.s - 30 && plant.s < sign.s && Math.abs(plant.lateral - sign.lateral) < 2 && top(plant) > track.roadHeightAt(plant.s) + 2.2;
  assert.ok(!kept.some(inTheWay));
});

test('planting is layered: weeds, shrubs and trees stand close together along most of the freeway', () => {
  const stretches = new Map();
  for (const { s, lateral, species } of plants) {
    if (lateral < 0 || lateral > 60) continue;
    const key = Math.floor(s / 100);
    if (!stretches.has(key)) stretches.set(key, new Set());
    stretches.get(key).add(SPECIES[species].tree ? 'tree' : SPECIES[species].grass ? 'grass' : 'shrub');
  }
  const layered = [...stretches.values()].filter((layers) => layers.size === 3).length;
  assert.ok(layered > 0.7 * (track.length / 100), `${layered} stretches`);
});

test('a few plants turn yellow and rust, most stay green', () => {
  const trees = plants.filter(({ species }) => ['elm', 'myrtle', 'smallOak', 'shrub', 'bush'].includes(species));
  const warm = trees.filter(({ tint: [red, green] }) => red > 1.4 * green).length / trees.length;
  assert.ok(warm > 0.05 && warm < 0.3, `${(100 * warm).toFixed(0)} % are warm`);
});

test('islands lie between the lamps of a car park, clear of its driveway, each with a tree', () => {
  const lot = { kind: 'stripMall', side: 1, station: 5000, along: [0, 1], width: 80, set: 34, depth: 18, kerb: frontageAt(5000)[1] + 6.8, cars: 0.4, seed: 3 };
  const islands = planLotIslands(lot, track, () => false);
  assert.ok(islands.length >= 4);
  assert.equal(planLotIslands(lot, track, () => true).length, 0);
  assert.ok(planLotIslands({ ...lot, cars: 0 }, track, () => false).length >= 4, 'a lawn has a row of trees');
  const planted = plantRoadside(track, crossings, { isBuilt: () => true, lots: [{ ...lot, islands }] });
  for (const { centre: [x, z] } of islands) {
    assert.ok(planted.some((plant) => SPECIES[plant.species].tree && Math.hypot(plant.x - x, plant.z - z) < 0.6));
  }
});

test('planting is the same on every visit', () => {
  assert.deepEqual(plantRoadside(track, crossings).slice(0, 500), plants.slice(0, 500));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CellField,
  PLANT_KIND,
  PLANT_LAYERS,
  RECORD_FLOATS,
  ROCK_LAYER,
  ROCK_VERGE,
  VERGE,
  cellsWithin,
  pickPlant,
  scatterPlantCell,
  scatterRockCell,
} from '../src/world/groundCoverScatter.js';

// A gently rolling site with a straight road along z = 0.
const HALF_WIDTH = 4;
const site = {
  heightAt: (x, z) => 0.02 * x + 2 * Math.sin(z / 40),
  roadDistanceAt: (x, z) => Math.abs(z),
  halfWidth: HALF_WIDTH,
};

const records = (list) => {
  const out = [];
  for (let i = 0; i < list.length; i += RECORD_FLOATS) out.push(Array.from(list.subarray(i, i + RECORD_FLOATS)));
  return out;
};
const allPlants = (lists) => lists.flatMap(records);

test('cellsWithin lists the cells reaching the radius, nearest first', () => {
  const cells = cellsWithin(5, 5, 10, 12);
  assert.deepEqual(cells[0], { ix: 0, iz: 0, distSq: 0 });
  for (let i = 1; i < cells.length; i++) assert.ok(cells[i].distSq >= cells[i - 1].distSq);
  // (2, 0) starts 15 m away, beyond the radius; (1, 1) is 5 m away diagonally.
  assert.ok(!cells.some((c) => c.ix === 2 && c.iz === 0));
  assert.ok(cells.some((c) => c.ix === 1 && c.iz === 1));
});

test('a plant cell is the same every time it is generated', () => {
  const a = scatterPlantCell(3, 2, PLANT_LAYERS.near, site);
  const b = scatterPlantCell(3, 2, PLANT_LAYERS.near, site);
  assert.deepEqual(a.map((list) => Array.from(list)), b.map((list) => Array.from(list)));
  assert.ok(a[PLANT_KIND.GRASS].length > 0, 'an open verge cell grows grass');
});

test('plants stay off the road and the gravel shoulder', () => {
  for (let iz = -2; iz <= 1; iz++) {
    for (const plant of allPlants(scatterPlantCell(0, iz, PLANT_LAYERS.near, site))) {
      assert.ok(Math.abs(plant[2]) > HALF_WIDTH + VERGE.start, `plant at z=${plant[2]}`);
    }
  }
});

test('plants sit on the ground', () => {
  for (const [x, y, z] of allPlants(scatterPlantCell(2, 3, PLANT_LAYERS.near, site))) {
    const ground = site.heightAt(x, z);
    assert.ok(y <= ground && y > ground - 0.2, `plant at ${y} on ground at ${ground}`);
  }
});

test('nothing grows on excluded ground', () => {
  const excluded = { ...site, exclude: (x) => x < 20 };
  for (const [x] of allPlants(scatterPlantCell(2, 3, PLANT_LAYERS.near, excluded))) assert.ok(x >= 20);
  for (const [x] of records(scatterRockCell(0, 1, ROCK_LAYER, excluded)[0])) assert.ok(x >= 20);
});

test('grass and flowers do not grow on cliffs', () => {
  const cliff = { ...site, heightAt: (x) => 3 * x };
  const lists = scatterPlantCell(2, 3, PLANT_LAYERS.near, cliff);
  assert.equal(lists[PLANT_KIND.GRASS].length, 0);
  assert.equal(lists[PLANT_KIND.FLOWER].length, 0);
});

test('meadows bloom with more flowers than plain verge', () => {
  const countFlowers = (s) => {
    let total = 0;
    for (let ix = 0; ix < 6; ix++) total += scatterPlantCell(ix, 4, PLANT_LAYERS.near, s)[PLANT_KIND.FLOWER].length;
    return total;
  };
  assert.ok(countFlowers({ ...site, meadow: () => true }) > countFlowers(site));
});

test('pickPlant grows mostly grass in the open and nothing is forced on the forest floor', () => {
  const open = { open: 1, flowers: 0, fern: 0, dry: 0 };
  assert.equal(pickPlant(open, 0.5), PLANT_KIND.GRASS);
  assert.equal(pickPlant({ open: 0, flowers: 0, fern: 0, dry: 0 }, 0.5), -1);
  assert.equal(pickPlant({ open: 0, flowers: 0, fern: 1, dry: 0 }, 0.1), PLANT_KIND.FERN);
});

test('rocks big enough to matter keep clear of the verge the car can run onto', () => {
  const rocky = { ...site, heightAt: (x, z) => 0.6 * z };
  let checked = 0;
  for (let iz = -2; iz <= 1; iz++) {
    for (let ix = -2; ix <= 2; ix++) {
      for (const [, , z, , size] of records(scatterRockCell(ix, iz, ROCK_LAYER, rocky)[0])) {
        const distance = Math.abs(z);
        assert.ok(distance >= HALF_WIDTH + ROCK_VERGE.pebbleGap);
        // Records are float32.
        if (distance < HALF_WIDTH + ROCK_VERGE.boulderGap) assert.ok(size <= ROCK_VERGE.smallMax + 1e-6);
        checked++;
      }
    }
  }
  assert.ok(checked > 0, 'a steep site has rocks');
});

function countingField(options = {}) {
  const generated = [];
  const field = new CellField({
    cellSize: 10,
    radius: 25,
    kinds: 1,
    generate: (ix, iz) => {
      generated.push(`${ix},${iz}`);
      return [Float32Array.from([ix, 0, iz, 0, 1, 1, 0, 0])];
    },
    ...options,
  });
  return { field, generated };
}

test('a cell field only regenerates when the viewer moves into another cell', () => {
  const { field, generated } = countingField();
  assert.equal(field.update(5, 5), true);
  const first = generated.length;
  assert.equal(field.count(0), first);
  assert.equal(field.update(8, 2), false);
  assert.equal(generated.length, first);
  assert.equal(field.update(15, 5), true);
  // Moving one cell over keeps the cached cells and only adds the new column.
  assert.ok(generated.length - first < first / 2);
});

test('a cell field packs one record per instance of the active cells', () => {
  const { field } = countingField();
  field.update(5, 5);
  const target = new Float32Array(field.count(0) * RECORD_FLOATS);
  assert.equal(field.pack(0, target), field.count(0));
  assert.equal(target[4], 1);
});

test('a cell field spreads generation over updates, nearest cells first', () => {
  const { field, generated } = countingField({ budget: 4 });
  field.update(5, 5);
  assert.equal(generated.length, 4);
  assert.equal(generated[0], '0,0');
  assert.equal(field.pending, true);
  let updates = 1;
  while (field.pending && updates < 100) {
    field.update(5, 5);
    updates++;
  }
  const { field: unlimited } = countingField();
  unlimited.update(5, 5);
  assert.equal(field.count(0), unlimited.count(0));
});

test('a cell field leaves out distant cells behind the viewer', () => {
  const rows = (options) => {
    const { field } = countingField(options);
    field.update(5, 5, 0, 1);
    const target = new Float32Array(field.count(0) * RECORD_FLOATS);
    field.pack(0, target);
    const zs = [];
    for (let i = 0; i < target.length; i += RECORD_FLOATS) zs.push(target[i + 2]);
    return zs;
  };
  const all = rows({});
  const ahead = rows({ cosHalfAngle: Math.cos((100 * Math.PI) / 180), nearRadius: 5 });
  assert.equal(Math.min(...all), -3);
  // Cells within nearRadius (plus a cell) of the viewer's cell are kept behind them, no further.
  assert.equal(Math.min(...ahead), -2);
  assert.equal(Math.max(...ahead), Math.max(...all));
});

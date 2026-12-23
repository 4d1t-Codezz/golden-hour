import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Mesh, Points, Vector3 } from 'three';
import { layLot, lotRecords } from '../src/world/cityLots.js';
import { buildingRecords, raiseBuilding } from '../src/world/cityMassing.js';
import { kerbAt, planCity } from '../src/world/cityPlan.js';
import { SIGN_WORDS } from '../src/world/citySigns.js';
import { FacadeGeometry, signedArea } from '../src/world/facadeGeometry.js';
import { FINISH, FacadeRecords, RECORD_TEXELS } from '../src/world/facadeRecords.js';
import { LOOKS } from '../src/world/facadeLooks.js';
import { showNearTiles } from '../src/world/houstonBuildings.js';
import { footprints } from '../src/world/houstonFootprints.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { contains, overlap, rectangle } from '../src/world/planShapes.js';
import { sceneryRandom } from '../src/world/random.js';
import { ONCOMING, frontageAt } from '../src/world/sideRoads.js';

const track = createHoustonTrack();
const crossings = [13200, 440, 1170, 1900];
const ramps = [[track.lanePose(8000, 60).x, track.lanePose(8000, 60).z]];
const plan = planCity(track, { footprints, crossings, ramps });

/** Every quad must run anticlockwise seen from the side its normal points to, or it is culled. */
function assertFacesOutward(geometry, name) {
  const { position, facing } = geometry.arrays;
  for (let quad = 0; quad < geometry.quads; quad++) {
    const [a, b, d] = [0, 1, 3].map((corner) => [0, 1, 2].map((axis) => position[(quad * 4 + corner) * 3 + axis]));
    assert.ok([...a, ...b, ...d].every(Number.isFinite), name);
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const winding = (uy * vz - uz * vy) * facing[quad * 16] + (uz * vx - ux * vz) * facing[quad * 16 + 1] + (ux * vy - uy * vx) * facing[quad * 16 + 2];
    assert.ok(winding >= -1e-3, `${name}, quad ${quad} is inside out`);
  }
}

function raised(site) {
  const geometry = new FacadeGeometry(64);
  const records = new FacadeRecords();
  const add = (options) => records.add(options);
  const top = raiseBuilding(site, { geometry, detail: geometry, add, shared: buildingRecords(add) });
  return { geometry, records, top };
}

test('every building stands clear of the freeway and the streets beside it', () => {
  for (const { ring, look } of plan.sites) {
    for (const [x, z] of ring) {
      const at = track.project(x, z);
      assert.ok(at.distance > kerbAt(at.s, Math.sign(at.lateral)), `${look} at ${Math.round(at.s)} m, ${at.lateral.toFixed(1)} m out`);
    }
  }
});

test('no wall reaches over a carriageway, also between the corners of a long building on a bend', () => {
  for (const { ring, look } of plan.sites) {
    if (track.project(...ring[0]).distance > 200) continue;
    for (const [i, [ax, az]] of ring.entries()) {
      const [bx, bz] = ring[(i + 1) % ring.length];
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 6);
      for (let step = 0; step < steps; step++) {
        const at = track.project(ax + ((bx - ax) * step) / steps, az + ((bz - az) * step) / steps);
        assert.ok(at.lateral < ONCOMING[0] || at.lateral > frontageAt(at.s)[1], `${look} stands on the road at ${Math.round(at.s)} m, ${at.lateral.toFixed(1)} m out`);
      }
    }
  }
});

test('new plots fill gaps on both sides without touching another building, a bridge or a ramp', () => {
  assert.ok(plan.lots.filter(({ side }) => side < 0).length > 150);
  assert.ok(plan.lots.filter(({ side }) => side > 0).length > 100);
  for (const lot of plan.lots) {
    const at = track.lanePose(lot.station, lot.side * (lot.kerb + (lot.set + lot.depth) / 2));
    const plot = rectangle([at.x, at.z], lot.along, lot.width, lot.set + lot.depth);
    for (const crossing of crossings) assert.ok(Math.abs(crossing - lot.station) > lot.width / 2 + 15);
    for (const { ring, seed } of plan.sites) {
      if (seed !== lot.seed && Math.hypot(ring[0][0] - at.x, ring[0][1] - at.z) < 250) assert.ok(!overlap(plot, ring), `plot at ${lot.station}`);
    }
    for (const [x, z] of ramps) assert.ok(Math.hypot(x - at.x, z - at.z) > 11);
  }
});

test('no two new plots in a row are of one kind', () => {
  for (const side of [-1, 1]) {
    const row = plan.lots.filter((lot) => lot.side === side).sort((a, b) => a.station - b.station);
    for (const [i, lot] of row.slice(1).entries()) assert.notEqual(lot.kind, row[i].kind, `two of ${lot.kind} at ${Math.round(lot.station)} m`);
  }
});

test('high-rises line the freeway through downtown without touching each other or a street', () => {
  const towers = plan.sites.filter(({ ring, height }) => {
    const at = track.project(...ring[0]);
    return height > 90 && at.distance < 450 && at.s > 12000 && at.s < 15400;
  });
  assert.ok(towers.length > 60, `${towers.length} towers`);
  for (const [i, { ring }] of towers.entries()) for (const other of towers.slice(i + 1)) assert.ok(!overlap(ring, other.ring));
  for (const { ring } of towers) for (const [x, z] of ring) {
    const at = track.project(x, z);
    if (at.distance < 125) assert.ok(crossings.every((station) => Math.abs(station - at.s) > 10), `tower in the street at ${at.s}`);
  }
});

test('isBuilt covers buildings and lots and leaves the freeway and its verge open', () => {
  for (const lot of plan.lots) {
    const p = track.lanePose(lot.station, lot.side * (lot.kerb + 4));
    assert.ok(plan.isBuilt(p.x, p.z), `lot at ${lot.station}`);
  }
  for (let s = 0; s < track.length; s += 97) {
    for (const lateral of [-20, 0, kerbAt(s, 1) + 2]) {
      const p = track.lanePose(s, lateral);
      assert.ok(!plan.isBuilt(p.x, p.z), `${lateral} m out at ${s}`);
    }
  }
});

test('the plan is the same on every load', () => {
  const again = planCity(track, { footprints, crossings, ramps });
  assert.deepEqual(again.lots, plan.lots);
  assert.deepEqual(again.sites.map(({ look, height }) => [look, height]), plan.sites.map(({ look, height }) => [look, height]));
});

test('walls face outward and reach the surveyed height', () => {
  const ring = [[0, 0], [0, 30], [44, 30], [44, 0]];
  assert.ok(signedArea(ring) < 0);
  for (const look of Object.keys(LOOKS)) {
    for (const [height, near] of [[7, true], [30, true], [30, false], [190, false]]) {
      const site = { ring, height, look, seed: 12, near, front: [0, 1] };
      const { geometry, top } = raised(site);
      assert.ok(top >= Math.min(height, 6), `${look} ${height} m reaches ${top}`);
      assertFacesOutward(geometry, `${look} ${height} m`);
    }
  }
});

test('rooftop plant and penthouses stay on the roof of an L-shaped building', () => {
  const ring = [[0, 0], [0, 60], [22, 60], [22, 20], [70, 20], [70, 0]];
  assert.ok(signedArea(ring) < 0);
  for (const height of [30, 130]) {
    for (let seed = 1; seed < 40; seed++) {
      const { geometry } = raised({ ring, height, look: 'stripWindow', form: height > 48 ? 'slab' : undefined, seed, near: true, front: [0, 1] });
      const { position } = geometry.arrays;
      for (let vertex = 0; vertex < geometry.quads * 4; vertex++) {
        const [x, y, z] = position.slice(vertex * 3, vertex * 3 + 3);
        if (y > height + 1.5) assert.ok(contains(ring, x, z), `seed ${seed}: something hangs in the air at ${x.toFixed(1)}, ${z.toFixed(1)}`);
      }
    }
  }
});

test('a building keeps its walls and its outline when its small parts are left out at a distance', () => {
  const highest = ({ arrays, quads }) => Math.max(...Array.from({ length: quads * 4 }, (_, vertex) => arrays.position[vertex * 3 + 1]));
  let [shape, small] = [0, 0];
  for (const site of plan.sites.filter((_, i) => i % 7 === 0)) {
    const [geometry, detail] = [new FacadeGeometry(64), new FacadeGeometry(64)];
    const add = () => 0;
    const top = raiseBuilding(site, { geometry, detail, add, shared: buildingRecords(add) });
    const missing = top - highest(geometry);
    assert.ok(missing < (site.height > 48 ? 1.5 : 6), `${site.look} loses ${missing.toFixed(1)} m of ${top.toFixed(1)} m`);
    assert.ok(geometry.quads >= site.ring.length + 1, `${site.look} is not closed`);
    shape += geometry.quads;
    small += detail.quads;
  }
  assert.ok(small > 0.4 * (small + shape), `only ${small} of ${small + shape} quads are left out`);
});

test('the sun does not shine through the floors of balconies', () => {
  const site = plan.sites.find(({ look, near }) => look === 'apartments' && near);
  const { geometry } = raised(site);
  const { position, facing } = geometry.arrays;
  const level = { up: [], down: [] };
  for (let quad = 0; quad < geometry.quads; quad++) {
    const side = facing[quad * 16 + 1];
    if (Math.abs(side) < 100) continue;
    const middle = [0, 1, 2].map((axis) => [0, 1, 2, 3].reduce((sum, corner) => sum + position[(quad * 4 + corner) * 3 + axis] / 4, 0));
    level[side > 0 ? 'up' : 'down'].push(middle);
  }
  assert.ok(level.down.length > 10, 'the block has balconies');
  for (const [x, y, z] of level.down) {
    const covered = level.up.some((up) => Math.hypot(up[0] - x, up[2] - z) < 0.1 && up[1] > y && up[1] < y + 0.6);
    assert.ok(covered, `a surface ${y.toFixed(1)} m up is only there from below`);
  }
});

test('the parked cars and small parts of the city are only drawn near the camera', () => {
  const tile = (x, reach) => {
    const geometry = new FacadeGeometry(1);
    geometry.cap(rectangle([x, 0], [1, 0], 100, 100), 0, 0);
    return Object.assign(new Mesh(geometry.build()), { userData: { reach } });
  };
  const city = new Group().add(tile(500, 900), tile(1000, 900), tile(5000, Infinity), new Points());
  showNearTiles(city, new Vector3(-20, 2, 0));
  assert.deepEqual(city.children.map(({ visible }) => visible), [true, false, true, true]);
  showNearTiles(city, new Vector3(5000, 2, 0));
  assert.deepEqual(city.children.map(({ visible }) => visible), [false, false, true, true]);
});

test('warehouses and shops open toward the freeway, not away from it', () => {
  const ring = [[0, 0], [0, 40], [60, 40], [60, 0]];
  for (const look of ['warehouse', 'retail']) {
    for (const front of [[0, 1], [0, -1]]) {
      const { geometry, records } = raised({ ring, height: 9, look, seed: 5, near: true, front });
      const { facing, record } = geometry.arrays;
      let ahead = 0;
      let behind = 0;
      for (let quad = 0; quad < geometry.quads; quad++) {
        const at = record[quad * 8] * RECORD_TEXELS * 4;
        const [left, right] = records.values.slice(at + 16, at + 18);
        const presence = records.values[at + 25];
        const isWindowed = records.values[at + 31] === FINISH.FACADE && right > left && presence > 0.7;
        if (!isWindowed) continue;
        if (facing[quad * 16 + 2] * front[1] > 90) ahead++;
        else if (facing[quad * 16 + 2] * front[1] < -90) behind++;
      }
      assert.ok(ahead > 0 && behind === 0, `${look}: ${ahead} openings ahead, ${behind} behind`);
    }
  }
});

test('landmark outlines all build', () => {
  const ring = [[0, 0], [0, 40], [40, 40], [40, 0]];
  for (const form of ['slab', 'notched', 'chamfered', 'setback', 'wedge', 'stepped', 'pyramid', 'lantern']) {
    const { geometry, top } = raised({ ring, height: 240, look: 'curtainWall', seed: 3, form, near: false });
    assertFacesOutward(geometry, form);
    assert.ok(top >= 239 && top < 300, `${form} tops out at ${top}`);
  }
});

test('materials stay within the range of real surfaces', () => {
  for (const [name, look] of Object.entries(LOOKS)) {
    for (let seed = 0; seed < 40; seed++) {
      const { bay, storey, record } = look(sceneryRandom(seed));
      assert.ok(bay > 1 && storey > 2.5, name);
      for (const share of record.wall) assert.ok(share >= 0.04 && share <= 0.62, `${name} wall ${record.wall}`);
      const [left, right, sill, head] = record.opening ?? [0, 1, 0, 1];
      assert.ok(left < right && sill < head && left >= 0 && right <= 1 && sill >= 0 && head <= 1, name);
    }
  }
});

test('lots face up and records fit the vertex format', () => {
  const geometry = new FacadeGeometry(64);
  const records = new FacadeRecords();
  const add = (options) => records.add(options);
  const shared = lotRecords(add);
  for (const side of [-1, 1]) for (const lot of plan.lots.filter((lot) => lot.side === side).slice(0, 20)) layLot(lot, track, { geometry, signs: geometry, add }, shared);
  assertFacesOutward(geometry, 'lot');
  assert.ok(geometry.quads > 200);
  assert.ok(records.values.every(Number.isFinite));
  assert.equal(records.values.length % (RECORD_TEXELS * 4), 0);
});

test('the whole city fits the record numbers and a modest triangle budget', () => {
  const geometry = new FacadeGeometry(1 << 18);
  const records = new FacadeRecords();
  const add = (options) => records.add(options);
  const shared = buildingRecords(add);
  for (const site of plan.sites) raiseBuilding(site, { geometry, detail: geometry, add, shared });
  const lots = lotRecords(add);
  for (const lot of plan.lots) layLot(lot, track, { geometry, signs: geometry, add }, lots);
  assert.ok(records.count < 65536, `${records.count} records`);
  assert.ok(geometry.quads < 450000, `${geometry.quads} quads`);
});

test('signs use everyday words only', () => {
  const realNames = /walmart|target|mcdonald|whataburger|h-?e-?b|shell|exxon|chevron|buc-?ee|marriott|hilton|starbucks|kroger|costco|ikea|autozone|walgreens|cvs|public storage/i;
  for (const word of SIGN_WORDS) assert.doesNotMatch(word, realNames);
});

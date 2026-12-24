import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Mesh, Points, Vector3 } from 'three';
import { layLot, layYard, lotRecords } from '../src/world/cityLots.js';
import { buildingRecords, raiseBuilding } from '../src/world/cityMassing.js';
import { kerbAt, planCity } from '../src/world/cityPlan.js';
import { BILLBOARD_SIGNS, FASCIA_SIGNS, PYLON_SIGNS, SIGN_WORDS, signOn } from '../src/world/citySigns.js';
import { contrast } from '../src/world/contrast.js';
import { DROP_STEPS, FacadeGeometry, signedArea } from '../src/world/facadeGeometry.js';
import { FINISH, FacadeRecords, RECORD_TEXELS } from '../src/world/facadeRecords.js';
import { LOOKS } from '../src/world/facadeLooks.js';
import { TRAFFIC_TYPES } from '../src/game/trafficTypes.js';
import { reachOf, showNearTiles } from '../src/world/houstonBuildings.js';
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

/** The quads of a raised building, each with its corners, its normal and the fields of its record that matter here. */
function faces({ geometry: { quads, arrays }, records: { values } }) {
  return Array.from({ length: quads }, (_, quad) => {
    const at = arrays.record[quad * 8] * RECORD_TEXELS * 4;
    const [left, right, sill, head] = values.slice(at + 16, at + 20);
    return {
      corners: [0, 1, 2, 3].map((corner) => [...arrays.position.slice((quad * 4 + corner) * 3, (quad * 4 + corner) * 3 + 3)]),
      uv: [0, 1, 2, 3].map((corner) => [...arrays.cell.slice((quad * 4 + corner) * 2, (quad * 4 + corner) * 2 + 2)]),
      normal: [...arrays.facing.slice(quad * 16, quad * 16 + 3)].map((share) => share / 127),
      wall: values.slice(at, at + 3),
      finish: values[at + 31],
      joints: values[at + 32],
      opening: [left, right],
      lamp: { height: values[at + 36], every: values[at + 37] },
      hasWindows: values[at + 31] === FINISH.FACADE && values[at + 25] > 0 && right > left && head > sill,
    };
  });
}
const span = (numbers) => [Math.min(...numbers), Math.max(...numbers)];
const overlaps = ([a, b], [c, d]) => Math.min(b, d) - Math.max(a, c) > 0.05;
/** Every look on a plain block by the freeway, in many variations. */
function* blocks({ looks = Object.keys(LOOKS), width = 60, height = 14, seeds = 30 } = {}) {
  const ring = [[0, 0], [0, 24], [width, 24], [width, 0]];
  for (const look of looks) for (let seed = 1; seed <= seeds; seed++) yield { look, seed, ring, height: look === 'hotel' ? 26 : height, near: true, front: [0, 1] };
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
      const grounded = Array.from({ length: geometry.quads * 4 }, (_, vertex) => position.slice(vertex * 3, vertex * 3 + 3)).filter(([, y]) => y < 0).map(([x, , z]) => [x, z]);
      for (let vertex = 0; vertex < geometry.quads * 4; vertex++) {
        const [x, y, z] = position.slice(vertex * 3, vertex * 3 + 3);
        // Sections of the front may stand off the outline, but then they come up from the ground.
        if (y > height + 1.5) assert.ok(contains(ring, x, z) || grounded.some(([footX, footZ]) => Math.hypot(x - footX, z - footZ) < 0.2), `seed ${seed}: something hangs in the air at ${x.toFixed(1)}, ${z.toFixed(1)}`);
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

test('a tile of low houses is given up nearer than one with taller buildings, and towers never', () => {
  assert.ok(reachOf('low', 8) < reachOf('low', 16));
  assert.ok(reachOf('low', 8) > 1500);
  // Nothing on it may be more than a few pixels tall by then, on a screen 900 pixels high.
  for (const height of [6, 12, 20, 26]) assert.ok((height / reachOf('low', height)) * 780 < 5.1, `${height} m`);
  assert.equal(reachOf('tall', 60), Infinity);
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
  for (const side of [-1, 1]) for (const lot of plan.lots.filter((lot) => lot.side === side).slice(0, 20)) layLot(lot, track, { geometry, signs: geometry, add, cars: [] }, shared);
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
  for (const lot of plan.lots) layLot(lot, track, { geometry, signs: geometry, add, cars: [] }, lots);
  assert.ok(records.count < 65536, `${records.count} records`);
  assert.ok(geometry.quads < 450000, `${geometry.quads} quads`);
});

test('letters stand out from whatever they are fixed to', () => {
  let signs = 0;
  for (const site of [...blocks(), ...plan.sites.filter(({ near, look }) => near && ['hotel', 'retail', 'warehouse'].includes(look))]) {
    for (const { finish, wall, uv } of faces(raised(site))) {
      if (finish !== FINISH.SIGN) continue;
      signs++;
      const sign = FASCIA_SIGNS.find(({ left, top }) => Math.abs(left - uv[2][0]) < 1e-4 && Math.abs(top - uv[2][1]) < 1e-4);
      assert.ok(sign, `${site.look} ${site.seed} has a sign that is not in the atlas`);
      assert.ok(contrast(sign.ink, wall) >= 2.99, `${sign.ink} on ${wall} of ${site.look} ${site.seed}: ${contrast(sign.ink, wall).toFixed(2)}`);
    }
  }
  assert.ok(signs > 500, `${signs} signs`);
  for (const { ink, ground } of [...PYLON_SIGNS, ...BILLBOARD_SIGNS]) assert.ok(contrast(ink, ground) >= 3, `${ink} on ${ground}`);
});

test('letters, cabinets and billboards keep to rows of their own in the atlas, by which the shader tells how each is lit', () => {
  const rows = [FASCIA_SIGNS, PYLON_SIGNS, BILLBOARD_SIGNS].map((signs) => span(signs.flatMap(({ top, bottom }) => [1 - top, 1 - bottom])));
  assert.ok(rows[0][1] <= rows[1][0], `${rows[0]} over ${rows[1]}`);
  assert.ok(rows[1][1] <= rows[2][0], `${rows[1]} over ${rows[2]}`);
});

test('a wall of any colour can carry a sign, and pale and dark walls have a choice of them', () => {
  const random = sceneryRandom(4);
  for (let share = 0.03; share < 0.63; share += 0.02) {
    const { sign, board } = signOn([share, share, share], FASCIA_SIGNS, random);
    assert.ok(contrast(sign.ink, board) >= 3, `wall ${share.toFixed(2)}`);
  }
  for (const wall of [[0.55, 0.5, 0.42], [0.08, 0.08, 0.09]]) {
    const words = new Set(Array.from({ length: 200 }, () => signOn(wall, FASCIA_SIGNS, random)).filter(({ board }) => board === wall).map(({ sign }) => FASCIA_SIGNS.indexOf(sign)));
    assert.ok(words.size >= 8, `${words.size} signs for ${wall}`);
  }
});

test('no trade has two shops in one row', () => {
  for (const site of blocks({ looks: ['retail'], width: 100, height: 6 })) {
    const trades = faces(raised(site)).filter(({ finish }) => finish === FINISH.SIGN).map(({ uv }) => uv[2].join());
    assert.ok(trades.length > 5);
    assert.equal(new Set(trades).size, trades.length, `seed ${site.seed}`);
  }
});

test('no window or sill is left behind a sign', () => {
  for (const site of blocks()) {
    const all = faces(raised(site));
    for (const sign of all.filter(({ finish }) => finish === FINISH.SIGN)) {
      for (const face of all) {
        if (!face.hasWindows || face.normal[2] < 0.9 || sign.normal[2] < 0.9) continue;
        const behind = sign.corners[0][2] - face.corners[0][2];
        const covers = [0, 1].every((axis) => overlaps(span(sign.corners.map((c) => c[axis])), span(face.corners.map((c) => c[axis]))));
        assert.ok(!covers || behind < 0 || behind > 4, `${site.look} ${site.seed}: windows ${behind.toFixed(2)} m behind a sign`);
      }
    }
  }
});

test('a hotel has a sign on a blank core of another tone that rises over the roof, a darker or lighter base and a cap', () => {
  for (const site of blocks({ looks: ['hotel'] })) {
    const all = faces(raised(site));
    const front = all.filter(({ normal }) => normal[2] > 0.9);
    const [sign] = front.filter(({ finish }) => finish === FINISH.SIGN);
    assert.ok(sign, `seed ${site.seed} has no sign`);
    const upper = front.find(({ hasWindows, corners }) => hasWindows && corners[2][1] > site.height - 1);
    const middle = [0, 1].map((axis) => (sign.corners[0][axis] + sign.corners[3][axis]) / 2);
    const holds = ({ corners }) => [0, 1].every((axis) => { const [low, high] = span(corners.map((c) => c[axis])); return low < middle[axis] && high > middle[axis]; });
    const core = front.find((face) => !face.hasWindows && face.finish !== FINISH.SIGN && holds(face) && face.corners[2][1] > site.height + 1);
    assert.ok(core && contrast(core.wall, upper.wall) > 1.25, `seed ${site.seed}: core ${core?.wall} beside ${upper.wall}`);
    assert.ok(core.corners[0][2] > upper.corners[0][2] + 0.5, 'the core stands forward');
    // From the freeway it fills the view, so it must not be one flat tone from top to bottom.
    assert.ok(core.joints > 0, `seed ${site.seed}: no joints on the core`);
    const stairs = front.find(({ hasWindows, corners }) => hasWindows && corners[0][2] > core.corners[0][2]);
    assert.ok(stairs, `seed ${site.seed}: no stair window`);
    const [low, high] = span(stairs.corners.map((c) => c[1]));
    assert.ok(high - low > site.height * 0.5 && high < Math.min(...sign.corners.map((c) => c[1])), 'the stair window ends below the sign');
    const base = front.find(({ hasWindows, corners }) => hasWindows && corners[0][1] < 0);
    assert.ok(contrast(base.wall, upper.wall) > 1.25, `seed ${site.seed}: base ${base.wall} below ${upper.wall}`);
    const cap = front.find(({ finish, corners }) => finish === FINISH.PLAIN && corners[0][2] > upper.corners[0][2] + 0.2 && corners[0][1] > site.height - 1 && corners[1][0] - corners[0][0] > 50);
    assert.ok(cap, `seed ${site.seed} has no cap along its roof`);
  }
});

const BLOCK_LOOKS = ['apartments', 'punched', 'stripWindow', 'curtainWall', 'piers', 'lowOffice', 'hotel', 'garage'];

test('no wall toward the freeway runs on for more than about 40 m without a change of plane or tone', () => {
  for (const width of [48, 66, 100, 190]) {
    for (const site of blocks({ looks: BLOCK_LOOKS.filter((look) => look !== 'hotel' || width < 80), width, seeds: 12 })) {
      const front = faces(raised(site)).filter(({ normal, corners }) => normal[2] > 0.9 && corners[2][1] - corners[0][1] > 5);
      const runs = front.map(({ corners, wall }) => ({ from: corners[0][0], to: corners[1][0], key: [corners[0][2].toFixed(1), corners[2][1].toFixed(1), ...wall].join() })).sort((a, b) => a.from - b.from);
      for (const { from, to } of runs) assert.ok(to - from <= 42, `${site.look} ${site.seed}: ${(to - from).toFixed(0)} m of ${width} in one piece`);
      for (const [i, run] of runs.entries()) {
        const next = runs.slice(i + 1).find(({ from }) => Math.abs(from - run.to) < 0.1);
        assert.ok(!next || next.key !== run.key, `${site.look} ${site.seed}: two sections alike side by side`);
      }
      assert.ok(Math.max(...runs.map(({ to }) => to)) - Math.min(...runs.map(({ from }) => from)) > width - 0.1, 'the wall has no hole');
    }
  }
});

const STORE_LOOKS = ['retail', 'warehouse'];
const width = ({ corners: [a, b] }) => Math.hypot(b[0] - a[0], b[2] - a[2]);
const rise = ({ corners: [a, , c] }) => c[1] - a[1];

test('the front of a store or warehouse changes in plane or tone at least every 40 m or so', () => {
  for (const length of [30, 58, 90, 140]) for (const height of [6, 9]) {
    for (const site of blocks({ looks: STORE_LOOKS, width: length, height, seeds: 12 })) {
      // What stands in front at each metre, just under the roof.
      const front = faces(raised(site)).filter((face) => face.normal[2] > 0.9 && face.corners[0][1] < height - 1 && face.corners[2][1] > height - 0.2 && face.finish !== FINISH.SIGN && width(face) > 0.5);
      const shown = Array.from({ length }, (_, metre) => front.filter(({ corners }) => corners[0][0] <= metre + 0.47 && corners[1][0] > metre + 0.47).sort((a, b) => b.corners[0][2] - a.corners[0][2])[0]);
      assert.ok(shown.every(Boolean), `${site.look} ${site.seed}, ${length} m by ${height}: a hole in the wall at ${shown.findIndex((face) => !face)} m`);
      let run = 0;
      for (const [i, { corners, wall }] of shown.entries()) {
        const before = shown[i - 1];
        run = before && Math.abs(before.corners[0][2] - corners[0][2]) < 0.1 && before.wall.join() === wall.join() ? run + 1 : 1;
        assert.ok(run <= 42, `${site.look} ${site.seed}: ${run} m of ${length} in one piece`);
      }
    }
  }
});

test('stores and warehouses have panel joints, downpipes, a glazed way in, doors to load by and cooling units on the roof', () => {
  for (const site of blocks({ looks: STORE_LOOKS, width: 58, height: 9, seeds: 20 })) {
    const name = `${site.look} ${site.seed}`;
    const all = faces(raised(site));
    const seen = all.filter(({ normal }) => normal[2] > 0.9);
    const blank = seen.filter((face) => face.finish === FINISH.FACADE && !face.hasWindows && width(face) > 6 && rise(face) > 2);
    assert.ok(blank.length > 0 && blank.every(({ joints }) => joints > 0), `${name} has plain walls`);
    for (const face of blank) assert.ok(width(face) / (face.uv[1][0] - face.uv[0][0]) < 9.5, `${name} has a panel ${width(face)} m wide`);
    assert.ok(!seen.some((face) => face.finish === FINISH.PLAIN && width(face) > 20 && rise(face) > 2), `${name} has a wall without joints`);
    assert.ok(seen.filter((face) => width(face) < 0.3 && rise(face) > 5).length >= 2, `${name} has no downpipes`);
    assert.ok(seen.some((face) => face.hasWindows && face.corners[0][1] < 0.5 && face.corners[0][2] > 24), `${name} has no glazed way in`);
    if (site.look === 'warehouse') assert.ok(seen.some((face) => face.hasWindows && face.wall && width(face) > 8), `${name} has no loading doors`);
    const units = all.filter((face) => face.finish === FINISH.LOUVRE && face.normal[2] > 0.9 && face.corners[2][1] > site.height + 1);
    assert.ok(units.length >= 2, `${name} has ${units.length} units on its roof`);
    for (const unit of units) assert.ok(width(unit) < 12.5, `${name} has a screen ${width(unit).toFixed(0)} m long`);
  }
});

test('the forward parts of a glass front are framed in metal, never in brick or render', () => {
  for (const site of blocks({ looks: ['curtainWall'], width: 100, seeds: 20 })) {
    for (const { wall, finish } of faces(raised(site)).filter(({ normal, corners }) => normal[2] > 0.9 && corners[2][1] > 5)) {
      if (finish === FINISH.FACADE) assert.ok(Math.max(...wall) - Math.min(...wall) < 0.06, `seed ${site.seed}: ${wall}`);
    }
  }
});

test('the lower corners of a wall know how far below its top they are, for the rain to run down', () => {
  const geometry = new FacadeGeometry(4);
  geometry.wall([0, 0], [10, 0], -0.4, 12, 7, { bays: 2, storeys: 3, topB: 9 });
  geometry.cap(rectangle([0, 0], [1, 0], 4, 4), 5, 7);
  const drops = Array.from({ length: 8 }, (_, vertex) => geometry.arrays.record[vertex * 2 + 1] / DROP_STEPS);
  assert.deepEqual(drops, [12.4, 9.4, 0, 0, 0, 0, 0, 0]);
});

test('lamps hang on the walls of stores, warehouses and homes, over head height and clear of the windows', () => {
  for (const look of ['retail', 'warehouse', 'apartments', 'lowOffice', 'hotel']) {
    let withLamps = 0;
    for (const site of blocks({ looks: [look], width: 58, height: 9 })) {
      const lampFaces = faces(raised(site)).filter(({ finish, lamp }) => finish === FINISH.FACADE && lamp.height !== 0);
      withLamps += Math.sign(lampFaces.length);
      for (const face of lampFaces) {
        const name = `${look} ${site.seed}: lamp at ${face.lamp.height}`;
        assert.ok(Math.abs(face.lamp.height) > 2 && Math.abs(face.lamp.height) < site.height, name);
        if (!face.hasWindows || face.lamp.every > 0) continue;
        const pier = Math.min(face.opening[0], 1 - face.opening[1]) * width(face) / Math.abs(face.uv[1][0] - face.uv[0][0]);
        assert.ok(pier > 0.2, `${name} on a pier ${pier.toFixed(2)} m wide`);
      }
    }
    assert.ok(withLamps >= 8, `${withLamps} of 30 ${look}`);
  }
});

test('taller blocks by the freeway have something on the roof that shows over its edge from the road', () => {
  for (const site of blocks({ looks: ['punched', 'stripWindow', 'hotel', 'apartments'], width: 66, height: 30, seeds: 12 })) {
    const eye = [33, 1.5, 24 + 60];
    const roofline = Math.max(...faces(raised({ ...site, near: false })).flatMap(({ corners }) => corners.map(([, y]) => y).filter((y) => y < site.height + 1.4)));
    const shows = faces(raised(site)).some(({ corners }) => corners.some(([, y, z]) => z < 23 && (y - eye[1]) / (eye[2] - z) > (roofline - eye[1]) / (eye[2] - 24) + 0.01));
    assert.ok(shows, `${site.look} ${site.seed}`);
  }
});

test('a long block has a way in, under a canopy', () => {
  for (const site of blocks({ looks: BLOCK_LOOKS.filter((look) => look !== 'garage'), width: 66, seeds: 12 })) {
    const canopy = faces(raised(site)).find(({ normal, corners }) => normal[1] < -0.9 && corners.every(([, y]) => y > 2.4 && y < 5) && Math.max(...corners.map(([, , z]) => z)) > 25.5);
    assert.ok(canopy, `${site.look} ${site.seed}`);
  }
});

test('no hedge grows across the way in', () => {
  // The second outline is short toward the freeway and long at the side.
  for (const [across, deep] of [[66, 24], [30, 70]]) for (const look of ['punched', 'lowOffice', 'apartments']) for (let seed = 1; seed <= 12; seed++) {
    const all = faces(raised({ look, seed, ring: [[0, 0], [0, deep], [across, deep], [across, 0]], height: 14, near: true, front: [0, 1] }));
    const canopy = all.find(({ normal, corners }) => normal[1] < -0.9 && corners.every(([, y]) => y > 3 && y < 3.2) && Math.max(...corners.map(([, , z]) => z)) > deep + 1.5);
    const hedges = all.filter(({ normal, wall: [r, g, b], corners }) => normal[1] > 0.9 && g > r && r > b && corners[0][1] < 1.2);
    assert.ok(canopy, `${look} ${seed} has no canopy`);
    if (across > 40) assert.ok(hedges.length > 0, `${look} ${seed} has no hedge`);
    for (const hedge of hedges) assert.ok(![0, 2].every((axis) => overlaps(span(hedge.corners.map((c) => c[axis])), span(canopy.corners.map((c) => c[axis])))), `${look} ${seed}: a hedge under the canopy`);
  }
});

test('nothing that stands off a wall by the freeway reaches over the street', () => {
  let looked = 0;
  for (const site of plan.sites) {
    if (!site.near || site.height > 48) continue;
    const room = Math.min(...site.ring.map(([x, z]) => { const at = track.project(x, z); return at.distance - kerbAt(at.s, Math.sign(at.lateral)); }));
    if (room > 6) continue;
    looked++;
    const { geometry } = raised(site);
    for (let vertex = 0; vertex < geometry.quads * 4; vertex++) {
      const [x, y, z] = geometry.arrays.position.slice(vertex * 3, vertex * 3 + 3);
      if (y > 5) continue;
      const at = track.project(x, z);
      assert.ok(at.distance > kerbAt(at.s, Math.sign(at.lateral)) - 0.5, `${site.look} ${site.seed} at ${Math.round(at.s)} m`);
    }
  }
  assert.ok(looked > 5, `${looked} buildings stand that close`);
});

/** The four corners of a parked car, [x, z]. Models that the traffic does not have yet count as vans, the longest. */
function outlineOf({ model, x, z, heading }) {
  const { halfX, halfZ } = TRAFFIC_TYPES[model] ?? TRAFFIC_TYPES.van;
  return rectangle([x, z], [Math.sin(heading), Math.cos(heading)], halfZ * 2, halfX * 2);
}

test('surveyed buildings by the freeway stand on pavement and grass, with stalls where there is room, and no car is parked in a wall or on the street', () => {
  const yards = plan.sites.filter(({ yard }) => yard);
  const seen = { stalls: 0, lawns: 0, cars: 0 };
  for (const site of yards) {
    const geometry = new FacadeGeometry(64);
    const records = new FacadeRecords();
    const add = (options) => records.add(options);
    const cars = [];
    layYard(site, { geometry, add, isFree: plan.isFree, cars }, lotRecords(add));
    assertFacesOutward(geometry, `yard of ${site.look} ${site.seed}`);
    const all = faces({ geometry, records });
    seen.stalls += all.filter(({ finish }) => finish === FINISH.LOT).length;
    seen.lawns += all.filter(({ finish, wall: [r, g, b] }) => finish === FINISH.PLAIN && g > r && r > b).length;
    for (const car of cars) {
      seen.cars++;
      for (const [x, z] of outlineOf(car)) {
        const at = track.project(x, z);
        assert.ok(!plan.isBuilt(x, z) && !contains(site.ring, x, z), `a car stands in a wall at ${Math.round(at.s)} m`);
        assert.ok(at.distance > kerbAt(at.s, Math.sign(at.lateral)), `a car stands on the street at ${Math.round(at.s)} m`);
      }
    }
  }
  assert.ok(seen.stalls > yards.length * 0.2 && seen.lawns > yards.length * 0.5 && seen.cars > 500, JSON.stringify(seen));
});

test('signs use everyday words only', () => {
  const realNames = /walmart|target|mcdonald|whataburger|h-?e-?b|shell|exxon|chevron|buc-?ee|marriott|hilton|starbucks|kroger|costco|ikea|autozone|walgreens|cvs|public storage/i;
  for (const word of SIGN_WORDS) assert.doesNotMatch(word, realNames);
});

test('homes and hotels hang curtains, places of work hang blinds', () => {
  for (const [look, hasCurtains] of [['apartments', true], ['hotel', true], ['house', true], ['punched', false], ['stripWindow', false], ['curtainWall', false]]) {
    const { record } = LOOKS[look](sceneryRandom(5));
    const records = new FacadeRecords();
    const share = records.values[records.add(record) * RECORD_TEXELS * 4 + 30];
    assert.equal(share < 0, hasCurtains, look);
    assert.ok(Math.abs(share) > 0 && Math.abs(share) <= 1, look);
  }
});

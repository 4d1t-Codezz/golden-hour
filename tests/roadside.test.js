import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createFreewayGround } from '../src/world/freewayGround.js';
import { buildFreewaySides } from '../src/world/freewayStructures.js';
import { tunnelNear } from '../src/world/freewayTunnels.js';
import { planSigns } from '../src/world/highwaySigns.js';
import { planMasts } from '../src/world/masts.js';
import { STREET_LAMPS } from '../src/render/nightLights.js';
import { exitWidthAt } from '../src/world/houstonExits.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { ARCH_STREETS, buildFlyovers, buildOverpass } from '../src/world/overpasses.js';
import { createRoadsideKit } from '../src/world/roadsideKit.js';
import { LAMP_POSTS } from '../src/world/lampPosts.js';
import { FINISH, PARTS } from '../src/world/roadsideParts.js';
import { ONCOMING, frontageAt } from '../src/world/sideRoads.js';
import { buildUtilityLines, planUtilityLines } from '../src/world/utilityLines.js';

const track = createHoustonTrack();
const HALF_ROAD = 10.6;
/** Straight pieces on the tightest curve cut this far into the edge of the shoulder. */
const CHORD = 0.15;
/** Taller than any vehicle, box trucks included. */
const HEADROOM = 4.9;

/** Every vertex of every part of a finished kit, in world space, with the part's name and its finish. */
function* vertices(kit) {
  const group = kit.finish();
  group.updateMatrixWorld(true);
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const meshes = [];
  group.traverse((object) => object.isInstancedMesh && meshes.push(object));
  for (const mesh of meshes) {
    const { position, finish } = mesh.geometry.attributes;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.premultiply(mesh.matrixWorld);
      for (let v = 0; v < position.count; v++) yield { name: mesh.name, finish: finish.getX(v), point: point.fromBufferAttribute(position, v).applyMatrix4(matrix) };
    }
  }
}

/** Fails if anything in the kit is inside the space that traffic drives through. */
function assertRoadClear(kit) {
  let checked = 0;
  for (const { name, point } of vertices(kit)) {
    const { s, lateral, height } = track.project(point.x, point.z);
    const right = HALF_ROAD + exitWidthAt(s);
    checked++;
    if (lateral < CHORD - HALF_ROAD || lateral > right - CHORD || point.y - height > HEADROOM) continue;
    assert.fail(`${name} stands in the road at station ${s.toFixed(0)}, ${lateral.toFixed(2)} m from the middle, ${(point.y - height).toFixed(2)} m up`);
  }
  assert.ok(checked > 1000);
}

test('closed roadside parts face outward', () => {
  for (const [name, { create }] of Object.entries({ ...PARTS, ...LAMP_POSTS })) {
    const { position } = create().attributes;
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let volume = 0;
    for (let i = 0; i < position.count; i += 3) {
      volume += a.fromBufferAttribute(position, i).dot(b.fromBufferAttribute(position, i + 1).cross(c.fromBufferAttribute(position, i + 2))) / 6;
    }
    assert.ok(volume > 0, `${name} is inside out`);
  }
});

test('barriers and bridge parapets know their own height, where rain starts to run down them', () => {
  for (const name of ['medianBarrier', 'barrier', 'deck', 'flyover']) {
    const { position, finish, size } = PARTS[name].create().attributes;
    const faces = [...Array(position.count).keys()].filter((i) => [FINISH.BARRIER, FINISH.PARAPET].includes(finish.getX(i)));
    assert.ok(faces.length > 0, `${name} has no weathered faces`);
    const top = Math.max(...faces.map((i) => position.getY(i)));
    for (const i of faces) assert.ok(Math.abs(size.getX(i) - top) < 1e-6, `${name} is ${top} m tall, not ${size.getX(i)}`);
  }
});

test('barriers, lamp posts and walls leave the road and its ramps clear', () => {
  const kit = createRoadsideKit();
  buildFreewaySides(track, kit, []);
  assertRoadClear(kit);
});

test('every street lamp shines from a lens on a post, over our lanes and over the oncoming ones', () => {
  const kit = createRoadsideKit();
  const { lamps, oncomingLamps } = buildFreewaySides(track, kit, []);
  // Lens corners by the square metre they are in, so that each lamp looks only around itself.
  const corners = new Map();
  const cell = (x, z) => `${Math.floor(x)},${Math.floor(z)}`;
  for (const { finish, point } of vertices(kit)) {
    if (finish !== FINISH.LENS && finish !== FINISH.BOWL) continue;
    const key = cell(point.x, point.z);
    corners.set(key, [...(corners.get(key) ?? []), point.clone()]);
  }
  const lensAt = (lamp) => [-1, 0, 1].some((dx) => [-1, 0, 1].some((dz) => corners.get(cell(lamp.x + dx, lamp.z + dz))?.some((corner) => corner.distanceTo(lamp) < 0.6)));
  for (const [{ positions }, over] of [[lamps, (lateral, s) => Math.abs(lateral) < HALF_ROAD + exitWidthAt(s)], [oncomingLamps, (lateral) => lateral > ONCOMING[0] && lateral < -HALF_ROAD]]) {
    // A lamp on the median every second post.
    assert.ok(positions.length / 3 > 0.8 * (track.length / STREET_LAMPS.spacing / 2));
    for (let i = 0; i < positions.length; i += 3) {
      const lamp = new THREE.Vector3(...positions.slice(i, i + 3));
      const { s, lateral } = track.project(lamp.x, lamp.z);
      assert.ok(over(lateral, s), `a lamp ${lateral.toFixed(1)} m from the middle at ${s.toFixed(0)}`);
      assert.ok(lensAt(lamp), `no lens for the lamp at ${s.toFixed(0)}`);
    }
  }
});

test('street lamps hang over our lanes from the median and from the right by turns', () => {
  const { positions } = buildFreewaySides(track, createRoadsideKit(), []).lamps;
  const places = [];
  for (let i = 0; i < positions.length; i += 3) places.push(track.project(positions[i], positions[i + 2]));
  for (const [i, { s, lateral }] of places.entries()) {
    const next = places[i + 1];
    // Tunnels interrupt the row.
    if (!next || next.s - s > 1.5 * STREET_LAMPS.spacing) continue;
    assert.ok(Math.abs(next.s - s - STREET_LAMPS.spacing) < 0.5, `${(next.s - s).toFixed(1)} m to the next lamp at ${s.toFixed(0)}`);
    assert.ok(lateral * next.lateral < 0, `two lamps on one side at ${s.toFixed(0)}`);
  }
});

test('bridges span the road and its ramps with room for trucks', () => {
  const kit = createRoadsideKit();
  for (const station of [440, 13200, 23900]) {
    const { lights } = buildOverpass(track, kit, station);
    assert.equal(lights.length % 3, 0);
  }
  buildFlyovers(track, kit, track.sections[1].start - 760);
  assertRoadClear(kit);
});

test('arch bridges hang over the whole freeway without a column between its two ends', () => {
  const kit = createRoadsideKit();
  for (const [station, street] of ARCH_STREETS) assert.equal(buildOverpass(track, kit, station).nameSign.street, street);
  let top = 0;
  for (const { name, point } of vertices(kit)) {
    const { lateral, height } = track.project(point.x, point.z);
    top = Math.max(top, point.y - height);
    if (name === 'column') assert.ok(lateral < -28 || lateral > 36, `a column ${lateral.toFixed(1)} m from the middle`);
  }
  assert.ok(top > 15);
  assertRoadClear(kit);
});

test('utility lines stand beside the frontage road and hang above it', () => {
  const crossings = [440, 1170, 9200];
  const interchanges = [15961];
  const lines = planUtilityLines(track, crossings, interchanges);
  assert.ok(lines.length > 5);
  for (const s of lines.flat()) {
    assert.ok(!tunnelNear(s, 20) && crossings.every((station) => Math.abs(station - s) > 20), `a pole at ${s} is in the way`);
    assert.ok(Math.abs(s - interchanges[0]) > 300, `a pole at ${s} is below the interchange`);
  }
  const kit = createRoadsideKit();
  const underWires = buildUtilityLines(track, kit, crossings, interchanges);
  for (const { name, point } of vertices(kit)) {
    const { s, lateral } = track.project(point.x, point.z);
    if (point.y < 6) assert.ok(lateral > frontageAt(s)[1], `${name} stands in the frontage road at ${s.toFixed(0)}`);
  }
  const [s] = lines[2];
  const pole = track.lanePose(s, frontageAt(s)[1] + 3);
  const median = track.lanePose(s, ONCOMING[1]);
  assert.ok(underWires(pole.x, pole.z) && !underWires(median.x, median.z));
});

test('thin pipes can be widened along their normals without tearing', () => {
  for (const [name, { create }] of Object.entries({ ...PARTS, ...LAMP_POSTS })) {
    const { position, normal, finish } = create().attributes;
    const normals = new Map();
    for (let i = 0; i < position.count; i++) {
      if (finish.getX(i) !== FINISH.PIPE) continue;
      const key = [position.getX(i), position.getY(i), position.getZ(i)].map((v) => v.toFixed(4)).join();
      const here = new THREE.Vector3().fromBufferAttribute(normal, i);
      const first = normals.get(key) ?? here;
      normals.set(key, first);
      assert.ok(first.dot(here) > 0.99, `${name} has a creased edge`);
    }
  }
});

test('masts stand on open ground, clear of every road, ramp and building', () => {
  const interchanges = [4161, 15961];
  const ramps = [[0, 0]];
  const beside = track.lanePose(interchanges[0], 17.5);
  ramps.push([beside.x, beside.z]);
  const masts = planMasts(track, interchanges, ramps, () => false);
  assert.ok(masts.some(({ part }) => part === 'highMast') && masts.some(({ part }) => part === 'cellTower'));
  for (const { x, z } of masts) {
    const { s, lateral } = track.project(x, z);
    assert.ok(lateral > HALF_ROAD + exitWidthAt(s) + 3 || lateral < ONCOMING[0] - 3, `a mast in the road at ${s.toFixed(0)}`);
    const [near, far] = frontageAt(s);
    assert.ok(lateral < near - 1.5 || lateral > far + 1.5, `a mast in the frontage road at ${s.toFixed(0)}`);
    for (const [rampX, rampZ] of ramps) assert.ok(Math.hypot(rampX - x, rampZ - z) > 11, `a mast through a ramp at ${s.toFixed(0)}`);
  }
  assert.deepEqual(planMasts(track, interchanges, ramps, () => true), []);
});

test('sign bridges keep clear of tunnels and bridges, and their signs never overlap', () => {
  const crossings = [13200, 21610];
  const { signs, gantries } = planSigns(track, crossings);
  assert.ok(gantries.size > 20);
  for (const s of gantries.keys()) {
    assert.ok(!tunnelNear(s, 100), `gantry at ${s} hides a tunnel`);
    assert.ok(crossings.every((station) => Math.abs(station - s) > 30), `gantry at ${s} is under a bridge`);
    const spans = signs.filter((sign) => sign.s === s && sign.y > 5).map(({ lateral, sign }) => [lateral - sign.size[0] / 2, lateral + sign.size[0] / 2]);
    spans.sort((a, b) => a[0] - b[0]);
    assert.ok(spans.length > 0);
    for (let i = 1; i < spans.length; i++) assert.ok(spans[i][0] >= spans[i - 1][1], `signs overlap at ${s}`);
    assert.ok(spans[0][0] > -11.7 && spans.at(-1)[1] < gantries.get(s), `a sign sticks out at ${s}`);
  }
});

test('overhead signs clear trucks and roadside signs stand outside the barriers', () => {
  for (const { sign, s, lateral, y } of planSigns(track, []).signs) {
    if (y > 5) assert.ok(y - sign.size[1] / 2 > HEADROOM);
    else assert.ok(lateral - sign.size[0] / 2 > HALF_ROAD + exitWidthAt(s), `sign at ${s} stands in the road`);
  }
});

test('the ground faces up and never pokes through a road', () => {
  const group = createFreewayGround(track);
  for (const { geometry } of group.children) {
    const { position, normal } = geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      assert.ok(normal.getY(i) > 0.3, 'a bank is upside down or a cliff');
      const { s, height, lateral } = track.project(position.getX(i), position.getZ(i));
      const beside = lateral > -13 && lateral < 13 + exitWidthAt(s);
      if (beside) assert.ok(position.getY(i) < height, `ground at ${position.getY(i).toFixed(2)} m over a road at ${height.toFixed(2)} m, station ${s.toFixed(0)}`);
    }
  }
});

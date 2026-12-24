import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createFreewayGround } from '../src/world/freewayGround.js';
import { buildFreewaySides } from '../src/world/freewayStructures.js';
import { tunnelNear } from '../src/world/freewayTunnels.js';
import { DRIVEWAY_HALF, planDriveways } from '../src/world/driveways.js';
import { buildExitFurniture } from '../src/world/exitFurniture.js';
import { planSigns } from '../src/world/highwaySigns.js';
import { planMasts } from '../src/world/masts.js';
import { STREET_LAMPS } from '../src/render/nightLights.js';
import { EDGE_LINE, EXIT_LENGTH, HOUSTON_EXITS, JUNCTION, RAMP, carriagewaysAt, exitWidthAt, rampAt } from '../src/world/houstonExits.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { ARCH_STREETS, buildFlyovers, buildOverpass } from '../src/world/overpasses.js';
import { createRoadsideKit } from '../src/world/roadsideKit.js';
import { LAMP_POSTS } from '../src/world/lampPosts.js';
import { FINISH, PARTS } from '../src/world/roadsideParts.js';
import { ONCOMING, STREET_HALF, frontageAt, planKerbs, sideStreetHeightAt } from '../src/world/sideRoads.js';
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

/** Fails if anything in the kit is inside the space that traffic drives through, on the freeway, a ramp or the frontage road. */
function assertRoadClear(kit) {
  let checked = 0;
  for (const { name, point } of vertices(kit)) {
    const { s, lateral, height } = track.project(point.x, point.z);
    checked++;
    const above = point.y - height;
    // What stands beside a road goes into the ground there.
    if (above > HEADROOM || (lateral > HALF_ROAD + 1 && above < 0.02)) continue;
    if (!carriagewaysAt(s).some(({ left, right }) => lateral > left + CHORD && lateral < right - CHORD)) continue;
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
  for (const station of [440, 13200, 23900, ...HOUSTON_EXITS.flatMap(({ start }) => [start + 30, start + 760])]) {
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
  const { isBelow: underWires } = buildUtilityLines(track, kit, crossings, interchanges);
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
      const beside = Math.abs(lateral) < 11 || carriagewaysAt(s).some(({ left, right }) => lateral > left && lateral < right);
      if (beside) assert.ok(position.getY(i) < height, `ground at ${position.getY(i).toFixed(2)} m over a road at ${height.toFixed(2)} m, station ${s.toFixed(0)}`);
    }
  }
});

test('no sign, barrel, mast or lamp post stands on a ramp or the frontage road', () => {
  const kit = createRoadsideKit();
  buildFreewaySides(track, kit, []);
  buildExitFurniture(track, kit);
  let checked = 0;
  for (const { name, point } of vertices(kit)) {
    const { s, lateral, height } = track.project(point.x, point.z);
    const above = point.y - height;
    if (lateral < HALF_ROAD + 1 || above < 0.02 || above > HEADROOM) continue;
    const road = carriagewaysAt(s).find(({ left, right }) => lateral > left + CHORD && lateral < right - CHORD);
    checked++;
    if (road && name === 'sandBarrel') {
      // Cushions stand between the lines of the two lanes that part there.
      const ramp = rampAt(s);
      const [from, to] = ramp.attached ? [EDGE_LINE, ramp.leftLine] : [ramp.rightLine, frontageAt(s)[0] + 0.3];
      assert.ok(lateral > from - 0.25 && lateral < to + 0.25, `a barrel in a lane at ${s.toFixed(0)}, ${lateral.toFixed(2)} m out, not between ${from.toFixed(2)} and ${to.toFixed(2)}`);
      continue;
    }
    assert.ok(!road, `${name} stands on the pavement at ${s.toFixed(0)}, ${lateral.toFixed(2)} m out`);
  }
  assert.ok(checked > 1000);
  for (const { sign, s, lateral, y } of planSigns(track, []).signs) {
    if (y - sign.size[1] / 2 > HEADROOM) continue;
    for (const { left, right } of carriagewaysAt(s)) assert.ok(lateral + sign.size[0] / 2 < left || lateral - sign.size[0] / 2 > right, `a sign on the pavement at ${s.toFixed(0)}`);
  }
});

test('every exit is signed a mile ahead, over its lane, in its gore and at its traffic lights', () => {
  const { signs } = planSigns(track, []);
  for (const { start, name, street } of HOUSTON_EXITS) {
    const along = (key) => signs.filter((sign) => sign.key === key).map(({ s }) => s - start);
    const [ahead] = along(`${name} 1 MILE`);
    // A tunnel in the way leaves only the sign at half a mile.
    const inTunnel = tunnelNear((start - 1609 + track.length) % track.length, 530);
    assert.ok(inTunnel ? along(`${name} 1/2 MILE`).length : Math.abs(((ahead + track.length) % track.length) - (track.length - 1609)) < 400, `${name}: ${ahead}`);
    const [over] = along(`${name} `);
    assert.ok(over > 0 && over < RAMP.PAINT, `${name}: the last sign is ${over} m past the start`);
    const [gore] = along(`gore ${name}`);
    assert.ok(gore > RAMP.NOSE && gore < RAMP.SPLIT);
    assert.ok(along(street).some((at) => at > 0 && at < EXIT_LENGTH), `${name}: no street name`);
  }
  assert.equal(new Set(HOUSTON_EXITS.map(({ number }) => number)).size, HOUSTON_EXITS.length);
});

test('no grass lies on a side street', () => {
  let near = 0;
  const point = new THREE.Vector3();
  const mesh = createFreewayGround(track);
  mesh.updateMatrixWorld(true);
  for (const { start } of HOUSTON_EXITS) {
    const lights = start + JUNCTION;
    const far = frontageAt(lights)[1];
    for (const across of [-STREET_HALF, 0, STREET_HALF]) {
      for (const out of [0.5, 2, 4, 8, 15, 40]) {
        const { x, z } = track.lanePose(lights + across, far + out);
        const [hit] = new THREE.Raycaster(point.set(x, 20, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh);
        assert.ok(!hit || hit.point.y < sideStreetHeightAt(track, lights, out), `grass on the street at ${lights}, ${out} m out`);
        near++;
      }
    }
  }
  assert.ok(near > 100);
});

test('driveways reach their lots clear of posts, over a dropped kerb that the verge does not cover', () => {
  const lots = [1500, 1560, 8950].map((station) => ({ side: 1, station, width: 40, cars: 0.5, kerb: frontageAt(station)[1] + 6.8 }));
  const posts = [1500];
  const driveways = planDriveways(track, [...lots, { ...lots[0], side: -1 }, { ...lots[0], cars: 0 }], posts);
  assert.equal(driveways.length, lots.length);
  assert.ok(driveways.every(({ station }) => Math.abs(station - posts[0]) > DRIVEWAY_HALF));
  const ground = createFreewayGround(track);
  ground.updateMatrixWorld(true);
  for (const { station, section, reach } of driveways) {
    assert.ok(planKerbs(track, driveways).some((kerb) => kerb.section === section && kerb.from < station && kerb.to > station));
    const far = frontageAt(station)[1];
    for (let i = 1; i < section.length; i++) {
      assert.ok(section[i][0] > section[i - 1][0], 'the driveway folds back');
      const [out, up] = [(section[i][0] + section[i - 1][0]) / 2, (section[i][1] + section[i - 1][1]) / 2];
      const { x, z } = track.lanePose(station, far + out);
      const [hit] = new THREE.Raycaster(new THREE.Vector3(x, 20, z), new THREE.Vector3(0, -1, 0)).intersectObject(ground);
      const height = track.groundHeightAt(station, far) + up;
      assert.ok(!hit || hit.point.y < height, `grass on the driveway at ${station}, ${out.toFixed(1)} m out: ${hit?.point.y.toFixed(3)} over ${height.toFixed(3)}`);
    }
    assert.ok(Math.abs(section.at(-1)[0] - reach) < 1e-9);
  }
});

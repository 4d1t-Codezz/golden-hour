import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createFreewayGround } from '../src/world/freewayGround.js';
import { buildFreewaySides } from '../src/world/freewayStructures.js';
import { tunnelNear } from '../src/world/freewayTunnels.js';
import { planSigns } from '../src/world/highwaySigns.js';
import { exitWidthAt } from '../src/world/houstonExits.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { buildFlyovers, buildOverpass } from '../src/world/overpasses.js';
import { createRoadsideKit } from '../src/world/roadsideKit.js';
import { PARTS } from '../src/world/roadsideParts.js';

const track = createHoustonTrack();
const HALF_ROAD = 10.6;
/** Straight pieces on the tightest curve cut this far into the edge of the shoulder. */
const CHORD = 0.15;
/** Taller than any vehicle, box trucks included. */
const HEADROOM = 4.9;

/** Every vertex of every part of a finished kit, in world space, with the part's name. */
function* vertices(kit) {
  const group = kit.finish();
  group.updateMatrixWorld(true);
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const meshes = [];
  group.traverse((object) => object.isInstancedMesh && meshes.push(object));
  for (const mesh of meshes) {
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.premultiply(mesh.matrixWorld);
      for (let v = 0; v < position.count; v++) yield { name: mesh.name, point: point.fromBufferAttribute(position, v).applyMatrix4(matrix) };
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
  for (const [name, { create }] of Object.entries(PARTS)) {
    const { position } = create().attributes;
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let volume = 0;
    for (let i = 0; i < position.count; i += 3) {
      volume += a.fromBufferAttribute(position, i).dot(b.fromBufferAttribute(position, i + 1).cross(c.fromBufferAttribute(position, i + 2))) / 6;
    }
    assert.ok(volume > 0, `${name} is inside out`);
  }
});

test('barriers, lamp posts and walls leave the road and its ramps clear', () => {
  const kit = createRoadsideKit();
  const lamps = buildFreewaySides(track, kit, []);
  assert.ok(lamps.length > 1000);
  assertRoadClear(kit);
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

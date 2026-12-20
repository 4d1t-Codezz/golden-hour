import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BANK_FULL,
  FLAT_SHOULDER,
  ROAD_HALF_WIDTH,
  SHOULDER_DEPTH,
  TUNNEL_COVER,
  buildRoadDistanceField,
  freeGroundHeight,
  roadsideGroundHeight,
  sampleDistanceField,
  sampleHeightGrid,
  softLimit,
  surfaceGripForDistance,
} from '../src/world/terrainField.js';
import { createTrack } from '../src/world/track.js';
import { createRoad } from '../src/world/road.js';
import { createTerrain } from '../src/world/terrain.js';

function straightRoad() {
  // Open polyline along the x axis from -50 to 50 at 2 m spacing.
  const samples = [];
  for (let x = -50; x <= 50; x += 2) samples.push(x, 0);
  return new Float32Array(samples);
}

/** A level, unbanked road point of the given kind at height 10. */
function roadPoint(distance, kind = 'forest', inside = 100) {
  return { distance, lateral: distance, centreHeight: 10, bankTan: 0, kind, inside };
}

test('distance field measures distance to the polyline and caps far away', () => {
  const field = buildRoadDistanceField(straightRoad(), { extent: 100, cellSize: 4, maxDistance: 30, closed: false });
  assert.equal(sampleDistanceField(field, 0, 0), 0);
  assert.ok(Math.abs(sampleDistanceField(field, 10, 12) - 12) < 1e-4);
  assert.ok(Math.abs(sampleDistanceField(field, 54, 0) - 4) < 1e-4, 'beyond the end it measures to the endpoint');
  assert.equal(sampleDistanceField(field, 0, 80), 30);
});

test('roadside ground sits on the road plane by the road, cuts and fills beyond, and meets the land far out', () => {
  // Coarse grid: flat out to the shoulder whatever the land does.
  assert.equal(roadsideGroundHeight(roadPoint(FLAT_SHOULDER), 60, true), 10 - SHOULDER_DEPTH);
  // Fine strip: a cut toward higher land and a fill toward lower land, soft-limited.
  const cut = roadsideGroundHeight(roadPoint(BANK_FULL), 60, false) - 10;
  const fill = roadsideGroundHeight(roadPoint(BANK_FULL), -40, false) - 10;
  assert.ok(cut > 8 && cut < 12.5, `cut ${cut}`);
  assert.ok(fill < -8 && fill > -11.5, `fill ${fill}`);
  // Far away the land itself.
  assert.equal(roadsideGroundHeight(roadPoint(120), 60, true), 60);
  // The town is levelled.
  assert.ok(Math.abs(roadsideGroundHeight(roadPoint(BANK_FULL, 'town'), 40, false) - 10) < 2);
});

test('the land keeps its cover over a tunnel and its distance below a bridge deck', () => {
  assert.ok(roadsideGroundHeight(roadPoint(0, 'tunnel', 50), 0, true) >= 10 + TUNNEL_COVER - 1e-9);
  // At the portal the ground meets the road.
  assert.ok(Math.abs(roadsideGroundHeight(roadPoint(0, 'tunnel', 0), 0, true) - (10 - SHOULDER_DEPTH)) < 1e-9);
  assert.ok(roadsideGroundHeight(roadPoint(0, 'bridge', 60), 30, true) <= 10 - 20);
});

test('water carves the land under a bridge but not next to an ordinary road', () => {
  assert.equal(freeGroundHeight(20, -5, 2, 'bridge'), -5);
  assert.equal(freeGroundHeight(20, -5, 2, 'forest'), 20);
  assert.equal(freeGroundHeight(20, -5, 50, 'forest'), -5);
  assert.equal(freeGroundHeight(20, Infinity, 50, 'forest'), 20);
  assert.ok(Math.abs(softLimit(1000, 12, 11) - 12) < 1e-9);
});

test('height grid sampling hits vertices exactly and is planar inside each triangle', () => {
  const segments = 2;
  const extent = 10; // 10 m cells
  const heights = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(sampleHeightGrid(heights, segments, extent, -10, -10), 0);
  assert.equal(sampleHeightGrid(heights, segments, extent, 0, 0), 4);
  // Midpoint of the shared diagonal is the average of its two ends in both triangles.
  assert.ok(Math.abs(sampleHeightGrid(heights, segments, extent, -5, -5) - (1 + 3) / 2) < 1e-6);
});

test('grip is full on tarmac and drops to grass level off the road', () => {
  assert.equal(surfaceGripForDistance(0), 1);
  assert.equal(surfaceGripForDistance(ROAD_HALF_WIDTH), 1);
  assert.ok(Math.abs(surfaceGripForDistance(30) - 0.45) < 1e-9);
  let previous = 1;
  for (let d = ROAD_HALF_WIDTH; d < 15; d += 0.25) {
    const grip = surfaceGripForDistance(d);
    assert.ok(grip <= previous + 1e-12);
    previous = grip;
  }
});

const track = createTrack();
const road = createRoad({ track });
const terrain = createTerrain(road);

test('road is the closed track sampled every ~2 m with the start pose in the right lane', () => {
  assert.equal(road.track, track);
  const samples = road.samplesXZ;
  const count = samples.length / 2;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    const step = Math.hypot(samples[next * 2] - samples[i * 2], samples[next * 2 + 1] - samples[i * 2 + 1]);
    assert.ok(step > 1.9 && step < 2.1, `sample spacing ${step}`);
  }
  const { x, z, heading } = road.startPose;
  const dx = x - samples[0];
  const dz = z - samples[1];
  assert.ok(Math.abs(Math.hypot(dx, dz) - road.halfWidth / 2) < 1e-3);
  // Right of travel is (-cos h, sin h) for forward (sin h, cos h).
  assert.ok(dx * -Math.cos(heading) + dz * Math.sin(heading) > 0);
});

test('the road ribbon follows the track elevation and banking', () => {
  const chunks = road.mesh.children;
  for (const [index, chunk] of chunks.entries()) {
    const position = chunk.geometry.attributes.position;
    for (let k = 0; k < position.count; k += 13) {
      const expected = track.project(position.getX(k), position.getZ(k)).height;
      assert.ok(Math.abs(position.getY(k) - expected) < 0.02, `chunk ${index} vertex ${k}`);
    }
    if (index > 0) {
      const previous = chunks[index - 1].geometry.attributes.position;
      assert.deepEqual(Array.from(previous.array.slice(-6)), Array.from(position.array.slice(0, 6)));
    }
  }
});

test('terrain reports the road surface on the road and never rises through it', () => {
  for (let i = 0; i < track.count; i += 7) {
    const x = track.samplesXZ[i * 2];
    const z = track.samplesXZ[i * 2 + 1];
    assert.ok(Math.abs(terrain.heightAt(x, z) - track.heights[i]) < 1e-3);
    assert.equal(terrain.surfaceGripAt(x, z), 1);
  }
  // Grid vertices beside the road sit just below its (banked) surface, except in the tunnel,
  // where the hillside closes over the tube.
  const positions = terrain.mesh.geometry.attributes.position;
  for (let k = 0; k < positions.count; k++) {
    const x = positions.getX(k);
    const z = positions.getZ(k);
    const near = track.project(x, z);
    if (near.distance > ROAD_HALF_WIDTH + 1) continue;
    if (track.sectionAt(near.s).kind === 'tunnel') continue;
    assert.ok(positions.getY(k) < near.height, `vertex ${k} at s ${near.s.toFixed(0)}`);
  }
});

test('the tunnel runs under at least 8 m of hillside and the bridge clears the gorge', () => {
  const tunnel = track.sections.find((section) => section.kind === 'tunnel');
  const bridge = track.sections.find((section) => section.kind === 'bridge');
  const probe = (s, lateral) => {
    const p = track.pointAt(s);
    const t = track.tangentAt(s);
    return terrain.heightAt(p.x - t.z * lateral, p.z + t.x * lateral) - p.y;
  };
  for (let s = tunnel.start + 20; s < tunnel.end - 20; s += 10) {
    for (const lateral of [-10, 10]) assert.ok(probe(s, lateral) >= 8, `tunnel cover at ${s}`);
  }
  let deepest = 0;
  for (let s = bridge.start + 30; s < bridge.end - 30; s += 10) {
    for (const lateral of [-8, 8]) {
      const drop = -probe(s, lateral);
      assert.ok(drop > 8, `bridge clearance at ${s}`);
      deepest = Math.max(deepest, drop);
    }
  }
  assert.ok(deepest > 30, `gorge depth ${deepest}`);
});

test('the bridge deck and tunnel floor are road, and the gorge and ridge are not near the road', () => {
  for (const kind of ['bridge', 'tunnel']) {
    const section = track.sections.find((candidate) => candidate.kind === kind);
    const s = (section.start + section.end) / 2;
    const p = track.pointAt(s);
    const t = track.tangentAt(s);
    const reach = track.boundsAt(s).right - 0.2;
    assert.equal(terrain.surfaceGripAt(p.x - t.z * reach, p.z + t.x * reach), 1);
    assert.ok(Math.abs(terrain.heightAt(p.x - t.z * reach, p.z + t.x * reach) - track.surfaceHeightAt(s, reach)) < 1e-3);
    assert.ok(terrain.roadDistanceAt(p.x - t.z * 15, p.z + t.x * 15) > 40, `${kind} surroundings`);
  }
});

test('the land height under the bridge deck is the gorge and over the tunnel is the hillside', () => {
  for (const kind of ['bridge', 'tunnel']) {
    const section = track.sections.find((candidate) => candidate.kind === kind);
    const s = (section.start + section.end) / 2;
    const p = track.pointAt(s);
    // On the centre line heightAt is the drivable surface; the land is far below or above it.
    assert.ok(Math.abs(terrain.heightAt(p.x, p.z) - p.y) < 1e-3);
    const gap = terrain.landHeightAt(p.x, p.z) - p.y;
    assert.ok(kind === 'bridge' ? gap < -8 : gap > 8, `${kind} land gap ${gap.toFixed(1)}`);
  }
});

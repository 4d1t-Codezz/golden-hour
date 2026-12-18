import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TUNNEL_PROFILE, absorbShortRuns, createTrack } from '../src/world/track.js';
import { buildTrackGeometry, circularBoxFilter, solveClosedPlan } from '../src/world/trackLayout.js';
import { ROAD_HALF_WIDTH } from '../src/world/terrainField.js';

const track = createTrack();
const EXPECTED_ORDER = ['valley', 'forest', 'mountain', 'tunnel', 'mountain', 'bridge', 'lakeside', 'town', 'valley'];

test('the circuit is a closed loop of 7-9 km sampled every ~2 m', () => {
  assert.ok(track.length > 7000 && track.length < 9000, `length ${track.length}`);
  const { samplesXZ, count } = track;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    const step = Math.hypot(samplesXZ[next * 2] - samplesXZ[i * 2], samplesXZ[next * 2 + 1] - samplesXZ[i * 2 + 1]);
    assert.ok(step > 1.9 && step < 2.1, `step ${step} at ${i}`);
    const turn = Math.hypot(track.tangentsXZ[next * 2] - track.tangentsXZ[i * 2], track.tangentsXZ[next * 2 + 1] - track.tangentsXZ[i * 2 + 1]);
    // Hairpins of ~25 m radius turn ~0.08 rad per 2 m; anything more is a kink.
    assert.ok(turn < 0.1, `kink at ${i}`);
  }
});

test('the plan closes exactly once the closing pieces are solved', () => {
  const { line } = solveClosedPlan();
  const n = line.xs.length - 1;
  assert.ok(Math.hypot(line.xs[n] - line.xs[0], line.zs[n] - line.zs[0]) < 1e-3);
  const { samplesXZ, count, spacing } = buildTrackGeometry();
  const seam = Math.hypot(samplesXZ[0] - samplesXZ[(count - 1) * 2], samplesXZ[1] - samplesXZ[(count - 1) * 2 + 1]);
  assert.ok(Math.abs(seam - spacing) < 0.05, `seam step ${seam}`);
});

test('sections cover the lap in the authored order without gaps', () => {
  assert.deepEqual(
    track.sections.map((section) => section.kind),
    EXPECTED_ORDER,
  );
  assert.equal(track.sections[0].start, 0);
  for (let i = 1; i < track.sections.length; i++) assert.equal(track.sections[i].start, track.sections[i - 1].end);
  assert.ok(Math.abs(track.sections.at(-1).end - track.length) < 1e-6);
  assert.equal(track.sectionAt(track.sections[3].start + 1).kind, 'tunnel');
  assert.equal(track.sectionAt(-1).kind, 'valley', 'arc length wraps');
  const tunnel = track.sections[3];
  const bridge = track.sections[5];
  assert.ok(tunnel.end - tunnel.start > 300, 'a long tunnel');
  assert.ok(bridge.end - bridge.start > 250, 'a long bridge');
});

test('elevation is continuous with real climbs, grades stay under 10 % and banking under 5 deg', () => {
  const { heights, banking, count, spacing } = track;
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    assert.ok(Math.abs(heights[next] - heights[i]) / spacing <= 0.1, `grade at ${i}`);
    assert.ok(Math.abs(banking[i]) <= 0.08, `bank at ${i}`);
    low = Math.min(low, heights[i]);
    high = Math.max(high, heights[i]);
  }
  assert.ok(high - low > 50, `climb ${high - low}`);
  // Hairpins exist: somewhere the road turns through 180 deg within 120 m.
  const turnRadius = Math.min(...Array.from(track.curvature, (k) => 1 / Math.max(Math.abs(k), 1e-9)));
  assert.ok(turnRadius < 35, `tightest radius ${turnRadius}`);
});

test('the start/finish line is on the flat valley straight', () => {
  assert.ok(Math.abs(track.curvature[0]) < 1e-3);
  assert.ok(Math.abs(track.heights[1] - track.heights[0]) < 0.2);
});

test('project round-trips points beside the road and reports lateral + to the right', () => {
  for (let s = 13; s < track.length; s += 97) {
    const p = track.pointAt(s);
    const t = track.tangentAt(s);
    for (const lateral of [-3.5, 0, 2, 3.9]) {
      const x = p.x - t.z * lateral;
      const z = p.z + t.x * lateral;
      const projected = track.project(x, z);
      const ds = Math.abs(((projected.s - s + track.length * 1.5) % track.length) - track.length / 2);
      // The centre-line is a 2 m polyline with interpolated tangents, so on a hairpin an offset
      // point maps back to within a few centimetres of arc length per metre of offset.
      assert.ok(ds < 0.25, `s ${s} -> ${projected.s}`);
      assert.ok(Math.abs(projected.lateral - lateral) < 0.05, `lateral ${lateral} -> ${projected.lateral}`);
      assert.ok(Math.abs(projected.height - track.surfaceHeightAt(s, lateral)) < 0.02);
    }
    assert.ok(Math.abs(track.roadHeightAt(s) - p.y) < 1e-9);
  }
});

test('bounds put walls in the tunnel, parapets on the bridge, curbs in town and rails over drops', () => {
  const kindsBySection = {};
  for (let s = 0; s < track.length; s += 4) {
    const bounds = track.boundsAt(s);
    const section = track.sectionAt(s).kind;
    assert.ok(bounds.left >= ROAD_HALF_WIDTH && bounds.right >= ROAD_HALF_WIDTH, `bounds inside the road at ${s}`);
    (kindsBySection[section] ??= new Set()).add(bounds.leftKind).add(bounds.rightKind);
  }
  assert.deepEqual([...kindsBySection.tunnel], ['wall']);
  assert.deepEqual([...kindsBySection.bridge], ['parapet']);
  assert.deepEqual([...kindsBySection.town], ['curb']);
  assert.ok(kindsBySection.mountain.has('guardrail'), 'the mountain climb has drops with guardrails');
  const tunnel = track.sections.find((section) => section.kind === 'tunnel');
  assert.equal(track.boundsAt((tunnel.start + tunnel.end) / 2).left, TUNNEL_PROFILE.halfWidth);
});

test('barrier runs shorter than the minimum are absorbed by their neighbours', () => {
  const kinds = ['none', 'none', 'none', 'rail', 'none', 'none', 'wall', 'wall', 'wall', 'wall'];
  assert.deepEqual(absorbShortRuns(kinds, 2), ['none', 'none', 'none', 'none', 'none', 'none', 'wall', 'wall', 'wall', 'wall']);
});

test('water: a river passes under the bridge and a lake lies beside the lakeside road', () => {
  const river = track.water.find((water) => water.kind === 'river');
  const lake = track.water.find((water) => water.kind === 'lake');
  assert.ok(river.points.length > 10 && river.width > 10);
  const bridge = track.sections.find((section) => section.kind === 'bridge');
  const middle = track.pointAt((bridge.start + bridge.end) / 2);
  const nearest = Math.min(...river.points.map(([x, z]) => Math.hypot(x - middle.x, z - middle.z)));
  assert.ok(nearest < 40, `river ${nearest} m from the bridge middle`);
  assert.ok(middle.y - river.level > 30, 'the deck is high above the water');
  let closest = Infinity;
  for (let s = 0; s < track.length; s += 10) {
    const p = track.pointAt(s);
    const gap = Math.hypot(p.x - lake.cx, p.z - lake.cz) - lake.nominalRadius;
    if (gap < closest) closest = gap;
    if (gap < 150) assert.equal(track.sectionAt(s).kind, 'lakeside', `road near the lake at ${s}`);
  }
  assert.ok(closest < 120, `lake ${closest} m from the road`);
});

test('the circular box filter keeps the mean and smooths a step', () => {
  const values = new Float64Array(20).fill(0).map((_, i) => (i < 10 ? 0 : 1));
  const smoothed = circularBoxFilter(values, 5);
  const mean = (array) => array.reduce((sum, v) => sum + v, 0) / array.length;
  assert.ok(Math.abs(mean(smoothed) - mean(values)) < 1e-9);
  assert.ok(smoothed[10] > 0 && smoothed[10] < 1);
});

test('the track is deterministic', () => {
  const again = createTrack();
  assert.equal(again.length, track.length);
  assert.deepEqual(Array.from(again.heights.slice(0, 50)), Array.from(track.heights.slice(0, 50)));
  assert.deepEqual(again.startPose, track.startPose);
});

test('lanePose puts the car in the right-hand lane facing along the road, wherever it is asked', () => {
  for (const s of [0, 1234.5, 3000, 4100, 6500, track.length - 1]) {
    const pose = track.lanePose(s);
    const near = track.project(pose.x, pose.z);
    assert.ok(Math.abs(near.lateral - track.halfWidth / 2) < 0.05, `lateral ${near.lateral} at ${s}`);
    const tangent = track.tangentAt(s);
    assert.ok(Math.abs(Math.sin(pose.heading) - tangent.x) < 1e-6 && Math.abs(Math.cos(pose.heading) - tangent.z) < 1e-6);
    assert.ok(Math.abs(pose.y - near.height) < 0.05);
  }
  const start = track.lanePose(0);
  assert.deepEqual(track.startPose, start);
});

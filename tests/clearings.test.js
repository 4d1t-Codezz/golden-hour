import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrack } from '../src/world/track.js';
import { sharedUniforms } from '../src/render/sharedLighting.js';
import {
  LAKE_MEADOW,
  START_CLEARING,
  lakeMeadowRing,
  lakeShoreMeadow,
  startClearing,
  startClearingDisc,
} from '../src/world/clearings.js';

const track = createTrack();
const inClearing = startClearing(track);
const start = track.startPose;
const sun = sharedUniforms.uSunDir.value;
const sunXZ = Math.hypot(sun.x, sun.z);
// Every point is well clear of the road unless a test says otherwise.
const terrainStub = { roadDistanceAt: () => 50 };

test('the ground between the start grid and the sun is kept clear of trees', () => {
  // A tree this tall at the clearing's far edge would still shade the car: the clearing must
  // reach at least the shadow length of a typical 15 m crown.
  const shadowLength = 15 / Math.tan(Math.asin(sun.y));
  assert.ok(START_CLEARING.reach >= shadowLength * 0.9);
  for (const d of [0, 10, 20, shadowLength * 0.9]) {
    const x = start.x + (sun.x / sunXZ) * d;
    const z = start.z + (sun.z / sunXZ) * d;
    assert.ok(inClearing(x, z), `clear ${d.toFixed(0)} m toward the sun`);
  }
});

test('the clearing stays local to the start', () => {
  for (const s of [300, 1000, 4000]) {
    const p = track.pointAt(s);
    assert.equal(inClearing(p.x, p.z), false, `trees allowed at s=${s}`);
  }
  const behind = { x: start.x - (sun.x / sunXZ) * 120, z: start.z - (sun.z / sunXZ) * 120 };
  assert.equal(inClearing(behind.x, behind.z), false);
});

test('the slope between the lakeside road and the water is mostly open, so the lake is seen', () => {
  const lake = track.water.find((water) => water.kind === 'lake');
  const inMeadow = lakeShoreMeadow(lake, terrainStub);
  // Between the road (about 300 m from the centre) and the shore there is a meadow ...
  let open = 0;
  let total = 0;
  for (let angle = 0; angle < Math.PI * 2; angle += 0.01) {
    for (const r of [lake.nominalRadius + 10, lake.nominalRadius + 40, lake.nominalRadius + 70]) {
      total++;
      if (inMeadow(lake.cx + Math.cos(angle) * r, lake.cz + Math.sin(angle) * r)) open++;
    }
  }
  // ... with a few trees left standing in it.
  assert.ok(open / total > 0.75 && open / total < 0.98, `open share ${(open / total).toFixed(2)}`);
  // The road verge keeps its trees, and the woods well back from the shore are untouched.
  assert.equal(lakeShoreMeadow(lake, { roadDistanceAt: () => 3 })(lake.cx + lake.nominalRadius + 40, lake.cz), false);
  assert.equal(inMeadow(lake.cx + lake.radius + LAKE_MEADOW.beyondBounds + 20, lake.cz), false);
});

test('the ground shader gets the same clearing and meadow the trees avoid', () => {
  // The terrain paints these as grass; if they drifted from the tree exclusion, bare forest floor
  // would show where trees were removed, or grass would run in under the trees.
  const disc = startClearingDisc(track);
  assert.equal(disc.radius, START_CLEARING.radius);
  assert.ok(inClearing(disc.x, disc.z));
  assert.ok(!inClearing(disc.x + disc.radius + 0.5, disc.z));
  const lake = track.water.find((water) => water.kind === 'lake');
  const ring = lakeMeadowRing(lake);
  const inMeadow = lakeShoreMeadow(lake, terrainStub, track);
  let inside = 0;
  for (let angle = 0; angle < Math.PI * 2; angle += 0.05) {
    const mid = ring.inner + 60;
    if (inMeadow(ring.x + Math.cos(angle) * mid, ring.z + Math.sin(angle) * mid)) inside++;
    assert.ok(!inMeadow(ring.x + Math.cos(angle) * (ring.outer + 1), ring.z + Math.sin(angle) * (ring.outer + 1)));
  }
  assert.ok(inside > 0);
  assert.equal(lakeMeadowRing(undefined), null);
});

test('the lake side of the lakeside road is open all the way to the water, verge included', () => {
  // The road skirts the lake 70 m above the shore and the chase camera looks along it, so the
  // water is only in view where the road approaches it: everything between the road and the
  // lake has to be low there, or the section named after the lake never shows it.
  const lake = track.water.find((water) => water.kind === 'lake');
  const inMeadow = lakeShoreMeadow(lake, { roadDistanceAt: (x, z) => track.project(x, z).distance }, track);
  let open = 0;
  let total = 0;
  for (let s = 4600; s <= 5300; s += 20) {
    const p = track.pointAt(s);
    const t = track.tangentAt(s);
    // Right of travel is (-tz, tx); the lake is on the left.
    for (const d of [8, 20, 60, 120]) {
      const x = p.x + t.z * d;
      const z = p.z - t.x * d;
      if (Math.hypot(x - lake.cx, z - lake.cz) < lakeMeadowRing(lake).inner) continue;
      total++;
      if (inMeadow(x, z)) open++;
    }
  }
  assert.ok(total > 50);
  assert.ok(open / total > 0.8, `open share ${(open / total).toFixed(2)}`);
  // The uphill side keeps its woods beyond the old meadow ring.
  const p = track.pointAt(4600);
  const t = track.tangentAt(4600);
  let wooded = 0;
  for (const d of [20, 60, 120]) if (!inMeadow(p.x - t.z * d, p.z + t.x * d)) wooded++;
  assert.equal(wooded, 3);
});

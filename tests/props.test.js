import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoad } from '../src/world/road.js';
import { createTerrain } from '../src/world/terrain.js';
import { createRoadsideProps, planRoadsideProps, roadsideFromTrack } from '../src/world/props.js';
import { LAYER } from '../src/render/sharedLighting.js';

const road = createRoad();
const terrain = createTerrain(road);
const track = road.track;
const roadside = roadsideFromTrack(track);
const plan = planRoadsideProps({ samplesXZ: road.samplesXZ, tangentsXZ: road.tangentsXZ, roadside });
const sampleCount = road.samplesXZ.length / 2;
/** Side +1 is the left of travel, -1 the right, as in props.js. */
const kindOn = (i, side) => {
  const bounds = track.boundsAt(i * track.spacing);
  return side > 0 ? bounds.leftKind : bounds.rightKind;
};

/** Signed heading change per metre over +-5 samples; positive turns left. */
function curvature(i) {
  const s = road.samplesXZ;
  const a = (i - 5 + sampleCount) % sampleCount;
  const b = (i + 5) % sampleCount;
  const h1 = Math.atan2(s[i * 2] - s[a * 2], s[i * 2 + 1] - s[a * 2 + 1]);
  const h2 = Math.atan2(s[b * 2] - s[i * 2], s[b * 2 + 1] - s[i * 2 + 1]);
  return Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1)) / 10;
}

test('guardrails line both sides of the road in runs with gaps between them', () => {
  for (const side of [1, -1]) {
    const railed = new Uint8Array(sampleCount);
    for (const rail of plan.rails.filter((r) => r.side === side)) railed[rail.from] = 1;
    const coverage = railed.reduce((sum, v) => sum + v, 0) * 2 / sampleCount;
    assert.ok(coverage > 0.15 && coverage < 0.85, `side ${side} rail coverage ${coverage.toFixed(2)}`);
  }
});

test('every guardrail drawn is a barrier the car collides with, and every such barrier is drawn', () => {
  for (const rail of plan.rails) assert.equal(kindOn(rail.from, rail.side), 'guardrail');
  for (const side of [1, -1]) {
    const railed = new Set(plan.rails.filter((r) => r.side === side).flatMap((r) => [r.from, r.to]));
    for (let i = 0; i < sampleCount - 1; i += 2) {
      if (kindOn(i, side) === 'guardrail') assert.ok(railed.has(i), `missing rail at sample ${i} side ${side}`);
    }
  }
});

test('the tunnel, bridge and town have their own edges, so no roadside kit is placed there', () => {
  const sectionOf = (i) => track.sectionAt(i * track.spacing).kind;
  const builtUp = (i) => ['tunnel', 'bridge', 'town'].includes(sectionOf(i));
  // A post closing a rail run stands on the boundary sample itself, so posts are checked through their rails.
  for (const item of [...plan.rails.map((r) => ({ index: r.from })), ...plan.delineators, ...plan.chevrons]) {
    assert.ok(!builtUp(item.index), `${sectionOf(item.index)} at sample ${item.index}`);
  }
});

test('chevrons stand on the outside of tight bends and delineators only where there is no rail', () => {
  assert.ok(plan.chevrons.length > 0);
  for (const chevron of plan.chevrons) {
    // Turning left puts the outside of the bend on the right of travel (side -1).
    assert.equal(chevron.side, -Math.sign(curvature(chevron.index)));
  }
  const railedSamples = new Set(plan.rails.flatMap((r) => [`${r.side}:${r.from}`, `${r.side}:${r.to}`]));
  assert.ok(plan.delineators.length > 0);
  for (const d of plan.delineators) assert.ok(!railedSamples.has(`${d.side}:${d.index}`));
});

test('the curb strip follows the road up into the hills', () => {
  const { group } = createRoadsideProps({ road });
  const curb = group.getObjectByName('curbAndGutter');
  const position = curb.geometry.attributes.position;
  let checked = 0;
  for (let v = 0; v < position.count; v += 97) {
    const { s, height } = track.project(position.getX(v), position.getZ(v));
    if (track.roadHeightAt(s) < 20) continue;
    // Within a curb's own relief of the banked road surface beside it.
    assert.ok(Math.abs(position.getY(v) - height) < 0.5, `curb at ${position.getY(v)} vs road ${height}`);
    checked++;
  }
  assert.ok(checked > 50);
});

test('props group draws instanced furniture and a curb strip off the road surface', () => {
  const { group } = createRoadsideProps({ road });
  const names = group.children.map((child) => child.name);
  assert.ok(names.includes('guardrailBeams') && names.includes('delineators') && names.includes('chevronSigns') && names.includes('curbAndGutter'));
  const rails = group.getObjectByName('guardrailBeams');
  assert.equal(rails.count, plan.rails.length);
  assert.ok(rails.layers.isEnabled(LAYER.SHADOW_CASTER));
  // Every guardrail section starts beyond the asphalt.
  const position = { x: 0, z: 0 };
  const matrix = rails.instanceMatrix.array;
  for (let k = 0; k < rails.count; k++) {
    position.x = matrix[k * 16 + 12];
    position.z = matrix[k * 16 + 14];
    assert.ok(terrain.roadDistanceAt(position.x, position.z) > road.halfWidth + 0.5);
  }
});

test('the mountain road runs through cuts and over fills while staying flat itself', () => {
  let cuts = 0;
  let fills = 0;
  const s = road.samplesXZ;
  const t = road.tangentsXZ;
  for (let i = 0; i < sampleCount; i += 5) {
    const x = s[i * 2];
    const z = s[i * 2 + 1];
    const roadHeight = road.heights[i];
    assert.ok(Math.abs(terrain.heightAt(x, z) - roadHeight) < 1e-3);
    for (const side of [1, -1]) {
      const h = terrain.heightAt(x + t[i * 2 + 1] * side * 20, z - t[i * 2] * side * 20) - roadHeight;
      if (h > 2) cuts++;
      if (h < -2) fills++;
    }
  }
  assert.ok(cuts > sampleCount / 50, `cuts ${cuts}`);
  assert.ok(fills > sampleCount / 50, `fills ${fills}`);
});

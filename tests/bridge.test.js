import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrack } from '../src/world/track.js';
import { createRoad } from '../src/world/road.js';
import { createTerrain } from '../src/world/terrain.js';
import { LAYER } from '../src/render/sharedLighting.js';
import { BALUSTRADE, BRIDGE, PARAPET_FACE, createBridge, planBalustrade, planBridge } from '../src/world/bridge.js';
import { windingAgreement } from './geometryAssert.js';

/** A gorge: 25 m terraces either side of a river cut 50 m below a 50 m deck. */
function gorge(s) {
  if (s < 50) return 50 - s * 0.5;
  if (s < 110) return 25;
  if (s < 140) return 25 - (s - 110) * 1.6;
  if (s < 180) return -3;
  if (s < 210) return -3 + (s - 180) * 1.6;
  if (s < 270) return 25;
  return 25 + (s - 270) * 0.5;
}
const plan = planBridge({ start: 0, end: 320, deckAt: () => 50, groundAt: gorge });

test('an arch springs from the terraces either side of the deep cut', () => {
  assert.ok(plan.arch, 'arch');
  assert.ok(plan.arch.startS > 100 && plan.arch.startS < 140, `springs at ${plan.arch.startS}`);
  assert.ok(plan.arch.endS > 180 && plan.arch.endS < 215, `springs at ${plan.arch.endS}`);
  // Each springing sits on the ground and the crown reaches the deck's underside.
  assert.ok(Math.abs(plan.arch.heightAt(plan.arch.startS) - gorge(plan.arch.startS)) < 0.5);
  assert.ok(Math.abs(plan.arch.heightAt(plan.arch.endS) - gorge(plan.arch.endS)) < 0.5);
  const crown = plan.arch.heightAt((plan.arch.startS + plan.arch.endS) / 2);
  assert.ok(crown < 50 - BRIDGE.girderDepth && crown > 50 - BRIDGE.girderDepth - 2, `crown ${crown}`);
});

test('piers stand on the ground outside the arch, spandrel columns on the arch', () => {
  assert.ok(plan.piers.length >= 3);
  for (const pier of plan.piers) {
    assert.ok(pier.s <= plan.arch.startS - BRIDGE.archMargin || pier.s >= plan.arch.endS + BRIDGE.archMargin, `pier at ${pier.s} in the arch span`);
    assert.ok(pier.bottom <= gorge(pier.s), 'pier reaches the ground');
    assert.equal(pier.top, 50 - BRIDGE.girderDepth);
  }
  // Spans between neighbouring piers on the same side of the arch stay within the pier spacing.
  for (let i = 1; i < plan.piers.length; i++) {
    const [a, b] = [plan.piers[i - 1].s, plan.piers[i].s];
    if (a < plan.arch.startS && b > plan.arch.endS) continue;
    assert.ok(b - a <= BRIDGE.pierSpacing + 1, `pier gap ${b - a}`);
  }
  assert.ok(plan.spandrels.length >= 4);
  for (const column of plan.spandrels) {
    assert.ok(column.s > plan.arch.startS && column.s < plan.arch.endS);
    assert.ok(Math.abs(column.bottom - plan.arch.heightAt(column.s)) < 1e-6);
  }
});

test('lamp posts alternate sides about every 30 m along the deck', () => {
  assert.ok(plan.lamps.length >= 9);
  for (let i = 1; i < plan.lamps.length; i++) {
    assert.notEqual(plan.lamps[i].side, plan.lamps[i - 1].side);
    assert.ok(Math.abs(plan.lamps[i].s - plan.lamps[i - 1].s - BRIDGE.lampSpacing / 2) < 1e-6);
  }
});

test('a shallow crossing gets piers only, and none where the deck is near the ground', () => {
  const shallow = planBridge({ start: 0, end: 200, deckAt: () => 10, groundAt: (s) => (s < 20 || s > 180 ? 9 : 0) });
  assert.equal(shallow.arch, null);
  assert.ok(shallow.piers.length >= 4);
  for (const pier of shallow.piers) assert.ok(pier.s > 20 && pier.s < 180);
});

test('the real bridge spans its section with a closed, outward-facing structure', () => {
  const track = createTrack();
  const terrain = createTerrain(createRoad({ track }));
  const bridge = createBridge({ track, heightAt: terrain.heightAt });
  const section = track.sections.find((s) => s.kind === 'bridge');
  assert.ok(bridge.plan.arch, 'the gorge gets an arch');
  assert.ok(bridge.plan.piers.length >= 4);
  for (const pier of bridge.plan.piers) assert.ok(pier.s > section.start && pier.s < section.end);
  const mesh = bridge.group.getObjectByName('bridgeStructure');
  assert.ok(mesh.layers.isEnabled(LAYER.SHADOW_CASTER) && mesh.layers.isEnabled(LAYER.MIRROR));
  for (const child of bridge.group.children) {
    assert.ok(windingAgreement(child.geometry) > 0.999, `${child.name} winding ${windingAgreement(child.geometry)}`);
  }
  // A handful of draws for the whole bridge.
  assert.ok(bridge.group.children.length <= 3);
});

test('the balustrade divides each side into even bays between posts, lamp pedestals among them', () => {
  const lamps = plan.lamps;
  const balustrade = planBalustrade(plan);
  for (const side of [1, -1]) {
    const { posts, balusters } = balustrade[side > 0 ? 'right' : 'left'];
    assert.equal(posts[0].s, plan.start);
    assert.equal(posts[posts.length - 1].s, plan.end);
    for (let i = 1; i < posts.length; i++) {
      assert.ok(posts[i].s > posts[i - 1].s);
      assert.ok(posts[i].s - posts[i - 1].s <= BALUSTRADE.postSpacing + 1e-9, `bay ${posts[i].s - posts[i - 1].s}`);
    }
    // Every lamp on this side stands on a pedestal post.
    for (const lamp of lamps.filter((candidate) => candidate.side === side)) {
      assert.ok(posts.some((post) => post.pedestal && Math.abs(post.s - lamp.s) < 1e-9), `lamp at ${lamp.s}`);
    }
    // No baluster runs into a post, and neighbours keep the pitch.
    for (const baluster of balusters) {
      for (const post of posts) {
        const clearance = Math.abs(baluster - post.s) - post.halfWidth - BALUSTRADE.balusterHalfWidth;
        assert.ok(clearance > 0, `baluster at ${baluster} hits the post at ${post.s}`);
      }
    }
    for (let i = 1; i < balusters.length; i++) assert.ok(balusters[i] - balusters[i - 1] >= BALUSTRADE.pitch - 1e-9);
    assert.ok(balusters.length > (plan.end - plan.start) / BALUSTRADE.pitch * 0.7, 'the bays are filled');
  }
});

test('the parapet face the car meets is where its collider stands', () => {
  const track = createTrack();
  const section = track.sections.find((s) => s.kind === 'bridge');
  const bounds = track.boundsAt((section.start + section.end) / 2);
  assert.equal(bounds.kind, 'parapet');
  assert.ok(Math.abs(bounds.right - PARAPET_FACE) < 1e-9 && Math.abs(bounds.left - PARAPET_FACE) < 1e-9, `${bounds.left} ${bounds.right}`);
});

test('nothing grows on the bridge deck, but the gorge beside it stays open to planting', () => {
  const track = createTrack();
  const terrain = createTerrain(createRoad({ track }));
  const bridge = createBridge({ track, heightAt: terrain.heightAt });
  const section = track.sections.find((s) => s.kind === 'bridge');
  const offset = (s, lateral) => {
    const p = track.pointAt(s);
    const t = track.tangentAt(s);
    const inv = 1 / Math.hypot(t.x, t.z);
    // track.project's lateral axis is (-tz, tx).
    return { x: p.x - t.z * inv * lateral, z: p.z + t.x * inv * lateral };
  };
  for (let s = section.start + 2; s < section.end - 2; s += 7) {
    for (const lateral of [-5.6, -2, 0, 3, 5.6]) {
      const { x, z } = offset(s, lateral);
      assert.ok(bridge.keepsClear(x, z), `deck at s=${s.toFixed(0)} lateral ${lateral}`);
    }
    const beside = offset(s, 20);
    assert.ok(!bridge.keepsClear(beside.x, beside.z), `gorge beside s=${s.toFixed(0)}`);
  }
  const before = offset(section.start - 40, 0);
  assert.ok(!bridge.keepsClear(before.x, before.z), 'the approach road is not the bridge');
});

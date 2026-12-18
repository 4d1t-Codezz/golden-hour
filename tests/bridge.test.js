import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrack } from '../src/world/track.js';
import { createRoad } from '../src/world/road.js';
import { createTerrain } from '../src/world/terrain.js';
import { LAYER } from '../src/render/sharedLighting.js';
import { BRIDGE, createBridge, planBridge } from '../src/world/bridge.js';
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
  assert.ok(windingAgreement(mesh.geometry) > 0.999, `winding ${windingAgreement(mesh.geometry)}`);
  // A handful of draws for the whole bridge.
  assert.ok(bridge.group.children.length <= 3);
});

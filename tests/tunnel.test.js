import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createTrack } from '../src/world/track.js';
import { createRoad } from '../src/world/road.js';
import { createTerrain } from '../src/world/terrain.js';
import { LAYER, sharedUniforms } from '../src/render/sharedLighting.js';
import {
  describeTunnel,
  openingMargin,
  tunnelSkyVisibility,
  tunnelSunVisibility,
} from '../src/render/tunnelGlsl.js';
import { NICHE, TUNNEL_ADAPTATION, adaptTowards, createTunnel, planTunnelFittings, tubeStations } from '../src/world/tunnel.js';
import { PART, PartGeometryBuilder, mirrorSegments, vaultSegments } from '../src/world/structureGeometry.js';
import { windingAgreement } from './geometryAssert.js';

const track = createTrack();
const road = createRoad({ track });
const terrain = createTerrain(road);
const tunnel = track.tunnels[0];
const described = describeTunnel(tunnel);

/** World point at `along` metres into the tunnel, `lateral` right of travel, `height` above the road. */
function inside(along, lateral = 0, height = 1) {
  const p = track.pointAt(tunnel.start + along);
  const t = track.tangentAt(tunnel.start + along);
  return [p.x - t.z * lateral, p.y + height, p.z + t.x * lateral];
}

test('the portal opening is the tube profile: walls to the springing, then the vault', () => {
  assert.ok(openingMargin(0, 3, 6, 7) > 2.9);
  assert.ok(openingMargin(6.4, 2, 6, 7) < 0);
  assert.ok(openingMargin(0, 7.3, 6, 7) < 0);
  // A vault corner: inside the walls' rectangle but outside the ellipse.
  assert.ok(openingMargin(5.5, 6.5, 6, 7) < 0);
});

test('the sky fades with depth into the tube and stays open outside it', () => {
  assert.equal(tunnelSkyVisibility([described], ...inside(-10)), 1);
  assert.ok(tunnelSkyVisibility([described], ...inside(230)) < 0.01, 'deep inside');
  const nearPortal = tunnelSkyVisibility([described], ...inside(4));
  assert.ok(nearPortal > 0.5 && nearPortal < 1, `near the portal ${nearPortal}`);
  // The hillside above the tube is open ground, not tunnel.
  assert.equal(tunnelSkyVisibility([described], ...inside(230, 0, 25)), 1);
  // Beside the tube, beyond its walls.
  assert.equal(tunnelSkyVisibility([described], ...inside(230, 12, 1)), 1);
});

test('the sun is blocked inside except where it shines straight in through a portal', () => {
  const sun = sharedUniforms.uSunDir.value;
  assert.equal(tunnelSunVisibility([described], sun, ...inside(230, 0, 0.5)), 0);
  assert.equal(tunnelSunVisibility([described], sun, ...inside(-5, 0, 0.5)), 1);
  // A low sun along the tunnel axis reaches a little way in at the portal it faces.
  const along = { x: described.axisX * 0.94, y: 0.34, z: described.axisZ * 0.94 };
  const length = tunnel.end - tunnel.start;
  assert.ok(tunnelSunVisibility([described], along, ...inside(length - 4, 0, 0.2)) > 0.9, 'just inside the exit');
  assert.equal(tunnelSunVisibility([described], along, ...inside(length - 40, 0, 0.2)), 0);
});

test('exposure adapts slowly going in and faster coming out', () => {
  let level = 0;
  for (let i = 0; i < 30; i++) level = adaptTowards(level, 1, 1 / 60);
  const afterHalfSecondIn = level;
  assert.ok(afterHalfSecondIn > 0.2 && afterHalfSecondIn < 0.5, `in ${afterHalfSecondIn}`);
  level = 1;
  for (let i = 0; i < 30; i++) level = adaptTowards(level, 0, 1 / 60);
  assert.ok(1 - level > afterHalfSecondIn, 'coming out is faster');
});

test('lamps line both sides of the vault the whole way through, under the vault', () => {
  const plan = planTunnelFittings(tunnel);
  const length = tunnel.end - tunnel.start;
  assert.ok(plan.lamps.length >= Math.floor(length / 9) * 2);
  for (const lamp of plan.lamps) {
    assert.ok(lamp.along >= 0 && lamp.along <= length);
    assert.ok(lamp.height > 5.5 && lamp.height < tunnel.profile.height);
  }
  assert.ok(plan.fans.length >= 2);
  for (const fan of plan.fans) assert.ok(fan.height - 0.55 > 4.5, 'fans clear any car');
  assert.ok(plan.signs.length >= 2);
});

test('emergency niches alternate sides clear of the portals, each with a phone sign over it', () => {
  const plan = planTunnelFittings(tunnel);
  const length = tunnel.end - tunnel.start;
  assert.ok(plan.niches.length >= 2);
  for (let i = 0; i < plan.niches.length; i++) {
    const niche = plan.niches[i];
    assert.ok(niche.along > 20 && niche.along + NICHE.length < length - 20, `niche at ${niche.along}`);
    if (i > 0) assert.equal(niche.side, -plan.niches[i - 1].side);
    const sos = plan.sosSigns[i];
    assert.equal(Math.sign(sos.lateral), niche.side);
    assert.ok(sos.along > niche.along && sos.along < niche.along + NICHE.length);
    assert.ok(sos.height > NICHE.top, 'the sign hangs above the opening');
  }
  // Escape signs never crowd a niche, and every kerb has guide lights the whole way.
  for (const sign of plan.signs) {
    for (const niche of plan.niches) assert.ok(Math.abs(sign.along - (niche.along + NICHE.length / 2)) >= 6);
  }
  for (const side of [1, -1]) {
    const lights = plan.guideLights.filter((light) => light.side === side);
    assert.ok(lights.length >= Math.floor(length / 12.5));
  }
});

test('the tube is swept at every niche end so its openings have square edges', () => {
  const niches = [{ along: 75, side: 1 }];
  const stations = tubeStations(100, niches);
  assert.equal(stations[0], 0);
  assert.equal(stations[stations.length - 1], 100);
  assert.ok(stations.includes(75) && stations.includes(75 + NICHE.length));
  for (let i = 1; i < stations.length; i++) {
    assert.ok(stations[i] > stations[i - 1]);
    assert.ok(stations[i] - stations[i - 1] <= 4 + 1e-9);
  }
});

test('createTunnel lights the shared uniforms and builds a tube that reflects and casts', () => {
  const built = createTunnel({ track, heightAt: terrain.heightAt });
  assert.equal(sharedUniforms.uTunnelCount.value, 1);
  assert.ok(Math.abs(sharedUniforms.uTunnelAxis.value[0].z - described.length) < 1e-6);
  assert.ok(built.tunnelFactorAt(...inside(230)) > 0.99);
  assert.equal(built.tunnelFactorAt(...inside(-20)), 0);
  const structure = built.group.getObjectByName('tunnelStructure');
  assert.ok(structure.layers.isEnabled(LAYER.MIRROR) && structure.layers.isEnabled(LAYER.SHADOW_CASTER));
  const box = structure.geometry.boundingBox;
  for (const end of [tunnel.from, tunnel.to]) {
    assert.ok(box.containsPoint(new THREE.Vector3(end.x, end.y + 3, end.z)), 'tube spans portal to portal');
  }
  // Exposure opens up (to within 5% of the full gain) when the camera sits deep inside.
  let scale = 1;
  for (let i = 0; i < 300; i++) scale = built.update({ x: inside(230)[0], y: inside(230)[1], z: inside(230)[2] }, 1 / 60);
  assert.ok(TUNNEL_ADAPTATION.gain > 0.2);
  assert.ok(scale > 1 + 0.95 * TUNNEL_ADAPTATION.gain);
});

test('swept faces wind toward their normals, also when mirrored and flipped', () => {
  const frames = [0, 4].map((along) => ({
    origin: new THREE.Vector3(0, 0, along),
    // Travelling +z, right of travel is -x.
    right: new THREE.Vector3(-1, 0, 0),
    along,
  }));
  const right = [{ a: [5, 0], b: [6, 0], part: PART.WALKWAY }, ...vaultSegments(6, 3.5, 7, 4, PART.SOOT)];
  for (const [profile, flip] of [
    [[...right, ...mirrorSegments(right)], false],
    [[{ a: [8, 0], b: [8, 8], part: PART.CONCRETE }], true],
  ]) {
    const builder = new PartGeometryBuilder();
    builder.sweep(frames, profile, { flip });
    const p = builder.positions;
    const n = builder.normals;
    for (let v = 0; v < p.length; v += 9) {
      const a = new THREE.Vector3(p[v], p[v + 1], p[v + 2]);
      const b = new THREE.Vector3(p[v + 3], p[v + 4], p[v + 5]);
      const c = new THREE.Vector3(p[v + 6], p[v + 7], p[v + 8]);
      const face = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
      assert.ok(face.dot(new THREE.Vector3(n[v], n[v + 1], n[v + 2])) > 0, 'winding matches normal');
    }
  }
  // Inner faces point into the tube: the walkway up, the vault toward the axis.
  const builder = new PartGeometryBuilder();
  builder.sweep(frames, right);
  assert.ok(builder.normals[1] > 0.99);
});

test('every tunnel face (tube, headwalls, wing walls) winds toward its normal', () => {
  const built = createTunnel({ track, heightAt: terrain.heightAt });
  for (const mesh of built.group.children) {
    assert.ok(windingAgreement(mesh.geometry) > 0.999, `${mesh.name} ${windingAgreement(mesh.geometry)}`);
  }
});

test('nothing is planted over the tube or its approach cuttings', () => {
  const built = createTunnel({ track, heightAt: terrain.heightAt });
  const [tunnel] = built.tunnels;
  const at = (along, lateral) => [
    tunnel.from.x + tunnel.axisX * along - tunnel.axisZ * lateral,
    tunnel.from.z + tunnel.axisZ * along + tunnel.axisX * lateral,
  ];
  assert.ok(built.keepsClear(...at(tunnel.length / 2, 0)));
  assert.ok(built.keepsClear(...at(tunnel.length / 2, 6)));
  assert.ok(built.keepsClear(...at(-8, -5)), 'approach cutting');
  assert.ok(!built.keepsClear(...at(tunnel.length / 2, 25)), 'the hillside beside the tube');
  assert.ok(!built.keepsClear(...at(-60, 0)), 'the open road well before the portal');
});

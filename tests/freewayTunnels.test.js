import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { exitWidthAt } from '../src/world/houstonExits.js';
import { FREEWAY_TUNNELS, createFreewayTunnels, flickerAt, tunnelNear } from '../src/world/freewayTunnels.js';
import { LINING } from '../src/world/tunnelMaterial.js';
import { BORE, LAMP_GLASS, ONCOMING_BORE } from '../src/world/tunnelProfile.js';
import { CLEARANCE } from '../src/world/tunnelSigns.js';
import { sharedUniforms } from '../src/render/sharedLighting.js';
import { TUNNEL_LIGHTING, archHeightAt } from '../src/render/tunnelGlsl.js';
import { windingAgreement } from './geometryAssert.js';

const track = createHoustonTrack();
const tunnels = createFreewayTunnels(track, null);
/** The inside and the portals of a tunnel. */
const partsOf = (index) => tunnels.group.children.slice(index * 2, index * 2 + 2);
function update(s) {
  const p = track.lanePose(s, 3.7);
  tunnels.update({ x: p.x, y: p.y + 1.5, z: p.z }, 0.016);
  return p;
}

test('every freeway tunnel is long, clear of exits and straight enough for its lighting', () => {
  assert.ok(FREEWAY_TUNNELS.length >= 3);
  for (const { start, end } of FREEWAY_TUNNELS) {
    assert.ok(end - start >= 500);
    const a = track.lanePose(start, 0);
    const b = track.lanePose(end, 0);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    for (let s = start; s <= end; s += 10) {
      assert.equal(exitWidthAt(s), 0);
      const p = track.lanePose(s, 0);
      const offAxis = Math.abs((p.x - a.x) * (b.z - a.z) - (p.z - a.z) * (b.x - a.x)) / length;
      assert.ok(offAxis < 1.2, `${offAxis.toFixed(2)} m off axis at ${s}`);
    }
  }
});

test('tunnelNear covers the tunnel and the margin asked for, and nothing else', () => {
  const { start, end } = FREEWAY_TUNNELS[0];
  assert.ok(tunnelNear(start) && tunnelNear(end) && tunnelNear(start - 10, 20));
  assert.ok(!tunnelNear(start - 10) && !tunnelNear(end + 30, 20));
});

test('the structure leaves the lanes and the height given on its clearance sign free', () => {
  for (const { geometry } of tunnels.group.children) {
    const tube = geometry.getAttribute('tube');
    for (let i = 0; i < tube.count; i++) {
      const [lateral, height] = [tube.getY(i), tube.getZ(i)];
      assert.ok(Math.abs(lateral) >= 10.6 || height > CLEARANCE.metres, `corner at ${lateral}, ${height}`);
    }
  }
  assert.equal(CLEARANCE.text, '15\'-6"');
  assert.ok(CLEARANCE.metres >= 15.5 * 0.3048 - 0.005);
});

test('every part lies where the track puts it', () => {
  FREEWAY_TUNNELS.forEach(({ start }, index) => {
    for (const { geometry } of partsOf(index)) {
      const [position, tube] = [geometry.getAttribute('position'), geometry.getAttribute('tube')];
      for (let i = 0; i < position.count; i += 97) {
        const [along, lateral, height] = [tube.getX(i), tube.getY(i), tube.getZ(i)];
        const p = track.lanePose(start + along, lateral);
        const off = Math.hypot(position.getX(i) - p.x, position.getY(i) - track.roadHeightAt(start + along) - height, position.getZ(i) - p.z);
        assert.ok(off < 0.01, `${off.toFixed(3)} m off at ${start + along}`);
      }
    }
  });
});

test('every face is wound to be seen from the side its normal points to', () => {
  for (const { geometry } of partsOf(0)) {
    const { array: index } = geometry.index;
    const [tube, facing] = [geometry.getAttribute('tube'), geometry.getAttribute('facing')];
    const corners = { position: [], normal: [] };
    for (const i of index) {
      corners.position.push(tube.getY(i), tube.getZ(i), -tube.getX(i));
      corners.normal.push(facing.getY(i), facing.getZ(i), -facing.getX(i));
    }
    const plain = new THREE.BufferGeometry();
    for (const [name, values] of Object.entries(corners)) plain.setAttribute(name, new THREE.Float32BufferAttribute(values, 3));
    assert.equal(windingAgreement(plain), 1);
  }
});

test('the glass of every lamp hangs where the light model puts the lamp', () => {
  const { geometry } = partsOf(0)[0];
  const [tube, surface] = [geometry.getAttribute('tube'), geometry.getAttribute('surface')];
  const heights = new Map([[BORE, Infinity], [ONCOMING_BORE, Infinity]]);
  for (let i = 0; i < tube.count; i++) {
    if (surface.getZ(i) !== LINING.GLASS) continue;
    const bore = tube.getY(i) > -13 ? BORE : ONCOMING_BORE;
    const middle = (Math.floor(tube.getX(i) / TUNNEL_LIGHTING.lampSpacing) + 0.5) * TUNNEL_LIGHTING.lampSpacing;
    assert.ok(Math.abs(tube.getX(i) - middle) <= LAMP_GLASS.halfLength + 1e-3);
    const fromRow = Math.abs(Math.abs(tube.getY(i) - bore.centre) - sharedUniforms.uTunnelLampLateral.value);
    assert.ok(fromRow <= LAMP_GLASS.halfWidth + 1e-3);
    heights.set(bore, Math.min(heights.get(bore), tube.getZ(i)));
  }
  for (const [bore, height] of heights) {
    const vault = archHeightAt(sharedUniforms.uTunnelLampLateral.value, (bore.right - bore.left) / 2, bore.ceiling);
    assert.ok(Math.abs(height - (vault - TUNNEL_LIGHTING.lampDrop)) < 1e-3);
  }
});

test('a tunnel takes two draw calls when it is near and none when it is not', () => {
  const { children } = tunnels.group;
  const shownAt = (s) => {
    update(s);
    return children.flatMap(({ visible }, i) => (visible ? [i] : []));
  };
  FREEWAY_TUNNELS.forEach(({ start, end }, index) => assert.deepEqual(shownAt((start + end) / 2), [index * 2, index * 2 + 1]));
  assert.deepEqual(shownAt(13000), []);
});

test('the lighting follows the camera to whichever tunnel it is in and is off in the open', () => {
  for (const { start, end } of FREEWAY_TUNNELS) {
    const p = update((start + end) / 2);
    assert.equal(sharedUniforms.uTunnelCount.value, 2, 'both carriageways are lit');
    assert.ok(tunnels.tunnelFactorAt(p.x, p.y + 1, p.z) > 0.95);
  }
  const open = track.lanePose(13000, 0);
  assert.equal(tunnels.tunnelFactorAt(open.x, open.y + 1, open.z), 0);
  assert.equal(tunnels.update({ x: open.x, y: open.y + 2, z: open.z }, 60), 1);
  assert.equal(sharedUniforms.uTunnelCount.value, 0);
});

test('no tunnel is lit so yellow that paint loses its colour', () => {
  for (const { rows } of FREEWAY_TUNNELS) {
    const [red, , blue] = [0, 1, 2].map((channel) => rows[0][channel] + rows[1][channel]);
    assert.ok(blue / red > 0.5, `blue is ${(blue / red).toFixed(2)} of red`);
  }
});

test('the bad lamp mostly burns steadily and never goes out for good', () => {
  const powers = Array.from({ length: 6000 }, (_, i) => flickerAt(i / 60));
  assert.ok(powers.every((power) => power > 0 && power <= 1));
  const steady = powers.filter((power, i) => i > 0 && power === powers[i - 1]).length / powers.length;
  assert.ok(steady > 0.7, `steady ${steady.toFixed(2)} of the time`);
});

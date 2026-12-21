import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { exitWidthAt } from '../src/world/houstonExits.js';
import { FREEWAY_TUNNELS, createFreewayTunnels, tunnelNear } from '../src/world/freewayTunnels.js';
import { sharedUniforms } from '../src/render/sharedLighting.js';

const track = createHoustonTrack();
const noBlocks = () => {};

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

test('the structure leaves the lanes and the height of a truck clear', () => {
  const blocks = [];
  createFreewayTunnels(track, (s, x, y, w, h) => blocks.push({ s, x, y, w, h }));
  assert.ok(blocks.length > 100);
  for (const { x, y, w, h } of blocks) {
    const reachesLanes = Math.abs(x) - w / 2 < 10.3;
    assert.ok(!reachesLanes || y - h / 2 > 4.6, `block at ${x}, ${y}`);
  }
});

test('the lighting follows the camera to whichever tunnel it is in and is off in the open', () => {
  const tunnels = createFreewayTunnels(track, noBlocks);
  for (const { start, end } of FREEWAY_TUNNELS) {
    const p = track.lanePose((start + end) / 2, 3.7);
    tunnels.update({ x: p.x, y: p.y + 1.5, z: p.z }, 0.016);
    assert.equal(sharedUniforms.uTunnelCount.value, 1);
    assert.ok(tunnels.tunnelFactorAt(p.x, p.y + 1, p.z) > 0.95);
  }
  const open = track.lanePose(13000, 0);
  assert.equal(tunnels.tunnelFactorAt(open.x, open.y + 1, open.z), 0);
  assert.equal(tunnels.update({ x: open.x, y: open.y + 2, z: open.z }, 60), 1);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roadBend } from '../src/world/lampStreaksGlsl.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';

test('lamps seen along a curve lie where the road takes them, not on a straight line ahead', () => {
  const track = createHoustonTrack();
  let off = 0;
  let offStraight = 0;
  for (let i = 0; i < track.count; i += 40) {
    const s = i * (track.length / track.count);
    const here = track.lanePose(s, 0);
    for (const reach of [-168, -112, -56, 56, 112, 168]) {
      const lamp = track.lanePose((s + reach + track.length) % track.length, 0);
      // Right of travel is (-forward.z, forward.x).
      const sideways = (lamp.x - here.x) * -Math.cos(here.heading) + (lamp.z - here.z) * Math.sin(here.heading);
      const [ahead, behind] = roadBend(track, i);
      const expected = 0.5 * (reach > 0 ? ahead : behind) * reach * reach;
      off += Math.abs(sideways - expected);
      offStraight += Math.abs(sideways);
    }
  }
  // One curvature cannot describe a straight that runs into a bend, so some of the offset remains.
  assert.ok(off < 0.2 * offStraight, `${((100 * off) / offStraight).toFixed(0)} % of the offset is left`);
});

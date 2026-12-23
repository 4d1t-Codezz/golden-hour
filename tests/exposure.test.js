import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPOSURE_BLEND_METRES,
  SECTION_EXPOSURE,
  createSectionExposure,
  sectionExposureAt,
} from '../src/render/exposure.js';
import { toneMap } from '../src/render/sharedLighting.js';

const SECTIONS = [
  { kind: 'forest', start: 0, end: 1000 },
  { kind: 'bridge', start: 1000, end: 1500 },
  { kind: 'town', start: 1500, end: 2000 },
];
const LENGTH = 2000;

test('the middle of a section uses that section exposure', () => {
  assert.equal(sectionExposureAt(SECTIONS, LENGTH, 500), SECTION_EXPOSURE.forest);
  assert.equal(sectionExposureAt(SECTIONS, LENGTH, 1250), SECTION_EXPOSURE.bridge);
});

test('shaded forest is exposed brighter than the open bridge', () => {
  assert.ok(SECTION_EXPOSURE.forest > SECTION_EXPOSURE.bridge);
});

test('neighbouring sections cross-fade continuously across their boundary', () => {
  const half = EXPOSURE_BLEND_METRES / 2;
  const before = sectionExposureAt(SECTIONS, LENGTH, 1000 - 1e-6);
  const after = sectionExposureAt(SECTIONS, LENGTH, 1000);
  assert.ok(Math.abs(before - after) < 1e-6);
  const midpoint = (SECTION_EXPOSURE.forest + SECTION_EXPOSURE.bridge) / 2;
  assert.ok(Math.abs(after - midpoint) < 1e-6);
  assert.equal(sectionExposureAt(SECTIONS, LENGTH, 1000 - half - 1), SECTION_EXPOSURE.forest);
  assert.equal(sectionExposureAt(SECTIONS, LENGTH, 1000 + half + 1), SECTION_EXPOSURE.bridge);
  // Monotonic through the blend.
  let previous = Infinity;
  for (let s = 1000 - half; s <= 1000 + half; s += 5) {
    const value = sectionExposureAt(SECTIONS, LENGTH, s);
    assert.ok(value <= previous + 1e-9);
    previous = value;
  }
});

test('the blend wraps across the start line', () => {
  const atLine = sectionExposureAt(SECTIONS, LENGTH, 0);
  const justBefore = sectionExposureAt(SECTIONS, LENGTH, LENGTH - 1e-6);
  assert.ok(Math.abs(atLine - justBefore) < 1e-6);
  assert.ok(Math.abs(atLine - (SECTION_EXPOSURE.forest + SECTION_EXPOSURE.town) / 2) < 1e-6);
  assert.equal(sectionExposureAt(SECTIONS, LENGTH, -500), sectionExposureAt(SECTIONS, LENGTH, 1500));
});

test('the smoothed exposure eases toward the new section instead of snapping', () => {
  let s = 500;
  const track = { sections: SECTIONS, length: LENGTH, project: () => ({ s }) };
  const exposure = createSectionExposure(track);
  const position = { x: 0, z: 0 };
  assert.equal(exposure.update(position, 1 / 60), SECTION_EXPOSURE.forest);
  // Drive from the forest onto the bridge at 30 m/s.
  let value = SECTION_EXPOSURE.forest;
  let justPastBlend = null;
  for (let i = 1; i <= 1800; i++) {
    s = 500 + i * 0.5;
    value = exposure.update(position, 1 / 60);
    if (s === 1100) justPastBlend = value;
  }
  // The spatial blend is complete by s = 1060, but the eye is still catching up.
  assert.ok(justPastBlend > SECTION_EXPOSURE.bridge + 0.005, 'eases in over time');
  assert.ok(Math.abs(value - SECTION_EXPOSURE.bridge) < 1e-3);
});

test('a reset far along the track snaps the exposure', () => {
  let s = 500;
  const track = { sections: SECTIONS, length: LENGTH, project: () => ({ s }) };
  const exposure = createSectionExposure(track);
  const position = { x: 0, z: 0 };
  exposure.update(position, 1 / 60);
  s = 1250;
  assert.equal(exposure.update(position, 1 / 60), SECTION_EXPOSURE.bridge);
});

test('tone curve maps black to black, stays below white and rises monotonically', () => {
  assert.deepEqual(toneMap([0, 0, 0]).map((v) => Math.round(v * 1000)), [0, 0, 0]);
  let previous = -1;
  for (let x = 0; x <= 64; x += 0.05) {
    const [r, g, b] = toneMap([x, x, x]);
    assert.ok(r <= 1 && g <= 1 && b <= 1);
    assert.ok(g >= previous - 1e-9);
    previous = g;
  }
  // A long shoulder: bright highlights still separate instead of clipping flat.
  assert.ok(toneMap([4, 4, 4])[1] < toneMap([8, 8, 8])[1]);
  // Mid-grey (with the 1/0.6 pre-scale folded into the exposure) lands near display mid-grey.
  const mid = toneMap([0.18 / 0.6, 0.18 / 0.6, 0.18 / 0.6])[1];
  assert.ok(mid > 0.16 && mid < 0.26, `mid-grey mapped to ${mid}`);
});

test('sunlit silver paint stays apart from white paint, and shade stays as light as it was', () => {
  // Scene values of paint facing the midday sun and in the shade, at the exposure for full sun.
  const display = (value) => 255 * toneMap([value, value, value])[1] ** (1 / 2.2);
  const [silver, white, silverInShade] = [1.22, 2.6, 0.175].map(display);
  assert.ok(white < 240 && white - silver > 22, `silver ${silver.toFixed(0)}, white ${white.toFixed(0)}`);
  assert.ok(silverInShade > 92, `silver in the shade ${silverInShade.toFixed(0)}`);
});

test('tone curve keeps a saturated colour saturated in the mid-tones', () => {
  const [r, g, b] = toneMap([0.1, 0.4, 0.05]);
  assert.ok(g > r * 2 && g > b * 2);
});

// Perceptual hue angle (Oklab, degrees) of a linear-light colour.
function perceptualHue([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const yellowBlue = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return ((Math.atan2(yellowBlue, a) * 180) / Math.PI + 360) % 360;
}

test('tone curve keeps the hue of a saturated orange from shadow to sunlit highlight', () => {
  // The livery's orange accent swatch (#f08a00) in linear light. A per-channel curve saturates
  // red first while green keeps climbing, so sunlit orange used to drift toward yellow.
  const orange = [0.871, 0.254, 0.0];
  const sourceHue = perceptualHue(orange);
  for (const intensity of [0.1, 0.3, 1, 2, 4, 6, 8]) {
    const mapped = toneMap(orange.map((v) => v * intensity));
    const hue = perceptualHue(mapped);
    assert.ok(Math.abs(hue - sourceHue) < 4, `orange x${intensity}: hue ${hue.toFixed(1)} vs ${sourceHue.toFixed(1)}`);
  }
});

test('tone curve keeps the hue of saturated green and blue too', () => {
  for (const colour of [[0.05, 0.4, 0.02], [0.02, 0.09, 0.55], [0.48, 0.006, 0.012]]) {
    const sourceHue = perceptualHue(colour);
    for (const intensity of [0.5, 2, 5]) {
      const hue = perceptualHue(toneMap(colour.map((v) => v * intensity)));
      const difference = Math.min(Math.abs(hue - sourceHue), 360 - Math.abs(hue - sourceHue));
      assert.ok(difference < 4, `${colour} x${intensity}: hue ${hue.toFixed(1)} vs ${sourceHue.toFixed(1)}`);
    }
  }
});

test('tone curve still burns extreme highlights toward white', () => {
  // A sun glint off orange paint should read as a near-white hot spot, not a flat orange disc.
  const [r, g, b] = toneMap([0.871 * 200, 0.254 * 200, 0]);
  assert.ok(Math.min(r, g, b) > 0.75, `glint mapped to ${[r, g, b].map((v) => v.toFixed(2))}`);
  // ...while sunlit paint stays clearly coloured.
  const [sr, sg, sb] = toneMap([0.871 * 5, 0.254 * 5, 0]);
  assert.ok(sb < 0.3 * sr && sg < 0.75 * sr, `sunlit orange mapped to ${[sr, sg, sb].map((v) => v.toFixed(2))}`);
});

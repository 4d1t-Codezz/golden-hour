import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PROBE_FACE_ORDER,
  PROBE_FACES_PER_FRAME_BY_TIER,
  PROBE_SIZE_BY_TIER,
  prefilterLevels,
  prefilterMaxLod,
  sampledLevels,
} from '../src/render/probe.js';
import { MIRROR_SCALE_BY_TIER } from '../src/render/mirror.js';

const TIERS = ['low', 'auto', 'high', 'ultra'];

test('prefiltered levels run from a sharp mirror down to a fully rough 1px level', () => {
  const levels = prefilterLevels(256);
  assert.equal(levels.length, 9);
  assert.deepEqual(levels.map((level) => level.size), [256, 128, 64, 32, 16, 8, 4, 2, 1]);
  assert.equal(levels[0].roughness, 0);
  for (let i = 1; i < levels.length; i++) assert.ok(levels[i].roughness >= levels[i - 1].roughness);
  assert.equal(levels.at(-1).roughness, 1);
});

test('full roughness lands on the 8px level, so a bigger probe keeps more sharp levels', () => {
  assert.equal(prefilterMaxLod(256), 5);
  assert.equal(prefilterMaxLod(512), 6);
  assert.equal(prefilterLevels(512)[prefilterMaxLod(512)].size, 8);
  assert.equal(prefilterLevels(512)[prefilterMaxLod(512)].roughness, 1);
});

test('the face schedule covers every face and refreshes the sky face most often', () => {
  assert.deepEqual([...new Set(PROBE_FACE_ORDER)].sort(), [0, 1, 2, 3, 4, 5]);
  const counts = new Map();
  for (const face of PROBE_FACE_ORDER) counts.set(face, (counts.get(face) ?? 0) + 1);
  const skyFace = 2;
  for (const [face, count] of counts) if (face !== skyFace) assert.ok(counts.get(skyFace) > count);
});

test('every quality tier has a probe size, an update rate and a mirror scale that grow with quality', () => {
  for (const tier of TIERS) {
    assert.ok(Number.isInteger(Math.log2(PROBE_SIZE_BY_TIER[tier])), `${tier} probe size is a power of two`);
    assert.ok(PROBE_FACES_PER_FRAME_BY_TIER[tier] >= 1);
    assert.ok(MIRROR_SCALE_BY_TIER[tier] > 0 && MIRROR_SCALE_BY_TIER[tier] <= 1);
  }
  assert.equal(PROBE_SIZE_BY_TIER.auto, 256);
  assert.equal(PROBE_SIZE_BY_TIER.high, 512);
  assert.ok(MIRROR_SCALE_BY_TIER.auto >= 0.5);
  assert.ok(MIRROR_SCALE_BY_TIER.high > MIRROR_SCALE_BY_TIER.auto);
});

test('per-frame updates rewrite only the levels shaders sample, ending at full roughness', () => {
  for (const size of [128, 256, 512]) {
    const live = sampledLevels(size);
    assert.equal(live.at(-1).level, prefilterMaxLod(size));
    assert.equal(live.at(-1).roughness, 1);
    assert.equal(live.at(-1).size, 8);
    assert.deepEqual(live, prefilterLevels(size).slice(0, live.length));
  }
});

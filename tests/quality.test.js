import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_TIERS, budgetScale, DynamicScale, gpuSampleUsable, frameCostSample, CPU_FALLBACK_TARGET_MS } from '../src/core/quality.js';

test('tier budgets match the pixel budgets of the reference renderer', () => {
  assert.equal(QUALITY_TIERS.auto.pixels, 2.1e6);
  assert.equal(QUALITY_TIERS.ultra.pixels, 6.7e6);
});

test('a budget smaller than the display renders below native and lets TAA upscale', () => {
  const scale = budgetScale(2560 * 1440, 2.1e6);
  assert.ok(scale < 1);
  const pixels = 2560 * scale * 1440 * scale;
  assert.ok(pixels <= 2.1e6 * 1.01, `pixels ${pixels}`);
});

test('a budget larger than the display supersamples, capped at 2x', () => {
  assert.equal(budgetScale(1024 * 768, 6.7e6), 2);
});

test('dynamic scale backs off when the GPU is over budget and recovers when under', () => {
  const dynamic = new DynamicScale(1);
  for (let i = 0; i < 30; i++) dynamic.update(25);
  const lowered = dynamic.scale;
  assert.ok(lowered < 1);
  for (let i = 0; i < 200; i++) dynamic.update(4);
  assert.equal(dynamic.scale, 1);
});

test('dynamic scale is quantised so render targets are not reallocated every frame', () => {
  const dynamic = new DynamicScale(1);
  dynamic.update(25);
  assert.equal(Math.round(dynamic.scale * 20), dynamic.scale * 20);
});

test('a GPU reading longer than the frame interval is contention, not this page, and is ignored', () => {
  // At a steady 60 fps the page's own GPU work cannot take 35 ms a frame.
  assert.equal(gpuSampleUsable(35, 16.7), false);
  assert.equal(gpuSampleUsable(11, 16.7), true);
  // A genuinely GPU-bound page runs slower, and then its readings match the frame interval.
  assert.equal(gpuSampleUsable(33, 33.4), true);
  assert.equal(gpuSampleUsable(null, 16.7), false);
});

test('under GPU contention the frame interval decides, measured against the vsync-aware target', () => {
  const scale = new DynamicScale(0.8);
  // A page keeping up with a 60 Hz display may grow back even while the timer reads 35 ms.
  for (let i = 0; i < 200; i++) scale.update(frameCostSample(35, 15, scale.targetMs));
  assert.equal(scale.scale, 0.8);
  // A page that falls well behind the refresh rate shrinks, whatever the timer says.
  for (let i = 0; i < 200; i++) scale.update(frameCostSample(80, 30, scale.targetMs));
  assert.ok(scale.scale < 0.8);
  // Trustworthy readings are used as they are.
  assert.equal(frameCostSample(9, 16.7, 12), 9);
  assert.equal(frameCostSample(null, CPU_FALLBACK_TARGET_MS, 12), 12);
});

test('each tier shows at least as many pixels as it renders, and Ultra shows them all', () => {
  for (const [key, tier] of Object.entries(QUALITY_TIERS)) assert.ok(tier.displayPixels >= tier.pixels, key);
  assert.equal(QUALITY_TIERS.ultra.displayPixels, Infinity);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PixelBudget, QUALITY_TIERS, largestBudget, shownPixels } from '../src/core/quality.js';

const MACBOOK_15 = 2880 * 1864;

test('Ultra may draw every pixel of a 15-inch MacBook and shows them all', () => {
  const largest = largestBudget(QUALITY_TIERS.ultra, MACBOOK_15);
  assert.ok(largest >= MACBOOK_15);
  assert.ok(shownPixels(QUALITY_TIERS.ultra, largest) >= MACBOOK_15);
});

test('a small window is supersampled, at most four times', () => {
  assert.equal(largestBudget(QUALITY_TIERS.ultra, 800 * 600), 4 * 800 * 600);
});

test('where few pixels can be drawn, fewer are shown', () => {
  assert.ok(shownPixels(QUALITY_TIERS.ultra, 1.5e6) < 3e6);
  assert.ok(shownPixels(QUALITY_TIERS.ultra, 1.5e6) >= 1.5e6);
});

test('the size of the canvas changes far less often than the number of pixels drawn', () => {
  const sizes = new Set();
  let steps = 0;
  for (let pixels = 0.7e6; pixels < 5.4e6; pixels *= 1.12, steps++) sizes.add(shownPixels(QUALITY_TIERS.ultra, pixels));
  assert.ok(sizes.size <= steps / 2.5, `${sizes.size} sizes in ${steps} steps`);
});

/** A computer that takes `cost(pixels)` ms for a frame, shown by a 60 Hz screen. */
function play(budget, cost, seconds) {
  const seen = { late: 0, frames: 0, changes: 0 };
  for (let time = 0; time < seconds * 1000;) {
    const before = budget.pixels;
    const frame = Math.ceil(cost(before) / 16.7) * 16.7;
    budget.update(frame);
    time += frame;
    seen.frames++;
    if (frame > 17) seen.late++;
    if (budget.pixels !== before) seen.changes++;
  }
  return seen;
}

test('a fast computer reaches the full budget within seconds, without a late frame', () => {
  const budget = new PixelBudget(5.4e6);
  assert.ok(budget.pixels < 2.5e6, 'it starts small, to start smoothly');
  assert.equal(play(budget, () => 9, 15).late, 0);
  assert.equal(budget.pixels, 5.4e6);
});

test('a computer that cannot draw the full budget settles below its limit and stays smooth', () => {
  const budget = new PixelBudget(5.4e6);
  // In time up to 3.2 million pixels.
  const cost = (pixels) => 3.9 + 4 * pixels / 1e6;
  play(budget, cost, 60);
  const { late, frames, changes } = play(budget, cost, 120);
  assert.ok(budget.pixels > 2.6e6 && budget.pixels <= 3.2e6, `${budget.pixels}`);
  assert.ok(late / frames < 0.003, `${late} of ${frames} late`);
  assert.ok(changes <= 8, `${changes} changes`);
});

test('a computer that slows down as it grows hot is not tried again and again', () => {
  const budget = new PixelBudget(5.4e6);
  let heat = 1;
  const cost = (pixels) => {
    // Heats up above 13 ms of work a frame and cools down below.
    const work = heat * (3.9 + 4 * pixels / 1e6);
    heat = Math.min(1.5, Math.max(1, heat + (work - 13) * 0.0001));
    return work;
  };
  play(budget, cost, 120);
  const { late, frames, changes } = play(budget, cost, 120);
  assert.ok(late / frames < 0.005, `${late} of ${frames} late`);
  assert.ok(changes <= 8, `${changes} changes`);
});

test('when frames begin to take far too long the count falls within a second', () => {
  const budget = new PixelBudget(5.4e6);
  play(budget, () => 9, 15);
  const cost = (pixels) => 10 * pixels / 1e6;
  play(budget, cost, 1);
  assert.ok(cost(budget.pixels) < 34, `${budget.pixels}`);
});

test('a slow start does not keep the picture small', () => {
  const budget = new PixelBudget(5.4e6);
  play(budget, () => 45, 6);
  assert.ok(budget.pixels < 1e6);
  play(budget, () => 9, 25);
  assert.equal(budget.pixels, 5.4e6);
});

test('a few hiccups and time spent in the background change nothing', () => {
  const budget = new PixelBudget(5.4e6);
  play(budget, () => 9, 15);
  for (let i = 0; i < 600; i++) budget.update(i % 60 === 0 ? 34 : 16.7);
  for (let i = 0; i < 10; i++) budget.update(4000);
  assert.equal(budget.pixels, 5.4e6);
});

test('each tier shows at least as many pixels as it renders, and Ultra shows them all', () => {
  for (const [key, tier] of Object.entries(QUALITY_TIERS)) assert.ok(tier.displayPixels >= tier.pixels, key);
  assert.equal(QUALITY_TIERS.ultra.displayPixels, Infinity);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRun, KEPT_RUNS, rankRuns } from '../src/game/run.js';
import { runSummary } from '../src/ui/format.js';

test('a run records its score, best combo, distance and average speed, then starts over', () => {
  const run = createRun();
  run.update(10, 50, { points: 0, chain: 0 });
  run.update(1, 40, { points: 100, chain: 3 });
  run.update(1, 60, { points: 250, chain: 1 });
  assert.deepEqual(run.finish(), { points: 250, combo: 3, distance: 100, time: 2, averageSpeed: 50 });
  assert.equal(run.finish(), null);
});

test('the board keeps the highest valid runs', () => {
  const entry = (points) => ({ points, combo: 1, distance: 1, time: 1, averageSpeed: 1 });
  const ranked = rankRuns([entry(5), { points: 'x' }, null, entry(9), entry(1), entry(3), entry(2)], [entry(7)]);
  assert.deepEqual(ranked.map((run) => run.points), [9, 7, 5, 3, 2]);
  assert.equal(ranked.length, KEPT_RUNS);
  assert.deepEqual(rankRuns('broken'), []);
});

test('a run summary reads in the player\'s units', () => {
  const run = { points: 12340, combo: 8, distance: 1609.344 * 3.2, time: 102.4, averageSpeed: 50 };
  assert.equal(runSummary(run, 'mph'), '12,340 pts · ×8 · 112 mph avg · 3.2 mi · 1:42');
});

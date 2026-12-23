import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as vehicle from '../src/game/vehicle.js';
import { EngineSynth } from '../src/audio/engineSynth.js';
import { driveTraces, engineTraces } from './gt3Reference.js';

const reference = JSON.parse(readFileSync(new URL('./fixtures/gt3-reference.json', import.meta.url), 'utf8'));

/** The fixture keeps 11 digits; the slack covers that rounding and nothing a player could notice. */
function assertSame(actual, expected, path) {
  if (Array.isArray(expected)) {
    assert.equal(actual.length, expected.length, path);
    expected.forEach((value, i) => assertSame(actual[i], value, `${path}[${i}]`));
  } else assert.ok(Math.abs(actual - expected) <= 1e-8 * Math.max(1, Math.abs(expected)), `${path}: ${actual}, recorded ${expected}`);
}

test('the GT3 RS drives exactly as recorded before other cars got their own specification', () => {
  const traces = driveTraces(vehicle);
  for (const name of Object.keys(reference.drive)) assertSame(traces[name], reference.drive[name], name);
});

test('the GT3 RS engine sounds exactly as last recorded, whatever happens to the other engines', () => {
  const traces = engineTraces(() => new EngineSynth(48000));
  for (const name of Object.keys(reference.engine)) assertSame(traces[name], reference.engine[name], name);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createExposureMeter, meterKeyCode, meterKeyFromCode } from '../src/render/exposureMeter.js';

test('a scene key survives the trip through its 8-bit code within a few percent', () => {
  for (const key of [0.0002, 0.003, 0.05, 0.16, 0.9, 6]) {
    const back = meterKeyFromCode(meterKeyCode(key));
    assert.ok(Math.abs(back - key) / key < 0.03, `${key} came back as ${back}`);
  }
});

test('keys outside the coded range end at its limits', () => {
  assert.equal(meterKeyCode(1e-9), 0);
  assert.equal(meterKeyCode(1e6), 255);
});

/** A WebGL context whose occlusion queries answer `code` bit by bit, once `finish()` was called. */
function fakeGpu() {
  const gl = {
    ANY_SAMPLES_PASSED: 1,
    QUERY_RESULT_AVAILABLE: 2,
    QUERY_RESULT: 3,
    code: 0,
    finished: false,
    started: 0,
    waited: false,
    createQuery: () => ({}),
    beginQuery(_, query) {
      query.bit = gl.started++ % 8;
      query.code = gl.code;
    },
    endQuery() {},
    getQueryParameter(query, what) {
      if (what === gl.QUERY_RESULT_AVAILABLE) return gl.finished;
      if (!gl.finished) gl.waited = true;
      return (query.code >> query.bit) & 1;
    },
  };
  return gl;
}

test('the meter reports the measured key later, and never waits for the graphics chip', () => {
  const gl = fakeGpu();
  const readings = [];
  const eye = { epoch: 7, measureKey: (key, epoch) => readings.push([key, epoch]) };
  const meter = createExposureMeter({ getContext: () => gl }, { render() {} }, eye);
  gl.code = meterKeyCode(0.05);
  meter.measure(null, false);
  eye.epoch = 8;
  meter.measure(null, false);
  meter.measure(null, false);
  assert.deepEqual(readings, [], 'nothing is known yet');
  assert.equal(gl.started, 8, 'one measurement at a time');
  gl.finished = true;
  meter.measure(null, false);
  assert.equal(readings.length, 1);
  assert.ok(Math.abs(readings[0][0] - 0.05) < 0.002, `${readings[0][0]}`);
  assert.equal(readings[0][1], 7, 'tagged with the moment it was taken');
  assert.equal(gl.waited, false);
  assert.equal(gl.started, 16, 'and the next measurement is under way');
});

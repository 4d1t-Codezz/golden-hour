import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGpuTimer } from '../src/render/gpuTimer.js';

// A minimal stand-in for a WebGL2 context with EXT_disjoint_timer_query_webgl2. The test drives
// query availability and the disjoint flag by hand, as the GPU would asynchronously.
function createFakeGl({ withExtension = true } = {}) {
  const ext = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };
  const gl = {
    QUERY_RESULT: 0x8866,
    QUERY_RESULT_AVAILABLE: 0x8867,
    disjoint: false,
    created: 0,
    activeQuery: null,
    getExtension: (name) => (withExtension && name === 'EXT_disjoint_timer_query_webgl2' ? ext : null),
    createQuery() {
      gl.created++;
      return { available: false, resultNs: 0 };
    },
    beginQuery(target, query) {
      assert.equal(target, ext.TIME_ELAPSED_EXT);
      assert.equal(gl.activeQuery, null, 'only one timer query may be active');
      gl.activeQuery = query;
    },
    endQuery(target) {
      assert.equal(target, ext.TIME_ELAPSED_EXT);
      gl.activeQuery = null;
    },
    getQueryParameter(query, pname) {
      return pname === gl.QUERY_RESULT_AVAILABLE ? query.available : query.resultNs;
    },
    getParameter(pname) {
      return pname === ext.GPU_DISJOINT_EXT ? gl.disjoint : null;
    },
  };
  return gl;
}

const rendererFor = (gl) => ({ getContext: () => gl });

test('timer is a harmless no-op without the extension', () => {
  const timer = createGpuTimer(rendererFor(createFakeGl({ withExtension: false })));
  assert.equal(timer.supported, false);
  timer.begin();
  timer.end();
  assert.equal(timer.lastMs, null);
});

test('timer reports milliseconds once a result becomes available', () => {
  const gl = createFakeGl();
  const timer = createGpuTimer(rendererFor(gl));
  assert.equal(timer.supported, true);

  timer.begin();
  const firstQuery = gl.activeQuery;
  timer.end();
  assert.equal(timer.lastMs, null, 'results arrive asynchronously');

  firstQuery.available = true;
  firstQuery.resultNs = 4_500_000;
  timer.begin();
  timer.end();
  assert.equal(timer.lastMs, 4.5);
});

test('results measured across a disjoint event are discarded', () => {
  const gl = createFakeGl();
  const timer = createGpuTimer(rendererFor(gl));

  timer.begin();
  const query = gl.activeQuery;
  timer.end();
  query.available = true;
  query.resultNs = 99_000_000;
  gl.disjoint = true;

  timer.begin();
  timer.end();
  assert.equal(timer.lastMs, null);
});

test('queries are recycled instead of created every frame', () => {
  const gl = createFakeGl();
  const timer = createGpuTimer(rendererFor(gl));
  for (let frame = 0; frame < 50; frame++) {
    timer.begin();
    const query = gl.activeQuery;
    timer.end();
    if (query) {
      query.available = true;
      query.resultNs = 1_000_000;
    }
  }
  assert.ok(gl.created <= 4, `created ${gl.created} queries`);
  assert.equal(timer.lastMs, 1);
});

test('timing pauses rather than piling up queries when results never arrive', () => {
  const gl = createFakeGl();
  const timer = createGpuTimer(rendererFor(gl));
  for (let frame = 0; frame < 20; frame++) {
    timer.begin();
    timer.end();
  }
  assert.ok(gl.created <= 4, `created ${gl.created} queries`);
});

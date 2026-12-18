/**
 * GPU frame timing with EXT_disjoint_timer_query_webgl2.
 *
 * Query results only become available a few frames later (never within the same task), so a
 * small pool of queries is kept in flight and polled at the start of each measurement. When the
 * pool is exhausted the frame is simply not measured, which keeps begin()/end() free of stalls.
 */
const MAX_QUERIES_IN_FLIGHT = 4;

export function createGpuTimer(renderer) {
  const gl = renderer.getContext();
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');

  if (!ext) {
    return { supported: false, lastMs: null, begin() {}, end() {} };
  }

  const freeQueries = [];
  const pendingQueries = [];
  let activeQuery = null;

  const timer = { supported: true, lastMs: null, begin, end };

  function recycleAllPending() {
    while (pendingQueries.length > 0) freeQueries.push(pendingQueries.shift());
  }

  function pollResults() {
    // A disjoint event (clock change, context switch, power state) makes every outstanding
    // result meaningless, so none of them may be reported.
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      recycleAllPending();
      return;
    }
    // Queries complete in submission order, so stop at the first one still running.
    while (pendingQueries.length > 0) {
      const query = pendingQueries[0];
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      const elapsedNs = gl.getQueryParameter(query, gl.QUERY_RESULT);
      pendingQueries.shift();
      freeQueries.push(query);
      timer.lastMs = elapsedNs / 1e6;
    }
  }

  function begin() {
    // WebGL allows only one TIME_ELAPSED query at a time; a nested begin is ignored.
    if (activeQuery) return;
    pollResults();
    if (pendingQueries.length >= MAX_QUERIES_IN_FLIGHT) return;
    activeQuery = freeQueries.pop() ?? gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, activeQuery);
  }

  function end() {
    if (!activeQuery) return;
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    pendingQueries.push(activeQuery);
    activeQuery = null;
  }

  return timer;
}

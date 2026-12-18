// Lap timing from the car's arc-length position on the closed track. The position is unwrapped
// into a running distance so a lap only counts when the whole length was driven forwards:
// reversing over the line, or a reset that jumps along the track, never completes one.

// Larger along-track jumps in one update are teleports (reset to track), not driving.
const MAX_STEP = 60;
// A car placed this close past the line starts a timed lap straight away (standing start).
const STANDING_START_WINDOW = 30;

export function createLapTimer(length) {
  let unwrapped = null;
  let lastS = 0;
  let lapStartDistance = null;
  let lapStartTime = null;
  let penalty = 0;
  let lap = 1;
  let lastLap = null;
  let bestLap = null;
  let pendingStandingStart = false;
  let lastTime = null;

  function wrapDelta(delta) {
    if (delta > length / 2) return delta - length;
    if (delta < -length / 2) return delta + length;
    return delta;
  }

  function startLap(distance, time) {
    lapStartDistance = distance;
    lapStartTime = time;
    penalty = 0;
  }

  /** `s` is arc length in metres along the track, `time` is race time in seconds (paused time excluded). */
  function update(s, time) {
    advance(s, time);
    lastTime = time;
  }

  function advance(s, time) {
    if (unwrapped === null) {
      unwrapped = s;
      lastS = s;
      pendingStandingStart = s < STANDING_START_WINDOW;
      return;
    }
    const delta = wrapDelta(s - lastS);
    lastS = s;
    if (Math.abs(delta) > MAX_STEP) return;
    if (pendingStandingStart) {
      // The clock starts on the first forward motion, as it would off a start light.
      if (delta <= 0) return;
      pendingStandingStart = false;
      startLap(Math.floor(unwrapped / length) * length, time);
    }
    const before = unwrapped;
    unwrapped += delta;
    if (lapStartDistance === null) {
      const line = Math.ceil(before / length) * length;
      if (delta > 0 && before < line && unwrapped >= line) startLap(line, interpolate(time, delta, unwrapped - line));
      return;
    }
    while (unwrapped >= lapStartDistance + length) {
      const lineTime = interpolate(time, delta, unwrapped - (lapStartDistance + length));
      const lapTime = lineTime - lapStartTime + penalty;
      lastLap = lapTime;
      if (bestLap === null || lapTime < bestLap) bestLap = lapTime;
      lap++;
      startLap(lapStartDistance + length, lineTime);
    }
  }

  // Back-dates the crossing by the share of this step that lay past the line; assumes constant
  // speed across one step, which is accurate enough at frame rates.
  function interpolate(time, delta, overshoot) {
    if (lastTime === null || delta <= 0) return time;
    return time - (time - lastTime) * Math.min(1, overshoot / delta);
  }

  function state(time) {
    const timing = lapStartTime !== null;
    return {
      lap,
      outLap: !timing && !pendingStandingStart,
      current: timing ? time - lapStartTime + penalty : 0,
      lastLap,
      bestLap,
    };
  }

  function reset() {
    unwrapped = null;
    lapStartDistance = null;
    lapStartTime = null;
    lastTime = null;
    penalty = 0;
    lap = 1;
    lastLap = null;
  }

  return {
    update,
    state,
    reset,
    /** Seconds added to the running lap, e.g. for a repair. */
    addPenalty(seconds) {
      if (lapStartTime !== null) penalty += seconds;
    },
  };
}

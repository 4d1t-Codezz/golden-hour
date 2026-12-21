const KEY = 'drive.runs.v1';
export const KEPT_RUNS = 5;

/** One scored run: from the first point until contact. Speeds are m/s, distance is metres. */
export function createRun() {
  let current;
  function reset() {
    current = { points: 0, combo: 0, distance: 0, time: 0 };
  }
  reset();
  return {
    update(dt, speed, score) {
      current.points = score.points;
      current.combo = Math.max(current.combo, score.chain);
      // The clock starts with the first pass, so sitting at the start does not lower the average.
      if (!score.points) return;
      current.time += dt;
      current.distance += Math.max(0, speed) * dt;
    },
    /** Ends the run. Returns its summary, or null when nothing was scored. */
    finish() {
      const { points, combo, distance, time } = current;
      reset();
      return points ? { points, combo, distance, time, averageSpeed: time ? distance / time : 0 } : null;
    },
  };
}

const validRun = (run) =>
  ['points', 'combo', 'distance', 'time', 'averageSpeed'].every((key) => Number.isFinite(run?.[key]) && run[key] >= 0);

export function rankRuns(runs, added = []) {
  return [...(Array.isArray(runs) ? runs : []), ...added]
    .filter(validRun)
    .sort((a, b) => b.points - a.points)
    .slice(0, KEPT_RUNS);
}

export function loadRuns() {
  try {
    return rankRuns(JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return [];
  }
}

export function saveRuns(runs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(runs));
  } catch {
    // Private windows can refuse storage: the best score then lasts until the page closes.
  }
}

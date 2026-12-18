// Debug-only GPU measurements for a ?debug page (not part of the game's module graph):
//   const p = await import('./scripts/profile.js');
//   await p.frameGpuMs(800)                       // median whole-frame GPU ms at arc length 800
//   await p.compare(800, { town: () => ... })     // A/B: cost of each toggle
// Per-pass timer queries on ANGLE/Metal report whole command-buffer times, so costs are found by
// toggling one feature at a time and comparing the whole-frame timer query.
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A low percentile rather than the median: other apps share this GPU, and contention only ever
// adds time, so the fastest frames are the closest to the game's own cost.
const lowPercentile = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * 0.1)];
};

export async function frameGpuMs(s, { frames = 40, throttle = 0.35, spacingMs = 20 } = {}) {
  const d = window.__drive;
  d.teleport(s);
  const controls = () => ({ throttle, brake: 0, steer: 0, handbrake: 0 });
  d.step(20, 1000 / 60, controls);
  const samples = [];
  let last = null;
  for (let i = 0; i < frames; i++) {
    d.step(1, 1000 / 60, controls);
    await wait(spacingMs);
    const ms = d.gpuTimer.lastMs;
    if (ms != null && ms !== last) samples.push(ms);
    last = ms;
  }
  return samples.length ? +lowPercentile(samples).toFixed(2) : null;
}

/** toggles: { name: () => undoFunction }. Returns the base frame time and the saving of each. */
export async function compare(s, toggles, options) {
  const base = await frameGpuMs(s, options);
  const out = { base };
  for (const [name, apply] of Object.entries(toggles)) {
    const undo = apply();
    const ms = await frameGpuMs(s, options);
    undo();
    out[name] = ms == null ? null : +(base - ms).toFixed(2);
  }
  return out;
}

export function hide(name) {
  const object = window.__drive.scene.getObjectByName(name);
  if (!object) return () => {};
  object.visible = false;
  return () => {
    object.visible = true;
  };
}

export function stub(obj, method, value) {
  const original = obj[method];
  obj[method] = () => value;
  return () => {
    obj[method] = original;
  };
}

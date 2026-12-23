/**
 * Pixel budgets per tier. The renderer draws roughly `pixels` of them and TAA reconstructs up to
 * `displayPixels`. The screen passes run at that second size, so on a Retina display it costs as
 * much as the scene itself; what is missing to the full screen, the browser stretches.
 */
export const QUALITY_TIERS = {
  low: { label: 'Low', pixels: 0.9e6, displayPixels: 2e6, dynamic: false },
  auto: { label: 'Auto', pixels: 2.1e6, displayPixels: 3e6, dynamic: true },
  high: { label: 'High', pixels: 3.7e6, displayPixels: 5e6, dynamic: false },
  ultra: { label: 'Ultra', pixels: 6.7e6, displayPixels: Infinity, dynamic: false },
};

const MIN_SCALE = 0.5;
const MAX_SCALE = 2;
// Scales snap to 5% steps so small timing noise never reallocates render targets.
const STEP = 0.05;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Largest quantised render scale whose pixel count stays inside the budget. */
export function budgetScale(displayPixels, budgetPixels) {
  const exact = Math.sqrt(budgetPixels / displayPixels);
  return clamp(Math.floor(exact / STEP + 1e-9) * STEP, MIN_SCALE, MAX_SCALE);
}

/** Adjusts render scale from measured GPU time so the frame stays near the target. */
export class DynamicScale {
  constructor(maxScale, targetMs = 12) {
    this.maxScale = maxScale;
    this.targetMs = targetMs;
    this.raw = maxScale;
    this.scale = maxScale;
  }

  update(gpuMs) {
    // Back off faster than we recover, so a heavy scene settles instead of oscillating.
    if (gpuMs > this.targetMs * 1.15) this.raw *= 0.97;
    else if (gpuMs < this.targetMs * 0.8) this.raw *= 1.01;
    this.raw = clamp(this.raw, MIN_SCALE, this.maxScale);
    this.scale = Math.min(this.maxScale, Math.round(this.raw / STEP) * STEP);
    return this.scale;
  }
}

// GPU work is pipelined, so in steady state one frame's GPU time cannot exceed the frame interval.
// Timer queries on a GPU shared with other apps (compositor, video, other windows) include that
// foreign work, and acting on such readings would pin the scale at its minimum for no gain.
const CONTENTION_TOLERANCE = 1.1;

/** Whether a timer-query reading can be this page's own frame cost. */
export function gpuSampleUsable(gpuMs, frameMs) {
  return Number.isFinite(gpuMs) && gpuMs > 0 && gpuMs <= frameMs * CONTENTION_TOLERANCE;
}

// Without a usable GPU reading the frame interval is the only clock; with vsync it never drops
// below the refresh period, so this target sits above 60 Hz to keep the scale from creeping down.
export const CPU_FALLBACK_TARGET_MS = 21.5;

/**
 * The cost to feed a DynamicScale aiming at `gpuTargetMs`: the GPU reading when it is usable,
 * otherwise the frame interval rescaled so CPU_FALLBACK_TARGET_MS lands on the GPU target.
 */
export function frameCostSample(gpuMs, frameMs, gpuTargetMs) {
  if (gpuSampleUsable(gpuMs, frameMs)) return gpuMs;
  return frameMs * (gpuTargetMs / CPU_FALLBACK_TARGET_MS);
}

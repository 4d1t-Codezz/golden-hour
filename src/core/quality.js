/**
 * Pixel budgets per tier: the scene is drawn with at most `pixels`, fewer where the computer cannot keep
 * up (see PixelBudget), and TAA reconstructs up to `displayPixels`. The effects are the same either way.
 */
export const QUALITY_TIERS = {
  low: { label: 'Low', pixels: 0.9e6, displayPixels: 2e6 },
  auto: { label: 'Auto', pixels: 2.1e6, displayPixels: 3e6 },
  high: { label: 'High', pixels: 3.7e6, displayPixels: 5e6 },
  ultra: { label: 'Ultra', pixels: 5.4e6, displayPixels: Infinity },
};

// Drawn pixels per pixel shown in a small window: more than this no longer looks any smoother.
const MOST_SUPERSAMPLING = 4;
// Shown pixels per drawn one. The screen passes run at the shown size, and on a Retina display they cost as
// much as the scene, so where few pixels can be drawn, fewer are shown too; the browser stretches the rest.
const SHOWN_PER_DRAWN = 1.45;
// Resizing the canvas costs a long frame, so its size keeps to coarse steps.
const SHOWN_STEP = 1.4;

/** The most pixels worth drawing on a screen of `screenPixels`. */
export function largestBudget(tier, screenPixels) {
  return Math.min(tier.pixels, screenPixels * MOST_SUPERSAMPLING);
}

/** How many pixels to show when `drawnPixels` of the scene are drawn. */
export function shownPixels(tier, drawnPixels) {
  const step = Math.ceil(Math.log(drawnPixels * SHOWN_PER_DRAWN) / Math.log(SHOWN_STEP));
  return Math.min(tier.displayPixels, SHOWN_STEP ** step);
}

// A frame that took longer than this missed one of the screen's 60 refreshes a second: the times between
// frames that were all on time still differ by a few milliseconds.
const LATE_MS = 25;
// Longer than any frame of a running game: it was hidden, or something was loading.
const INTERRUPTION_MS = 250;
const WINDOW_FRAMES = 60;
// Late frames in a window: a few may be hiccups, more say that the picture is too large.
const TOO_MANY_LATE = 3;
// Slower than this on average, one step will not do.
const FAR_TOO_SLOW_MS = 40;
// Change of the pixel count from one step to the next. Coarse, since each one reallocates the targets.
const STEP = 1.12;
const FEWEST_PIXELS = 0.7e6;
// Pixels to start with, which most computers draw in time: sharpening after the start is less of a
// nuisance than stuttering at it.
const START_PIXELS = 2e6;
// The first frames come late for other reasons: pictures and shaders still go to the graphics chip.
const WARM_UP_MS = 2500;
const FIRST_PATIENCE_MS = 1000;
const LONGEST_PATIENCE_MS = 120000;

/**
 * Finds the most pixels that can be drawn 60 times a second. Only whether frames come in time is known:
 * a timer on the graphics chip counts other programs' work too, and with vertical sync a frame never
 * looks shorter than the screen's. So the count is raised by trial, and each time that proves too high,
 * be it at once or later, when the computer has grown hot, the next trial waits twice as long. A spell of
 * late frames without a trial before it, such as while the game warms up, says nothing against another.
 */
export class PixelBudget {
  constructor(largest) {
    this.largest = largest;
    this.pixels = Math.min(largest, START_PIXELS);
    this.patience = FIRST_PATIENCE_MS;
    this.warmUp = WARM_UP_MS;
    this.onTrial = false;
    // Whether the count was raised since it last had to be lowered.
    this.raised = false;
    this.restart();
  }

  /** Begins to watch anew, after a change. */
  restart() {
    this.steady = 0;
    this.clearWindow();
  }

  clearWindow() {
    this.frames = 0;
    this.late = 0;
    this.time = 0;
  }

  /** frameMs: the time since the last frame. */
  update(frameMs) {
    if (this.warmUp > 0) {
      this.warmUp -= Math.min(frameMs, INTERRUPTION_MS);
      return;
    }
    if (frameMs > INTERRUPTION_MS) {
      this.clearWindow();
      return;
    }
    this.frames++;
    this.time += frameMs;
    this.steady += frameMs;
    if (frameMs > LATE_MS) this.late++;
    if (this.late >= TOO_MANY_LATE) this.lower();
    else if (this.frames >= WINDOW_FRAMES) {
      this.clearWindow();
      this.onTrial = false;
      if (this.steady >= this.patience && this.pixels < this.largest) this.raise();
    }
  }

  raise() {
    this.pixels = Math.min(this.largest, this.pixels * STEP);
    this.onTrial = true;
    this.raised = true;
    this.restart();
  }

  lower() {
    // A trial goes back to what worked before it. Otherwise two steps leave room for heavier views.
    const steps = this.time / this.frames > FAR_TOO_SLOW_MS ? 4 : this.onTrial ? 1 : 2;
    this.pixels = Math.max(Math.min(FEWEST_PIXELS, this.largest), this.pixels / STEP ** steps);
    if (this.raised) this.patience = Math.min(this.patience * 2, LONGEST_PATIENCE_MS);
    this.raised = false;
    this.onTrial = false;
    this.restart();
  }
}

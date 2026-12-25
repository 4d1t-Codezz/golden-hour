/**
 * Drawing-buffer size for the canvas, in device pixels, capped at maxPixelRatio.
 *
 * `deviceBox` is a ResizeObserver devicePixelContentBoxSize entry when the browser reports one:
 * the exact number of physical pixels the canvas covers, which no CSS size times
 * devicePixelRatio can reproduce once the CSS size is fractional (browser zoom, a pane of odd
 * width). Without it the CSS size is rounded, not floored: flooring left the buffer a pixel short
 * and the browser stretched it across the canvas.
 */
export function canvasPixelSize(cssWidth, cssHeight, devicePixelRatio, maxPixelRatio, deviceBox = null) {
  const ratio = devicePixelRatio > 0 ? devicePixelRatio : 1;
  const hasBox = deviceBox && deviceBox.inlineSize > 0 && deviceBox.blockSize > 0;
  const cap = Math.min(1, maxPixelRatio / ratio);
  const width = (hasBox ? deviceBox.inlineSize : cssWidth * ratio) * cap;
  const height = (hasBox ? deviceBox.blockSize : cssHeight * ratio) * cap;
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

/** `size` or, if it has more than maxPixels, an even shrink of it, which the browser stretches back. */
export function shrinkToPixels({ width, height }, maxPixels) {
  const shrink = Math.min(1, Math.sqrt(maxPixels / (width * height)));
  return { width: Math.max(1, Math.round(width * shrink)), height: Math.max(1, Math.round(height * shrink)) };
}

/**
 * Keeps the canvas's device-pixel size current. The CSS box is measured live on every call, so a
 * resize is picked up on the next frame even where no observer callback has run yet (observers
 * only report during a rendering step, which background tabs skip). A ResizeObserver adds the
 * exact device-pixel box where supported; it is trusted only while the CSS box still matches the
 * one it was reported for. A resolution media query reports pixel-ratio changes (moving the window
 * to another display, browser zoom). `onChange` runs on every report, so a converged,
 * no-longer-rendering frame is redrawn at the new size.
 */
export function createCanvasSizeTracker(canvas, maxPixelRatio, onChange = () => {}) {
  let deviceBox = null;
  let deviceBoxCss = null;

  let observer = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      const box = entry.devicePixelContentBoxSize?.[0];
      deviceBox = box ? { inlineSize: box.inlineSize, blockSize: box.blockSize } : null;
      deviceBoxCss = { width: entry.contentRect.width, height: entry.contentRect.height };
      onChange();
    });
    try {
      observer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      // Older Safari: no device-pixel box; the CSS box times devicePixelRatio stands in.
      observer.observe(canvas);
    }
  }

  let ratioQuery = null;
  function watchPixelRatio() {
    ratioQuery?.removeEventListener('change', onRatioChange);
    if (typeof matchMedia !== 'function') return;
    ratioQuery = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    ratioQuery.addEventListener('change', onRatioChange);
  }
  function onRatioChange() {
    // The device box from before the change no longer applies; the observer reports a new one.
    deviceBox = null;
    watchPixelRatio();
    onChange();
  }
  watchPixelRatio();

  window.addEventListener('resize', onChange);

  return {
    /** Current size in device pixels. Makes the browser lay out the page: once a frame is enough. */
    size() {
      const rect = canvas.getBoundingClientRect();
      const boxIsCurrent =
        deviceBoxCss !== null &&
        Math.abs(deviceBoxCss.width - rect.width) < 0.01 &&
        Math.abs(deviceBoxCss.height - rect.height) < 0.01;
      const ratio = window.devicePixelRatio || 1;
      return canvasPixelSize(rect.width, rect.height, ratio, maxPixelRatio, boxIsCurrent ? deviceBox : null);
    },
    dispose() {
      observer?.disconnect();
      ratioQuery?.removeEventListener('change', onRatioChange);
      window.removeEventListener('resize', onChange);
    },
  };
}

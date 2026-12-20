// Ask for the browser's preferred GPU first. A fresh canvas also allows a
// retry after a rejected context request or an interrupted GPU switch.
export async function openGraphics(canvas, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  for (const powerPreference of ['default', 'low-power', 'high-performance']) {
    try {
      const context = canvas.getContext('webgl2', {
        antialias: false,
        alpha: false,
        stencil: false,
        depth: true,
        powerPreference,
      });
      if (context && !context.isContextLost()) return { canvas, context };
    } catch (error) {
      console.warn('WebGL 2 unavailable', error);
    }
    const next = canvas.cloneNode(false);
    canvas.replaceWith(next);
    canvas = next;
    if (powerPreference !== 'high-performance') await wait(250);
  }
  return { canvas, context: null };
}

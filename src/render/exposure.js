/**
 * Exposure per stretch of the lap, like a photographer metering each scene: the shaded forest
 * corridors open up, the open bridge, lake shore and pale town close down. One fixed exposure
 * either left the forest murky or blew the bridge's sky and white walls out to a flat glare.
 * Multiplies the base exposure; the tunnel's own eye adaptation multiplies on top.
 */
export const SECTION_EXPOSURE = Object.freeze({
  valley: 1.1,
  forest: 1.15,
  mountain: 1.05,
  tunnel: 1.05,
  bridge: 0.86,
  lakeside: 0.94,
  town: 0.88,
});

// Arc length over which neighbouring sections cross-fade, centred on their boundary.
export const EXPOSURE_BLEND_METRES = 120;
// Time constant of the smoothing while driving: the eye never steps between sections.
export const EXPOSURE_SMOOTHING_SECONDS = 1.2;
// A jump along the track larger than this in one frame (a reset, a teleport) snaps instead:
// the new place should look right at once, not fade in from the old one.
export const EXPOSURE_SNAP_METRES = 40;

function smoothstep01(t) {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
}

function kindExposure(kind) {
  return SECTION_EXPOSURE[kind] ?? 1;
}

/**
 * Exposure multiplier at arc length s. `sections` are contiguous {kind, start, end} covering the
 * lap [0, trackLength); the first and last sections are neighbours across the start line.
 */
export function sectionExposureAt(sections, trackLength, s) {
  const count = sections.length;
  if (count === 0) return 1;
  const wrapped = ((s % trackLength) + trackLength) % trackLength;
  let index = sections.findIndex((section) => wrapped >= section.start && wrapped < section.end);
  if (index < 0) index = count - 1;
  const section = sections[index];
  const own = kindExposure(section.kind);
  const half = EXPOSURE_BLEND_METRES / 2;
  const previous = kindExposure(sections[(index - 1 + count) % count].kind);
  const next = kindExposure(sections[(index + 1) % count].kind);
  const intoSection = wrapped - section.start;
  const toEnd = section.end - wrapped;
  if (intoSection < half) return previous + (own - previous) * smoothstep01(0.5 + intoSection / EXPOSURE_BLEND_METRES);
  if (toEnd < half) return next + (own - next) * smoothstep01(0.5 + toEnd / EXPOSURE_BLEND_METRES);
  return own;
}

/** Tracks the section exposure at the camera, smoothed over time. */
export function createSectionExposure(track) {
  let current = null;
  let lastS = 0;
  return {
    update(position, dt) {
      const s = track.project(position.x, position.z).s;
      const target = sectionExposureAt(track.sections, track.length, s);
      const travelled = Math.abs(s - lastS);
      const jumped = Math.min(travelled, track.length - travelled) > EXPOSURE_SNAP_METRES;
      lastS = s;
      if (current === null || jumped) current = target;
      else current += (target - current) * (1 - Math.exp(-Math.max(dt, 0) / EXPOSURE_SMOOTHING_SECONDS));
      return current;
    },
  };
}

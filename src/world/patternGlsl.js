/**
 * Repeating patterns that never shimmer: each is integrated over the pixel exactly, so it fades to its
 * true average with distance, whatever its proportions. Coordinates count cells, w is the pixel's
 * width in the same unit.
 */
export const PATTERN_GLSL = /* glsl */ `
// Share of a pixel w wide, centred on x, that lies inside [from, to] of the unit cells.
float pulse(float x, float w, float from, float to) {
  float inside = max(to - from, 0.0);
  float first = floor(x - 0.5 * w);
  vec2 ends = vec2(x - 0.5 * w, x + 0.5 * w) - first;
  vec2 total = floor(ends) * inside + clamp(fract(ends) - from, 0.0, inside);
  return (total.y - total.x) / w;
}

// A line of the given width (metres) round every whole number of a coordinate with unit metres.
float seam(float x, float w, float metres, float width) {
  float reach = 0.5 * width / metres;
  return 1.0 - pulse(x, w, reach, 1.0 - reach);
}

// One where a coordinate lies in [from, to], with edges as soft as the pixel.
float within(float x, float from, float to, float soft) {
  return smoothstep(from - soft, from + soft, x) * (1.0 - smoothstep(to - soft, to + soft, x));
}
`;

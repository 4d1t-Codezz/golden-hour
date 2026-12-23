/**
 * Procedural noise shared by the road and terrain shaders. The lattice hash works on integers
 * because sin()-based hashes lose precision at world coordinates in the thousands, which shows up
 * as visible banding on a 2.4 km terrain.
 */
export const GROUND_NOISE_GLSL = /* glsl */ `
float hash21(vec2 cell) {
  // Offset keeps the lattice coordinates positive so the int -> uint conversion is well defined.
  uvec2 q = uvec2(ivec2(cell) + 131072);
  q *= uvec2(1597334673u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334673u;
  return float(n) * (1.0 / 4294967295.0);
}

// Value noise in [0, 1] with its analytic gradient in .yz, so bump normals need no extra taps.
vec3 valueNoiseGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  float k = a - b - c + d;
  float value = a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y;
  vec2 grad = du * vec2(b - a + k * u.y, c - a + k * u.x);
  return vec3(value, grad);
}

float valueNoise(vec2 p) { return valueNoiseGrad(p).x; }

// Fractal noise in roughly [-1, 1]. Octaves finer than the pixel footprint (in noise units) fade to
// their mean instead of aliasing into shimmer that TAA cannot resolve.
float fbmFiltered(vec2 p, float footprint, int octaves) {
  float sum = 0.0;
  float amplitude = 0.5;
  float scale = 1.0;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    float fade = 1.0 - smoothstep(0.3, 0.7, footprint * scale);
    sum += (valueNoise(p) * 2.0 - 1.0) * amplitude * fade;
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + vec2(3.7, 1.3);
    amplitude *= 0.5;
    scale *= 2.0;
  }
  return sum * 1.07;
}

// Interleaved gradient noise: a cheap pattern per pixel that TAA averages out when it moves with time.
float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}
`;

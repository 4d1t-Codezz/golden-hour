import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';
import { VOLUMETRIC } from './scattering.js';
import { MOONLIT, sharedUniforms } from './sharedLighting.js';
import { VOLUMETRIC_UPSAMPLE_GLSL, createVolumetricLight } from './volumetrics.js';
import { OCCLUSION, OCCLUSION_UPSAMPLE_GLSL, createAmbientOcclusion } from './ambientOcclusion.js';
import { createAutoExposure } from './autoExposure.js';
import { createExposureMeter } from './exposureMeter.js';
import { BOOST_EDGES_GLSL, vanishingPoint } from './boostEdges.js';
import { createSeatFocus } from './seatFocus.js';

/**
 * Post chain, six fullscreen passes plus a tiny exposure meter:
 *   1. bright-pass + downsample to quarter resolution; alpha gets the sun-shaft occlusion mask
 *   2. gaussian blur, horizontal
 *   3. gaussian blur, vertical
 *   4. glow: halos of three widths and the night streaks, gathered at quarter resolution, where
 *      their many taps cost a sixteenth of what they would on the canvas
 *   5. brightness around each pixel and the sun's shafts, at quarter resolution too
 *   6. develop to the canvas: motion blur, bloom, sun shafts, sharpening, grade, vignette, grain
 *   +  contact shading at a third of the render resolution (ambientOcclusion.js)
 *   +  from the driver's seat: what is near the eyes goes out of focus (seatFocus.js)
 *   +  meter: the frame's luminance at 64x36, for the eye adaptation (exposureMeter.js)
 *
 * Input colours are already filmic tone-mapped by finalColor() and gamma-encoded 8-bit (alpha =
 * material tag), so everything here works on display-referred values in [0, 1]. The bloom targets
 * are 8-bit too, so they store sqrt(energy): faint bloom tails would band visibly if stored
 * linearly. Their alpha holds the blurred "bright sky" mask the shafts are marched through:
 * quarter resolution and pre-blurred, which makes the shafts both cheap and soft.
 */

const BLOOM_ENCODING_GLSL = /* glsl */ `
vec3 decodeBloom(vec3 stored) { return stored * stored; }
vec3 encodeBloom(vec3 energy) { return sqrt(max(energy, vec3(0.0))); }
`;

const BRIGHT_PASS_GLSL = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uSourceTexel;
uniform float uNight;
varying vec2 vUv;
${BLOOM_ENCODING_GLSL}

// Display-referred (already tone-mapped) values: the curve maps scene white ~1.5 to about 0.75.
// Highlights fade into the bloom between these two levels. At night only the lamps themselves may
// glow: they reach ~1, white paint right under one ~0.8.
const vec2 DAY_GLOW_RANGE = vec2(0.35, 1.35);
const vec2 NIGHT_GLOW_RANGE = vec2(0.78, 1.0);
const float GLOW_SHARE = 0.6;
// A small share of ALL light also blooms: the veiling glare of hazy air and a diffusion filter.
// It softens edges against bright sky and lifts shadows next to highlights, which a pure
// threshold bloom cannot do.
const float DIFFUSION = 0.015;

vec3 brightTap(vec2 uv, out float weight, out float shaftSource) {
  vec3 linearColor = pow(texture(tColor, uv).rgb, vec3(2.2));
  float brightness = max(linearColor.r, max(linearColor.g, linearColor.b));
  vec2 range = mix(DAY_GLOW_RANGE, NIGHT_GLOW_RANGE, uNight);
  float contribution = GLOW_SHARE * smoothstep(range.x, range.y, brightness) + DIFFUSION;
  float luminance = dot(linearColor, vec3(0.2126, 0.7152, 0.0722));
  // Karis weighting stops single bright pixels (sun glints) from flickering as large blobs.
  weight = 1.0 / (1.0 + luminance);
  // Shafts start only from open sky (depth at the far plane) that is bright, i.e. the glare
  // around the sun seen through gaps in the canopy and around ridgelines.
  float isSky = step(0.99999, texture(tDepth, uv).r);
  shaftSource = isSky * smoothstep(0.4, 0.85, luminance);
  return linearColor * contribution;
}

void main() {
  // Four bilinear taps at +-1 source texel cover the 4x4 source block of this quarter-res texel.
  float w0, w1, w2, w3, s0, s1, s2, s3;
  vec3 c0 = brightTap(vUv + vec2(-1.0, -1.0) * uSourceTexel, w0, s0);
  vec3 c1 = brightTap(vUv + vec2(1.0, -1.0) * uSourceTexel, w1, s1);
  vec3 c2 = brightTap(vUv + vec2(-1.0, 1.0) * uSourceTexel, w2, s2);
  vec3 c3 = brightTap(vUv + vec2(1.0, 1.0) * uSourceTexel, w3, s3);
  vec3 energy = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / (w0 + w1 + w2 + w3);
  gl_FragColor = vec4(encodeBloom(energy), 0.25 * (s0 + s1 + s2 + s3));
}
`;

// 13-tap gaussian folded into 7 bilinear fetches; offsets are spread a little wider than the
// texel-exact values so one quarter-res level gives a usefully large glow. Alpha (the shaft mask)
// is blurred along with it, linearly.
const BLUR_GLSL = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uDirection;
varying vec2 vUv;
${BLOOM_ENCODING_GLSL}

vec4 tapPair(vec2 offset) {
  vec4 a = texture(tSource, vUv + offset);
  vec4 b = texture(tSource, vUv - offset);
  return vec4(decodeBloom(a.rgb) + decodeBloom(b.rgb), a.a + b.a);
}

void main() {
  const float SPREAD = 1.6;
  vec4 center = texture(tSource, vUv);
  vec4 sum = vec4(decodeBloom(center.rgb), center.a) * 0.19648255;
  sum += tapPair(uDirection * 1.41176471 * SPREAD) * 0.29690696;
  sum += tapPair(uDirection * 3.29411765 * SPREAD) * 0.09447040;
  sum += tapPair(uDirection * 5.17647059 * SPREAD) * 0.01038136;
  gl_FragColor = vec4(encodeBloom(sum.rgb), sum.a);
}
`;

// Three bloom radii from one blurred level: the tight core, a wide halo, and a very wide glow
// (two rings of four taps, rotated against each other so the taps do not line up).
const GLOW_GLSL = /* glsl */ `
uniform sampler2D tBloom;
uniform vec2 uBloomTexel;
uniform float uNight;
varying vec2 vUv;
${BLOOM_ENCODING_GLSL}

vec3 bloomAt(vec2 texels) { return decodeBloom(texture(tBloom, vUv + texels * uBloomTexel).rgb); }

void main() {
  vec3 core = bloomAt(vec2(0.0));
  vec3 wide = 0.25 * (bloomAt(vec2(7.0, 7.0)) + bloomAt(vec2(-7.0, 7.0)) + bloomAt(vec2(7.0, -7.0)) + bloomAt(vec2(-7.0, -7.0)));
  vec3 veryWide = 0.25 * (bloomAt(vec2(20.0, 0.0)) + bloomAt(vec2(-20.0, 0.0)) + bloomAt(vec2(0.0, 20.0)) + bloomAt(vec2(0.0, -20.0)));
  vec3 glow = core * 0.6 + wide * 0.5 + veryWide * 0.4;
  // Anamorphic streak: lamps and headlights at night smear sideways, as through a real lens.
  if (uNight > 0.0) {
    vec3 streak = vec3(0.0);
    for (int i = 1; i <= 6; i++) {
      float reach = 9.0 * float(i);
      streak += exp(-0.55 * float(i)) * (bloomAt(vec2(reach, 0.0)) + bloomAt(vec2(-reach, 0.0)));
    }
    glow += streak * vec3(0.55, 0.75, 1.0) * 0.16 * uNight;
  }
  gl_FragColor = vec4(encodeBloom(glow), 1.0);
}
`;

// What each pixel needs to know of a wide area around it. Both change slowly over the picture, so a quarter
// of its resolution holds them, and their many taps cost a sixteenth of what they would on the canvas.
const AROUND_GLSL = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tBloom;
uniform float uAspect;
uniform vec2 uSunUv;
uniform float uSunVisible;
varying vec2 vUv;

const float CLARITY_RADIUS = 0.022;
const int SHAFT_STEPS = 28;

// Brightness on two rings of taps.
float surroundings() {
  float sum = 0.0;
  for (int i = 0; i < 16; i++) {
    float angle = 0.3926991 * float(i);
    float radius = CLARITY_RADIUS * (i % 2 == 0 ? 1.0 : 0.45);
    sum += dot(texture(tColor, vUv + radius * vec2(cos(angle) / uAspect, sin(angle))).rgb, vec3(0.2126, 0.7152, 0.0722));
  }
  return sum / 16.0;
}

// Light shafts: a radial blur toward the sun of the quarter-res, pre-blurred "bright sky" mask
// (bloom alpha), so light streams through gaps in the canopy and around ridgelines. Long, slowly
// decaying marches and the blurred mask make them broad and soft, like light in hazy air rather
// than hard spokes.
float shafts() {
  if (uSunVisible <= 0.0) return 0.0;
  // Interleaved gradient noise turns the steps of the march into noise too fine to see.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 stepUv = (uSunUv - vUv) / float(SHAFT_STEPS);
  vec2 uv = vUv + stepUv * noise;
  float illumination = 0.0;
  float totalWeight = 0.0;
  float weight = 1.0;
  for (int i = 0; i < SHAFT_STEPS; i++) {
    illumination += texture(tBloom, clamp(uv, vec2(0.0), vec2(1.0))).a * weight;
    totalWeight += weight;
    weight *= 0.965;
    uv += stepUv;
  }
  return illumination / totalWeight;
}

void main() {
  gl_FragColor = vec4(surroundings(), shafts(), 0.0, 1.0);
}
`;

const DEVELOP_GLSL = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
// From AROUND_GLSL: r = brightness around the pixel, g = light of the shafts.
uniform sampler2D tAround;
uniform sampler2D tGlow;
uniform vec2 uDisplayTexel;
uniform float uAspect;
uniform mat4 uInvViewProj;
uniform mat4 uPrevViewProj;
uniform vec2 uSunUv;
uniform float uSunVisible;
uniform float uTime;
uniform float uMotionBlur;
uniform float uGrain;
uniform float uNight;
// 1 with the camera in the driver's seat.
uniform float uFromSeat;
uniform float uRain;
uniform float uRainRush;
varying vec2 vUv;
${BLOOM_ENCODING_GLSL}
${VOLUMETRIC_UPSAMPLE_GLSL}
${OCCLUSION_UPSAMPLE_GLSL}
uniform vec2 uPlanes;

const int MOTION_TAPS = 8;
const float MAX_BLUR_UV = 0.035;
const float SHARPEN_AMOUNT = 0.3;
const float DAY_BLOOM = 0.25;
const float NIGHT_BLOOM = 0.55;
const float VIBRANCE = 0.2;
// Display-space S-curve strength: midtone punch on top of the tone curve's own toe. Much less at night:
// that frame is dark already, and a strong curve only buried cars and asphalt.
const float DAY_CONTRAST = 0.42;
const float NIGHT_CONTRAST = 0.15;
// How much a pixel is pushed away from the mean of what surrounds it: gives stone, leaves and asphalt
// their relief, which an even evening light takes away.
const float CLARITY = 0.32;
const float RELIEF_LIMIT = 0.13;
const float VIGNETTE = 0.42;
const vec3 NIGHT_SHADE = vec3(0.5, 0.96, 1.85);
// Warm, slightly desaturated sunlight colour of the shafts (display-referred).
const vec3 SHAFT_COLOR = vec3(1.0, 0.86, 0.66);
const float SHAFT_STRENGTH = 0.52;
// Metres of air in front of a surface at which its shafts reach ~63% strength: a car a few
// metres away is barely veiled, the forest 50 m down the road sits in the light.
const float SHAFT_AIR_DISTANCE = 35.0;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Interleaved gradient noise: decorrelates tap offsets between neighbouring pixels so the
// stepped sampling of motion blur and shafts turns into fine noise instead of banding.
float gradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Unsharp mask from the 4 direct neighbours, limited to the neighbourhood range so it restores
// the crispness TAA takes away without drawing halos.
vec3 sharpen(vec3 center) {
  vec3 n = texture(tColor, vUv + vec2(0.0, uDisplayTexel.y)).rgb;
  vec3 s = texture(tColor, vUv - vec2(0.0, uDisplayTexel.y)).rgb;
  vec3 e = texture(tColor, vUv + vec2(uDisplayTexel.x, 0.0)).rgb;
  vec3 w = texture(tColor, vUv - vec2(uDisplayTexel.x, 0.0)).rgb;
  vec3 lo = min(center, min(min(n, s), min(e, w)));
  vec3 hi = max(center, max(max(n, s), max(e, w)));
  vec3 sharpened = center + SHARPEN_AMOUNT * (center - 0.25 * (n + s + e + w));
  return clamp(sharpened, lo, hi);
}

// Screen-space velocity of the static world under camera motion. The car moves with the camera,
// so its pixels (tag 0) get no blur at all.
vec2 cameraVelocity(float centerTag) {
  if (uMotionBlur <= 0.0 || centerTag < 0.5) return vec2(0.0);
  float depth = texture(tDepth, vUv).r;
  vec4 worldH = uInvViewProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 prevClip = uPrevViewProj * vec4(worldH.xyz / worldH.w, 1.0);
  if (prevClip.w <= 0.0) return vec2(0.0);
  vec2 prevUv = prevClip.xy / prevClip.w * 0.5 + 0.5;
  vec2 velocity = (vUv - prevUv) * uMotionBlur;
  float len = length(velocity * vec2(uAspect, 1.0));
  return len > MAX_BLUR_UV ? velocity * (MAX_BLUR_UV / len) : velocity;
}

vec3 motionBlur(vec3 center, vec2 velocity, float noise) {
  if (dot(velocity, velocity) < 1e-9) return center;
  vec3 sum = center;
  float count = 1.0;
  for (int i = 0; i < MOTION_TAPS; i++) {
    float t = (float(i) + noise) / float(MOTION_TAPS) - 0.5;
    vec4 tap = texture(tColor, vUv + velocity * t);
    // Taps landing on the car would smear the sharp car over the background.
    if (tap.a < 0.5) continue;
    sum += tap.rgb;
    count += 1.0;
  }
  return sum / count;
}

// Distance from the camera to the surface at vUv. The near-plane point at the same pixel stands
// in for the camera position (off by the 0.25 m near distance), so no extra uniform is needed.
float viewDistance(float depth) {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 nearH = uInvViewProj * vec4(ndc, -1.0, 1.0);
  vec4 farH = uInvViewProj * vec4(ndc, depth * 2.0 - 1.0, 1.0);
  return length(farH.xyz / farH.w - nearH.xyz / nearH.w);
}

// The shafts marched by AROUND_GLSL, scaled by the air in front of each pixel, so they hang in the space
// between the camera and the forest instead of being painted onto near surfaces.
vec3 sunShafts(float marched, float depth) {
  if (uSunVisible <= 0.0) return vec3(0.0);
  // Squared so the march keeps contrast: a plain average turns the whole view toward the sun
  // into an even grey veil, while real shafts are bright streaks with darker air between them.
  float illumination = min(marched * marched * 2.2, 1.0);
  float distanceToSun = length((uSunUv - vUv) * vec2(uAspect, 1.0));
  // Wide falloff: shafts reach across most of the frame when looking toward a low sun.
  float falloff = 1.0 - smoothstep(0.0, 1.35, distanceToSun);
  float air = depth >= 0.99999 ? 1.0 : 1.0 - exp(-viewDistance(depth) / SHAFT_AIR_DISTANCE);
  return SHAFT_COLOR * illumination * falloff * falloff * air * uSunVisible * SHAFT_STRENGTH;
}

// Identity below the knee, exponential roll-off to 1 above it. The scene is already filmic
// tone-mapped; this only catches what bloom and shafts add on top of bright areas. Applied to the
// brightest channel with the ratios kept, like the tone curve: clipping channels one by one
// turned bright orange paint yellow again.
vec3 softClip(vec3 x) {
  const float KNEE = 0.88;
  float peak = max(x.r, max(x.g, x.b));
  if (peak <= KNEE) return x;
  float rolled = KNEE + (1.0 - KNEE) * (1.0 - exp(-(peak - KNEE) / (1.0 - KNEE)));
  return x * (rolled / peak);
}

// Colour grade on display-referred linear values.
vec3 grade(vec3 col) {
  col = softClip(col);
  float l = luma(col);

  // Vibrance: lift the saturation of muted colours (sky, foliage, painted walls) most and leave
  // colours that are already saturated (the livery, lamps) nearly alone, so nothing goes neon.
  float maxChannel = max(col.r, max(col.g, col.b));
  float minChannel = min(col.r, min(col.g, col.b));
  float saturation = (maxChannel - minChannel) / max(maxChannel, 1e-4);
  col = mix(vec3(l), col, 1.0 + VIBRANCE * (1.0 - saturation));

  // Compress yellow-green foliage independently of warm paint and brake lights.
  float leaves = smoothstep(0.0, 0.18, col.g - max(col.r * 0.79, col.b));
  col = mix(col, vec3(l) * vec3(0.91, 1.01, 0.95), leaves * 0.23);

  // Split toning: cool shadows, warm highlights. Slight, because the sun and the sky already differ
  // in colour: more than this tinted black trim and asphalt teal.
  float shadowAmount = 1.0 - smoothstep(0.0, 0.3, l);
  float highlightAmount = smoothstep(0.25, 0.9, l);
  // At night the shade goes to blue: against it the lamps, windows and signs look warm, where everything
  // used to be one grey.
  col *= mix(vec3(1.0), mix(vec3(0.95, 1.0, 1.05), NIGHT_SHADE, uNight), shadowAmount * 0.6);
  col *= mix(vec3(1.0), vec3(1.06, 1.0, 0.93), highlightAmount * 0.5);

  return max(col, vec3(0.0));
}

${BOOST_EDGES_GLSL}
// Streaks of one rain layer on a grid whose x picks the streak and whose y runs along its fall:
// each column carries drops at its own pace, and only some cells hold one.
float rainStreaks(vec2 grid, float seed) {
  float column = floor(grid.x);
  float lane = hash(vec2(column, seed));
  float along = grid.y * (0.75 + 0.5 * lane) + lane * 53.0;
  float drop = floor(along);
  float present = step(0.68, hash(vec2(column + seed * 17.0, drop)));
  float across = abs(fract(grid.x) - 0.5 - (hash(vec2(drop, column)) - 0.5) * 0.6);
  float t = fract(along);
  return present * smoothstep(0.1, 0.0, across) * smoothstep(0.0, 0.3, t) * smoothstep(1.0, 0.6, t);
}

// Falling rain as the camera sees it. Parked, drops fall down the screen; at speed they stream
// out from the point the car is heading for, the way rain rushes at a windscreen.
float rainfall(vec2 uv) {
  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
  float radius = length(p);
  float rain = 0.0;
  for (int i = 0; i < 3; i++) {
    float layer = float(i);
    float density = 44.0 + 30.0 * layer;
    vec2 fallGrid = vec2((p.x + p.y * 0.1) * density, p.y * density * 0.07 + uTime * (7.0 + 2.5 * layer));
    vec2 rushGrid = vec2(atan(p.y, p.x) * density * 0.9, log(radius + 1e-3) * density * 0.16 - uTime * (5.0 + 2.0 * layer));
    float falling = rainStreaks(fallGrid, layer);
    float rushing = rainStreaks(rushGrid, layer + 7.0) * smoothstep(0.05, 0.4, radius);
    rain += mix(falling, rushing, uRainRush) * (1.0 - 0.25 * layer);
  }
  return rain;
}

void main() {
  vec2 pixel = gl_FragCoord.xy;
  float noise = gradientNoise(pixel + fract(uTime * 7.31) * 113.0);

  vec4 source = texture(tColor, vUv);
  vec3 center = sharpen(source.rgb);
  vec3 col = motionBlur(center, cameraVelocity(source.a), noise);

  // By ratio, so that colours keep their hue. Only what differs a little from its surroundings gains: at
  // the edge of a white line or a roof against the sky the same push drew a dark rim.
  vec2 around = texture(tAround, vUv).rg;
  float relief = luma(col) - around.r;
  relief *= exp(-relief * relief / (RELIEF_LIMIT * RELIEF_LIMIT));
  col *= 1.0 + CLARITY * relief / max(luma(col), 0.12);

  vec3 linearColor = pow(col, vec3(2.2));

  float depth = texture(tDepth, vUv).r;
  if (uOcclusion > 0.0 && depth < 0.99999) {
    // Only light from all around is blocked. How much of a finished pixel that is can be told from
    // its brightness: what the sun, a lamp or its own light strikes is far brighter than the shade.
    float direct = smoothstep(0.12, 0.7, luma(linearColor));
    // The car's own model already carries its creases.
    float share = (1.0 - 0.75 * direct) * mix(0.5, 1.0, step(0.25, source.a));
    float away = uPlanes.x * uPlanes.y / (uPlanes.y - depth * (uPlanes.y - uPlanes.x));
    linearColor *= mix(1.0, contactLight(vUv, away), uOcclusion * share);
  }

  vec3 glow = decodeBloom(texture(tGlow, vUv).rgb);
  // Light scattered by the air between the camera and the surface: the sun's beams through the
  // canopy, the cones of the lamps. Added before bloom so the brightest beams glow a little.
  if (uVolumetricGain > 0.0) {
    // No farther than the distances kept with the light.
    const float FARTHEST = ${(VOLUMETRIC.maxDistance * 4).toFixed(1)};
    float pixelDistance = depth >= 0.99999 ? FARTHEST : min(viewDistance(depth), FARTHEST);
    linearColor += volumetricLight(vUv, pixelDistance);
  }

  linearColor += glow * mix(DAY_BLOOM, NIGHT_BLOOM, uNight);
  // Raindrops only show where light catches them: against lamps and headlights at night. Against
  // a grey daytime sky they are faint.
  // None falls inside the car.
  bool cabin = uFromSeat > 0.5 && source.a < 0.25;
  if (uRain > 0.0 && !cabin) linearColor += rainfall(vUv) * uRain * (0.4 * mix(0.3, 1.0, uNight) * linearColor + 0.87 * glow + vec3(0.006, 0.007, 0.009));
  // Shafts are light added by the air: screen-like so they lift dark areas more than bright ones.
  vec3 shafts = sunShafts(around.g, depth);
  linearColor += shafts * (1.0 - 0.6 * clamp(linearColor, 0.0, 1.0));

  if (!cabin) linearColor = boostEdges(linearColor);

  vec3 graded = grade(linearColor);

  vec2 fromCenter = (vUv - 0.5) * vec2(uAspect, 1.0);
  float vignette = mix(1.0, smoothstep(1.25, 0.25, length(fromCenter)), VIGNETTE);
  graded *= vignette;

  vec3 display = pow(graded, vec3(1.0 / 2.2));
  // S-curve in display space for punch in the mid-tones.
  display = clamp(display, 0.0, 1.0);
  display = mix(display, display * display * (3.0 - 2.0 * display), mix(DAY_CONTRAST, NIGHT_CONTRAST, uNight));

  // Luminance-shaped grain, strongest in the mid-tones like real film; plus a 1/255 dither that
  // hides 8-bit banding in the sky gradient and bloom.
  float grainNoise = (hash(pixel + fract(uTime * 1.37) * 1000.0) + hash(pixel * 1.7 + fract(uTime * 2.11) * 500.0)) - 1.0;
  float displayLuma = luma(display);
  float midTones = 4.0 * displayLuma * (1.0 - displayLuma);
  display += grainNoise * uGrain * 0.045 * (0.35 + 0.65 * midTones);
  display += (hash(pixel + 0.5) - 0.5) / 255.0;

  gl_FragColor = vec4(clamp(display, 0.0, 1.0), 1.0);
}
`;

// How long the camera's shutter stands open: enough to soften what rushes past, and short enough that the
// stones, cracks and patches of the road still show.
const SHUTTER_SECONDS = 1 / 260;

// Display-referred gain on the scene-linear beams; the scene's own filmic curve compresses
// surfaces, so the air needs less than 1:1 to sit at the same brightness as the sunlit road.
const VOLUMETRIC_STRENGTH = 0.5;

function createQuarterTarget(type = THREE.UnsignedByteType) {
  return new THREE.WebGLRenderTarget(1, 1, {
    type,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
}

// From the driver's seat the exposure is metered on the road beyond the glass: with the dark cabin
// around it the eye would open up until the road washes out. [x, y, width, height] of the frame.
const WINDSCREEN = [0.26, 0.45, 0.7, 0.3];

export function createPost(renderer, fullscreen) {
  // Ping-pong pair: bright -> A, blur H A -> B, blur V B -> A, develop reads A.
  const bloomA = createQuarterTarget();
  const bloomB = createQuarterTarget();
  const glow = createQuarterTarget();
  // Half float: 8 bits would show as steps in a dark sky.
  const around = createQuarterTarget(THREE.HalfFloatType);

  const brightMaterial = createFullscreenMaterial({
    fragmentShader: BRIGHT_PASS_GLSL,
    uniforms: {
      tColor: { value: null },
      tDepth: { value: null },
      uSourceTexel: { value: new THREE.Vector2(1, 1) },
      uNight: sharedUniforms.uNight,
    },
  });

  const blurHorizontalMaterial = createFullscreenMaterial({
    fragmentShader: BLUR_GLSL,
    uniforms: { tSource: { value: bloomA.texture }, uDirection: { value: new THREE.Vector2(1, 0) } },
  });
  const blurVerticalMaterial = createFullscreenMaterial({
    fragmentShader: BLUR_GLSL,
    uniforms: { tSource: { value: bloomB.texture }, uDirection: { value: new THREE.Vector2(0, 1) } },
  });

  const glowMaterial = createFullscreenMaterial({
    fragmentShader: GLOW_GLSL,
    uniforms: {
      tBloom: { value: bloomA.texture },
      uBloomTexel: { value: new THREE.Vector2(1, 1) },
      uNight: sharedUniforms.uNight,
    },
  });

  const developUniforms = {
    tColor: { value: null },
    tDepth: { value: null },
    tAround: { value: around.texture },
    tGlow: { value: glow.texture },
    uDisplayTexel: { value: new THREE.Vector2(1, 1) },
    uAspect: { value: 1 },
    uInvViewProj: { value: new THREE.Matrix4() },
    uPrevViewProj: { value: new THREE.Matrix4() },
    uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
    uSunVisible: { value: 0 },
    uTime: { value: 0 },
    uRain: { value: 0 },
    uRainRush: { value: 0 },
    uMotionBlur: { value: 0 },
    uGrain: { value: 0 },
    uBoost: { value: 0 },
    uBoostKick: { value: 0 },
    uBoostFlow: { value: 0 },
    uBoostStill: { value: 0 },
    uBoostElectric: { value: 0 },
    uVanish: { value: new THREE.Vector2(0.5, 0.5) },
    uFromSeat: { value: 0 },
    uNight: sharedUniforms.uNight,
    tVolumetric: { value: null },
    uVolumetricTexel: { value: new THREE.Vector2(1, 1) },
    uVolumetricGain: { value: 0 },
    uCoarseVolumetric: { value: false },
    tOcclusion: { value: null },
    uOcclusion: { value: OCCLUSION.strength },
    uPlanes: { value: new THREE.Vector2() },
  };
  const aroundMaterial = createFullscreenMaterial({
    fragmentShader: AROUND_GLSL,
    uniforms: {
      tColor: developUniforms.tColor,
      tBloom: { value: bloomA.texture },
      uAspect: developUniforms.uAspect,
      uSunUv: developUniforms.uSunUv,
      uSunVisible: developUniforms.uSunVisible,
    },
  });
  const volumetrics = createVolumetricLight(renderer, fullscreen);
  const beamLight = new THREE.Color();
  const occlusion = createAmbientOcclusion(renderer, fullscreen);
  const seatFocus = createSeatFocus(renderer, fullscreen);
  const size = { width: 1, height: 1 };

  const autoExposure = createAutoExposure();
  const exposureMeter = createExposureMeter(renderer, fullscreen, autoExposure);

  const developMaterial = createFullscreenMaterial({ fragmentShader: DEVELOP_GLSL, uniforms: developUniforms });

  function setSize(displayWidth, displayHeight) {
    const width = Math.max(1, Math.floor(displayWidth));
    const height = Math.max(1, Math.floor(displayHeight));
    Object.assign(size, { width, height });
    const quarterWidth = Math.max(1, Math.floor(width / 4));
    const quarterHeight = Math.max(1, Math.floor(height / 4));
    bloomA.setSize(quarterWidth, quarterHeight);
    bloomB.setSize(quarterWidth, quarterHeight);
    glow.setSize(quarterWidth, quarterHeight);
    around.setSize(quarterWidth, quarterHeight);

    brightMaterial.uniforms.uSourceTexel.value.set(1 / width, 1 / height);
    blurHorizontalMaterial.uniforms.uDirection.value.set(1 / quarterWidth, 0);
    blurVerticalMaterial.uniforms.uDirection.value.set(0, 1 / quarterHeight);
    developUniforms.uDisplayTexel.value.set(1 / width, 1 / height);
    glowMaterial.uniforms.uBloomTexel.value.set(1 / quarterWidth, 1 / quarterHeight);
    developUniforms.uAspect.value = width / height;
    const volume = volumetrics.setSize(width, height);
    developUniforms.uVolumetricTexel.value.set(1 / volume.width, 1 / volume.height);
  }

  /**
   * Runs the passes; the last one draws to the canvas (render target null). params.throughGlass, if there
   * is a windscreen before the camera, draws it over the picture and returns the new one.
   */
  function render(params) {
    brightMaterial.uniforms.tColor.value = params.colorTexture;
    brightMaterial.uniforms.tDepth.value = params.depthTexture;
    fullscreen.render(renderer, brightMaterial, bloomA);
    fullscreen.render(renderer, blurHorizontalMaterial, bloomB);
    fullscreen.render(renderer, blurVerticalMaterial, bloomA);
    fullscreen.render(renderer, glowMaterial, glow);
    exposureMeter.measure(params.colorTexture, params.meterSync, params.fromSeat ? WINDSCREEN : undefined);

    // Moonlight is too faint to draw visible beams, so at night only the lamps light the air.
    const night = sharedUniforms.uNight.value;
    const beams = night < MOONLIT ? sharedUniforms.uSunBeams.value : 0;
    const lamps = night > 0;
    if (beams > 0 || lamps) {
      beamLight.copy(sharedUniforms.uSunColor.value).multiplyScalar(beams);
      developUniforms.tVolumetric.value = volumetrics.render({ ...params, sun: beamLight, lamps });
    }
    // Scene-linear light: brought to the same exposure the materials use before it is added to
    // display-referred colour.
    developUniforms.uVolumetricGain.value = beams > 0 || lamps ? sharedUniforms.uExposure.value * VOLUMETRIC_STRENGTH : 0;
    developUniforms.uCoarseVolumetric.value = Boolean(params.low) && beams === 0;

    if (developUniforms.uOcclusion.value > 0) {
      developUniforms.tOcclusion.value = occlusion.render(params.depthTexture, params.camera);
      developUniforms.uPlanes.value.set(params.camera.near, params.camera.far);
    }

    const picture = params.throughGlass?.({ color: params.colorTexture, bloom: bloomA.texture, glow: glow.texture }) ?? params.colorTexture;
    developUniforms.tColor.value = params.fromSeat ? seatFocus.render(picture, params.depthTexture, params.camera, size.width, size.height) : picture;
    developUniforms.tDepth.value = params.depthTexture;
    developUniforms.uInvViewProj.value.copy(params.invViewProj);
    developUniforms.uPrevViewProj.value.copy(params.prevViewProj);
    developUniforms.uSunUv.value.copy(params.sunUv);
    developUniforms.uSunVisible.value = beams * params.sunVisible;
    developUniforms.uTime.value = params.time;
    // By the clock rather than by the frame, or a slow computer would smear the road the most.
    developUniforms.uMotionBlur.value = params.motionBlur * Math.min(SHUTTER_SECONDS / Math.max(params.dt, 1e-3), 0.5);
    developUniforms.uGrain.value = params.grain;
    const { level = 0, kick = 0, flow = 0, still = false, electric = false } = params.boost ?? {};
    developUniforms.uBoost.value = level;
    developUniforms.uBoostKick.value = kick;
    developUniforms.uBoostFlow.value = flow;
    developUniforms.uBoostStill.value = still ? 1 : 0;
    developUniforms.uBoostElectric.value = electric ? 1 : 0;
    if (level > 0) vanishingPoint(params.camera, developUniforms.uVanish.value);
    developUniforms.uFromSeat.value = params.fromSeat ? 1 : 0;
    developUniforms.uRain.value = params.rain ?? 0;
    developUniforms.uRainRush.value = params.rainRush ?? 0;
    fullscreen.render(renderer, aroundMaterial, around);
    fullscreen.render(renderer, developMaterial, null);
  }

  return {
    setSize,
    render,
    autoExposure,
    /** 0 switches contact shading off, together with its cost. */
    setContactShading(strength) {
      developUniforms.uOcclusion.value = strength;
    },
  };
}

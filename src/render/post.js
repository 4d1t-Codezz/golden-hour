import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';
import { sharedUniforms } from './sharedLighting.js';
import { VOLUMETRIC, VOLUMETRIC_UPSAMPLE_GLSL, createVolumetricLight } from './volumetrics.js';

/**
 * Post chain, exactly four fullscreen passes:
 *   1. bright-pass + downsample to quarter resolution; alpha gets the sun-shaft occlusion mask
 *   2. gaussian blur, horizontal
 *   3. gaussian blur, vertical
 *   4. develop to the canvas: motion blur, bloom, sun shafts, sharpening, grade, vignette, grain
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
varying vec2 vUv;
${BLOOM_ENCODING_GLSL}

// Display-referred (already tone-mapped) values: the curve maps scene white ~1.5 to about 0.75.
const float THRESHOLD = 0.6;
const float KNEE = 0.25;
// A small share of ALL light also blooms: the veiling glare of hazy air and a diffusion filter.
// It softens edges against bright sky and lifts shadows next to highlights, which a pure
// threshold bloom cannot do.
const float DIFFUSION = 0.05;

vec3 brightTap(vec2 uv, out float weight, out float shaftSource) {
  vec3 linearColor = pow(texture(tColor, uv).rgb, vec3(2.2));
  float brightness = max(linearColor.r, max(linearColor.g, linearColor.b));
  // Soft knee so highlights fade into the bloom instead of popping in at the threshold.
  float soft = clamp(brightness - THRESHOLD + KNEE, 0.0, 2.0 * KNEE);
  soft = soft * soft / (4.0 * KNEE + 1e-5);
  float contribution = max(soft, brightness - THRESHOLD) / max(brightness, 1e-5) + DIFFUSION;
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

const DEVELOP_GLSL = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tBloom;
uniform vec2 uDisplayTexel;
uniform vec2 uBloomTexel;
uniform float uAspect;
uniform mat4 uInvViewProj;
uniform mat4 uPrevViewProj;
uniform vec2 uSunUv;
uniform float uSunVisible;
uniform float uTime;
uniform float uMotionBlur;
uniform float uGrain;
varying vec2 vUv;
${BLOOM_ENCODING_GLSL}
${VOLUMETRIC_UPSAMPLE_GLSL}

const int MOTION_TAPS = 8;
const float MAX_BLUR_UV = 0.035;
const int SHAFT_STEPS = 28;
const float SHARPEN_AMOUNT = 0.3;
const float BLOOM_STRENGTH = 0.5;
// Warm, slightly desaturated sunlight colour of the shafts (display-referred).
const vec3 SHAFT_COLOR = vec3(1.0, 0.86, 0.66);
const float SHAFT_STRENGTH = 1.7;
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
  // Half a frame of motion: roughly a 180 degree shutter.
  vec2 velocity = (vUv - prevUv) * 0.5 * uMotionBlur;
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

// Light shafts: a radial blur toward the sun of the quarter-res, pre-blurred "bright sky" mask
// (bloom alpha), so light streams through gaps in the canopy and around ridgelines. Long, slowly
// decaying marches and the blurred mask make them broad and soft, like light in hazy air rather
// than hard spokes. They are scaled by the air in front of each pixel, so they hang in the space
// between the camera and the forest instead of being painted onto near surfaces.
vec3 sunShafts(float noise, float depth) {
  if (uSunVisible <= 0.0) return vec3(0.0);
  vec2 toSun = uSunUv - vUv;
  vec2 stepUv = toSun * (1.0 / float(SHAFT_STEPS));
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
  illumination /= totalWeight;
  // Squared so the march keeps contrast: a plain average turns the whole view toward the sun
  // into an even grey veil, while real shafts are bright streaks with darker air between them.
  illumination = min(illumination * illumination * 2.2, 1.0);
  float distanceToSun = length(toSun * vec2(uAspect, 1.0));
  // Wide falloff: shafts reach across most of the frame when looking toward a low sun.
  float falloff = 1.0 - smoothstep(0.0, 1.35, distanceToSun);
  float air = depth >= 0.99999 ? 1.0 : 1.0 - exp(-viewDistance(depth) / SHAFT_AIR_DISTANCE);
  return SHAFT_COLOR * illumination * falloff * falloff * air * uSunVisible * SHAFT_STRENGTH;
}

// Identity below the knee, exponential roll-off to 1 above it. The scene is already filmic
// tone-mapped; this only catches what bloom and shafts add on top of bright areas.
vec3 softClip(vec3 x) {
  const float KNEE = 0.88;
  vec3 over = max(x - KNEE, 0.0);
  return min(x, KNEE) + (1.0 - KNEE) * (1.0 - exp(-over / (1.0 - KNEE)));
}

// Colour grade on display-referred linear values.
vec3 grade(vec3 col) {
  col = softClip(col);
  float l = luma(col);

  // Foliage toward olive. "Foliage" is any pixel whose green clearly exceeds its blue without
  // red dominating: pure greens and yellow-greens, but not sky, grey asphalt or autumn reds.
  // Those hues are pulled a little toward red (earthier), darkened slightly and desaturated more
  // than the rest; generic greens otherwise read as saturated "video game" grass.
  float foliage = clamp((col.g - col.b) / max(col.g, 1e-4), 0.0, 1.0) *
    clamp(1.0 - 2.0 * (col.r - col.g) / max(col.g, 1e-4), 0.0, 1.0);
  col.r += (col.g - col.r) * 0.12 * foliage;
  col.g *= 1.0 - 0.04 * foliage;

  // Overall muted palette. Materials, haze and the filmic shoulder already desaturate, so the
  // grade only trims a little more; stacking a strong cut on top left the forest monochrome.
  l = luma(col);
  // Bright foliage (sunlit or backlit sprays) is cut harder than shaded foliage: leaf
  // transmission is saturated by nature, and uncut it read as acid yellow-green on screen.
  col = mix(vec3(l), col, 1.0 - foliage * (0.06 + 0.3 * smoothstep(0.08, 0.45, l)));

  // Split toning: cool shadows, warm highlights.
  float shadowAmount = 1.0 - smoothstep(0.0, 0.35, l);
  float highlightAmount = smoothstep(0.3, 0.95, l);
  col *= mix(vec3(1.0), vec3(0.93, 0.99, 1.07), shadowAmount * 0.7);
  col *= mix(vec3(1.0), vec3(1.06, 1.0, 0.9), highlightAmount * 0.5);

  // A slightly lifted, cool-tinted black: deep shadows without crushing them to pure black.
  col = col * 0.985 + vec3(0.0045, 0.0055, 0.0065);
  return max(col, vec3(0.0));
}

void main() {
  vec2 pixel = gl_FragCoord.xy;
  float noise = gradientNoise(pixel + fract(uTime * 7.31) * 113.0);

  vec4 source = texture(tColor, vUv);
  vec3 center = sharpen(source.rgb);
  vec3 col = motionBlur(center, cameraVelocity(source.a), noise);

  vec3 linearColor = pow(col, vec3(2.2));

  // Three bloom radii from one blurred level: the tight core, a wide halo, and a very wide glow
  // (two rings of four taps, rotated against each other so the taps do not line up).
  vec3 bloomCore = decodeBloom(texture(tBloom, vUv).rgb);
  vec2 wide = uBloomTexel * 7.0;
  vec3 bloomWide = 0.25 * (
    decodeBloom(texture(tBloom, vUv + vec2(wide.x, wide.y)).rgb) +
    decodeBloom(texture(tBloom, vUv + vec2(-wide.x, wide.y)).rgb) +
    decodeBloom(texture(tBloom, vUv + vec2(wide.x, -wide.y)).rgb) +
    decodeBloom(texture(tBloom, vUv + vec2(-wide.x, -wide.y)).rgb));
  vec2 veryWide = uBloomTexel * 20.0;
  vec3 bloomVeryWide = 0.25 * (
    decodeBloom(texture(tBloom, vUv + vec2(veryWide.x, 0.0)).rgb) +
    decodeBloom(texture(tBloom, vUv - vec2(veryWide.x, 0.0)).rgb) +
    decodeBloom(texture(tBloom, vUv + vec2(0.0, veryWide.y)).rgb) +
    decodeBloom(texture(tBloom, vUv - vec2(0.0, veryWide.y)).rgb));
  // Sunlight scattered by the air between the camera and the surface: the beams through the
  // canopy. Added before bloom so the brightest beams glow a little.
  float depth = texture(tDepth, vUv).r;
  float pixelDistance = depth >= 0.99999 ? ${(VOLUMETRIC.maxDistance * 4).toFixed(1)} : viewDistance(depth);
  linearColor += volumetricLight(vUv, pixelDistance);

  linearColor += (bloomCore * 0.6 + bloomWide * 0.5 + bloomVeryWide * 0.4) * BLOOM_STRENGTH;

  // Shafts are light added by the air: screen-like so they lift dark areas more than bright ones.
  vec3 shafts = sunShafts(noise, depth);
  linearColor += shafts * (1.0 - 0.6 * clamp(linearColor, 0.0, 1.0));

  vec3 graded = grade(linearColor);

  vec2 fromCenter = (vUv - 0.5) * vec2(uAspect, 1.0);
  float vignette = mix(1.0, smoothstep(1.2, 0.2, length(fromCenter)), 0.42);
  graded *= vignette;

  vec3 display = pow(graded, vec3(1.0 / 2.2));
  // Mild S-curve in display space for a touch more punch in the mid-tones.
  display = clamp(display, 0.0, 1.0);
  display = mix(display, display * display * (3.0 - 2.0 * display), 0.14);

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

// Display-referred gain on the scene-linear beams; the scene's own filmic curve compresses
// surfaces, so the air needs less than 1:1 to sit at the same brightness as the sunlit road.
const VOLUMETRIC_STRENGTH = 0.8;

function createQuarterTarget() {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
}

export function createPost(renderer, fullscreen) {
  // Ping-pong pair: bright -> A, blur H A -> B, blur V B -> A, develop reads A.
  const bloomA = createQuarterTarget();
  const bloomB = createQuarterTarget();

  const brightMaterial = createFullscreenMaterial({
    fragmentShader: BRIGHT_PASS_GLSL,
    uniforms: {
      tColor: { value: null },
      tDepth: { value: null },
      uSourceTexel: { value: new THREE.Vector2(1, 1) },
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

  const developUniforms = {
    tColor: { value: null },
    tDepth: { value: null },
    tBloom: { value: bloomA.texture },
    uDisplayTexel: { value: new THREE.Vector2(1, 1) },
    uBloomTexel: { value: new THREE.Vector2(1, 1) },
    uAspect: { value: 1 },
    uInvViewProj: { value: new THREE.Matrix4() },
    uPrevViewProj: { value: new THREE.Matrix4() },
    uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
    uSunVisible: { value: 0 },
    uTime: { value: 0 },
    uMotionBlur: { value: 0 },
    uGrain: { value: 0 },
    tVolumetric: { value: null },
    uVolumetricTexel: { value: new THREE.Vector2(1, 1) },
    uVolumetricColor: { value: new THREE.Color() },
  };
  const volumetrics = createVolumetricLight(renderer, fullscreen);
  const developMaterial = createFullscreenMaterial({ fragmentShader: DEVELOP_GLSL, uniforms: developUniforms });

  function setSize(displayWidth, displayHeight) {
    const width = Math.max(1, Math.floor(displayWidth));
    const height = Math.max(1, Math.floor(displayHeight));
    const quarterWidth = Math.max(1, Math.floor(width / 4));
    const quarterHeight = Math.max(1, Math.floor(height / 4));
    bloomA.setSize(quarterWidth, quarterHeight);
    bloomB.setSize(quarterWidth, quarterHeight);

    brightMaterial.uniforms.uSourceTexel.value.set(1 / width, 1 / height);
    blurHorizontalMaterial.uniforms.uDirection.value.set(1 / quarterWidth, 0);
    blurVerticalMaterial.uniforms.uDirection.value.set(0, 1 / quarterHeight);
    developUniforms.uDisplayTexel.value.set(1 / width, 1 / height);
    developUniforms.uBloomTexel.value.set(1 / quarterWidth, 1 / quarterHeight);
    developUniforms.uAspect.value = width / height;
    const volume = volumetrics.setSize(width, height);
    developUniforms.uVolumetricTexel.value.set(1 / volume.width, 1 / volume.height);
  }

  /** Runs the four passes; the last one draws to the canvas (render target null). */
  function render(params) {
    brightMaterial.uniforms.tColor.value = params.colorTexture;
    brightMaterial.uniforms.tDepth.value = params.depthTexture;
    fullscreen.render(renderer, brightMaterial, bloomA);
    fullscreen.render(renderer, blurHorizontalMaterial, bloomB);
    fullscreen.render(renderer, blurVerticalMaterial, bloomA);

    developUniforms.tVolumetric.value = volumetrics.render(params);
    // The march returns light as a fraction of the sun's colour, scene-linear: bring it to the
    // same exposure the materials use before adding it to display-referred colour.
    developUniforms.uVolumetricColor.value
      .copy(sharedUniforms.uSunColor.value)
      .multiplyScalar(sharedUniforms.uExposure.value * VOLUMETRIC_STRENGTH);

    developUniforms.tColor.value = params.colorTexture;
    developUniforms.tDepth.value = params.depthTexture;
    developUniforms.uInvViewProj.value.copy(params.invViewProj);
    developUniforms.uPrevViewProj.value.copy(params.prevViewProj);
    developUniforms.uSunUv.value.copy(params.sunUv);
    developUniforms.uSunVisible.value = params.sunVisible;
    developUniforms.uTime.value = params.time;
    developUniforms.uMotionBlur.value = params.motionBlur;
    developUniforms.uGrain.value = params.grain;
    fullscreen.render(renderer, developMaterial, null);
  }

  return { setSize, render };
}

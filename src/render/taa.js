import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';

/**
 * Temporal anti-aliasing resolve that doubles as the upscaler from render to display resolution.
 *
 * Colours in the chain are gamma-encoded 8-bit with the material tag in alpha (car = 0). History
 * is reprojected per pixel from depth: static world pixels with the camera matrices alone, car
 * pixels additionally through the car's motion since last frame.
 */
const TAA_FRAGMENT_GLSL = /* glsl */ `
uniform sampler2D tCurrent;
uniform sampler2D tHistory;
uniform sampler2D tDepth;
uniform sampler2D tPrevDepth;
uniform vec2 uRenderSize;
uniform vec2 uDisplaySize;
// From this frame's jittered clip space straight to clip space without the jitter, and to last
// frame's for what stands in the world and what rides on the car; see reprojection().
uniform mat4 uUnjitter;
uniform mat4 uWorldMotion;
uniform mat4 uCarMotion;
uniform float uNear;
uniform float uFar;
uniform float uHistoryWeight;
uniform float uClamp;
uniform float uReset;

varying vec2 vUv;

float linearDepth(float depth) {
  float zNdc = depth * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - zNdc * (uFar - uNear));
}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

vec3 rgbToYCoCg(vec3 c) {
  return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25)));
}

vec3 yCoCgToRgb(vec3 c) {
  return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

ivec2 renderTexelAt(vec2 uv) {
  return clamp(ivec2(uv * uRenderSize), ivec2(0), ivec2(uRenderSize) - 1);
}

// Catmull-Rom history fetch in 5 bilinear taps: a plain bilinear fetch would soften the image a
// little more every frame the camera moves, which accumulates into visible blur.
vec3 sampleHistory(vec2 uv) {
  vec2 samplePos = uv * uDisplaySize;
  vec2 texPos1 = floor(samplePos - 0.5) + 0.5;
  vec2 f = samplePos - texPos1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 texPos0 = (texPos1 - 1.0) / uDisplaySize;
  vec2 texPos3 = (texPos1 + 2.0) / uDisplaySize;
  vec2 texPos12 = (texPos1 + w2 / w12) / uDisplaySize;

  vec3 sum = texture(tHistory, vec2(texPos12.x, texPos0.y)).rgb * (w12.x * w0.y);
  sum += texture(tHistory, vec2(texPos0.x, texPos12.y)).rgb * (w0.x * w12.y);
  sum += texture(tHistory, texPos12).rgb * (w12.x * w12.y);
  sum += texture(tHistory, vec2(texPos3.x, texPos12.y)).rgb * (w3.x * w12.y);
  sum += texture(tHistory, vec2(texPos12.x, texPos3.y)).rgb * (w12.x * w3.y);
  float weight = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(sum / weight, vec3(0.0));
}

// FXAA-style edge blend of the current frame, used wherever there is no trustworthy history so
// freshly disoccluded pixels are not raw aliased samples.
vec3 edgeFallback(vec2 uv) {
  vec2 px = 1.0 / uRenderSize;
  vec3 rgbM = texture(tCurrent, uv).rgb;
  float lumaM = luma(rgbM);
  float lumaNW = luma(texture(tCurrent, uv + vec2(-1.0, -1.0) * px).rgb);
  float lumaNE = luma(texture(tCurrent, uv + vec2(1.0, -1.0) * px).rgb);
  float lumaSW = luma(texture(tCurrent, uv + vec2(-1.0, 1.0) * px).rgb);
  float lumaSE = luma(texture(tCurrent, uv + vec2(1.0, 1.0) * px).rgb);
  float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
  float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
  if (lumaMax - lumaMin < max(0.0312, lumaMax * 0.125)) return rgbM;

  // The blend direction runs along the edge, i.e. perpendicular to the luma gradient.
  vec2 dir = vec2(-((lumaNW + lumaNE) - (lumaSW + lumaSE)), (lumaNW + lumaSW) - (lumaNE + lumaSE));
  float dirReduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * (0.25 / 8.0), 1.0 / 128.0);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, -8.0, 8.0) * px;

  vec3 rgbA = 0.5 * (texture(tCurrent, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(tCurrent, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 rgbB = rgbA * 0.5 + 0.25 * (texture(tCurrent, uv - dir * 0.5).rgb + texture(tCurrent, uv + dir * 0.5).rgb);
  float lumaB = luma(rgbB);
  return (lumaB < lumaMin || lumaB > lumaMax) ? rgbA : rgbB;
}

// Pulls the history colour toward the box centre until it lies inside the box. Clipping (rather
// than per-axis clamping) keeps the history hue instead of snapping it to a box corner.
vec3 clipToBox(vec3 history, vec3 boxMin, vec3 boxMax) {
  vec3 center = 0.5 * (boxMax + boxMin);
  vec3 extent = max(0.5 * (boxMax - boxMin), vec3(1e-4));
  vec3 offset = history - center;
  vec3 unit = abs(offset / extent);
  float maxUnit = max(unit.x, max(unit.y, unit.z));
  return maxUnit > 1.0 ? center + offset / maxUnit : history;
}

void main() {
  ivec2 centerTexel = renderTexelAt(vUv);
  float currentTag = texelFetch(tCurrent, centerTexel, 0).a;
  vec3 current = texture(tCurrent, vUv).rgb;

  // Reproject with the front-most depth of the centre and the four corners around it, so
  // silhouettes of moving objects (the car) carry their own motion onto the anti-aliased edge
  // pixels. The corners reach every edge the full 3x3 block would, for half the reads.
  ivec2 closestTexel = centerTexel;
  float closestDepth = texelFetch(tDepth, centerTexel, 0).r;
  ivec2 maxTexel = ivec2(uRenderSize) - 1;
  for (int i = 0; i < 4; i++) {
    ivec2 texel = clamp(centerTexel + 2 * ivec2(i & 1, i >> 1) - 1, ivec2(0), maxTexel);
    float d = texelFetch(tDepth, texel, 0).r;
    if (d < closestDepth) {
      closestDepth = d;
      closestTexel = texel;
    }
  }
  float closestTag = texelFetch(tCurrent, closestTexel, 0).a;
  bool closestIsCar = closestTag < 0.25;
  bool trafficPixel = closestTag >= 0.25 && closestTag < 0.75;

  vec2 closestUv = (vec2(closestTexel) + 0.5) / uRenderSize;
  vec4 clip = vec4(closestUv * 2.0 - 1.0, closestDepth * 2.0 - 1.0, 1.0);
  vec4 currClip = uUnjitter * clip;
  vec4 prevClip = (closestIsCar ? uCarMotion : uWorldMotion) * clip;
  // Both projections are unjittered, so the difference is pure motion and the jitter cancels.
  vec2 motion = (prevClip.xy / prevClip.w - currClip.xy / currClip.w) * 0.5;
  vec2 historyUv = vUv + motion;

  bool historyValid = uReset < 0.5 && prevClip.w > 0.0
    && all(greaterThanEqual(historyUv, vec2(0.0))) && all(lessThanEqual(historyUv, vec2(1.0)));

  if (historyValid) {
    // Disocclusion test: this surface's depth as seen last frame must match what last frame's
    // depth buffer recorded there. The 2x2 bilinear footprint tolerates the sub-pixel jitter
    // difference between frames, which would otherwise reject every edge.
    // clip is the surface's clip position divided by its depth, so that is multiplied back in.
    float expectedDepth = prevClip.w * linearDepth(closestDepth);
    vec2 prevTexelPos = historyUv * uRenderSize - 0.5;
    ivec2 baseTexel = ivec2(floor(prevTexelPos));
    float minDepth = 1e20;
    float maxDepth = 0.0;
    for (int i = 0; i < 4; i++) {
      ivec2 texel = clamp(baseTexel + ivec2(i & 1, i >> 1), ivec2(0), maxTexel);
      float d = linearDepth(texelFetch(tPrevDepth, texel, 0).r);
      minDepth = min(minDepth, d);
      maxDepth = max(maxDepth, d);
    }
    float tolerance = 0.05 + expectedDepth * 0.03;
    historyValid = expectedDepth > minDepth - tolerance && expectedDepth < maxDepth + tolerance;
  }

  vec3 resolved;
  if (!historyValid) {
    resolved = edgeFallback(vUv);
  } else {
    vec3 history = sampleHistory(historyUv);
    float currentWeight = 1.0 - uHistoryWeight;

    if (uClamp > 0.5) {
      // Variance-tightened min/max box of the current 3x3 neighbourhood in YCoCg.
      vec2 px = 1.0 / uRenderSize;
      vec3 boxMin = vec3(1e5);
      vec3 boxMax = vec3(-1e5);
      vec3 mean = vec3(0.0);
      vec3 meanSq = vec3(0.0);
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec3 c = rgbToYCoCg(texture(tCurrent, vUv + vec2(x, y) * px).rgb);
          boxMin = min(boxMin, c);
          boxMax = max(boxMax, c);
          mean += c;
          meanSq += c * c;
        }
      }
      mean /= 9.0;
      vec3 sigma = sqrt(max(meanSq / 9.0 - mean * mean, vec3(0.0)));
      boxMin = max(boxMin, mean - 1.25 * sigma);
      boxMax = min(boxMax, mean + 1.25 * sigma);
      history = yCoCgToRgb(clipToBox(rgbToYCoCg(history), boxMin, boxMax));

      // Fast motion: favour the current frame a little more, trading some aliasing for less
      // smearing, since the history resampling blurs more the further it travels.
      float velocityPixels = length(motion * uDisplaySize);
      currentWeight = mix(currentWeight, max(currentWeight, 0.3), clamp(velocityPixels / 40.0, 0.0, 1.0));
    }

    resolved = mix(history, current, trafficPixel ? max(currentWeight, .66) : currentWeight);
  }

  gl_FragColor = vec4(clamp(resolved, 0.0, 1.0), currentTag);
}
`;

function createHistoryTarget() {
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

/**
 * Writes the shader's three clip-space matrices. They are multiplied out here, in 64 bits: going
 * through world positions in the shader's 32 would, some kilometres from the origin, round the
 * dashboard at the driver's hands to a pixel or two, and its history would smear.
 */
export function reprojection({ invViewProjJittered, viewProjUnjittered, prevViewProjUnjittered, carMatrixInv, prevCarMatrix }, unjitter, worldMotion, carMotion) {
  unjitter.multiplyMatrices(viewProjUnjittered, invViewProjJittered);
  worldMotion.multiplyMatrices(prevViewProjUnjittered, invViewProjJittered);
  carMotion.multiplyMatrices(prevViewProjUnjittered, prevCarMatrix).multiply(carMatrixInv).multiply(invViewProjJittered);
}

export function createTAA(renderer, fullscreen) {
  const historyTargets = [createHistoryTarget(), createHistoryTarget()];
  let writeIndex = 0;
  let resetPending = true;

  const uniforms = {
    tCurrent: { value: null },
    tHistory: { value: null },
    tDepth: { value: null },
    tPrevDepth: { value: null },
    uRenderSize: { value: new THREE.Vector2(1, 1) },
    uDisplaySize: { value: new THREE.Vector2(1, 1) },
    uUnjitter: { value: new THREE.Matrix4() },
    uWorldMotion: { value: new THREE.Matrix4() },
    uCarMotion: { value: new THREE.Matrix4() },
    uNear: { value: 0.25 },
    uFar: { value: 8000 },
    uHistoryWeight: { value: 0.9 },
    uClamp: { value: 1 },
    uReset: { value: 1 },
  };
  const material = createFullscreenMaterial({ uniforms, fragmentShader: TAA_FRAGMENT_GLSL });

  function setSize(displayWidth, displayHeight) {
    const width = Math.max(1, Math.floor(displayWidth));
    const height = Math.max(1, Math.floor(displayHeight));
    if (uniforms.uDisplaySize.value.x === width && uniforms.uDisplaySize.value.y === height) return;
    for (const target of historyTargets) target.setSize(width, height);
    uniforms.uDisplaySize.value.set(width, height);
    // Resized targets hold undefined contents.
    resetPending = true;
  }

  function reset() {
    resetPending = true;
  }

  /** Blends the current frame into the history and returns the display-res result (alpha = tag). */
  function resolve(params) {
    const readTarget = historyTargets[1 - writeIndex];
    const writeTarget = historyTargets[writeIndex];

    uniforms.tCurrent.value = params.colorTexture;
    uniforms.tHistory.value = readTarget.texture;
    uniforms.tDepth.value = params.depthTexture;
    uniforms.tPrevDepth.value = params.prevDepthTexture;
    uniforms.uRenderSize.value.set(params.renderWidth, params.renderHeight);
    reprojection(params, uniforms.uUnjitter.value, uniforms.uWorldMotion.value, uniforms.uCarMotion.value);
    uniforms.uNear.value = params.near;
    uniforms.uFar.value = params.far;
    uniforms.uHistoryWeight.value = params.historyWeight;
    uniforms.uClamp.value = params.clamp ? 1 : 0;
    uniforms.uReset.value = resetPending || params.reset ? 1 : 0;

    fullscreen.render(renderer, material, writeTarget);

    resetPending = false;
    writeIndex = 1 - writeIndex;
    return writeTarget.texture;
  }

  return { setSize, resolve, reset };
}

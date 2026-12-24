import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';
import { AIR_COST, airUniforms } from './lampAir.js';
import { PHASE_GLSL, VOLUMETRIC } from './scattering.js';
import { LAYER, LIGHTING_GLSL, withShared } from './sharedLighting.js';

/**
 * Volumetric light: single scattering in the air near the camera. The sun's ("god rays") takes its
 * visibility from the sun shadow atlas, so trunks and canopy cards cut real beams into the haze
 * wherever the light comes through; at night the lamps' cones take over (lampAir.js).
 *
 * Quarter-resolution passes:
 *   1. march: each pixel's view ray is marched to its surface (at most MAX_DISTANCE metres) with
 *      a per-pixel, per-frame jittered start, sampling the atlas once per step
 *   2. lamps: their cones are added
 *   3. temporal: the jittered march is reprojected and accumulated, clamped to the current
 *      neighbourhood, which turns the step noise into a smooth integral
 * The develop pass then upsamples with depth-aware weights (see VOLUMETRIC_UPSAMPLE_GLSL).
 *
 * Output texel: rgb = in-scattered light (scene-linear),
 * a = distance to the pixel's surface in metres (for the bilateral upsample and reprojection).
 * Both targets are half-float: the scatter integral is tiny in dark air and 8 bits would band.
 */

/**
 * World-space camera position from an inverse view-projection matrix: the camera centre is the
 * point every view ray starts from, which in clip space is the w = 0 point (0, 0, 1, 0).
 */
export function cameraPositionFromInverseViewProjection(invViewProj, target = new THREE.Vector3()) {
  const e = invViewProj.elements;
  // Column 2 of the matrix is the image of (0, 0, 1, 0).
  return target.set(e[8], e[9], e[10]).divideScalar(e[11]);
}

const MARCH_GLSL = /* glsl */ `
${LIGHTING_GLSL}
${PHASE_GLSL}
uniform sampler2D tDepth;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
uniform vec3 uBeamColor;
uniform float uFrame;
varying vec2 vUv;

const int STEPS = ${VOLUMETRIC.steps};
const float MAX_DISTANCE = ${VOLUMETRIC.maxDistance.toFixed(1)};
const float SCATTERING = ${VOLUMETRIC.scattering.toFixed(6)};
const float EXTINCTION = ${VOLUMETRIC.extinction.toFixed(6)};

void main() {
  float depth = texture(tDepth, vUv).r;
  vec4 endH = uInvViewProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec3 toEnd = endH.xyz / endH.w - uCameraPos;
  float dist = length(toEnd);
  vec3 dir = toEnd / max(dist, 1e-4);
  if (depth >= 0.99999) dist = MAX_DISTANCE * 4.0;
  gl_FragColor = vec4(0.0, 0.0, 0.0, min(dist, MAX_DISTANCE * 4.0));
  if (uBeamColor.r <= 0.0) return;
  float rayLength = min(dist, MAX_DISTANCE);

  // Interleaved gradient noise advanced by the golden-ratio-like 5.588 pixel step per frame: each
  // frame starts the march at a new sub-step offset and the temporal pass integrates them.
  vec2 noisePixel = gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0);
  float jitter = fract(52.9829189 * fract(dot(noisePixel, vec2(0.06711056, 0.00583715))));

  float phase = scatteringPhase(dot(dir, uSunDir));

  float stepLength = rayLength / float(STEPS);
  float scatter = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float t = (float(i) + jitter) * stepLength;
    vec3 p = uCameraPos + dir * t;
    float density = exp(-max(p.y - uCameraPos.y + 1.0, 0.0) * ${(1 / VOLUMETRIC.heightFalloffMetres).toFixed(5)});
    float visibility = sunShadowTap(p, ${VOLUMETRIC.outsideVisibility.toFixed(3)}, uCameraPos);
    scatter += visibility * density * exp(-EXTINCTION * t);
  }
  gl_FragColor.rgb = uBeamColor * (scatter * stepLength * SCATTERING * phase);
}
`;

const TEMPORAL_GLSL = /* glsl */ `
uniform sampler2D tCurrent;
uniform sampler2D tHistory;
uniform mat4 uInvViewProj;
uniform mat4 uPrevViewProj;
uniform vec3 uCameraPos;
uniform float uHistoryWeight;
varying vec2 vUv;

void main() {
  vec4 current = texture(tCurrent, vUv);
  ivec2 texel = ivec2(gl_FragCoord.xy);
  ivec2 maxTexel = textureSize(tCurrent, 0) - 1;
  vec3 lo = current.rgb;
  vec3 hi = current.rgb;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec3 light = texelFetch(tCurrent, clamp(texel + ivec2(x, y), ivec2(0), maxTexel), 0).rgb;
      lo = min(lo, light);
      hi = max(hi, light);
    }
  }

  // Reproject the point the march ended at (or a point along the ray for sky pixels).
  vec4 farH = uInvViewProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(farH.xyz / farH.w - uCameraPos);
  vec3 anchor = uCameraPos + dir * current.a;
  vec4 prevClip = uPrevViewProj * vec4(anchor, 1.0);
  vec2 prevUv = prevClip.xy / prevClip.w * 0.5 + 0.5;
  float weight = uHistoryWeight;
  if (prevClip.w <= 0.0 || any(lessThan(prevUv, vec2(0.0))) || any(greaterThan(prevUv, vec2(1.0)))) weight = 0.0;
  vec4 history = texture(tHistory, prevUv);
  // A different surface under the reprojected pixel (disocclusion) has no usable history.
  weight *= 1.0 - smoothstep(0.08, 0.25, abs(history.a - current.a) / max(current.a, 1.0));
  // A little slack around the box: the march noise alone spans it, and a tight clamp would let
  // that noise through every frame.
  vec3 slack = 0.25 * (hi - lo);
  vec3 clamped = clamp(history.rgb, lo - slack, hi + slack);
  gl_FragColor = vec4(mix(current.rgb, clamped, weight), current.a);
}
`;

/**
 * Depth-aware 3x3 upsample of the volumetric target, for the develop pass. Taps whose surface
 * distance differs from the full-resolution pixel's are down-weighted, so beams stop cleanly at
 * trunks and the car instead of bleeding a quarter-res halo around them.
 */
export const VOLUMETRIC_UPSAMPLE_GLSL = /* glsl */ `
uniform sampler2D tVolumetric;
uniform vec2 uVolumetricTexel;
// Display-referred light per unit of scattered light.
uniform float uVolumetricGain;
uniform bool uCoarseVolumetric;

vec3 volumetricLight(vec2 uv, float pixelDistance) {
  if (uCoarseVolumetric) return uVolumetricGain * texture(tVolumetric, uv).rgb;
  vec3 sum = vec3(0.0);
  float weightSum = 1e-4;
  float tolerance = 0.06 * pixelDistance + 0.5;
  float closestGap = 1e9;
  vec3 closest = vec3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 offset = vec2(float(x), float(y));
      vec4 tap = texture(tVolumetric, uv + offset * uVolumetricTexel);
      float gap = abs(tap.a - pixelDistance);
      float spatial = exp(-0.5 * dot(offset, offset));
      float w = spatial * exp(-gap / tolerance);
      sum += tap.rgb * w;
      weightSum += w;
      if (gap < closestGap) {
        closestGap = gap;
        closest = tap.rgb;
      }
    }
  }
  // A lone full-res pixel (a leaf fragment through a gap in the alpha-tested canopy) may match
  // none of the half-res depths; the weighted mean then collapses toward zero and the pixel loses
  // all its haze, speckling distant crowns with dark dots. Fall back to the closest-depth tap.
  float confidence = clamp(weightSum / 0.05, 0.0, 1.0);
  return uVolumetricGain * mix(closest, sum / weightSum, confidence);
}
`;

function createVolumeTarget() {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  return target;
}

export function createVolumetricLight(renderer, fullscreen) {
  const marchTarget = createVolumeTarget();
  const history = [createVolumeTarget(), createVolumeTarget()];
  let historyIndex = 0;
  let frame = 0;
  let historyValid = false;
  const cameraPosition = new THREE.Vector3();

  const marchUniforms = withShared({
    tDepth: airUniforms.tDepth,
    uInvViewProj: airUniforms.uInvViewProj,
    uCameraPos: { value: cameraPosition },
    uBeamColor: { value: new THREE.Vector3() },
    uFrame: { value: 0 },
  });
  const marchMaterial = createFullscreenMaterial({ fragmentShader: MARCH_GLSL, uniforms: marchUniforms });

  const temporalUniforms = {
    tCurrent: { value: marchTarget.texture },
    tHistory: { value: null },
    uInvViewProj: marchUniforms.uInvViewProj,
    uPrevViewProj: { value: new THREE.Matrix4() },
    uCameraPos: { value: cameraPosition },
    uHistoryWeight: { value: VOLUMETRIC.historyWeight },
  };
  const temporalMaterial = createFullscreenMaterial({ fragmentShader: TEMPORAL_GLSL, uniforms: temporalUniforms });

  /** Quarter of the display resolution, like the bloom chain. */
  function setSize(displayWidth, displayHeight) {
    const width = Math.max(1, Math.floor(displayWidth / 4));
    const height = Math.max(1, Math.floor(displayHeight / 4));
    marchTarget.setSize(width, height);
    for (const target of history) target.setSize(width, height);
    airUniforms.uAirTexel.value.set(1 / width, 1 / height);
    historyValid = false;
    return { width, height };
  }

  /** Adds the cones of every lamp in the scene to the march's target. */
  function drawLamps(scene, camera, { samples, range }) {
    airUniforms.uAirSamples.value = samples;
    airUniforms.uAirRange.value = range;
    const { autoClear } = renderer;
    const layers = camera.layers.mask;
    renderer.autoClear = false;
    camera.layers.set(LAYER.AIR);
    renderer.render(scene, camera);
    camera.layers.mask = layers;
    renderer.autoClear = autoClear;
  }

  /**
   * Runs the passes and returns the texture holding this frame's accumulated light. `sun`: the light
   * its beams are made of, black for none; `lamps`: whether they are lit; `low`: to save time.
   */
  function render({ scene, camera, depthTexture, invViewProj, prevViewProj, sun, lamps, low }) {
    cameraPositionFromInverseViewProjection(invViewProj, cameraPosition);
    marchUniforms.tDepth.value = depthTexture;
    marchUniforms.uInvViewProj.value.copy(invViewProj);
    marchUniforms.uBeamColor.value.set(sun.r, sun.g, sun.b);
    marchUniforms.uFrame.value = frame++;
    fullscreen.render(renderer, marchMaterial, marchTarget);
    if (lamps) drawLamps(scene, camera, low ? AIR_COST.low : AIR_COST.full);

    const write = history[historyIndex];
    temporalUniforms.tHistory.value = history[1 - historyIndex].texture;
    temporalUniforms.uPrevViewProj.value.copy(prevViewProj);
    temporalUniforms.uHistoryWeight.value = historyValid ? VOLUMETRIC.historyWeight : 0;
    fullscreen.render(renderer, temporalMaterial, write);
    historyValid = true;
    historyIndex = 1 - historyIndex;
    return write.texture;
  }

  return { setSize, render };
}

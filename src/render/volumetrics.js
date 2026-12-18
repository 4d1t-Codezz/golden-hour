import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';
import { LIGHTING_GLSL, withShared } from './sharedLighting.js';

/**
 * Volumetric sun light ("god rays"): single scattering of the sun in the air near the camera,
 * with visibility taken from the sun shadow atlas, so trunks and canopy cards cut real beams
 * into the haze wherever the light comes through.
 *
 * Two quarter-resolution passes:
 *   1. march: each pixel's view ray is marched to its surface (at most MAX_DISTANCE metres) with
 *      a per-pixel, per-frame jittered start, sampling the atlas once per step
 *   2. temporal: the jittered march is reprojected and accumulated, clamped to the current
 *      neighbourhood, which turns the step noise into a smooth integral
 * The develop pass then upsamples with depth-aware weights (see VOLUMETRIC_UPSAMPLE_GLSL).
 *
 * Output texel: r = in-scattered sun light as a fraction of the sun colour (scene-linear),
 * g = distance to the pixel's surface in metres (for the bilateral upsample and reprojection).
 * Both targets are half-float: the scatter integral is tiny in dark air and 8 bits would band.
 */

export const VOLUMETRIC = Object.freeze({
  // The shadow atlas covers ~90 m around a point 25 m ahead of the car; beams are only resolved
  // inside it. Beyond, the ordinary height fog carries the haze.
  maxDistance: 110,
  steps: 20,
  // Scattering coefficient per metre: clear forest air with a little haze, enough to show beams
  // without veiling the whole corridor.
  scattering: 1 / 240,
  // Extinction includes absorption by the same haze.
  extinction: 1 / 140,
  // Forward-scattering haze plus an isotropic share, so beams are clearly brightest toward the
  // sun but still visible when it is to the side.
  anisotropy: 0.6,
  forwardShare: 0.75,
  // Air above the camera thins quickly: beams belong in the space under the canopy, and dense
  // lit air above the crowns would wash the sky glow into a flat sheet.
  heightFalloffMetres: 22,
  // Visibility assumed where the atlas has no data (beyond the window): partly lit air.
  outsideVisibility: 0.35,
  historyWeight: 0.9,
});

/** Henyey-Greenstein phase function (per steradian). JS twin of the GLSL below. */
export function henyeyGreenstein(cosTheta, g) {
  const g2 = g * g;
  return (1 - g2) / (4 * Math.PI * (1 + g2 - 2 * g * cosTheta) ** 1.5);
}

/**
 * World-space camera position from an inverse view-projection matrix: the camera centre is the
 * point every view ray starts from, which in clip space is the w = 0 point (0, 0, 1, 0).
 */
export function cameraPositionFromInverseViewProjection(invViewProj, target = new THREE.Vector3()) {
  const e = invViewProj.elements;
  // Column 2 of the matrix is the image of (0, 0, 1, 0).
  return target.set(e[8], e[9], e[10]).divideScalar(e[11]);
}

const PHASE_GLSL = /* glsl */ `
float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.5663706 * pow(1.0 + g2 - 2.0 * g * cosTheta, 1.5));
}
`;

const MARCH_GLSL = /* glsl */ `
${LIGHTING_GLSL}
${PHASE_GLSL}
uniform sampler2D tDepth;
uniform mat4 uInvViewProj;
uniform vec3 uCameraPos;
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
  float rayLength = min(dist, MAX_DISTANCE);

  // Interleaved gradient noise advanced by the golden-ratio-like 5.588 pixel step per frame: each
  // frame starts the march at a new sub-step offset and the temporal pass integrates them.
  vec2 noisePixel = gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0);
  float jitter = fract(52.9829189 * fract(dot(noisePixel, vec2(0.06711056, 0.00583715))));

  float cosTheta = dot(dir, uSunDir);
  float phase = mix(1.0 / 12.5663706, henyeyGreenstein(cosTheta, ${VOLUMETRIC.anisotropy.toFixed(3)}), ${VOLUMETRIC.forwardShare.toFixed(3)});

  float stepLength = rayLength / float(STEPS);
  float scatter = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float t = (float(i) + jitter) * stepLength;
    vec3 p = uCameraPos + dir * t;
    float density = exp(-max(p.y - uCameraPos.y + 1.0, 0.0) * ${(1 / VOLUMETRIC.heightFalloffMetres).toFixed(5)});
    float visibility = sunShadowTap(p, ${VOLUMETRIC.outsideVisibility.toFixed(3)}, uCameraPos);
    scatter += visibility * density * exp(-EXTINCTION * t);
  }
  scatter *= stepLength * SCATTERING * phase;
  gl_FragColor = vec4(scatter, min(dist, MAX_DISTANCE * 4.0), 0.0, 1.0);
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
  float lo = current.r;
  float hi = current.r;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float r = texelFetch(tCurrent, clamp(texel + ivec2(x, y), ivec2(0), maxTexel), 0).r;
      lo = min(lo, r);
      hi = max(hi, r);
    }
  }

  // Reproject the point the march ended at (or a point along the ray for sky pixels).
  vec4 farH = uInvViewProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(farH.xyz / farH.w - uCameraPos);
  vec3 anchor = uCameraPos + dir * current.g;
  vec4 prevClip = uPrevViewProj * vec4(anchor, 1.0);
  vec2 prevUv = prevClip.xy / prevClip.w * 0.5 + 0.5;
  float weight = uHistoryWeight;
  if (prevClip.w <= 0.0 || any(lessThan(prevUv, vec2(0.0))) || any(greaterThan(prevUv, vec2(1.0)))) weight = 0.0;
  vec4 history = texture(tHistory, prevUv);
  // A different surface under the reprojected pixel (disocclusion) has no usable history.
  weight *= 1.0 - smoothstep(0.08, 0.25, abs(history.g - current.g) / max(current.g, 1.0));
  // A little slack around the box: the march noise alone spans it, and a tight clamp would let
  // that noise through every frame.
  float slack = 0.25 * (hi - lo);
  float clamped = clamp(history.r, lo - slack, hi + slack);
  gl_FragColor = vec4(mix(current.r, clamped, weight), current.g, 0.0, 1.0);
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
uniform vec3 uVolumetricColor;

vec3 volumetricLight(vec2 uv, float pixelDistance) {
  float sum = 0.0;
  float weightSum = 1e-4;
  float tolerance = 0.06 * pixelDistance + 0.5;
  float closestGap = 1e9;
  float closest = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 offset = vec2(float(x), float(y));
      vec2 tap = texture(tVolumetric, uv + offset * uVolumetricTexel).rg;
      float gap = abs(tap.g - pixelDistance);
      float spatial = exp(-0.5 * dot(offset, offset));
      float w = spatial * exp(-gap / tolerance);
      sum += tap.r * w;
      weightSum += w;
      if (gap < closestGap) {
        closestGap = gap;
        closest = tap.r;
      }
    }
  }
  // A lone full-res pixel (a leaf fragment through a gap in the alpha-tested canopy) may match
  // none of the half-res depths; the weighted mean then collapses toward zero and the pixel loses
  // all its haze, speckling distant crowns with dark dots. Fall back to the closest-depth tap.
  float confidence = clamp(weightSum / 0.05, 0.0, 1.0);
  return uVolumetricColor * mix(closest, sum / weightSum, confidence);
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
    tDepth: { value: null },
    uInvViewProj: { value: new THREE.Matrix4() },
    uCameraPos: { value: cameraPosition },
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
    historyValid = false;
    return { width, height };
  }

  /** Runs both passes and returns the texture holding this frame's accumulated light. */
  function render({ depthTexture, invViewProj, prevViewProj }) {
    cameraPositionFromInverseViewProjection(invViewProj, cameraPosition);
    marchUniforms.tDepth.value = depthTexture;
    marchUniforms.uInvViewProj.value.copy(invViewProj);
    marchUniforms.uFrame.value = frame++;
    fullscreen.render(renderer, marchMaterial, marchTarget);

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

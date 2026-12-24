import * as THREE from 'three';
import { AUTO_EXPOSURE, LOG_EPSILON, METER_WEIGHT } from './autoExposure.js';
import { createFullscreenMaterial } from './fullscreen.js';
import { inverseToneCurve, sharedUniforms } from './sharedLighting.js';

/**
 * Measures how bright each frame is for the eye adaptation without ever waiting for the GPU.
 *
 * Reading pixels back makes the browser wait until the GPU has caught up, even through a pixel
 * buffer with a fence: a hitch of up to 0.2 s several times a second on a busy machine. Occlusion
 * query results do not: they arrive by themselves a few frames later. So the whole measurement
 * runs on the GPU, down to one 8-bit code, and eight queries carry its bits.
 */
const KEY_BITS = 8;
const KEY_LEVELS = 2 ** KEY_BITS - 1;
// Range of scene keys the code covers, as powers of two: a step is 2 % of exposure at most.
const KEY_MIN_LOG2 = -14;
const KEY_MAX_LOG2 = 4;

/** JS twin of the code KEY_GLSL writes for a scene key. */
export function meterKeyCode(sceneKey) {
  const position = (Math.log2(sceneKey) - KEY_MIN_LOG2) / (KEY_MAX_LOG2 - KEY_MIN_LOG2);
  return Math.round(Math.min(Math.max(position, 0), 1) * KEY_LEVELS);
}

export function meterKeyFromCode(code) {
  return 2 ** (KEY_MIN_LOG2 + (code / KEY_LEVELS) * (KEY_MAX_LOG2 - KEY_MIN_LOG2));
}

// Average display luminance of each meter texel's block of the frame (4x4 bilinear taps, each
// covering 2x2 pixels), stored gamma-encoded so 8 bits keep precision in the darks.
const LUMINANCE_GLSL = /* glsl */ `
uniform sampler2D tColor;
uniform vec2 uBlockUv;
// The part of the frame that is metered: lower left corner, width and height.
uniform vec4 uWindow;
varying vec2 vUv;

void main() {
  float sum = 0.0;
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec2 offset = (vec2(float(x), float(y)) + 0.5) / 4.0 - 0.5;
      vec3 linearColor = pow(texture(tColor, uWindow.xy + (vUv + offset * uBlockUv) * uWindow.zw).rgb, vec3(2.2));
      sum += dot(linearColor, vec3(0.2126, 0.7152, 0.0722));
    }
  }
  gl_FragColor = vec4(pow(sum / 16.0, 1.0 / 2.2), 0.0, 0.0, 1.0);
}
`;

const glsl = (value) => value.toExponential(8);
const { meterWidth, meterHeight, lowTrim, highTrim } = AUTO_EXPOSURE;
// Exposed scene luminance behind each 8-bit display level.
const SCENE_OF_LEVEL = Array.from({ length: 256 }, (_, level) => inverseToneCurve((level / 255) ** 2.2));

// GPU twin of meterSceneKey(): the levels are already in order, so a histogram replaces its sort.
const KEY_GLSL = /* glsl */ `
uniform sampler2D tLuminance;
uniform float uExposure;
const float SCENE_OF_LEVEL[256] = float[256](${SCENE_OF_LEVEL.map(glsl).join(',')});

void main() {
  float weights[256];
  for (int i = 0; i < 256; i++) weights[i] = 0.0;
  float total = 0.0;
  for (int y = 0; y < ${meterHeight}; y++) {
    for (int x = 0; x < ${meterWidth}; x++) {
      vec2 at = (vec2(float(x), float(y)) + 0.5) / vec2(${glsl(meterWidth)}, ${glsl(meterHeight)});
      vec2 d = (at - vec2(${METER_WEIGHT.center.map(glsl)})) / vec2(${METER_WEIGHT.spread.map(glsl)});
      float weight = ${glsl(METER_WEIGHT.floor)} + exp(-dot(d, d));
      weights[int(texelFetch(tLuminance, ivec2(x, y), 0).r * 255.0 + 0.5)] += weight;
      total += weight;
    }
  }
  float low = total * ${glsl(lowTrim)};
  float high = total * ${glsl(1 - highTrim)};
  float cumulative = 0.0;
  float sum = 0.0;
  float kept = 0.0;
  for (int i = 0; i < 256; i++) {
    float inside = max(min(cumulative + weights[i], high) - max(cumulative, low), 0.0);
    cumulative += weights[i];
    sum += log(SCENE_OF_LEVEL[i] / uExposure + ${glsl(LOG_EPSILON)}) * inside;
    kept += inside;
  }
  float key = sum / max(kept, 1e-9) / log(2.0);
  gl_FragColor = vec4(clamp((key - ${glsl(KEY_MIN_LOG2)}) / ${glsl(KEY_MAX_LOG2 - KEY_MIN_LOG2)}, 0.0, 1.0));
}
`;

const BIT_GLSL = /* glsl */ `
uniform sampler2D tKey;
uniform int uBit;

void main() {
  int code = int(texelFetch(tKey, ivec2(0), 0).r * ${glsl(KEY_LEVELS)} + 0.5);
  if (((code >> uBit) & 1) == 0) discard;
  gl_FragColor = vec4(1.0);
}
`;

const WHOLE_FRAME = [0, 0, 1, 1];

function createTarget(width, height) {
  return new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  });
}

/** Feeds `eye` (createAutoExposure()) with readings of the frames given to measure(). */
export function createExposureMeter(renderer, fullscreen, eye) {
  const gl = renderer.getContext();
  const luminance = createTarget(meterWidth, meterHeight);
  const key = createTarget(1, 1);
  const unused = createTarget(1, 1);
  const luminanceMaterial = createFullscreenMaterial({
    fragmentShader: LUMINANCE_GLSL,
    uniforms: { tColor: { value: null }, uBlockUv: { value: new THREE.Vector2(1 / meterWidth, 1 / meterHeight) }, uWindow: { value: new THREE.Vector4() } },
  });
  const keyMaterial = createFullscreenMaterial({
    fragmentShader: KEY_GLSL,
    uniforms: { tLuminance: { value: luminance.texture }, uExposure: sharedUniforms.uExposure },
  });
  const bitMaterial = createFullscreenMaterial({
    fragmentShader: BIT_GLSL,
    uniforms: { tKey: { value: key.texture }, uBit: { value: 0 } },
  });
  const queries = Array.from({ length: KEY_BITS }, () => gl.createQuery());
  const pixels = new Uint8Array(meterWidth * meterHeight * 4);
  let pendingEpoch = null;

  function collect() {
    // Queries finish in the order they were made, so the last one speaks for all.
    if (!gl.getQueryParameter(queries.at(-1), gl.QUERY_RESULT_AVAILABLE)) return;
    let code = 0;
    queries.forEach((query, bit) => {
      if (gl.getQueryParameter(query, gl.QUERY_RESULT)) code |= 1 << bit;
    });
    eye.measureKey(meterKeyFromCode(code), pendingEpoch);
    pendingEpoch = null;
  }

  /**
   * `sync` waits for the reading. Scripted (?debug) stepping runs many frames without ever
   * yielding to the browser, so results that arrive by themselves never would. `window` is the part of
   * the frame that shows the scene ([x, y, width, height] from the lower left, 0..1).
   */
  function measure(colorTexture, sync, window = WHOLE_FRAME) {
    if (pendingEpoch !== null) collect();
    if (pendingEpoch !== null && !sync) return;
    luminanceMaterial.uniforms.tColor.value = colorTexture;
    luminanceMaterial.uniforms.uWindow.value.fromArray(window);
    fullscreen.render(renderer, luminanceMaterial, luminance);
    if (sync) {
      renderer.readRenderTargetPixels(luminance, 0, 0, meterWidth, meterHeight, pixels);
      eye.measure(pixels, meterWidth, meterHeight, sharedUniforms.uExposure.value, eye.epoch);
      return;
    }
    fullscreen.render(renderer, keyMaterial, key);
    queries.forEach((query, bit) => {
      bitMaterial.uniforms.uBit.value = bit;
      gl.beginQuery(gl.ANY_SAMPLES_PASSED, query);
      fullscreen.render(renderer, bitMaterial, unused);
      gl.endQuery(gl.ANY_SAMPLES_PASSED);
    });
    pendingEpoch = eye.epoch;
  }

  return { measure };
}

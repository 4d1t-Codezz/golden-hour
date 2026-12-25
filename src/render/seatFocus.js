// From the driver's seat the eyes rest on the road: the nearer a part of the car is, the softer it shows.
import * as THREE from 'three';
import { TAG } from './sharedLighting.js';
import { createFullscreenMaterial } from './fullscreen.js';

export const SEAT_FOCUS = Object.freeze({
  // Metres from the eyes beyond which everything is sharp.
  sharpFrom: 3.2,
  // Radius of the blur, in heights of the picture, for each 1/m that a part is nearer than that. Barely felt at
  // the wheel: more of it, and leather, stitches and switches lose what they are made of.
  perDioptre: 0.00072,
  widest: 0.0016,
});

/** Radius of the blur, in heights of the picture, of a part of the car so many metres from the eyes. */
export function focusRadius(metres, isScreen = false) {
  // Screens and mirrors are there to be read.
  if (isScreen) return 0;
  const { sharpFrom, perDioptre, widest } = SEAT_FOCUS;
  return Math.min(widest, perDioptre * Math.max(0, 1 / metres - 1 / sharpFrom));
}

const glsl = (value) => value.toFixed(6);
// Enough for a disk two pixels in radius.
const TAPS = 6;

const SEAT_FOCUS_GLSL = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uPlanes;
uniform float uAspect;
uniform float uHeight;
varying vec2 vUv;

// The same as focusRadius(), for the pixel of the picture at uv that carries this tag.
float radiusAt(vec2 uv, float tag) {
  if (tag > ${glsl(TAG.SCREEN / 2)}) return 0.0;
  float depth = texture(tDepth, uv).r;
  float metres = uPlanes.x * uPlanes.y / (uPlanes.y - depth * (uPlanes.y - uPlanes.x));
  return min(${glsl(SEAT_FOCUS.widest)}, ${glsl(SEAT_FOCUS.perDioptre)} * max(0.0, 1.0 / metres - ${glsl(1 / SEAT_FOCUS.sharpFrom)}));
}

void main() {
  vec4 middle = texture(tColor, vUv);
  float own = radiusAt(vUv, middle.a);
  // So small a blur need not spread over the sharp road beside it, which therefore costs nothing.
  if (own * uHeight < 0.4) {
    gl_FragColor = middle;
    return;
  }
  // The colours are gamma-encoded; light adds up as their squares, nearly.
  vec3 light = middle.rgb * middle.rgb;
  vec3 sum = light;
  for (int i = 0; i < ${TAPS}; i++) {
    float away = own * sqrt((float(i) + 0.5) / ${TAPS}.0);
    float angle = float(i) * 2.3999632;
    vec4 there = texture(tColor, vUv + vec2(cos(angle), sin(angle)) * away * vec2(1.0 / uAspect, 1.0));
    // What is lit up in a screen stays in it.
    sum += there.a > ${glsl(TAG.SCREEN / 2)} && there.a < 0.25 ? light : there.rgb * there.rgb;
  }
  gl_FragColor = vec4(sqrt(sum / ${TAPS + 1}.0), middle.a);
}
`;

export function createSeatFocus(renderer, fullscreen) {
  const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const uniforms = {
    tColor: { value: null },
    tDepth: { value: null },
    uPlanes: { value: new THREE.Vector2() },
    uAspect: { value: 1 },
    uHeight: { value: 1 },
  };
  const material = createFullscreenMaterial({ fragmentShader: SEAT_FOCUS_GLSL, uniforms });
  return {
    /** Returns `colorTexture` as the driver sees it, `width` by `height` pixels. */
    render(colorTexture, depthTexture, camera, width, height) {
      // Players who never sit inside need no memory for it.
      if (target.width !== width || target.height !== height) target.setSize(width, height);
      uniforms.tColor.value = colorTexture;
      uniforms.tDepth.value = depthTexture;
      uniforms.uPlanes.value.set(camera.near, camera.far);
      uniforms.uAspect.value = width / height;
      uniforms.uHeight.value = height;
      fullscreen.render(renderer, material, target);
      return target.texture;
    },
  };
}

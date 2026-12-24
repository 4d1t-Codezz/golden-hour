// From the driver's seat the eyes rest on the road: the nearer a part of the car is, the softer it shows.
import * as THREE from 'three';
import { TAG } from './sharedLighting.js';
import { createFullscreenMaterial } from './fullscreen.js';

export const SEAT_FOCUS = Object.freeze({
  // Metres from the eyes beyond which everything is sharp.
  sharpFrom: 3.2,
  // Radius of the blur, in heights of the picture, for each 1/m that a part is nearer than that.
  perDioptre: 0.003,
  widest: 0.0068,
  // Screens and mirrors are there to be read: they keep this share of the blur.
  screenShare: 0.3,
});

/** Radius of the blur, in heights of the picture, of a part of the car so many metres from the eyes. */
export function focusRadius(metres, isScreen = false) {
  const { sharpFrom, perDioptre, widest, screenShare } = SEAT_FOCUS;
  const radius = Math.min(widest, perDioptre * Math.max(0, 1 / metres - 1 / sharpFrom));
  return isScreen ? radius * screenShare : radius;
}

const glsl = (value) => value.toFixed(6);
const TAPS = 12;

const SEAT_FOCUS_GLSL = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uPlanes;
uniform float uAspect;
uniform float uHeight;
varying vec2 vUv;

// The same as focusRadius(), for the pixel of the picture at uv that carries this tag.
float radiusAt(vec2 uv, float tag) {
  if (tag > 0.25) return 0.0;
  float depth = texture(tDepth, uv).r;
  float metres = uPlanes.x * uPlanes.y / (uPlanes.y - depth * (uPlanes.y - uPlanes.x));
  float radius = min(${glsl(SEAT_FOCUS.widest)}, ${glsl(SEAT_FOCUS.perDioptre)} * max(0.0, 1.0 / metres - ${glsl(1 / SEAT_FOCUS.sharpFrom)}));
  return tag > ${glsl(TAG.SCREEN / 2)} ? radius * ${glsl(SEAT_FOCUS.screenShare)} : radius;
}

void main() {
  vec4 middle = texture(tColor, vUv);
  vec2 perHeight = vec2(1.0 / uAspect, 1.0);
  float own = radiusAt(vUv, middle.a);
  // What is out of focus spreads over the sharp road beside it, so the widest blur around counts.
  float widest = own;
  for (int i = 0; i < 4; i++) {
    float angle = 0.7 + float(i) * 1.5707963;
    vec2 uv = vUv + vec2(cos(angle), sin(angle)) * perHeight * ${glsl(SEAT_FOCUS.widest * 0.75)};
    widest = max(widest, radiusAt(uv, texture(tColor, uv).a));
  }
  if (widest * uHeight < 0.5) {
    gl_FragColor = middle;
    return;
  }
  // The colours are gamma-encoded; light adds up as their squares, nearly.
  vec3 light = middle.rgb * middle.rgb;
  vec3 sum = light;
  for (int i = 0; i < ${TAPS}; i++) {
    float away = widest * sqrt((float(i) + 0.5) / ${TAPS}.0);
    float angle = float(i) * 2.3999632;
    vec2 uv = vUv + vec2(cos(angle), sin(angle)) * away * perHeight;
    vec4 there = texture(tColor, uv);
    float reaches = smoothstep(away * 0.8, away * 1.05, max(radiusAt(uv, there.a), own));
    sum += mix(light, there.rgb * there.rgb, reaches);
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

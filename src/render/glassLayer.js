import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';

/** Most pieces that can melt together; more of one group are drawn as separate glass. */
export const MAX_SHAPES = 4;
// CSS pixels.
const SHADOW_REACH = 40;

const GLASS_GLSL = /* glsl */ `
uniform sampler2D tBackdrop;  // the finished picture at half size, with its mipmaps
uniform vec2 uTexel;          // one canvas pixel in texture coordinates
uniform float uPixel;         // canvas pixels per CSS pixel
uniform vec2 uLight;          // where on the rim the light falls
uniform vec3 uTouch;          // canvas pixels, strength
uniform int uCount;
uniform vec4 uShape[${MAX_SHAPES}];  // centre and half size, canvas pixels
uniform vec4 uTint[${MAX_SHAPES}];
uniform vec3 uLook[${MAX_SHAPES}];   // corner radius, opacity, density

const float MELT = 13.0;       // CSS pixels between two pieces that reach for each other
const float BEZEL = 20.0;      // from the rim to the flat middle
const float THICKNESS = 1.7;   // times the bezel
const float INDEX = 1.5;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float boxDistance(vec2 p, vec4 shape, float radius) {
  vec2 q = abs(p - shape.xy) - shape.zw + radius;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - radius;
}

/** Distance to all pieces together, which bulge towards and into each other like drops. */
float glassDistance(vec2 p) {
  float d = boxDistance(p, uShape[0], uLook[0].x);
  float k = MELT * uPixel;
  for (int i = 1; i < uCount; i++) {
    float next = boxDistance(p, uShape[i], uLook[i].x);
    float h = clamp(0.5 + 0.5 * (d - next) / k, 0.0, 1.0);
    d = mix(d, next, h) - k * h * (1.0 - h);
  }
  return d;
}

vec3 backdrop(vec2 pixel, float lod) {
  return textureLod(tBackdrop, pixel * uTexel, lod).rgb;
}

/** Taps on a ring hide the blocks of the coarse level. */
vec3 frosted(vec2 pixel, float lod) {
  vec2 r = vec2(0.92, 0.38) * exp2(lod + 1.0);
  return 0.25 * (backdrop(pixel + r, lod) + backdrop(pixel + vec2(-r.y, r.x), lod) + backdrop(pixel - r, lod) + backdrop(pixel + vec2(r.y, -r.x), lod));
}

void main() {
  vec2 at = gl_FragCoord.xy;
  float d = glassDistance(at);

  // Looks blend where two pieces meet.
  vec4 tint = vec4(0.0);
  vec3 look = vec3(0.0);
  float bezel = 0.0;
  float height = 0.0;  // within the piece, from 0 at its foot to 1 at its top
  float total = 0.0;
  for (int i = 0; i < uCount; i++) {
    float weight = exp(-max(boxDistance(at, uShape[i], uLook[i].x) - d, 0.0) / (3.0 * uPixel)) + 1e-6;
    tint += weight * uTint[i];
    look += weight * uLook[i];
    height += weight * clamp(0.5 + 0.5 * (at.y - uShape[i].y) / uShape[i].w, 0.0, 1.0);
    bezel += weight * min(BEZEL * uPixel, 0.85 * min(uShape[i].z, uShape[i].w));
    total += weight;
  }
  tint /= total;
  look /= total;
  bezel /= total;
  height /= total;
  float opacity = look.y;
  float density = look.z;

  float coverage = clamp(0.5 - d, 0.0, 1.0);
  float below = glassDistance(at + vec2(0.0, 7.0 * uPixel));
  float shade = 1.0 - smoothstep(-8.0, ${SHADOW_REACH.toFixed(1)} - 8.0, below / uPixel);
  // Coloured glass throws its own colour on what lies under it, clear glass only a shadow.
  vec3 glow = tint.rgb * tint.a * tint.a * 0.5;
  float shadow = shade * shade * mix(mix(0.16, 0.26, density), 0.42, tint.a);
  if (coverage <= 0.0) {
    gl_FragColor = vec4(glow, shadow * opacity);
    return;
  }

  vec2 e = vec2(1.0, 0.0);
  vec2 outward = normalize(vec2(glassDistance(at + e.xy) - glassDistance(at - e.xy), glassDistance(at + e.yx) - glassDistance(at - e.yx)) + 1e-5);

  // The rim curves down like a drop of water, (1 - (1 - t)^4)^(1/4) high, and bends the view.
  float t = clamp(-d / bezel, 0.02, 1.0);
  float rest = 1.0 - t;
  float rise = 1.0 - rest * rest * rest * rest;
  float slope = rest * rest * rest * pow(rise, -0.75);
  vec3 ray = refract(vec3(0.0, 0.0, -1.0), normalize(vec3(outward * slope, 1.0)), 1.0 / INDEX);
  vec2 bend = ray.xy / -ray.z * THICKNESS * bezel;

  float lod = log2(max(uPixel, 0.5)) - 1.0 + mix(0.2, mix(1.4, 2.9, density), smoothstep(0.0, 0.9, t));
  lod = max(lod, 0.0);
  vec3 color;
  if (rest > 0.0) {
    // Glass bends blue more than red.
    color = vec3(frosted(at + bend * 0.95, lod).r, frosted(at + bend, lod).g, frosted(at + bend * 1.05, lod).b);
  } else color = frosted(at, lod);

  // White text has to stay readable: what is bright behind it is held down, what is dark hardly.
  float behind = dot(frosted(at + bend, lod + 2.0), LUMA);
  float ceiling = mix(0.52, 0.36, density);
  color /= 1.0 + behind * (1.0 / ceiling - 1.0);
  color = max(mix(vec3(dot(color, LUMA)), color, 1.32), 0.0);
  // Over the night the glass itself still catches a little light, from the sky above more than below.
  float sheen = height * height;
  color += mix(0.012, 0.05, sheen) * vec3(0.9, 0.96, 1.08);
  vec3 lit = tint.rgb * (0.9 + 0.5 * dot(color, LUMA)) + 0.13 * sheen * (1.0 - tint.rgb * 0.5);
  color = mix(color, lit, tint.a);

  // Light runs along the rim where it faces the light, and leaves opposite.
  float facing = dot(outward, uLight);
  float glint = facing > 0.0 ? 1.0 : 0.6;
  glint *= facing * facing * facing * facing;
  float line = smoothstep(1.3 * uPixel, 0.2 * uPixel, -d);
  float halo = smoothstep(9.0 * uPixel, 0.0, -d);
  float light = mix(0.72, 1.0, smoothstep(0.02, 0.5, behind));
  color += light * (line * (0.09 + 0.85 * glint) + halo * halo * 0.16 * glint);

  // A finger lights the glass up from below.
  float finger = length(at - uTouch.xy) / uPixel;
  color += uTouch.z * (0.07 + 0.24 * exp(-finger * finger / 3600.0));

  float alpha = mix(shadow, 1.0, coverage);
  gl_FragColor = vec4(mix(glow * shadow, color, coverage) / alpha, alpha * opacity);
}
`;

/** Darker on the left, where the menus are: the title is written straight on the picture. */
const SHADE_GLSL = /* glsl */ `
uniform float uShade;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(vec3(0.015, 0.02, 0.03), uShade * mix(0.46, 0.08, smoothstep(0.0, 0.62, vUv.x)));
}
`;

/**
 * The glass of the interface over the finished picture: it frosts, bends and tints what is behind
 * it, which CSS can only do in some browsers and by redrawing the whole page. Draws last, straight
 * to the canvas. All pieces look through one small copy of the picture.
 */
export function createGlassLayer(renderer, fullscreen) {
  const gl = renderer.getContext();
  const canvasSize = new THREE.Vector2();
  const shapes = Array.from({ length: MAX_SHAPES }, () => new THREE.Vector4());
  const tints = Array.from({ length: MAX_SHAPES }, () => new THREE.Vector4());
  const looks = Array.from({ length: MAX_SHAPES }, () => new THREE.Vector3());
  const copy = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const uniforms = {
    tBackdrop: { value: copy.texture },
    uTexel: { value: new THREE.Vector2() },
    uPixel: { value: 1 },
    uLight: { value: new THREE.Vector2() },
    uTouch: { value: new THREE.Vector3() },
    uCount: { value: 0 },
    uShape: { value: shapes },
    uTint: { value: tints },
    uLook: { value: looks },
  };
  const material = createFullscreenMaterial({ uniforms, fragmentShader: GLASS_GLSL });
  material.transparent = true;
  const shadeUniforms = { uShade: { value: 0 } };
  const shadeMaterial = createFullscreenMaterial({ uniforms: shadeUniforms, fragmentShader: SHADE_GLSL });
  shadeMaterial.transparent = true;

  /** Halving is exact with a linear blit, and glass never shows anything sharper. */
  function copyCanvas(width, height) {
    copy.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    renderer.initRenderTarget(copy);
    const { state, properties } = renderer;
    renderer.setRenderTarget(null);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, properties.get(copy).__webglFramebuffer);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, copy.width, copy.height, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    state.bindTexture(gl.TEXTURE_2D, properties.get(copy.texture).__webglTexture);
    gl.generateMipmap(gl.TEXTURE_2D);
    state.unbindTexture();
  }

  /** Draws up to MAX_SHAPES pieces as one body of glass. */
  function drawBody(body, touch, scale) {
    const { x: width, y: height } = canvasSize;
    let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
    body.forEach((shape, i) => {
      const halfWidth = (shape.width / 2) * scale;
      const halfHeight = (shape.height / 2) * scale;
      const x = shape.x * scale + halfWidth;
      const y = height - shape.y * scale - halfHeight;
      shapes[i].set(x, y, halfWidth, halfHeight);
      tints[i].set(...(shape.tint ?? [0, 0, 0, 0]));
      looks[i].set(Math.min(shape.radius * scale, halfWidth, halfHeight), shape.opacity, shape.density);
      left = Math.min(left, x - halfWidth);
      right = Math.max(right, x + halfWidth);
      bottom = Math.min(bottom, y - halfHeight);
      top = Math.max(top, y + halfHeight);
    });
    const reach = SHADOW_REACH * scale;
    left = Math.max(0, Math.floor(left - reach));
    bottom = Math.max(0, Math.floor(bottom - reach));
    right = Math.min(width, Math.ceil(right + reach));
    top = Math.min(height, Math.ceil(top + reach));
    if (right <= left || top <= bottom) return;
    uniforms.uCount.value = body.length;
    uniforms.uTouch.value.set(touch.x * scale, height - touch.y * scale, touch.strength);
    // three.js counts in its own pixels, which are the canvas's here: its pixel ratio is 1.
    renderer.setScissor(left, bottom, right - left, top - bottom);
    renderer.setScissorTest(true);
    fullscreen.render(renderer, material, null);
    renderer.setScissorTest(false);
  }

  return {
    /**
     * @param {Array} groups from createGlass().update(), in CSS pixels from the top left of the page
     * @param {{displayWidth:number, displayHeight:number}} size of the canvas in pixels
     * @param {{x:number, y:number}} light direction on the screen the light comes from
     * @param {number} shade how dark the picture gets first, 0..1
     */
    render(groups, { displayWidth, displayHeight }, light, shade) {
      if (shade > 0) {
        shadeUniforms.uShade.value = shade;
        fullscreen.render(renderer, shadeMaterial, null);
      }
      if (groups.length === 0) return;
      canvasSize.set(displayWidth, displayHeight);
      copyCanvas(displayWidth, displayHeight);
      const scale = displayWidth / innerWidth;
      uniforms.uTexel.value.set(1 / displayWidth, 1 / displayHeight);
      uniforms.uPixel.value = scale;
      uniforms.uLight.value.copy(light).normalize();
      for (const { shapes: pieces, touch } of groups) {
        for (let i = 0; i < pieces.length; i += MAX_SHAPES) drawBody(pieces.slice(i, i + MAX_SHAPES), touch, scale);
      }
    },
  };
}

import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';

const GLASS_GLSL = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uOrigin;
uniform vec2 uTexel;
uniform vec4 uPanel;   // centre and half size, canvas pixels
uniform float uRadius;
uniform float uPixel;  // canvas pixels per CSS pixel

const float BEZEL = 20.0;      // CSS pixels from the rim to the flat middle
const float THICKNESS = 34.0;
const float INDEX = 1.5;

float panelDistance(vec2 p) {
  vec2 q = abs(p) - uPanel.zw + uRadius;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - uRadius;
}

vec3 sceneAt(vec2 pixel, float lod) {
  return textureLod(tScene, (pixel - uOrigin) * uTexel, lod).rgb;
}

/** Four taps half a texel apart hide the blocks of the coarse level. */
vec3 frosted(vec2 pixel, float lod) {
  vec2 h = vec2(0.6, -0.6) * exp2(lod);
  return 0.25 * (sceneAt(pixel + h.xx, lod) + sceneAt(pixel + h.xy, lod) + sceneAt(pixel + h.yx, lod) + sceneAt(pixel + h.yy, lod));
}

void main() {
  vec2 p = gl_FragCoord.xy - uPanel.xy;
  float d = panelDistance(p);
  float coverage = clamp(0.5 - d, 0.0, 1.0);
  if (coverage <= 0.0) discard;
  vec2 e = vec2(1.0, 0.0);
  vec2 outward = normalize(vec2(panelDistance(p + e.xy) - panelDistance(p - e.xy), panelDistance(p + e.yx) - panelDistance(p - e.yx)) + 1e-5);

  // The rim curves down like a drop of water, (1 - (1 - t)^4)^(1/4) high, and bends the view.
  float t = clamp(-d / (BEZEL * uPixel), 0.02, 1.0);
  float rest = 1.0 - t;
  float rise = 1.0 - rest * rest * rest * rest;
  float slope = rest * rest * rest * pow(rise, -0.75);
  vec3 ray = refract(vec3(0.0, 0.0, -1.0), normalize(vec3(outward * slope, 1.0)), 1.0 / INDEX);
  vec2 bend = ray.xy / -ray.z * THICKNESS * uPixel;

  float baseLod = log2(max(uPixel, 0.5));
  float lod = baseLod + mix(0.6, 2.7, smoothstep(0.0, 0.8, t));
  vec2 at = gl_FragCoord.xy;
  // Glass bends blue more than red.
  vec3 color = vec3(frosted(at + bend * 0.94, lod).r, frosted(at + bend, lod).g, frosted(at + bend * 1.06, lod).b);

  // White text has to stay readable over a bright sky as well as over the night.
  float behind = dot(frosted(uPanel.xy, baseLod + 5.0) + frosted(uPanel.xy - vec2(uPanel.z * 0.6, 0.0), baseLod + 5.0), vec3(0.106, 0.358, 0.036));
  color = max(mix(vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), color, 1.45), 0.0);
  color = mix(color, vec3(0.05, 0.06, 0.08), mix(0.24, 0.56, smoothstep(0.2, 0.75, behind)));

  // Light runs along the rim where it faces up to the left, and leaves opposite.
  float facing = dot(outward, vec2(-0.6, 0.8));
  float line = smoothstep(1.7 * uPixel, 0.3 * uPixel, -d);
  float halo = smoothstep(12.0 * uPixel, 0.0, -d);
  float light = mix(0.45, 1.0, smoothstep(0.02, 0.5, behind));
  color += light * (line * (0.12 + 0.62 * facing * facing) + halo * 0.10 * facing * facing);

  gl_FragColor = vec4(mix(sceneAt(at, 0.0), color, coverage), 1.0);
}
`;

/**
 * One panel of glass over the finished picture: it frosts and bends what is behind it, which CSS
 * can only do in some browsers and by redrawing the whole page. Draws last, straight to the canvas.
 */
export function createGlassPanel(renderer, fullscreen) {
  const origin = new THREE.Vector2();
  const uniforms = {
    tScene: { value: null },
    uOrigin: { value: origin },
    uTexel: { value: new THREE.Vector2() },
    uPanel: { value: new THREE.Vector4() },
    uRadius: { value: 0 },
    uPixel: { value: 1 },
  };
  const material = createFullscreenMaterial({ uniforms, fragmentShader: GLASS_GLSL });
  let behind = null;

  /** Grows only: the panel's height animates, and a new texture every frame would stutter. */
  function fit(width, height) {
    if (behind && behind.image.width >= width && behind.image.height >= height) return;
    const grown = [Math.max(width, behind?.image.width ?? 0), Math.max(height, behind?.image.height ?? 0)];
    behind?.dispose();
    behind = new THREE.FramebufferTexture(...grown);
    behind.minFilter = THREE.LinearMipmapLinearFilter;
    behind.magFilter = THREE.LinearFilter;
    behind.generateMipmaps = true;
    // The canvas has no alpha, and WebGL refuses to copy it into a format that does.
    behind.format = THREE.RGBFormat;
    behind.internalFormat = 'RGB8';
    uniforms.tScene.value = behind;
    uniforms.uTexel.value.set(1 / grown[0], 1 / grown[1]);
  }

  return {
    /**
     * @param {{x:number, y:number, width:number, height:number, radius:number}|null} panel in CSS
     *   pixels from the top left of the page
     * @param {{displayWidth:number, displayHeight:number}} size of the canvas in pixels
     */
    render(panel, { displayWidth, displayHeight }) {
      if (!panel?.width || !panel.height) return;
      const scale = displayWidth / innerWidth;
      const width = Math.ceil(panel.width * scale) + 2;
      const height = Math.ceil(panel.height * scale) + 2;
      const left = Math.floor(panel.x * scale) - 1;
      const bottom = Math.floor(displayHeight - (panel.y + panel.height) * scale) - 1;
      if (width > displayWidth || height > displayHeight) return;
      fit(width, height);
      const { width: copyWidth, height: copyHeight } = behind.image;
      if (copyWidth > displayWidth || copyHeight > displayHeight) {
        behind.dispose();
        behind = null;
        fit(width, height);
      }
      // The texture may be larger than the panel, and nothing may be read from outside the canvas.
      origin.set(
        Math.max(0, Math.min(left, displayWidth - behind.image.width)),
        Math.max(0, Math.min(bottom, displayHeight - behind.image.height)),
      );
      renderer.setRenderTarget(null);
      renderer.copyFramebufferToTexture(behind, origin);
      const gl = renderer.getContext();
      renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(behind).__webglTexture);
      gl.generateMipmap(gl.TEXTURE_2D);

      uniforms.uPanel.value.set(
        (panel.x + panel.width / 2) * scale,
        displayHeight - (panel.y + panel.height / 2) * scale,
        (panel.width / 2) * scale,
        (panel.height / 2) * scale,
      );
      uniforms.uRadius.value = Math.min(panel.radius, panel.width / 2, panel.height / 2) * scale;
      uniforms.uPixel.value = scale;
      renderer.setScissor(left, bottom, width, height);
      renderer.setScissorTest(true);
      fullscreen.render(renderer, material, null);
      renderer.setScissorTest(false);
    },
  };
}

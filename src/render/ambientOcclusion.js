import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';

/** The share of the render resolution's width and height at which the light is gathered. */
const SCALE = 1 / 3;

/**
 * Contact shading: how much of the light from all around reaches each pixel, found from the depth
 * buffer by looking for the horizon in two directions (ground-truth ambient occlusion, Jimenez et
 * al. 2016). It darkens the foot of barriers and posts, joints, eaves and the gap under traffic,
 * which the sun's shadow map cannot do in the shade, under clouds or at night.
 *
 * Two passes at a third of the render resolution: the search, turned differently at each pixel of a 4x4
 * block, and a depth-aware average over just such a block, which cancels that pattern exactly. No
 * history is kept, so nothing can lag behind a moving car.
 *
 * Output texel: r = share of the light that arrives, g = distance along the view axis in metres.
 */
export const OCCLUSION = Object.freeze({
  // Metres within which something blocks light. It grows with distance, where only the larger
  // hollows between buildings and structures span enough pixels.
  radius: 1.1,
  radiusPerMetre: 0.022,
  // Beyond this the air hides the effect.
  fadeStart: 110,
  fadeEnd: 190,
  strength: 0.9,
});

const SEARCH_GLSL = /* glsl */ `
uniform highp sampler2D tDepth;
// Near and far plane, and half the view's width and height one metre away.
uniform vec2 uPlanes, uHalfView;
varying vec2 vUv;

const float PI = 3.14159265;
const int DIRECTIONS = 2;
const int STEPS = 3;
// Farthest reach on screen as a share of its height: beside the camera a metre fills the picture.
const float MAX_REACH = 0.12;

float distanceAt(ivec2 texel) {
  float depth = texelFetch(tDepth, texel, 0).r;
  return uPlanes.x * uPlanes.y / (uPlanes.y - depth * (uPlanes.y - uPlanes.x));
}

vec3 viewPosition(ivec2 texel, vec2 size) {
  vec2 screen = (vec2(texel) + 0.5) / size * 2.0 - 1.0;
  float z = distanceAt(texel);
  return vec3(screen * uHalfView * z, -z);
}

void main() {
  ivec2 size = textureSize(tDepth, 0);
  vec2 sizeF = vec2(size);
  ivec2 at = ivec2(vUv * sizeF);
  vec3 p = viewPosition(at, sizeF);
  if (-p.z > ${OCCLUSION.fadeEnd.toFixed(1)}) { gl_FragColor = vec4(1.0, -p.z, 0.0, 1.0); return; }

  // Of the neighbours on either side, the closer in depth lies on the same surface.
  ivec2 last = size - 1;
  vec3 left = p - viewPosition(max(at - ivec2(1, 0), ivec2(0)), sizeF);
  vec3 right = viewPosition(min(at + ivec2(1, 0), last), sizeF) - p;
  vec3 down = p - viewPosition(max(at - ivec2(0, 1), ivec2(0)), sizeF);
  vec3 up = viewPosition(min(at + ivec2(0, 1), last), sizeF) - p;
  bool takeRight = at.x == 0 || (at.x < last.x && abs(right.z) < abs(left.z));
  bool takeUp = at.y == 0 || (at.y < last.y && abs(up.z) < abs(down.z));
  vec3 normal = normalize(cross(takeRight ? right : left, takeUp ? up : down));
  vec3 view = normalize(-p);

  float radius = ${OCCLUSION.radius.toFixed(2)} - ${OCCLUSION.radiusPerMetre.toFixed(3)} * p.z;
  float reach = min(radius / (-p.z * uHalfView.y) * 0.5, MAX_REACH) * sizeF.y;

  // Every pixel of a 4x4 block turns its search and shifts its steps differently.
  ivec2 block = ivec2(gl_FragCoord.xy);
  float turn = float((((block.x + block.y) & 3) << 2) + (block.x & 3)) / 16.0;
  float shift = float((block.y - block.x) & 3) / 4.0;

  float visible = 0.0;
  for (int i = 0; i < DIRECTIONS; i++) {
    float angle = (float(i) + turn) * PI / float(DIRECTIONS);
    vec3 along = vec3(cos(angle), sin(angle), 0.0);
    vec3 level = along - dot(along, view) * view;
    vec3 axis = normalize(cross(along, view));
    vec3 facing = normal - axis * dot(normal, axis);
    float facingLength = max(length(facing), 1e-4);
    float cosFacing = clamp(dot(facing, view) / facingLength, 0.0, 1.0);
    float tilt = sign(dot(level, facing)) * acos(cosFacing);

    for (int side = -1; side <= 1; side += 2) {
      float open = cos(tilt + float(side) * 0.5 * PI);
      float horizon = open;
      for (int k = 0; k < STEPS; k++) {
        float t = (float(k) + shift + 0.25) / float(STEPS);
        // Closer together near the pixel, where contact matters most; never the pixel itself.
        vec2 offset = float(side) * along.xy * max(t * t * reach, 1.5 + float(k));
        ivec2 texel = at + ivec2(round(offset));
        if (any(lessThan(texel, ivec2(0))) || any(greaterThan(texel, last))) break;
        vec3 delta = viewPosition(texel, sizeF) - p;
        float gap = length(delta);
        // What stands farther off than the radius is another object with air in between.
        float nearby = clamp(2.0 - 2.0 * gap / radius, 0.0, 1.0);
        horizon = max(horizon, mix(open, dot(delta, view) / max(gap, 1e-4), nearby));
      }
      float h = tilt + clamp(float(side) * acos(clamp(horizon, -1.0, 1.0)) - tilt, -0.5 * PI, 0.5 * PI);
      visible += facingLength * (cosFacing + 2.0 * h * sin(tilt) - cos(2.0 * h - tilt)) * 0.25;
    }
  }
  visible = clamp(visible / float(DIRECTIONS), 0.0, 1.0);
  visible = mix(visible, 1.0, smoothstep(${OCCLUSION.fadeStart.toFixed(1)}, ${OCCLUSION.fadeEnd.toFixed(1)}, -p.z));
  gl_FragColor = vec4(visible, -p.z, 0.0, 1.0);
}
`;

const AVERAGE_GLSL = /* glsl */ `
uniform highp sampler2D tSearch;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  ivec2 last = textureSize(tSearch, 0) - 1;
  float z = texelFetch(tSearch, at, 0).g;
  float sum = 0.0, weights = 0.0;
  for (int y = -2; y < 2; y++) {
    for (int x = -2; x < 2; x++) {
      vec2 tap = texelFetch(tSearch, clamp(at + ivec2(x, y), ivec2(0), last), 0).rg;
      // The road runs away from the viewer, so depth may differ more the farther it is.
      float weight = max(0.0, 1.0 - abs(tap.g - z) / (0.15 + 0.06 * z)) + 1e-4;
      sum += tap.r * weight;
      weights += weight;
    }
  }
  gl_FragColor = vec4(sum / weights, z, 0.0, 1.0);
}
`;

/** For the develop pass: the light arriving at a full-size pixel, `away` metres off along the view axis. */
export const OCCLUSION_UPSAMPLE_GLSL = /* glsl */ `
uniform highp sampler2D tOcclusion;
uniform float uOcclusion;

float contactLight(vec2 uv, float away) {
  vec2 size = vec2(textureSize(tOcclusion, 0));
  vec2 at = uv * size - 0.5;
  ivec2 base = ivec2(floor(at));
  vec2 f = at - vec2(base);
  float sum = 0.0, weights = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 corner = ivec2(i & 1, i >> 1);
    vec2 tap = texelFetch(tOcclusion, clamp(base + corner, ivec2(0), ivec2(size) - 1), 0).rg;
    vec2 near = mix(1.0 - f, f, vec2(corner));
    float weight = (near.x * near.y + 0.01) / (0.02 + abs(tap.g - away) / away);
    sum += tap.r * weight;
    weights += weight;
  }
  return sum / weights;
}
`;

function createSmallTarget() {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    generateMipmaps: false,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  return target;
}

export function createAmbientOcclusion(renderer, fullscreen) {
  const search = createSmallTarget();
  const average = createSmallTarget();
  const uniforms = { tDepth: { value: null }, uPlanes: { value: new THREE.Vector2() }, uHalfView: { value: new THREE.Vector2() } };
  const searchMaterial = createFullscreenMaterial({ fragmentShader: SEARCH_GLSL, uniforms });
  const averageMaterial = createFullscreenMaterial({ fragmentShader: AVERAGE_GLSL, uniforms: { tSearch: { value: search.texture } } });

  /** Runs both passes over the frame that `camera` drew and returns the texture described above. */
  function render(depthTexture, camera) {
    const width = Math.max(1, Math.ceil(depthTexture.image.width * SCALE));
    const height = Math.max(1, Math.ceil(depthTexture.image.height * SCALE));
    if (search.width !== width || search.height !== height) for (const target of [search, average]) target.setSize(width, height);
    uniforms.tDepth.value = depthTexture;
    uniforms.uPlanes.value.set(camera.near, camera.far);
    uniforms.uHalfView.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);
    fullscreen.render(renderer, searchMaterial, search);
    fullscreen.render(renderer, averageMaterial, average);
    return average.texture;
  }
  return { render };
}

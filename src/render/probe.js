import * as THREE from 'three';
import { PASS, LAYER, sharedUniforms } from './sharedLighting.js';
import { FULLSCREEN_VERTEX_GLSL } from './fullscreen.js';

// The probe rides just above the road, so the near plane must be small enough not to cut the
// asphalt under the car out of the downward face.
const PROBE_NEAR = 0.1;
const PROBE_FAR = 8000;

/** Probe face size per quality tier. Powers of two, so the prefiltered mip chain is exact. */
export const PROBE_SIZE_BY_TIER = Object.freeze({ low: 128, auto: 256, high: 512, ultra: 512 });

/** Faces re-rendered per frame per tier: more keeps the reflection current at speed. */
export const PROBE_FACES_PER_FRAME_BY_TIER = Object.freeze({ low: 1, auto: 1, high: 2, ultra: 2 });

// Cube face indices in WebGL order.
const FACE = { PX: 0, NX: 1, PY: 2, NY: 3, PZ: 4, NZ: 5 };

/**
 * Order in which faces are refreshed. The sky face (+y) is what the roof, bonnet and rear deck
 * reflect, and the canopy overhead changes fastest there at speed, so it comes round every third
 * frame; the road below (-y) is mostly uniform asphalt and gets one slot in eight.
 */
export const PROBE_FACE_ORDER = Object.freeze([FACE.PY, FACE.PX, FACE.NX, FACE.PY, FACE.PZ, FACE.NZ, FACE.PY, FACE.NY]);

// The smallest prefiltered level is 8 texels: smaller faces cannot hold even the widest lobe
// without the bilinear footprint smearing across face edges.
const SMALLEST_LEVEL = 8;

/**
 * Levels of the prefiltered cube for a face size: level i holds the GGX-convolved environment
 * for roughness i / maxLod, so shaders sample `textureLod(env, dir, roughness * maxLod)`.
 * Levels below the smallest useful one exist only to complete the mip chain.
 */
export function prefilterLevels(size) {
  const maxLod = Math.max(1, Math.log2(size / SMALLEST_LEVEL));
  const count = Math.log2(size) + 1;
  return Array.from({ length: count }, (_, level) => ({
    level,
    size: Math.max(1, size >> level),
    roughness: Math.min(1, level / maxLod),
  }));
}

/** maxLod for prefilterLevels(size): the level holding roughness 1. */
export function prefilterMaxLod(size) {
  return Math.max(1, Math.log2(size / SMALLEST_LEVEL));
}

/**
 * The levels shaders actually read (lod never exceeds maxLod). The ones below only make the mip
 * chain complete; they are written once in renderAll. Re-rendering them every frame cost ~4.5 ms
 * on Apple GPUs (ANGLE/Metal), where passes into 4x4 and smaller cube mips are very slow.
 */
export function sampledLevels(size) {
  const maxLod = prefilterMaxLod(size);
  return prefilterLevels(size).filter(({ level }) => level <= maxLod);
}

// GGX prefilter with filtered importance sampling (Krivanek & Colbert, GPU Gems 3 ch. 20): each
// sample reads the source mip whose texel matches the solid angle the sample stands for, so a
// small fixed sample count gives a smooth, noise-free lobe. Assumes N = V (the split-sum
// approximation). Writes linear radiance: the source holds finalColor's gamma-encoded output.
const PREFILTER_FRAGMENT_SHADER = /* glsl */ `
uniform samplerCube uSource;
uniform int uFace;
uniform float uRoughness;
uniform float uSourceSize;
varying vec2 vUv;

const float PI = 3.14159265;
const int SAMPLES = 32;
// The sun disk is ~8x the sun colour in the sky shader. Spread over a few texels that would
// sparkle in sharp reflections and leave a hot blotch in blurred ones; the car shades the sun
// analytically, so the probe only has to hold the glow around it.
const float MAX_RADIANCE = 6.0;

vec3 faceDirection(int face, vec2 uv) {
  vec2 st = uv * 2.0 - 1.0;
  if (face == 0) return vec3(1.0, -st.y, -st.x);
  if (face == 1) return vec3(-1.0, -st.y, st.x);
  if (face == 2) return vec3(st.x, 1.0, st.y);
  if (face == 3) return vec3(st.x, -1.0, -st.y);
  if (face == 4) return vec3(st.x, -st.y, 1.0);
  return vec3(-st.x, -st.y, -1.0);
}

vec3 decode(vec3 c) {
  return min(pow(max(c, vec3(0.0)), vec3(2.2)), vec3(MAX_RADIANCE));
}

vec2 hammersley(int i) {
  uint bits = uint(i);
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return vec2(float(i) / float(SAMPLES), float(bits) * 2.3283064365386963e-10);
}

void main() {
  vec3 n = normalize(faceDirection(uFace, vUv));
  if (uRoughness <= 0.0) {
    gl_FragColor = vec4(decode(textureLod(uSource, n, 0.0).rgb), 1.0);
    return;
  }
  vec3 up = abs(n.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tangentX = normalize(cross(up, n));
  vec3 tangentY = cross(n, tangentX);
  float a = uRoughness * uRoughness;
  float a2 = a * a;
  float texelSolidAngle = 4.0 * PI / (6.0 * uSourceSize * uSourceSize);
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  for (int i = 0; i < SAMPLES; i++) {
    vec2 xi = hammersley(i);
    float phi = 2.0 * PI * xi.x;
    float cosTheta = sqrt((1.0 - xi.y) / (1.0 + (a2 - 1.0) * xi.y));
    float sinTheta = sqrt(1.0 - cosTheta * cosTheta);
    vec3 h = tangentX * (sinTheta * cos(phi)) + tangentY * (sinTheta * sin(phi)) + n * cosTheta;
    vec3 l = 2.0 * dot(n, h) * h - n;
    float ndl = dot(n, l);
    if (ndl <= 0.0) continue;
    float d = (cosTheta * a2 - cosTheta) * cosTheta + 1.0;
    float pdf = a2 / (PI * d * d) * 0.25;
    float sampleSolidAngle = 1.0 / (float(SAMPLES) * pdf + 1e-6);
    float lod = max(0.5 * log2(sampleSolidAngle / texelSolidAngle) + 1.0, 0.0);
    sum += decode(textureLod(uSource, l, lod).rgb) * ndl;
    weight += ndl;
  }
  gl_FragColor = vec4(sum / max(weight, 1e-4), 1.0);
}
`;

function createSourceTarget(size) {
  // Half float keeps the sky's HDR (the sun's glow and the sunlit clouds); 8 bits clipped them to
  // a flat white and left the paint with nothing bright to reflect.
  const target = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  target.texture.name = 'carReflectionProbeSource';
  target.texture.colorSpace = THREE.NoColorSpace;
  return target;
}

function createFilteredTarget(renderer, size) {
  const target = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    // Only so that initRenderTarget allocates the whole mip chain; the levels are then written
    // by the prefilter, and automatic mip generation would overwrite them.
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  target.texture.name = 'carReflectionProbe';
  target.texture.colorSpace = THREE.NoColorSpace;
  renderer.initRenderTarget(target);
  target.texture.generateMipmaps = false;
  return target;
}

/**
 * Car environment: a cube map of the scene around the car, re-rendered a face or two per frame
 * (see PROBE_FACE_ORDER), then GGX-prefiltered into a mip chain indexed by roughness
 * (prefilterLevels). `texture` holds linear radiance; `maxLod` maps roughness 1 to its level;
 * `center` is where the faces were rendered from, for parallax correction in the car shaders.
 * `texture` and `maxLod` change on setSize, so consumers re-read them after it.
 */
export function createReflectionProbe(renderer, size = PROBE_SIZE_BY_TIER.auto) {
  let source = createSourceTarget(size);
  let filtered = createFilteredTarget(renderer, size);
  let levels = prefilterLevels(size);
  let liveLevels = sampledLevels(size);

  const cubeCamera = new THREE.CubeCamera(PROBE_NEAR, PROBE_FAR, source);
  // The six child cameras share this Layers instance, so this restricts all of them.
  cubeCamera.layers.set(LAYER.PROBE);
  // Orient the children for WebGL cube face conventions once, instead of letting
  // CubeCamera.update() do it, because faces are rendered individually here.
  cubeCamera.coordinateSystem = renderer.coordinateSystem;
  cubeCamera.updateCoordinateSystem();

  const prefilterUniforms = {
    uSource: { value: source.texture },
    uFace: { value: 0 },
    uRoughness: { value: 0 },
    uSourceSize: { value: size },
  };
  const prefilterMaterial = new THREE.ShaderMaterial({
    uniforms: prefilterUniforms,
    vertexShader: FULLSCREEN_VERTEX_GLSL,
    fragmentShader: PREFILTER_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
  });
  const quadGeometry = new THREE.BufferGeometry();
  quadGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  quadGeometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  const quad = new THREE.Mesh(quadGeometry, prefilterMaterial);
  quad.frustumCulled = false;
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const center = new THREE.Vector3();
  const state = { texture: filtered.texture, maxLod: prefilterMaxLod(size), center };
  let scheduleIndex = 0;

  function moveTo(position) {
    cubeCamera.position.set(position.x, position.y, position.z);
    cubeCamera.updateMatrixWorld(true);
    center.copy(cubeCamera.position);
  }

  function withRenderState(callback) {
    const previousTarget = renderer.getRenderTarget();
    const previousCubeFace = renderer.getActiveCubeFace();
    const previousMipLevel = renderer.getActiveMipmapLevel();
    const previousAutoClear = renderer.autoClear;
    const previousPass = sharedUniforms.uPass.value;
    renderer.autoClear = false;
    callback();
    renderer.setRenderTarget(previousTarget, previousCubeFace, previousMipLevel);
    renderer.autoClear = previousAutoClear;
    sharedUniforms.uPass.value = previousPass;
  }

  function renderFaces(scene, faces) {
    const generateMipmaps = source.texture.generateMipmaps;
    sharedUniforms.uPass.value = PASS.PROBE;
    faces.forEach((face, index) => {
      // The renderer rebuilds the whole mip chain after each render into the cube, so only let
      // it do that after the last face of this batch.
      source.texture.generateMipmaps = generateMipmaps && index === faces.length - 1;
      renderer.setRenderTarget(source, face);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear(true, true, false);
      renderer.render(scene, cubeCamera.children[face]);
    });
    source.texture.generateMipmaps = generateMipmaps;
  }

  function prefilterFaces(faces, levelsToWrite) {
    const viewport = filtered.viewport.clone();
    for (const face of faces) {
      prefilterUniforms.uFace.value = face;
      for (const { level, size: levelSize, roughness } of levelsToWrite) {
        prefilterUniforms.uRoughness.value = roughness;
        filtered.viewport.set(0, 0, levelSize, levelSize);
        renderer.setRenderTarget(filtered, face, level);
        renderer.render(quad, quadCamera);
      }
    }
    filtered.viewport.copy(viewport);
  }

  /** Refreshes the next faces in PROBE_FACE_ORDER and their prefiltered levels. */
  function update(scene, position, facesPerFrame = 1) {
    moveTo(position);
    const faces = [];
    for (let i = 0; i < facesPerFrame; i++) {
      const face = PROBE_FACE_ORDER[scheduleIndex];
      scheduleIndex = (scheduleIndex + 1) % PROBE_FACE_ORDER.length;
      if (!faces.includes(face)) faces.push(face);
    }
    withRenderState(() => {
      renderFaces(scene, faces);
      prefilterFaces(faces, liveLevels);
    });
  }

  /** Fills every face, e.g. before the first frame or after a teleport. */
  function renderAll(scene, position) {
    moveTo(position);
    const faces = [0, 1, 2, 3, 4, 5];
    withRenderState(() => {
      renderFaces(scene, faces);
      prefilterFaces(faces, levels);
    });
  }

  /** Reallocates for a new face size (quality tier change); call renderAll afterwards. */
  function setSize(nextSize) {
    if (nextSize === size) return false;
    size = nextSize;
    source.dispose();
    filtered.dispose();
    source = createSourceTarget(size);
    filtered = createFilteredTarget(renderer, size);
    levels = prefilterLevels(size);
    liveLevels = sampledLevels(size);
    cubeCamera.renderTarget = source;
    prefilterUniforms.uSource.value = source.texture;
    prefilterUniforms.uSourceSize.value = size;
    state.texture = filtered.texture;
    state.maxLod = prefilterMaxLod(size);
    return true;
  }

  return Object.assign(state, { update, renderAll, setSize, getSize: () => size });
}

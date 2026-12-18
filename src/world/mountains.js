import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, hazeColorToward, sharedUniforms, withShared } from '../render/sharedLighting.js';

/**
 * Far mountains: a panorama strip painted once on a 2D canvas and shown on an open cylinder at
 * "infinity" around the camera. Four seamless ridgelines are composited far to near; far ranges
 * are paler and bluer (atmospheric perspective), the highest far peaks carry snow, and faces are
 * lit from the scene's actual sun direction so the painting agrees with the 3D lighting.
 *
 * Strip layout (shared by the painter and the cylinder geometry):
 *   column x -> azimuth phi = -2pi * (x + 0.5) / width, view direction (sin phi, 0, cos phi).
 *     The minus sign makes canvas x run left-to-right on screen when seen from inside.
 *   row -> cylinder height y = tan(elevation), linear in y from Y_MAX (top row) to Y_MIN.
 *     Rows are linear in y (not in angle) so the cylinder's linear UV interpolation is exact.
 */

export const MOUNTAIN_STRIP = Object.freeze({
  width: 4096,
  height: 512,
  elevationMinDeg: -1.5,
  elevationMaxDeg: 7,
});

const DEG = Math.PI / 180;
const Y_MIN = Math.tan(MOUNTAIN_STRIP.elevationMinDeg * DEG);
const Y_MAX = Math.tan(MOUNTAIN_STRIP.elevationMaxDeg * DEG);
// Texture v of the horizon (y = 0); below it the strip fades into the fog colour in the shader.
const HORIZON_V = -Y_MIN / (Y_MAX - Y_MIN);
const CYLINDER_SEGMENTS = 256;
// The cylinder is scaled around the camera; depth is forced to the far plane, so the scale
// only has to keep it beyond the near plane.
const CYLINDER_SCALE = 100;
// Fog applied on top of the painted haze, so runtime fog-colour changes still tint the range.
const BASE_FOG = 0.1;

// Ridge layers, FAR to NEAR. Elevations in degrees above the horizon.
const RIDGE_LAYERS = [
  {
    // Distant alpine range: sharp ridged crests, the only layer that reaches the snow line.
    baseDeg: 0.9, amplitudeDeg: 5.7, cells: 44, octaves: 5, gain: 0.46, ridged: true,
    envelopeCells: 7, seed: 11, canopyDeg: 0,
    haze: 0.66, vegetation: 0, treelineDeg: 0, snowFromDeg: 2.6, gullyCellPx: 8, gullyStretch: 1.6, relief: 2.2,
  },
  {
    baseDeg: 0.7, amplitudeDeg: 3.7, cells: 60, octaves: 5, gain: 0.46, ridged: true,
    envelopeCells: 9, seed: 23, canopyDeg: 0,
    haze: 0.5, vegetation: 0.6, treelineDeg: 2.0, snowFromDeg: 3.3, gullyCellPx: 16, gullyStretch: 1.5, relief: 2.0,
  },
  {
    // Rounded forested foothills with a slightly bumpy (tree canopy) silhouette.
    baseDeg: 0.45, amplitudeDeg: 2.1, cells: 40, octaves: 4, gain: 0.45, ridged: false,
    envelopeCells: 8, seed: 37, canopyDeg: 0.03,
    haze: 0.34, vegetation: 0.9, treelineDeg: 99, snowFromDeg: 99, gullyCellPx: 32, gullyStretch: 1.2, relief: 1.2,
  },
  {
    // Nearest hills: its body also fills the strip to the bottom, covering the gap beyond the
    // terrain edge.
    baseDeg: 0.2, amplitudeDeg: 1.2, cells: 30, octaves: 4, gain: 0.45, ridged: false,
    envelopeCells: 5, seed: 53, canopyDeg: 0.055,
    haze: 0.17, vegetation: 1, treelineDeg: 99, snowFromDeg: 99, gullyCellPx: 64, gullyStretch: 1, relief: 1,
  },
];

// Strip pixels per degree vertically divided by pixels per degree horizontally: noise cells
// are scaled by this so features have the intended proportions in angle, i.e. on screen.
const STRIP_ANISOTROPY = (MOUNTAIN_STRIP.height / (MOUNTAIN_STRIP.elevationMaxDeg - MOUNTAIN_STRIP.elevationMinDeg)) /
  (MOUNTAIN_STRIP.width / 360);

// Linear albedos, muted to the forest palette: grey-brown rock, deep olive conifer forest,
// dry olive meadow, slightly dulled late-season snow.
const ROCK_ALBEDO = [0.15, 0.14, 0.13];
const FOREST_ALBEDO = [0.032, 0.042, 0.028];
const MEADOW_ALBEDO = [0.07, 0.074, 0.045];
const SNOW_ALBEDO = [0.62, 0.64, 0.66];

// ---------------------------------------------------------------------------------------------
// Seamless noise. Every lattice period is an integer number of cells around the panorama, so
// the strip wraps without a seam.

function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function wrapIndex(i, period) {
  return ((i % period) + period) % period;
}

/** Value noise in [0,1) that repeats every `period` lattice units. */
export function periodicValueNoise1D(x, period, seed) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = hash2(wrapIndex(i, period), 0, seed);
  const b = hash2(wrapIndex(i + 1, period), 0, seed);
  return a + (b - a) * u;
}

// 16 unit gradient directions for gradient noise.
const GRADIENTS_X = new Float32Array(16);
const GRADIENTS_Y = new Float32Array(16);
for (let i = 0; i < 16; i++) {
  GRADIENTS_X[i] = Math.cos((i / 16) * 2 * Math.PI);
  GRADIENTS_Y[i] = Math.sin((i / 16) * 2 * Math.PI);
}

// x-derivative (per lattice unit) of the most recent periodicGradientNoise2D call. A
// module-level slot avoids allocating a result object for millions of calls during painting.
let lastNoiseDx = 0;

/**
 * Gradient (Perlin-style) noise in roughly [-0.7, 0.7], periodic in x. Gradient rather than value
 * noise because the shading uses the derivative, and value noise's derivative vanishes on every
 * lattice line, which paints regular stripes.
 */
function periodicGradientNoise2D(x, y, periodX, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const x0 = wrapIndex(ix, periodX);
  const x1 = x0 + 1 === periodX ? 0 : x0 + 1;
  const g00 = (hash2(x0, iy, seed) * 16) | 0;
  const g10 = (hash2(x1, iy, seed) * 16) | 0;
  const g01 = (hash2(x0, iy + 1, seed) * 16) | 0;
  const g11 = (hash2(x1, iy + 1, seed) * 16) | 0;
  const a = GRADIENTS_X[g00] * fx + GRADIENTS_Y[g00] * fy;
  const b = GRADIENTS_X[g10] * (fx - 1) + GRADIENTS_Y[g10] * fy;
  const c = GRADIENTS_X[g01] * fx + GRADIENTS_Y[g01] * (fy - 1);
  const d = GRADIENTS_X[g11] * (fx - 1) + GRADIENTS_Y[g11] * (fy - 1);
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const dux = 30 * fx * fx * (fx * (fx - 2) + 1);
  const k = a - b - c + d;
  const dkdx = GRADIENTS_X[g00] - GRADIENTS_X[g10] - GRADIENTS_X[g01] + GRADIENTS_X[g11];
  lastNoiseDx = GRADIENTS_X[g00] + dux * (b - a) + ux * (GRADIENTS_X[g10] - GRADIENTS_X[g00]) +
    uy * (GRADIENTS_X[g01] - GRADIENTS_X[g00]) + dux * uy * k + ux * uy * dkdx;
  return a + (b - a) * ux + (c - a) * uy + k * ux * uy;
}

// ---------------------------------------------------------------------------------------------
// Ridgelines

function columnAzimuth(x, width) {
  return (-2 * Math.PI * (x + 0.5)) / width;
}

/** How much a column looks AWAY from the sun (1 = sun behind the viewer, faces front-lit). */
function frontLitAmount(azimuth, sunDir) {
  const horizontalLength = Math.hypot(sunDir.x, sunDir.z) || 1;
  const cosToSun = (Math.sin(azimuth) * sunDir.x + Math.cos(azimuth) * sunDir.z) / horizontalLength;
  return 0.5 - 0.5 * cosToSun;
}

function ridgeElevationDeg(layer, u, frontLit) {
  let sum = 0;
  let norm = 0;
  let amplitude = 1;
  let cells = layer.cells;
  for (let octave = 0; octave < layer.octaves; octave++) {
    let n = periodicValueNoise1D(u * cells, cells, layer.seed + octave * 101);
    // Ridged noise folds the value around its midpoint, turning smooth bumps into sharp crests.
    if (layer.ridged) n = 1 - Math.abs(2 * n - 1);
    sum += amplitude * n;
    norm += amplitude;
    amplitude *= layer.gain;
    cells *= 2;
  }
  const shape = sum / norm;
  // A low-frequency envelope leaves passes and low stretches, so the ranges behind show through.
  const envelopeNoise = periodicValueNoise1D(u * layer.envelopeCells, layer.envelopeCells, layer.seed + 977);
  // The tallest far peaks are biased toward the side facing away from the sun, where they are
  // front-lit and their snow catches the warm light.
  const sunBias = layer.ridged ? 0.8 + 0.2 * frontLit : 1;
  const envelope = (0.3 + 0.7 * envelopeNoise) * sunBias;
  let elevation = layer.baseDeg + layer.amplitudeDeg * shape * envelope;
  if (layer.canopyDeg > 0) {
    // Tree crowns a few pixels wide roughen the silhouettes of the forested layers.
    const width = MOUNTAIN_STRIP.width;
    const crowns = 0.65 * periodicValueNoise1D(u * width / 4, width / 4, layer.seed + 555) +
      0.35 * periodicValueNoise1D(u * width / 2, width / 2, layer.seed + 556);
    elevation += layer.canopyDeg * crowns;
  }
  return Math.min(elevation, MOUNTAIN_STRIP.elevationMaxDeg - 0.25);
}

/**
 * Ridgeline elevation (degrees) of every strip column for each layer, far to near.
 * Pure so it can be tested in node.
 */
export function buildRidgeProfiles(sunDir = sharedUniforms.uSunDir.value, width = MOUNTAIN_STRIP.width) {
  return RIDGE_LAYERS.map((layer) => {
    const profile = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      profile[x] = ridgeElevationDeg(layer, u, frontLitAmount(columnAzimuth(x, width), sunDir));
    }
    return profile;
  });
}

// ---------------------------------------------------------------------------------------------
// Painting

/** Strip row-space height (pixels above the bottom edge) of an elevation. */
function heightPxFromElevationDeg(elevationDeg) {
  return ((Math.tan(elevationDeg * DEG) - Y_MIN) / (Y_MAX - Y_MIN)) * MOUNTAIN_STRIP.height;
}

function elevationDegFromHeightPx(heightPx) {
  return Math.atan(Y_MIN + (heightPx / MOUNTAIN_STRIP.height) * (Y_MAX - Y_MIN)) / DEG;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

function linearToSrgbByte(value) {
  return Math.round(Math.pow(Math.min(Math.max(value, 0), 1), 1 / 2.2) * 255);
}

/** Per-column lighting frame: the sun expressed in the (screen-right, up, toward-viewer) basis. */
function buildColumnLighting(width, sunDir) {
  const sunRight = new Float32Array(width);
  const sunTowardViewer = new Float32Array(width);
  const sunAlongView = new Float32Array(width);
  const haze = new Float32Array(width * 3);
  const hazeColor = new THREE.Color();
  for (let x = 0; x < width; x++) {
    const phi = columnAzimuth(x, width);
    const forwardX = Math.sin(phi);
    const forwardZ = Math.cos(phi);
    const along = sunDir.x * forwardX + sunDir.z * forwardZ;
    // Screen right when looking along forward: forward x up = (-cos phi, 0, sin phi).
    sunRight[x] = -sunDir.x * forwardZ + sunDir.z * forwardX;
    sunTowardViewer[x] = -along;
    sunAlongView[x] = along;
    // Same sun-tinted haze as applyFog / the sky horizon, so the range sits in the same air.
    hazeColorToward(forwardX, 0, forwardZ, hazeColor);
    haze[x * 3] = hazeColor.r;
    haze[x * 3 + 1] = hazeColor.g;
    haze[x * 3 + 2] = hazeColor.b;
  }
  return { sunRight, sunTowardViewer, sunAlongView, haze };
}

function paintStrip(canvas) {
  const { width, height } = MOUNTAIN_STRIP;
  const sunDir = sharedUniforms.uSunDir.value;
  const sunColor = sharedUniforms.uSunColor.value;
  const skyAmbient = sharedUniforms.uSkyAmbient.value;
  const groundAmbient = sharedUniforms.uGroundAmbient.value;

  const profiles = buildRidgeProfiles(sunDir, width);
  const ridgeHeightPx = profiles.map((profile) => profile.map(heightPxFromElevationDeg));
  // Angular slope (degrees of elevation per degree of azimuth) of each ridgeline, used to shade
  // the flanks below it. Measured across a window of a few gully cells: the slope of every tiny
  // notch, carried down the face, would paint vertical stripes.
  const degreesPerColumn = 360 / width;
  const ridgeSlope = profiles.map((profile, layerIndex) => {
    const halfWindow = RIDGE_LAYERS[layerIndex].gullyCellPx;
    const slope = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      const next = profile[(x + halfWindow) % width];
      const previous = profile[(x - halfWindow + width) % width];
      slope[x] = (next - previous) / (2 * halfWindow * degreesPerColumn);
    }
    return slope;
  });
  const columns = buildColumnLighting(width, sunDir);
  const ambientR = skyAmbient.r * 0.85 + groundAmbient.r * 0.15;
  const ambientG = skyAmbient.g * 0.85 + groundAmbient.g * 0.15;
  const ambientB = skyAmbient.b * 0.85 + groundAmbient.b * 0.15;

  // Shaded colour of one layer at one pixel, written to these slots (linear RGB).
  let shadeR = 0;
  let shadeG = 0;
  let shadeB = 0;

  function shadeLayerPixel(layerIndex, x, elevationDeg, depthBelowRidgePx) {
    const layer = RIDGE_LAYERS[layerIndex];
    const cell = layer.gullyCellPx;

    // Erosion gullies: noise stretched down the slope and anchored to the ridgeline, so the
    // streaks start at the crest. Its x-derivative tilts the facet normals left/right.
    // The first octave is coarser than the gully cell: broad buttresses and spurs.
    let gully = 0;
    let gullyDx = 0;
    let amplitude = 0.5;
    let norm = 0;
    let octaveCell = cell * 4;
    for (let octave = 0; octave < 4; octave++) {
      const n = 0.5 + periodicGradientNoise2D(x / octaveCell, depthBelowRidgePx / (octaveCell * STRIP_ANISOTROPY * layer.gullyStretch),
        width / octaveCell, layer.seed + 31 * octave);
      gully += amplitude * n;
      gullyDx += amplitude * lastNoiseDx * (cell / octaveCell);
      norm += amplitude;
      amplitude *= 0.55;
      octaveCell /= 2;
    }
    gully /= norm;
    gullyDx /= norm;

    // Near the crest the flank orientation follows the ridgeline's slope; deeper down the
    // gullies take over.
    const crestInfluence = Math.exp(-depthBelowRidgePx / (cell * 6));
    const slope = Math.max(-1.6, Math.min(1.6, ridgeSlope[layerIndex][x] * 1.1));
    let normalRight = -slope * crestInfluence - gullyDx * layer.relief * 0.35;
    let normalUp = 0.5;
    let normalToward = 0.85;
    const normalLength = Math.hypot(normalRight, normalUp, normalToward);
    normalRight /= normalLength;
    normalUp /= normalLength;
    normalToward /= normalLength;
    const lambert = Math.max(
      normalRight * columns.sunRight[x] + normalUp * sunDir.y + normalToward * columns.sunTowardViewer[x], 0);

    // Albedo: forest/meadow below the tree line, rock above, snow on the highest far peaks.
    const variation = 0.5 + periodicGradientNoise2D(x / 32, depthBelowRidgePx / (32 * STRIP_ANISOTROPY) + layerIndex * 7.3,
      width / 32, layer.seed + 7);
    const forestFraction = layer.vegetation * smoothstep(layer.treelineDeg + 0.5, layer.treelineDeg - 0.5,
      elevationDeg + (variation - 0.5) * 0.8);
    const meadow = 0.5 * smoothstep(0.6, 0.85, variation);
    let albedoR = ROCK_ALBEDO[0] + (FOREST_ALBEDO[0] + (MEADOW_ALBEDO[0] - FOREST_ALBEDO[0]) * meadow - ROCK_ALBEDO[0]) * forestFraction;
    let albedoG = ROCK_ALBEDO[1] + (FOREST_ALBEDO[1] + (MEADOW_ALBEDO[1] - FOREST_ALBEDO[1]) * meadow - ROCK_ALBEDO[1]) * forestFraction;
    let albedoB = ROCK_ALBEDO[2] + (FOREST_ALBEDO[2] + (MEADOW_ALBEDO[2] - FOREST_ALBEDO[2]) * meadow - ROCK_ALBEDO[2]) * forestFraction;
    // Snow lingers in the gullies and thins out on the exposed ribs.
    const snow = smoothstep(-0.1, 0.25, elevationDeg - (layer.snowFromDeg + (0.5 - gully) * 1.1));
    albedoR += (SNOW_ALBEDO[0] - albedoR) * snow;
    albedoG += (SNOW_ALBEDO[1] - albedoG) * snow;
    albedoB += (SNOW_ALBEDO[2] - albedoB) * snow;

    const occlusion = 0.7 + 0.3 * gully;
    // Backlit columns get a thin bright rim where light grazes the silhouette.
    const rim = Math.exp(-depthBelowRidgePx / 2.5) * Math.pow(Math.max(columns.sunAlongView[x], 0), 3) * 0.35;
    let r = albedoR * (ambientR * occlusion + sunColor.r * lambert) + sunColor.r * rim * 0.25;
    let g = albedoG * (ambientG * occlusion + sunColor.g * lambert) + sunColor.g * rim * 0.25;
    let b = albedoB * (ambientB * occlusion + sunColor.b * lambert) + sunColor.b * rim * 0.25;

    // Atmospheric perspective: the layer's distance haze, plus valley haze pooling low down.
    const heightAboveBase = (elevationDeg - layer.baseDeg) / (layer.amplitudeDeg * 0.5);
    const valleyHaze = 0.18 * Math.min(Math.max(1 - heightAboveBase, 0), 1);
    const haze = layer.haze + (1 - layer.haze) * valleyHaze;
    r += (columns.haze[x * 3] - r) * haze;
    g += (columns.haze[x * 3 + 1] - g) * haze;
    b += (columns.haze[x * 3 + 2] - b) * haze;
    shadeR = r;
    shadeG = g;
    shadeB = b;
  }

  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  const pixels = image.data;
  const layerCount = RIDGE_LAYERS.length;

  for (let row = 0; row < height; row++) {
    const pixelHeight = height - row - 0.5;
    const elevationDeg = elevationDegFromHeightPx(pixelHeight);
    for (let x = 0; x < width; x++) {
      // Front-to-back composite, nearest layer first; partial coverage at a ridge edge
      // antialiases against the layer behind (or the transparent sky).
      let r = 0;
      let g = 0;
      let b = 0;
      let alpha = 0;
      for (let layerIndex = layerCount - 1; layerIndex >= 0; layerIndex--) {
        const ridge = ridgeHeightPx[layerIndex][x];
        const coverage = Math.min(Math.max(ridge - pixelHeight + 0.5, 0), 1);
        if (coverage <= 0) continue;
        shadeLayerPixel(layerIndex, x, elevationDeg, Math.max(ridge - pixelHeight, 0));
        const weight = (1 - alpha) * coverage;
        r += shadeR * weight;
        g += shadeG * weight;
        b += shadeB * weight;
        alpha += weight;
        if (alpha >= 0.999) break;
      }
      const offset = (row * width + x) * 4;
      if (alpha > 0) {
        pixels[offset] = linearToSrgbByte(r / alpha);
        pixels[offset + 1] = linearToSrgbByte(g / alpha);
        pixels[offset + 2] = linearToSrgbByte(b / alpha);
        pixels[offset + 3] = Math.round(alpha * 255);
      }
    }
  }
  context.putImageData(image, 0, 0);
}

// ---------------------------------------------------------------------------------------------
// Mesh

function createCylinderGeometry() {
  const positions = new Float32Array((CYLINDER_SEGMENTS + 1) * 2 * 3);
  const uvs = new Float32Array((CYLINDER_SEGMENTS + 1) * 2 * 2);
  for (let i = 0; i <= CYLINDER_SEGMENTS; i++) {
    const u = i / CYLINDER_SEGMENTS;
    const phi = -2 * Math.PI * u;
    for (let ring = 0; ring < 2; ring++) {
      const vertex = i * 2 + ring;
      positions.set([Math.sin(phi), ring === 0 ? Y_MIN : Y_MAX, Math.cos(phi)], vertex * 3);
      uvs.set([u, ring], vertex * 2);
    }
  }
  const indices = [];
  for (let i = 0; i < CYLINDER_SEGMENTS; i++) {
    const bottom = i * 2;
    indices.push(bottom, bottom + 2, bottom + 1, bottom + 1, bottom + 2, bottom + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

const mountainVertexShader = /* glsl */ `
varying vec2 vUv;
varying vec3 vDirection;
void main() {
  vUv = uv;
  vDirection = position;
  vec3 worldPosition = cameraPosition + position * ${CYLINDER_SCALE.toFixed(1)};
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPosition, 1.0);
  gl_Position.z = gl_Position.w;
}
`;

const mountainFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
uniform sampler2D uMountainMap;
uniform float uHorizonV;
uniform float uBaseFog;
varying vec2 vUv;
varying vec3 vDirection;

void main() {
  vec4 texel = texture(uMountainMap, vUv);
  if (texel.a < 0.5) discard;
  // The texture is uploaded premultiplied so filtering never bleeds the empty sky texels'
  // colour into the ridge edge; divide it back out.
  vec3 color = srgbToLinear(texel.rgb / texel.a);

  vec3 haze = hazeColor(normalize(vDirection));
  // Below the horizon the strip only exists to fill the gap beyond the terrain edge, so it
  // dissolves into the same haze as the fogged terrain and the sky's horizon.
  float belowHorizon = clamp((uHorizonV - vUv.y) / uHorizonV, 0.0, 1.0);
  float fog = uBaseFog + (1.0 - uBaseFog) * 0.85 * smoothstep(0.0, 1.0, belowHorizon);
  color = mix(color, haze, fog);

  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

export function createMountains() {
  const canvas = document.createElement('canvas');
  canvas.width = MOUNTAIN_STRIP.width;
  canvas.height = MOUNTAIN_STRIP.height;
  paintStrip(canvas);

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'mountainPanorama';
  texture.colorSpace = THREE.NoColorSpace;
  texture.premultiplyAlpha = true;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  // The strip is far denser vertically than horizontally on screen; anisotropic filtering keeps
  // the ridges crisp instead of dropping to a blurry mip. three clamps it to the GPU maximum.
  texture.anisotropy = 8;

  const material = new THREE.ShaderMaterial({
    name: 'mountains',
    uniforms: withShared({
      uMountainMap: { value: texture },
      uHorizonV: { value: HORIZON_V },
      uBaseFog: { value: BASE_FOG },
    }),
    vertexShader: mountainVertexShader,
    fragmentShader: mountainFragmentShader,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
  });

  const mesh = new THREE.Mesh(createCylinderGeometry(), material);
  mesh.name = 'mountains';
  mesh.frustumCulled = false;
  // Directly after the sky (-1000), before all regular geometry.
  mesh.renderOrder = -999;
  mesh.matrixAutoUpdate = false;
  mesh.layers.enable(LAYER.MIRROR);
  mesh.layers.enable(LAYER.PROBE);

  return { mesh };
}

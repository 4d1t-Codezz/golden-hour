import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, sharedUniforms, withShared } from '../render/sharedLighting.js';

/**
 * Far mountains: a panorama strip painted once at load time and shown on an open cylinder at
 * "infinity" around the camera. Five seamless ridgelines are composited far to near; each range
 * further back is paler and bluer (aerial perspective), the highest far peaks carry snow, and the
 * faces are lit from the scene's actual sun direction, with the crests to the sun's side casting
 * shade down the flanks, so the painting agrees with the 3D lighting.
 *
 * The ridgelines are computed on the CPU (pure, testable); the painting itself runs as a one-off
 * fragment-shader bake into a mipmapped render target, which allows a strip fine enough for
 * jagged crests at full resolution and costs a few milliseconds instead of a second of JS.
 *
 * Strip layout (shared by the ridge profiles, the painter and the cylinder geometry):
 *   column x -> azimuth phi = -2pi * (x + 0.5) / width, view direction (sin phi, 0, cos phi).
 *     The minus sign makes strip x run left-to-right on screen when seen from inside.
 *   row -> cylinder height y = tan(elevation), linear in y from Y_MIN (row 0, bottom) to Y_MAX.
 *     Rows are linear in y (not in angle) so the cylinder's linear UV interpolation is exact.
 */

export const MOUNTAIN_STRIP = Object.freeze({
  width: 8192,
  height: 640,
  elevationMinDeg: -1.5,
  elevationMaxDeg: 9.5,
});

const DEG = Math.PI / 180;
const Y_MIN = Math.tan(MOUNTAIN_STRIP.elevationMinDeg * DEG);
const Y_MAX = Math.tan(MOUNTAIN_STRIP.elevationMaxDeg * DEG);
// Texture v of the horizon (y = 0); below it the strip fades into the fog colour in the shader.
const HORIZON_V = -Y_MIN / (Y_MAX - Y_MIN);
const CYLINDER_SEGMENTS = 512;
// The cylinder is scaled around the camera; depth is forced to the far plane, so the scale
// only has to keep it beyond the near plane.
const CYLINDER_SCALE = 100;
// Fog applied on top of the painted haze, so runtime fog-colour changes still tint the range.
const BASE_FOG = 0.1;
// The bake is split into strips, each flushed on its own, so a slow GPU never sees one huge
// draw that could trip the driver's watchdog.
const BAKE_STRIPS = 8;

/**
 * Ridge layers, FAR to NEAR. Elevations in degrees above the horizon.
 *   ridged: folded noise with sharp crests (rock ranges) rather than rounded hills.
 *   jag: how strongly the fine octaves are kept on the high ground (multifractal roughness).
 *   warp: sideways domain warp in cells, so peaks lean and their spacing varies.
 *   haze: aerial perspective of the whole range, the main depth cue between layers.
 *   vegetation / treelineDeg: forest cover below the tree line; rock above it.
 *   snowFromDeg: snow line (99 = none). gullyCellPx: erosion-gully size in strip pixels (power
 *   of two, so the gully noise tiles the strip). relief: strength of the gully shading.
 */
const RIDGE_LAYERS = [
  {
    // Distant alpine range: the only layer that reaches the snow line.
    baseDeg: 0.9, amplitudeDeg: 7.4, cells: 36, octaves: 7, gain: 0.5, ridged: true, jag: 1.0, warp: 0.6, warpCells: 9,
    envelopeCells: 6, seed: 11, canopyDeg: 0,
    haze: 0.44, vegetation: 0.3, treelineDeg: 1.7, snowFromDeg: 3.2, gullyCellPx: 16, gullyStretch: 1.7, relief: 2.4,
  },
  {
    // A second rock range in front: lower, its tallest summits just touching the snow line.
    baseDeg: 0.75, amplitudeDeg: 4.8, cells: 48, octaves: 7, gain: 0.5, ridged: true, jag: 0.9, warp: 0.5, warpCells: 11,
    envelopeCells: 8, seed: 23, canopyDeg: 0,
    haze: 0.33, vegetation: 0.7, treelineDeg: 2.1, snowFromDeg: 3.9, gullyCellPx: 32, gullyStretch: 1.5, relief: 2.2,
  },
  {
    // Craggy wooded mountains: forest flanks, rock breaking through on the crests.
    baseDeg: 0.55, amplitudeDeg: 3.0, cells: 44, octaves: 6, gain: 0.48, ridged: true, jag: 0.6, warp: 0.4, warpCells: 7,
    envelopeCells: 9, seed: 37, canopyDeg: 0.012,
    haze: 0.23, vegetation: 0.95, treelineDeg: 2.6, snowFromDeg: 99, gullyCellPx: 32, gullyStretch: 1.3, relief: 1.6,
  },
  {
    // Rounded forested foothills with a bumpy (tree canopy) silhouette.
    baseDeg: 0.35, amplitudeDeg: 1.8, cells: 34, octaves: 5, gain: 0.45, ridged: false, jag: 0, warp: 0.3, warpCells: 5,
    envelopeCells: 7, seed: 53, canopyDeg: 0.03,
    haze: 0.14, vegetation: 1, treelineDeg: 99, snowFromDeg: 99, gullyCellPx: 64, gullyStretch: 1.1, relief: 1.2,
  },
  {
    // Nearest hills: its body also fills the strip to the bottom, covering the gap beyond the
    // terrain edge.
    baseDeg: 0.15, amplitudeDeg: 1.1, cells: 26, octaves: 5, gain: 0.45, ridged: false, jag: 0, warp: 0.2, warpCells: 4,
    envelopeCells: 5, seed: 71, canopyDeg: 0.05,
    haze: 0.08, vegetation: 1, treelineDeg: 99, snowFromDeg: 99, gullyCellPx: 128, gullyStretch: 1, relief: 1,
  },
];

export const MOUNTAIN_LAYER_COUNT = RIDGE_LAYERS.length;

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

function ridgeElevationDeg(layer, u, frontLit, width) {
  // Sideways domain warp. It is periodic in u, so u + warp still wraps after one turn.
  const warp = (layer.warp / layer.cells) * (periodicValueNoise1D(u * layer.warpCells, layer.warpCells, layer.seed + 401) - 0.5) * 2;
  const w = u + warp;
  let sum = 0;
  let norm = 0;
  let amplitude = 1;
  let cells = layer.cells;
  // Multifractal weighting: each octave is scaled by how high the previous ones reached, so the
  // crests are broken into teeth and pinnacles while the valleys between them stay smooth.
  let weight = 1;
  for (let octave = 0; octave < layer.octaves; octave++) {
    let n = periodicValueNoise1D(w * cells, cells, layer.seed + octave * 101);
    if (layer.ridged) {
      // Folding turns smooth bumps into sharp crests; squaring makes the flanks concave, like
      // eroded rock, instead of tent-shaped.
      n = 1 - Math.abs(2 * n - 1);
      // The base octave stays tent-shaped so the range keeps broad massifs instead of needles.
      if (octave > 0) n *= n;
      const signal = n * (octave === 0 ? 1 : 1 - layer.jag + layer.jag * weight);
      weight = Math.min(Math.max(n * 1.6, 0), 1);
      n = signal;
    }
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
  const envelope = (0.25 + 0.75 * envelopeNoise * envelopeNoise * (3 - 2 * envelopeNoise)) * sunBias;
  let elevation = layer.baseDeg + layer.amplitudeDeg * shape * envelope * (layer.ridged ? 1.2 : 1);
  if (layer.canopyDeg > 0) {
    // Tree crowns a few pixels wide roughen the silhouettes of the forested layers.
    const crowns = 0.65 * periodicValueNoise1D(u * width / 8, width / 8, layer.seed + 555) +
      0.35 * periodicValueNoise1D(u * width / 4, width / 4, layer.seed + 556);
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
      profile[x] = ridgeElevationDeg(layer, u, frontLitAmount(columnAzimuth(x, width), sunDir), width);
    }
    return profile;
  });
}

/**
 * Angular slope (degrees of elevation per degree of azimuth) of each ridgeline, measured across
 * a window of a few gully cells: the slope of every tiny notch, carried down the face, would
 * paint vertical stripes. Used to turn the flanks below the crest toward or away from the sun.
 */
export function buildRidgeSlopes(profiles, width = MOUNTAIN_STRIP.width) {
  const degreesPerColumn = 360 / width;
  const columnsPerGullyPx = width / MOUNTAIN_STRIP.width;
  return profiles.map((profile, layerIndex) => {
    const halfWindow = Math.max(1, Math.round(RIDGE_LAYERS[layerIndex].gullyCellPx * columnsPerGullyPx));
    const slope = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      const next = profile[(x + halfWindow) % width];
      const previous = profile[(x - halfWindow + width) % width];
      slope[x] = (next - previous) / (2 * halfWindow * degreesPerColumn);
    }
    return slope;
  });
}

// ---------------------------------------------------------------------------------------------
// Painting (GPU bake)

const LAYER_COUNT = RIDGE_LAYERS.length;
const PX_PER_DEG_X = MOUNTAIN_STRIP.width / 360;
// Strip pixels per degree vertically (near the horizon) divided by pixels per degree
// horizontally: noise cells are scaled by this so features keep their intended proportions in
// angle, i.e. on screen.
const STRIP_ANISOTROPY = (MOUNTAIN_STRIP.height / (Y_MAX - Y_MIN) * DEG) / PX_PER_DEG_X;

const paintVertexShader = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const paintFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
#define LAYERS ${LAYER_COUNT}
#define STRIP_WIDTH ${MOUNTAIN_STRIP.width}
const float STRIP_HEIGHT = ${MOUNTAIN_STRIP.height.toFixed(1)};
const float Y_MIN = ${Y_MIN.toFixed(8)};
const float Y_MAX = ${Y_MAX.toFixed(8)};
const float PX_PER_DEG_X = ${PX_PER_DEG_X.toFixed(6)};
const float STRIP_ANISOTROPY = ${STRIP_ANISOTROPY.toFixed(6)};
const float PI = 3.14159265359;
const float DEG = PI / 180.0;

// Per column and layer: r = ridge elevation (degrees), g = crest slope (deg / deg).
uniform sampler2D uProfiles;
uniform vec4 uLayerA[LAYERS]; // haze, vegetation, tree line (deg), snow line (deg)
uniform vec4 uLayerB[LAYERS]; // gully cell (px), gully stretch, relief, base (deg)
uniform vec4 uLayerC[LAYERS]; // amplitude (deg), seed, -, -

// Linear albedos, muted to the forest palette.
const vec3 ROCK_WARM = vec3(0.17, 0.15, 0.13);
const vec3 ROCK_COOL = vec3(0.11, 0.105, 0.1);
const vec3 SCREE = vec3(0.21, 0.2, 0.18);
const vec3 FOREST = vec3(0.028, 0.042, 0.026);
const vec3 FOREST_LIGHT = vec3(0.045, 0.06, 0.03);
const vec3 MEADOW = vec3(0.1, 0.1, 0.045);
const vec3 SNOW = vec3(0.66, 0.68, 0.71);

float hashGrid(int ix, int iy, int seed) {
  uint h = (uint(ix) * 374761393u) ^ (uint(iy) * 668265263u) ^ (uint(seed) * 1274126177u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  h ^= h >> 16u;
  return float(h) * (1.0 / 4294967296.0);
}

vec2 gradientAt(int ix, int iy, int seed) {
  float angle = floor(hashGrid(ix, iy, seed) * 16.0) * (2.0 * PI / 16.0);
  return vec2(cos(angle), sin(angle));
}

// Gradient noise in about [-0.7, 0.7], periodic in x, with its analytic derivatives in .yz.
// Gradient rather than value noise: the shading uses the derivative, and value noise's
// derivative vanishes on every lattice line, which paints regular stripes.
vec3 gradientNoise(vec2 p, int periodX, int seed) {
  vec2 cell = floor(p);
  vec2 f = p - cell;
  int x0 = int(cell.x) % periodX;
  if (x0 < 0) x0 += periodX;
  int x1 = x0 + 1 == periodX ? 0 : x0 + 1;
  int y0 = int(cell.y);
  vec2 ga = gradientAt(x0, y0, seed);
  vec2 gb = gradientAt(x1, y0, seed);
  vec2 gc = gradientAt(x0, y0 + 1, seed);
  vec2 gd = gradientAt(x1, y0 + 1, seed);
  float va = dot(ga, f);
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float value = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd);
  vec2 derivative = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) +
    du * (u.yx * (va - vb - vc + vd) + vec2(vb - va, vc - va));
  return vec3(value, derivative);
}

float heightPxFromElevationDeg(float elevationDeg) {
  return (tan(elevationDeg * DEG) - Y_MIN) / (Y_MAX - Y_MIN) * STRIP_HEIGHT;
}

vec4 profileAt(int column, int layer) {
  column = column % STRIP_WIDTH;
  if (column < 0) column += STRIP_WIDTH;
  return texelFetch(uProfiles, ivec2(column, layer), 0);
}

// The sun in the column's (screen-right, up, toward-viewer) frame.
vec3 sunInColumnFrame(float phi) {
  vec3 forward = vec3(sin(phi), 0.0, cos(phi));
  vec3 right = vec3(-cos(phi), 0.0, sin(phi));
  return vec3(dot(uSunDir, right), uSunDir.y, -dot(uSunDir, forward));
}

// Shade from the crests on the sun's side: a ray from the face toward the sun climbs at the
// sun's elevation over its sideways travel; where the ridgeline rises above it, the face is in
// the crest's shade. Only meaningful when the light comes from the side.
float crestShadow(int layer, int column, float elevationDeg, vec3 sun) {
  float lateral = abs(sun.x);
  if (lateral < 0.05) return 1.0;
  float climb = sun.y / lateral;
  float side = sign(sun.x);
  float lit = 1.0;
  for (int k = 1; k <= 14; k++) {
    float travelDeg = float(k * k) * 0.025;
    int sample_ = column + int(side * travelDeg * PX_PER_DEG_X);
    float crest = profileAt(sample_, layer).r;
    float rayElevation = elevationDeg + travelDeg * climb;
    lit = min(lit, smoothstep(-0.06, 0.12, rayElevation - crest));
  }
  return mix(1.0, lit, smoothstep(0.05, 0.3, lateral));
}

vec3 shadeLayerPixel(int layer, int column, float elevationDeg, float depthPx, float crestSlope, vec3 sun, vec3 haze) {
  vec4 A = uLayerA[layer];
  vec4 B = uLayerB[layer];
  vec4 C = uLayerC[layer];
  int seed = int(C.y);
  float cell = B.x;
  float x = float(column) + 0.5;
  float amplitudePx = C.x * PX_PER_DEG_X * STRIP_ANISOTROPY;

  // Erosion gullies: noise stretched down the slope and anchored to the ridgeline, so the
  // streaks start at the crest. Its x-derivative tilts the facet normals left/right. The first
  // octave is coarser than the gully cell: broad buttresses and spurs.
  float gully = 0.0;
  float gullyDx = 0.0;
  float amplitude = 0.5;
  float norm = 0.0;
  float octaveCell = cell * 4.0;
  for (int octave = 0; octave < 5; octave++) {
    vec3 n = gradientNoise(vec2(x / octaveCell, depthPx / (octaveCell * STRIP_ANISOTROPY * B.y)),
      int(float(STRIP_WIDTH) / octaveCell + 0.5), seed + 31 * octave);
    gully += amplitude * (0.5 + n.x);
    gullyDx += amplitude * n.y * (cell / octaveCell);
    norm += amplitude;
    amplitude *= 0.55;
    octaveCell *= 0.5;
  }
  gully /= norm;
  gullyDx /= norm;

  // Facet normal. Near the crest the flank turns with the ridgeline's slope; deeper down the
  // gullies take over; toward the foot of the range the ground lies back (faces more upward).
  float crestInfluence = exp(-depthPx / max(amplitudePx * 0.3, cell * 4.0));
  float slope = clamp(crestSlope * 1.1, -1.6, 1.6);
  float foot = smoothstep(0.2, 1.0, depthPx / max(amplitudePx, 1.0));
  vec3 normal = normalize(vec3(-slope * crestInfluence - gullyDx * B.z * 0.7, mix(0.42, 0.95, foot), 0.85));
  float lambert = max(dot(normal, sun), 0.0);
  float shadow = crestShadow(layer, column, elevationDeg, sun);

  // Materials: forest and meadow below the tree line, rock above, scree fanning out below the
  // rock in the gullies, snow above the snow line (deepest in gullies and on ledges).
  vec3 variation = gradientNoise(vec2(x / 64.0, depthPx / (64.0 * STRIP_ANISOTROPY) + float(layer) * 7.3),
    STRIP_WIDTH / 64, seed + 7);
  float patches = 0.5 + variation.x;
  float treeline = A.z + (patches - 0.5) * 0.9 - (normal.y - 0.6) * 0.6;
  float forest = A.y * smoothstep(treeline + 0.35, treeline - 0.35, elevationDeg);
  // Rock breaks through the forest on steep flanks and spurs.
  forest *= 1.0 - smoothstep(0.35, 0.55, abs(normal.x) * (1.0 - foot) + (gully - 0.5) * 0.4);
  float meadow = smoothstep(0.58, 0.78, patches) * foot;
  vec3 vegetation = mix(mix(FOREST, FOREST_LIGHT, smoothstep(0.3, 0.7, gully)), MEADOW, meadow);
  float strata = 0.5 + 0.5 * sin(elevationDeg * 38.0 + gully * 5.0 + patches * 3.0);
  vec3 rock = mix(ROCK_COOL, ROCK_WARM, smoothstep(0.2, 0.8, patches + 0.3 * (strata - 0.5)));
  rock = mix(rock, SCREE, smoothstep(0.55, 0.75, 1.0 - gully) * foot * 0.8);
  vec3 albedo = mix(rock, vegetation, forest);
  float snowLine = A.w + (0.5 - gully) * 1.3 - (normal.y - 0.6) * 1.2;
  float snow = smoothstep(-0.12, 0.2, elevationDeg - snowLine);
  albedo = mix(albedo, SNOW, snow);

  // Gullies and the foot of the range get less sky.
  float occlusion = (0.62 + 0.38 * gully) * mix(1.0, 0.8, foot);
  vec3 ambient = mix(uGroundAmbient, uSkyAmbient, normal.y * 0.5 + 0.5) * occlusion;
  vec3 color = albedo * (ambient + uSunColor * lambert * shadow);
  // Backlit columns get a thin bright rim where light grazes the silhouette.
  float backlight = pow(max(-sun.z, 0.0), 3.0);
  color += uSunColor * exp(-depthPx / 2.5) * backlight * 0.09;

  // Atmospheric perspective: the layer's distance haze, plus valley haze pooling low down.
  float heightAboveBase = (elevationDeg - B.w) / (C.x * 0.5);
  float valleyHaze = 0.22 * clamp(1.0 - heightAboveBase, 0.0, 1.0);
  float aerial = A.x + (1.0 - A.x) * valleyHaze;
  return mix(color, haze, aerial);
}

void main() {
  int column = int(gl_FragCoord.x);
  float pixelHeight = gl_FragCoord.y;
  float y = Y_MIN + pixelHeight / STRIP_HEIGHT * (Y_MAX - Y_MIN);
  float elevationDeg = atan(y) / DEG;
  float phi = -2.0 * PI * (float(column) + 0.5) / float(STRIP_WIDTH);
  vec3 sun = sunInColumnFrame(phi);
  // Same sun-tinted haze as applyFog / the sky horizon, so the range sits in the same air.
  vec3 haze = hazeColor(normalize(vec3(sin(phi), y, cos(phi))));

  // Front-to-back composite, nearest layer first; partial coverage at a ridge edge antialiases
  // against the layer behind (or the transparent sky).
  vec3 color = vec3(0.0);
  float alpha = 0.0;
  for (int layer = LAYERS - 1; layer >= 0; layer--) {
    vec4 profile = profileAt(column, layer);
    float ridgePx = heightPxFromElevationDeg(profile.r);
    float coverage = clamp(ridgePx - pixelHeight + 0.5, 0.0, 1.0);
    if (coverage <= 0.0) continue;
    vec3 shaded = shadeLayerPixel(layer, column, elevationDeg, max(ridgePx - pixelHeight, 0.0), profile.g, sun, haze);
    float weight = (1.0 - alpha) * coverage;
    color += shaded * weight;
    alpha += weight;
    if (alpha >= 0.999) break;
  }
  if (alpha <= 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  // Premultiplied, gamma-encoded: 8-bit precision goes to the darker faces, and mip filtering
  // never bleeds the empty sky texels' colour into the ridge edge.
  vec3 encoded = pow(clamp(color / alpha, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(encoded * alpha, alpha);
}
`;

function createProfileTexture() {
  const { width } = MOUNTAIN_STRIP;
  const profiles = buildRidgeProfiles(sharedUniforms.uSunDir.value, width);
  const slopes = buildRidgeSlopes(profiles, width);
  const data = new Float32Array(width * LAYER_COUNT * 4);
  for (let layer = 0; layer < LAYER_COUNT; layer++) {
    for (let x = 0; x < width; x++) {
      const k = (layer * width + x) * 4;
      data[k] = profiles[layer][x];
      data[k + 1] = slopes[layer][x];
    }
  }
  const texture = new THREE.DataTexture(data, width, LAYER_COUNT, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

function layerUniforms() {
  return {
    uLayerA: { value: RIDGE_LAYERS.map((l) => new THREE.Vector4(l.haze, l.vegetation, l.treelineDeg, l.snowFromDeg)) },
    uLayerB: { value: RIDGE_LAYERS.map((l) => new THREE.Vector4(l.gullyCellPx, l.gullyStretch, l.relief, l.baseDeg)) },
    uLayerC: { value: RIDGE_LAYERS.map((l) => new THREE.Vector4(l.amplitudeDeg, l.seed, 0, 0)) },
  };
}

/** Paints the strip into a mipmapped render target, leaving renderer state as it was. */
function paintStrip(renderer) {
  const { width, height } = MOUNTAIN_STRIP;
  const target = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.name = 'mountainPanorama';
  // The strip is far denser vertically than horizontally on screen; anisotropic filtering keeps
  // the ridges crisp instead of dropping to a blurry mip. three clamps it to the GPU maximum.
  target.texture.anisotropy = 16;

  const profiles = createProfileTexture();
  const material = new THREE.ShaderMaterial({
    name: 'mountainPaint',
    uniforms: withShared({ uProfiles: { value: profiles }, ...layerUniforms() }),
    vertexShader: paintVertexShader,
    fragmentShader: paintFragmentShader,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const quad = new THREE.Mesh(geometry, material);
  quad.frustumCulled = false;
  const paintScene = new THREE.Scene();
  paintScene.add(quad);
  const paintCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const previousTarget = renderer.getRenderTarget();
  const previousCubeFace = renderer.getActiveCubeFace();
  const previousMipLevel = renderer.getActiveMipmapLevel();
  const previousAutoClear = renderer.autoClear;
  const gl = renderer.getContext();
  try {
    renderer.autoClear = false;
    target.scissorTest = true;
    const stripWidth = Math.ceil(width / BAKE_STRIPS);
    for (let strip = 0; strip < BAKE_STRIPS; strip++) {
      const x = strip * stripWidth;
      target.scissor.set(x, 0, Math.min(stripWidth, width - x), height);
      // setRenderTarget re-reads the target's scissor rectangle.
      renderer.setRenderTarget(target);
      renderer.render(paintScene, paintCamera);
      gl.flush();
    }
  } finally {
    target.scissorTest = false;
    target.scissor.set(0, 0, width, height);
    renderer.autoClear = previousAutoClear;
    renderer.setRenderTarget(previousTarget, previousCubeFace, previousMipLevel);
    geometry.dispose();
    material.dispose();
    profiles.dispose();
  }
  return target;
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
  // The strip is stored premultiplied so filtering never bleeds the empty sky texels' colour
  // into the ridge edge; divide it back out.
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

export function createMountains(renderer) {
  const target = paintStrip(renderer);

  const material = new THREE.ShaderMaterial({
    name: 'mountains',
    uniforms: withShared({
      uMountainMap: { value: target.texture },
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

  return { mesh, target };
}

import { berlinetta } from './berlinetta.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { DEFAULT_LIVERY, finishParams, roundelColor, sanitizeLivery } from '../game/livery.js';

// Car space: origin on the ground midway between the axles, +y up, +z forward, +x is the car's
// LEFT side (so the right-hand side is -x, matching vehicle.js where positive steer turns right).

// "Porsche 911 Gt3 Rs" by musiss, CC BY 4.0 (credited on the page). Resolved against this module
// so the game also loads when it is hosted under a sub-path.
export const CAR_MODEL_URL = new URL('../../assets/car/porsche_911_gt3_rs.glb', import.meta.url).href;

// Measured from the model's tyres; main.js samples the terrain under the wheels with these and
// the tests check them against the loaded wheel positions.
export const WHEELBASE_HALF = 1.228;
export const TRACK_HALF = 0.77;

// The body pitches and rolls about a point near its centre of mass: mid-wheelbase, this high.
export const BODY_PIVOT_HEIGHT = 0.5;
// Limits that keep a bad caller from folding the body into the wheels.
const MAX_BODY_ANGLE = 0.2;
const MAX_HEAVE = 0.15;
const MAX_WHEEL_TRAVEL = 0.1;
// Camber a fully broken corner shows, radians: enough to read as bent, not cartoonish.
const MAX_DAMAGE_CAMBER = 0.07;

/** Wheel order used by setWheelCompression and the damage report: FL, FR, RL, RR. */
export const WHEEL_NAMES = Object.freeze(['wheelFrontLeft', 'wheelFrontRight', 'wheelRearLeft', 'wheelRearRight']);

// Looks chosen per vertex in the trim and wheel shaders. The parts from CALIPER on stay still
// while the wheel around them spins; the interior parts only ever appear in the trim mesh.
const PART = {
  SATIN_BLACK: 0,
  GLOSS_BLACK: 1,
  DARK_CHROME: 2,
  EXHAUST: 3,
  BADGE: 4,
  MIRROR_GLASS: 5,
  LAMP: 6,
  REFLECTOR_RED: 7,
  TAIL_LIGHT: 8,
  BRAKE_LIGHT: 9,
  DRL: 10,
  HEADLIGHT_HOUSING: 11,
  TYRE: 12,
  RIM: 13,
  RIM_CENTRE: 14,
  DISC: 15,
  CALIPER: 16,
  BRAKE_SHIELD: 17,
  INTERIOR: 18,
  SEAT: 19,
  CAGE: 20,
  THIRD_BRAKE_LIGHT: 21,
  PLATE: 22,
};

// In the paint mesh aPart separates the body from the parts painted in the accent colour.
const PAINT_PART = { BODY: 0, ACCENT: 1 };

/**
 * How each part of the model is drawn, matched against "<part group>/<material>". The model's
 * glTF material names are shuffled, so the material is read from the node names, which keep the
 * original one. The first matching rule wins; anything unmatched (engine, suspension, the
 * cabin's small detail) is left out: the underbody hides the mechanicals, and behind tinted glass
 * only the cabin's big shapes read.
 */
const BODY_RULES = [
  // Duplicates of other parts in the same place (alternate chrome trims, inner glass skins) and
  // the slats under the engine lid, which can't be seen from outside.
  [/door_[LR]_chrome_end|exhausttip_3_chrome|\/glass_int|body002_/, null],
  // Cabin: seats, dash, door cards, floor, rear bulkhead and the steering wheel's rim and spokes.
  [/seat_F[LR]_\d+\/(seat_leather|plastic004|ID05_leather)/, 'trim', PART.SEAT],
  [/seats_R_\d+\/seat_leather004/, 'trim', PART.INTERIOR],
  [/dash_9000_\d+\/(plastic004|plastic_2003|upper_leather004|ID02_leather|seat_leather004)/, 'trim', PART.INTERIOR],
  [/dash_noclock_\d+\/plastic004/, 'trim', PART.INTERIOR],
  [/doorpanel_[LR]_antichrome_\d+\/(seat_leather004|upper_leather004)/, 'trim', PART.INTERIOR],
  [/body_gt3rs_\d+\/carpet001/, 'trim', PART.INTERIOR],
  [/steer_3_\d+\/(carpet002|Interior_D)/, 'trim', PART.INTERIOR],
  [/dash_|seat|steer_3|doorpanel|shifter|pedal|needle_tacho|gauges|signalstalk/, null],
  // The model's third brake light is a raised patch in the middle of the engine lid that read as a
  // red blob; it stays as black trim (it covers a hole) and a strip on the ducktail takes its job.
  [/tailgate_\d+\/brakelight_1001/, 'trim', PART.GLOSS_BLACK],
  // Wing top and mirror caps take the livery's accent colour.
  [/(carbon_Wing|mirror_[LR])_\d+\/carPaint003/, 'paint', PAINT_PART.ACCENT],
  [/\/carPaint003/, 'paint', PAINT_PART.BODY],
  [/\/carbon_roof/, 'carbon'],
  [/\/carPaint_secondary/, 'crest'],
  [/\/metal_radiator/, 'grille'],
  [/(windshield|backlight|doorglass|quarterglass)[^/]*\/glass004/, 'glass'],
  // Clear covers over the lamps: headlights, the rear light bar and the small marker lights.
  [/\/glass00[24]/, 'lens'],
  [/\/(plastic_mgl|rubbertrim00[46]|plastic_smooth|int_chrome004)|underbody_gt3rs/, 'trim', PART.SATIN_BLACK],
  [/\/(blackGlass|carPaint008)/, 'trim', PART.GLOSS_BLACK],
  [/\/(chrome003|antichrome00)/, 'trim', PART.DARK_CHROME],
  [/\/exhausttip_antich/, 'trim', PART.EXHAUST],
  [/\/CSR2_Badge/, 'trim', PART.BADGE],
  [/\/mirror002/, 'trim', PART.MIRROR_GLASS],
  [/\/(headlight_high|headlight_1001)/, 'trim', PART.DRL],
  [/\/led_lights/, 'trim', PART.HEADLIGHT_HOUSING],
  [/\/taillight_running/, 'trim', PART.TAIL_LIGHT],
  [/\/brakelight_100[12]/, 'trim', PART.BRAKE_LIGHT],
  [/\/red001/, 'trim', PART.REFLECTOR_RED],
  [/\/(signal_L_bumper|headlight001)/, 'trim', PART.LAMP],
];

const WHEEL_RULES = [
  [/^Object_400\d/, PART.TYRE],
  [/chrome_wheels.*\/GT3R/, PART.RIM_CENTRE],
  [/chrome_wheels/, PART.RIM],
  [/brakedisc.*\/.*brake002/, PART.DISC],
  [/brakedisc.*\/.*caliper/, PART.CALIPER],
  [/brakedisc.*\/.*misc/, PART.BRAKE_SHIELD],
];

// Mesh nodes sit under "<group>_TwiXeR_992_<material>_0_<n>" nodes, under a "<group>_<n>" node.
const keyOf = (mesh) => `${mesh.parent?.parent?.name ?? ''}/${(mesh.parent?.name ?? '').split('TwiXeR_992_').pop()}`;

const matchRule = (rules, key) => rules.find(([pattern]) => pattern.test(key));

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finiteOr = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const unit = (value) => clamp(finiteOr(value, 0), 0, 1);

// ---------------------------------------------------------------------------------------------
// Damage

// Zone names in damage.js's report (src/game/damage.js), folded onto what the car can show.
const REPORT_ZONES = {
  front: ['front'],
  rear: ['rear'],
  bodyLeft: ['left'],
  bodyRight: ['right'],
  suspensionFL: ['fl'],
  suspensionFR: ['fr'],
  suspensionRL: ['rl'],
  suspensionRR: ['rr'],
  tyreFL: ['fl'],
  tyreFR: ['fr'],
  tyreRL: ['rl'],
  tyreRR: ['rr'],
};

/**
 * Visible damage per zone (0..1) from either damage.js's report() (an array of
 * { zone, severity }) or a plain { front, rear, left, right, fl, fr, rl, rr } object. A wheel's
 * level is the worse of its suspension and tyre.
 */
export function damageLevels(report) {
  const levels = { front: 0, rear: 0, left: 0, right: 0, fl: 0, fr: 0, rl: 0, rr: 0 };
  if (Array.isArray(report)) {
    for (const entry of report) {
      for (const key of REPORT_ZONES[entry?.zone] ?? []) levels[key] = Math.max(levels[key], unit(entry.severity));
    }
  } else if (report && typeof report === 'object') {
    for (const key of Object.keys(levels)) levels[key] = unit(report[key]);
  }
  return levels;
}

// ---------------------------------------------------------------------------------------------
// Geometry

/** A non-interleaved float copy, so geometries from different glTF buffers can be merged. */
function plainAttribute(attribute) {
  const array = new Float32Array(attribute.count * attribute.itemSize);
  for (let i = 0; i < attribute.count; i++) {
    for (let c = 0; c < attribute.itemSize; c++) array[i * attribute.itemSize + c] = attribute.getComponent(i, c);
  }
  return new THREE.BufferAttribute(array, attribute.itemSize);
}

const setPart = (geometry, part) =>
  geometry.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(part), 1));

/**
 * The mesh's geometry with `matrix` baked in, reduced to position, normal and uv (zero where the
 * model has none) plus aPart, so every part of a merge has the same layout.
 */
function bakeGeometry(mesh, matrix, part) {
  const source = mesh.geometry;
  const count = source.attributes.position.count;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', plainAttribute(source.attributes.position));
  geometry.setAttribute(
    'uv',
    source.attributes.uv ? plainAttribute(source.attributes.uv) : new THREE.BufferAttribute(new Float32Array(count * 2), 2),
  );
  setPart(geometry, part);
  const index = source.index ? Array.from(source.index.array) : Array.from({ length: count }, (_, i) => i);
  geometry.setIndex(index);
  if (source.attributes.normal) geometry.setAttribute('normal', plainAttribute(source.attributes.normal));
  else geometry.computeVertexNormals();

  geometry.applyMatrix4(matrix);
  // Mirrored nodes (the right-hand wheels and brakes) turn inside out unless the winding flips.
  if (matrix.determinant() < 0) {
    const flipped = geometry.index.array;
    for (let i = 0; i < flipped.length; i += 3) [flipped[i + 1], flipped[i + 2]] = [flipped[i + 2], flipped[i + 1]];
  }
  return geometry;
}

/** Same attribute layout as bakeGeometry, for shapes built here rather than read from the model. */
function asCarGeometry(geometry, part) {
  const plain = geometry.index ? geometry : geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i));
  for (const name of Object.keys(plain.attributes)) if (!['position', 'normal', 'uv'].includes(name)) plain.deleteAttribute(name);
  return setPart(plain, part);
}

const TYRE_SEGMENTS = 72;
const TYRE_PROFILE_STEPS = 40;

/**
 * The model's tyre (in hub space, axle along x) rebuilt as a smooth lathe from its own
 * cross-section: the outline is the furthest vertex in each direction from the section's
 * centre. The tread and sidewall lettering this drops are too fine to show in the uniform dark
 * rubber shading, and it costs a third of the model's triangles.
 */
function latheTyre(geometry) {
  const position = geometry.attributes.position;
  let axialMin = Infinity;
  let axialMax = -Infinity;
  let radialMin = Infinity;
  let radialMax = -Infinity;
  const points = [];
  for (let i = 0; i < position.count; i++) {
    const axial = position.getX(i);
    const radial = Math.hypot(position.getY(i), position.getZ(i));
    points.push([axial, radial]);
    axialMin = Math.min(axialMin, axial);
    axialMax = Math.max(axialMax, axial);
    radialMin = Math.min(radialMin, radial);
    radialMax = Math.max(radialMax, radial);
  }
  const centreAxial = (axialMin + axialMax) / 2;
  const centreRadial = (radialMin + radialMax) / 2;
  const reach = new Float32Array(TYRE_PROFILE_STEPS).fill(-1);
  for (const [axial, radial] of points) {
    const angle = Math.atan2(radial - centreRadial, axial - centreAxial);
    const bin = Math.round(((angle + Math.PI) / (Math.PI * 2)) * TYRE_PROFILE_STEPS) % TYRE_PROFILE_STEPS;
    reach[bin] = Math.max(reach[bin], Math.hypot(axial - centreAxial, radial - centreRadial));
  }
  // Directions with no vertex take their neighbours' reach.
  for (let pass = 0; pass < TYRE_PROFILE_STEPS && reach.includes(-1); pass++) {
    for (let i = 0; i < TYRE_PROFILE_STEPS; i++) {
      if (reach[i] >= 0) continue;
      const before = reach[(i + TYRE_PROFILE_STEPS - 1) % TYRE_PROFILE_STEPS];
      const after = reach[(i + 1) % TYRE_PROFILE_STEPS];
      if (before >= 0 || after >= 0) reach[i] = Math.max(before, after);
    }
  }
  // A closed outline, wound so the lathe's faces point out of the rubber.
  const outline = [];
  for (let i = 0; i <= TYRE_PROFILE_STEPS; i++) {
    const step = i % TYRE_PROFILE_STEPS;
    const angle = (step / TYRE_PROFILE_STEPS) * Math.PI * 2 - Math.PI;
    outline.push(
      new THREE.Vector2(centreRadial + Math.sin(angle) * reach[step], centreAxial + Math.cos(angle) * reach[step]),
    );
  }
  outline.reverse();
  // LatheGeometry revolves about +y; the axle is x.
  const lathe = new THREE.LatheGeometry(outline, TYRE_SEGMENTS).rotateZ(-Math.PI / 2);
  return asCarGeometry(lathe, PART.TYRE);
}

/**
 * A half roll cage behind the seats: main hoop, diagonal, harness bar and two stays to the
 * rear. The model has none, and it is the cabin's most recognisable shape through the glass.
 */
function rollCageGeometry() {
  const HOOP_Z = -0.62;
  const RADIUS = 0.019;
  const hoop = new THREE.CatmullRomCurve3(
    [
      [0.58, 0.4],
      [0.585, 0.98],
      [0.5, 1.13],
      [0.3, 1.175],
      [-0.3, 1.175],
      [-0.5, 1.13],
      [-0.585, 0.98],
      [-0.58, 0.4],
    ].map(([x, y]) => new THREE.Vector3(x, y, HOOP_Z)),
    false,
    'centripetal',
  );
  const tube = (curve, segments) => new THREE.TubeGeometry(curve, segments, RADIUS, 8, false);
  const bar = (from, to) => tube(new THREE.LineCurve3(new THREE.Vector3(...from), new THREE.Vector3(...to)), 1);
  return mergeOrThrow(
    [
      tube(hoop, 28),
      bar([0.5, 1.12, HOOP_Z], [-0.575, 0.45, HOOP_Z]),
      bar([0.585, 0.8, HOOP_Z], [-0.585, 0.8, HOOP_Z]),
      bar([0.42, 1.16, HOOP_Z], [0.5, 0.72, -1.12]),
      bar([-0.42, 1.16, HOOP_Z], [-0.5, 0.72, -1.12]),
    ].map((geometry) => asCarGeometry(geometry, PART.CAGE)),
    'roll cage',
  );
}

/**
 * The high-level brake light: a thin LED strip along the rear face of the ducktail, under its lip,
 * where the chase camera sees it. The face's shape was measured from the model by ray casts: it
 * sweeps forward toward the sides as z = -2.17 + 0.3 x^2 at this height.
 */
function thirdBrakeLightGeometry() {
  const HEIGHT = 0.95;
  const HALF_WIDTH = 0.4;
  // Sits just proud of the paint so it never z-fights.
  const points = [];
  for (let i = 0; i <= 8; i++) {
    const x = -HALF_WIDTH + (i / 8) * HALF_WIDTH * 2;
    points.push(new THREE.Vector3(x, HEIGHT, -2.17 + 0.3 * x * x - 0.006));
  }
  const strip = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 32, 0.007, 6, false);
  return asCarGeometry(strip, PART.THIRD_BRAKE_LIGHT);
}

function mergeOrThrow(geometries, label) {
  const merged = mergeGeometries(geometries);
  if (!merged) throw new Error(`Could not merge the car's ${label} geometry`);
  return merged;
}

// ---------------------------------------------------------------------------------------------
// Race number decal

const DECAL_SIZE = 256;

function registration() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 116;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#121318';
  ctx.fillRect(0,0,512,116);
  ctx.fillStyle = '#162f65';
  ctx.fillRect(8,8,496,100);
  ctx.fillStyle = '#e6e2d7';
  ctx.fillRect(44,8,424,100);
  ctx.fillStyle = '#15191e';
  ctx.font = 'bold 87px Arial';
  ctx.textAlign = 'center';
  ctx.fillText('GH  047  GT',256,89,395);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Draws the race number roundel into a canvas texture. Browsers only: without a DOM (the unit
 * tests) there is no decal and the shader skips it.
 */
function createNumberDecal() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = DECAL_SIZE;
  canvas.height = DECAL_SIZE;
  const texture = new THREE.CanvasTexture(canvas);
  // Decoded in the shader like every other gamma-encoded input.
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;

  function draw(number, numberColor) {
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, DECAL_SIZE, DECAL_SIZE);
    if (!number) return false;
    const middle = DECAL_SIZE / 2;
    context.fillStyle = roundelColor(numberColor);
    context.beginPath();
    context.arc(middle, middle, middle - 6, 0, Math.PI * 2);
    context.fill();
    const fontSize = number.length >= 3 ? 104 : number.length === 2 ? 138 : 168;
    context.font = `800 ${fontSize}px "Helvetica Neue", Arial, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = numberColor;
    // Condensed a little so three digits still sit inside the disc.
    context.save();
    context.translate(middle, middle + fontSize * 0.04);
    context.scale(number.length >= 3 ? 0.82 : 0.9, 1);
    context.fillText(number, 0, 0);
    context.restore();
    texture.needsUpdate = true;
    return true;
  }

  return { texture, draw };
}

// ---------------------------------------------------------------------------------------------
// Shaders

const CAR_VERTEX_SHADER = /* glsl */ `
attribute float aPart;
varying float vPart;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
#ifdef WHEEL
uniform float uRoll;
#endif

void main() {
  vec3 p = position;
  vec3 nrm = normal;
  vPart = aPart;
  vUv = uv;
#ifdef WHEEL
  // Calipers and brake shields ride in the spinning wheel group but must stay put: undo the roll.
  if (aPart > ${PART.CALIPER - 0.5}) {
    float c = cos(uRoll);
    float s = sin(uRoll);
    p.yz = vec2(c * p.y + s * p.z, -s * p.y + c * p.z);
    nrm.yz = vec2(c * nrm.y + s * nrm.z, -s * nrm.y + c * nrm.z);
  }
#endif
  vec4 worldPos = modelMatrix * vec4(p, 1.0);
  vWorldPos = worldPos.xyz;
  // Car parts only use rotation and translation, so mat3(modelMatrix) is enough.
  vWorldNormal = mat3(modelMatrix) * nrm;
  vLocalPos = p;
  vLocalNormal = nrm;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const CAR_COMMON_GLSL = /* glsl */ `
// Prefiltered environment from probe.js: linear radiance, level = roughness * uEnvMaxLod.
uniform samplerCube uEnvMap;
uniform float uEnvEnabled;
uniform float uEnvMaxLod;
// Where the probe's faces were rendered from (world space), for the ground parallax below.
uniform vec3 uEnvCenter;

varying float vPart;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;

#define CAR_PI 3.14159265
// Metallic flakes per metre of paint (about 4 mm cells).
#define FLAKE_CELLS_PER_METRE 260.0
// The sun disk is about half a degree across: no highlight is sharper than that, and a tighter
// lobe would only flicker between TAA samples.
#define SUN_MIN_ALPHA 0.008
// Peak of D * V * cos for the sun, so a mirror-smooth coat gives a hot pin-point that blooms
// instead of an unbounded value that TAA's history clamp turns into sparkles.
#define SUN_SPEC_MAX 120.0

vec3 safeNormalize(vec3 v) {
  float len = length(v);
  return len > 1e-6 ? v / len : vec3(0.0, 1.0, 0.0);
}

// The model's surfaces are double-sided sheets, so back faces shade with the flipped normal.
vec3 surfaceNormal() {
  vec3 n = safeNormalize(vWorldNormal);
  return gl_FrontFacing ? n : -n;
}

// Before the probe exists an analytic sky/ground split keeps the paint from rendering black.
vec3 analyticEnvironment(vec3 dir) {
  vec3 sky = mix(uFogColor, uSkyAmbient * 1.6, smoothstep(0.0, 0.7, dir.y));
  return mix(uGroundAmbient * 0.7, sky, smoothstep(-0.06, 0.04, dir.y));
}

// The probe is a cube rendered from one point, so it treats everything as infinitely far away.
// That is right for the sky and the treeline but not for the road a metre below: a sill would
// reflect the asphalt beside the probe instead of the dark patch under itself. Downward rays are
// therefore intersected with the ground plane under the car (car space y = 0), and the probe is
// looked up toward that hit point instead.
vec3 probeDirection(vec3 dir) {
  vec3 localPos = (uCarMatrixInv * vec4(vWorldPos, 1.0)).xyz;
  vec3 localDir = mat3(uCarMatrixInv) * dir;
  if (localDir.y > -1e-3) return dir;
  float travel = min(max(localPos.y, 0.02) / -localDir.y, 400.0);
  return normalize(vWorldPos + dir * travel - uEnvCenter);
}

vec3 envRadiance(vec3 dir, float roughness) {
  if (uEnvEnabled < 0.5) return analyticEnvironment(dir);
  return textureLod(uEnvMap, probeDirection(dir), roughness * uEnvMaxLod).rgb;
}

// Lagarde & de Rousiers' specular occlusion from an ambient occlusion term: cavities lose their
// grazing reflections first, so the lower body stops glowing with reflected sky.
float specularOcclusion(float ndv, float ao, float roughness) {
  return clamp(pow(ndv + ao, exp2(-16.0 * roughness - 1.0)) - 1.0 + ao, 0.0, 1.0);
}

// Prefiltered reflection for a roughness, along the lobe's dominant direction (rough lobes lean
// toward the normal), faded where it would point into the surface. ng is the geometric normal:
// a perturbed shading normal (flakes) can reflect below the horizon, which must not show sky.
vec3 envSpecular(vec3 n, vec3 ng, vec3 v, float roughness) {
  vec3 r = reflect(-v, n);
  float smoothness = 1.0 - roughness;
  vec3 dir = normalize(mix(n, r, smoothness * (sqrt(smoothness) + roughness)));
  float horizon = clamp(1.0 + 1.3 * dot(r, ng), 0.0, 1.0);
  return envRadiance(dir, roughness) * horizon * horizon;
}

// Diffuse light from the environment: the roughest prefiltered level is close to the cosine-
// weighted average radiance, so green verges, dark asphalt and blue sky tint the body the way
// they would in reality instead of one grey ambient colour. Half of it stays the world's shared
// ambient: the rest of the scene is lit by that, and a car lit by the probe alone (which sees the
// dark canopy and road) sits visibly darker and duller than everything around it.
vec3 envIrradiance(vec3 n) {
  vec3 ambient = ambientLightAt(n, vWorldPos);
  if (uEnvEnabled < 0.5) return ambient;
  return mix(ambient, textureLod(uEnvMap, probeDirection(n), uEnvMaxLod).rgb, 0.5);
}

float fresnelSchlick(float f0, float cosTheta) {
  return f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
}

// Karis' analytic fit of the split-sum environment BRDF: the share of the prefiltered environment
// a surface reflects for its F0, roughness and view angle. Rough surfaces lose the grazing boost.
vec3 envBRDF(vec3 f0, float roughness, float ndv) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}

// Geometric specular anti-aliasing (Kaplanyan & Hoffman / Tokuyoshi): where the normal turns a
// lot within one pixel, widen the lobe by that variance, so highlights on tight curves and panel
// edges stay solid under TAA instead of crawling. Call in uniform control flow (derivatives).
float specularAlpha(vec3 n, float roughness) {
  vec3 dx = dFdx(n);
  vec3 dy = dFdy(n);
  float variance = 0.25 * (dot(dx, dx) + dot(dy, dy));
  float alpha = roughness * roughness;
  return sqrt(clamp(alpha * alpha + min(2.0 * variance, 0.18), 0.0, 1.0));
}

// GGX sun highlight with height-correlated Smith visibility and Schlick Fresnel.
vec3 sunSpecular(vec3 n, vec3 v, float alpha, vec3 f0, float shadow) {
  float ndl = dot(n, uSunDir);
  if (ndl <= 0.0 || shadow <= 0.0) return vec3(0.0);
  float a = max(alpha, SUN_MIN_ALPHA);
  float a2 = a * a;
  vec3 h = normalize(v + uSunDir);
  float ndh = max(dot(n, h), 0.0);
  float ndv = max(dot(n, v), 1e-3);
  float d = (ndh * a2 - ndh) * ndh + 1.0;
  float distribution = a2 / (CAR_PI * d * d);
  float lambdaV = ndl * sqrt(ndv * ndv * (1.0 - a2) + a2);
  float lambdaL = ndv * sqrt(ndl * ndl * (1.0 - a2) + a2);
  float visibility = 0.5 / max(lambdaV + lambdaL, 1e-5);
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return uSunColor * fresnel * (min(distribution * visibility * ndl, SUN_SPEC_MAX) * shadow);
}

// shadeDiffuse() also applies the car's own contact shadow, which would darken the car itself;
// the car only takes the sun shadow from the atlas (trees) plus the environment's light.
vec3 carDiffuse(vec3 albedo, vec3 n, float occlusion, float shadow) {
  float ndl = max(dot(n, uSunDir), 0.0);
  return albedo * (envIrradiance(n) * occlusion + uSunColor * ndl * shadow);
}

float sunShadowFor(vec3 n, vec3 worldPos) {
  return dot(n, uSunDir) > 0.0 ? sunShadow(worldPos) : 1.0;
}

// The lower body sees mostly dark road rather than sky.
float groundOcclusion(float height) {
  return mix(0.45, 1.0, smoothstep(0.12, 0.7, height));
}

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Street lamps passing overhead: soft light plus a streak that slides along the panels.
vec3 streetLampLight(vec3 albedo, vec3 n, vec3 v, float alpha, vec3 f0) {
  vec3 sum = vec3(0.0);
  if (uNight <= 0.0) return sum;
  // A lamp head is an area light, so even mirror-smooth clearcoat shows it as a broad streak.
  float a = max(alpha, 0.045);
  float a2 = a * a;
  for (int i = 0; i < uStreetLamps.length(); i++) {
    vec3 toLamp = uStreetLamps[i].xyz - vWorldPos;
    float distanceSquared = dot(toLamp, toLamp);
    vec3 l = toLamp / sqrt(distanceSquared);
    float ndl = dot(n, l);
    if (ndl <= 0.0) continue;
    // Lamps throw their light down in a cone.
    float falloff = uStreetLamps[i].w * smoothstep(0.12, 0.75, l.y) * 330.0 / (distanceSquared + 60.0);
    vec3 h = normalize(v + l);
    float ndh = max(dot(n, h), 0.0);
    float d = ndh * ndh * (a2 - 1.0) + 1.0;
    vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
    sum += (albedo * 0.62 + fresnel * min(a2 / (d * d) * 0.25 / a, 9.0)) * ndl * falloff;
  }
  return sum * vec3(1.0, 0.68, 0.35) * uNight;
}

// Dielectric or metal surface: diffuse, prefiltered environment reflection and the sun.
vec3 shadeSurface(vec3 albedo, float metallic, float roughness, vec3 n, vec3 v, float occlusion, float shadow) {
  float alpha = specularAlpha(n, roughness);
  float ndv = max(dot(n, v), 1e-3);
  vec3 f0 = mix(vec3(0.04), albedo, metallic);
  vec3 color = carDiffuse(albedo * (1.0 - metallic), n, occlusion, shadow);
  vec3 reflected = envSpecular(n, n, v, roughness) * specularOcclusion(ndv, occlusion, roughness) * envBRDF(f0, roughness, ndv);
  return color + reflected + sunSpecular(n, v, alpha, f0, shadow)
    + streetLampLight(albedo * (1.0 - metallic), n, v, alpha, f0) * occlusion;
}

vec4 carOutput(vec3 color) {
  return finalColor(applyFog(color, vWorldPos), TAG_CAR);
}
`;

const shadowPassEarlyOut = /* glsl */ `
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }
`;

// Car-space layout of the livery, in metres. Stripes are projected from above (centre, twin,
// bonnet) or from the side (side stripes, door numbers), so they need no UV layout.
const LIVERY_GLSL = /* glsl */ `
#define STRIPE_CENTRE_HALF 0.14
#define STRIPE_TWIN_INNER 0.035
#define STRIPE_TWIN_OUTER 0.19
#define STRIPE_BONNET_START 0.72
#define SIDE_STRIPE_LOW 0.44
#define SIDE_STRIPE_HIGH 0.52
#define SIDE_PIN_LOW 0.535
#define SIDE_PIN_HIGH 0.547
#define ROUNDEL_Z 0.06
#define ROUNDEL_Y 0.62
#define ROUNDEL_RADIUS 0.19

uniform vec3 uPaintColor;
uniform vec3 uAccentColor;
uniform vec3 uStripeColor;
uniform float uStripeMode;
uniform vec4 uFinish;
uniform sampler2D uDecal;
uniform float uDecalEnabled;
uniform vec4 uDamage;

// 1 inside [lo, hi], with edges antialiased over a pixel.
float band(float value, float lo, float hi) {
  float w = fwidth(value) + 1e-4;
  return smoothstep(lo - w, lo + w, value) * (1.0 - smoothstep(hi - w, hi + w, value));
}

float sideFacing(vec3 p, vec3 localNormal) {
  float side = p.x > 0.0 ? 1.0 : -1.0;
  return smoothstep(0.45, 0.7, localNormal.x * side) * step(0.6, abs(p.x));
}

float stripeMask(vec3 p, vec3 localNormal) {
  int mode = int(uStripeMode + 0.5);
  float ax = abs(p.x);
  if (mode == 1) return band(ax, -1.0, STRIPE_CENTRE_HALF);
  if (mode == 2) return band(ax, STRIPE_TWIN_INNER, STRIPE_TWIN_OUTER);
  if (mode == 4) return band(ax, STRIPE_TWIN_INNER, STRIPE_TWIN_OUTER) * smoothstep(STRIPE_BONNET_START, STRIPE_BONNET_START + 0.03, p.z);
  if (mode == 3) {
    float stripe = max(band(p.y, SIDE_STRIPE_LOW, SIDE_STRIPE_HIGH), band(p.y, SIDE_PIN_LOW, SIDE_PIN_HIGH));
    return stripe * sideFacing(p, localNormal);
  }
  return 0.0;
}

// The roundel on each door, mirrored so the number reads the right way round on both sides.
vec4 numberDecal(vec3 p, vec3 localNormal) {
  if (uDecalEnabled < 0.5) return vec4(0.0);
  float facing = sideFacing(p, localNormal);
  float side = p.x > 0.0 ? 1.0 : -1.0;
  vec2 uv = vec2((ROUNDEL_Z - p.z) * side, p.y - ROUNDEL_Y) / (2.0 * ROUNDEL_RADIUS) + 0.5;
  // Sampled everywhere rather than behind a bounds test: mip selection needs the neighbouring
  // pixels to sample too, or the square's edge shows. The canvas border is transparent and the
  // texture clamps, so outside the square this is empty anyway.
  vec4 decal = texture2D(uDecal, uv);
  return vec4(srgbToLinear(decal.rgb), decal.a * facing);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float valueNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

// How damaged this point of the body is: each zone fades in toward its end of the car.
// Car space has +x on the car's left.
float zoneDamage(vec3 p) {
  float front = uDamage.x * smoothstep(1.2, 1.9, p.z);
  float rear = uDamage.y * smoothstep(-1.35, -2.05, p.z);
  float left = uDamage.z * smoothstep(0.55, 0.85, p.x);
  float right = uDamage.w * smoothstep(-0.55, -0.85, p.x);
  return max(max(front, rear), max(left, right));
}
`;

/**
 * Car paint, layered like the real thing:
 *  - Pigment: diffuse colour lit by the sun and by the environment probe's irradiance.
 *  - Aluminium flakes (metallic finishes): a tinted metallic lobe that gives the colour its
 *    brightness falloff ("flop") toward grazing angles, plus individual ~4 mm flakes that catch
 *    the sun as sparkle. Flakes are hashed in car space, so TAA (which reprojects car pixels with
 *    the car) sees them hold still; once a flake is smaller than a pixel the sparkle fades to its
 *    average instead of shimmering.
 *  - Pearl mica shifts the hue toward grazing angles.
 *  - Clear coat: a sharp dielectric layer over everything, with its own (unperturbed) normal,
 *    the prefiltered probe at its roughness and a crisp GGX sun highlight. What it reflects is
 *    taken from the layers below. Satin and matte coats blur it into a soft sheen.
 * Stripes and the number roundel are solid colours under the same coat; damage dirties the
 * pigment and scuffs through the coat.
 */
const PAINT_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}
${LIVERY_GLSL}

void main() {
  ${shadowPassEarlyOut}
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  float shadow = sunShadowFor(n, vWorldPos);
  vec3 p = vLocalPos;
  float occlusion = groundOcclusion(p.y);
  float ndv = max(dot(n, v), 1e-3);
  bool accent = vPart > 0.5;

  vec3 color = accent ? uAccentColor : uPaintColor;
  float stripe = accent ? 0.0 : stripeMask(p, vLocalNormal);
  color = mix(color, uStripeColor, stripe);
  vec4 decal = accent ? vec4(0.0) : numberDecal(p, vLocalNormal);
  color = mix(color, decal.rgb, decal.a);
  float solid = max(stripe, decal.a);

  float coat = uFinish.x;
  float coatRoughness = uFinish.y;
  float flake = uFinish.z * (1.0 - solid);
  float pearl = uFinish.w * (1.0 - solid);

  float damage = zoneDamage(p);
  if (damage > 0.003) {
    // Octaves on rotated, offset lattices so value noise's grid doesn't show as blocks.
    float grime = valueNoise(p * 7.0) * 0.5 +
      valueNoise(mat3(0.8, 0.6, 0.0, -0.6, 0.8, 0.0, 0.0, 0.0, 1.0) * p * 17.0 + 3.1) * 0.3 +
      valueNoise(mat3(1.0, 0.0, 0.0, 0.0, 0.8, 0.6, 0.0, -0.6, 0.8) * p * 41.0 + 7.7) * 0.2;
    float dirt = damage * smoothstep(0.3, 0.75, grime + (damage - 0.5) * 0.35);
    // Long scratches run along the car, so the noise is stretched in z; they fade out before
    // they would shimmer at a distance.
    float detail = 1.0 - smoothstep(0.4, 1.2, length(fwidth(p)) * 110.0);
    float scratch = smoothstep(0.9, 0.95, valueNoise(vec3(p.x * 110.0, p.y * 110.0, p.z * 7.0))) *
      smoothstep(0.35, 0.8, damage) * smoothstep(0.45, 0.7, grime) * detail;
    color = mix(color * mix(1.0, 0.5, dirt), vec3(0.09, 0.09, 0.085), scratch * 0.7);
    coat *= (1.0 - 0.6 * dirt) * (1.0 - scratch);
    coatRoughness = mix(coatRoughness, 0.5, dirt);
    flake *= 1.0 - dirt;
  }

  if (pearl > 0.0) {
    float grazing = pow(1.0 - ndv, 2.0) * pearl;
    color = mix(color, color.gbr * 0.35 + color * 0.75 + 0.01, grazing * 0.7);
  }

  // Derivative-based terms first, in uniform control flow.
  float coatAlpha = specularAlpha(n, max(coatRoughness, 0.03));
  const float FLAKE_ROUGHNESS = 0.38;
  float flakeAlpha = specularAlpha(n, FLAKE_ROUGHNESS);
  vec3 flakeCell = floor(p * FLAKE_CELLS_PER_METRE);
  vec3 flakeRandom = hash33(flakeCell);
  float flakeFootprint = length(fwidth(p)) * FLAKE_CELLS_PER_METRE;
  float flakeDetail = 1.0 - smoothstep(0.5, 1.5, flakeFootprint);

  // Pigment, darkened where flakes cover it.
  vec3 base = carDiffuse(color * (1.0 - 0.45 * flake), n, occlusion, shadow);

  // Flake layer: a tinted metal lobe. F0 a little brighter than the pigment so the colour flops
  // from bright face-on to deep at the edges, like real metallic paint.
  vec3 flakeF0 = min(color * 1.6 + 0.03, vec3(1.0));
  float flakeOcclusion = specularOcclusion(ndv, occlusion, FLAKE_ROUGHNESS);
  vec3 flakeLayer = envSpecular(n, n, v, FLAKE_ROUGHNESS) * envBRDF(flakeF0, FLAKE_ROUGHNESS, ndv) * flakeOcclusion;
  flakeLayer += sunSpecular(n, v, flakeAlpha, flakeF0, shadow);
  // Individual flakes: about a sixth face the right way to glint at any moment. Tinted by the
  // paint and kept faint: brighter, near-white glints read as dust or grain on the body panels
  // rather than as metallic depth.
  vec3 flakeNormal = normalize(n + (flakeRandom - 0.5) * 0.55);
  float glinting = step(0.83, hash33(flakeCell + 17.0).x) * flakeDetail;
  vec3 sparkle = sunSpecular(flakeNormal, v, 0.09, mix(flakeF0, vec3(1.0), 0.15), shadow) * glinting * 0.3;
  base += (flakeLayer + sparkle) * flake;

  // Clear coat on top, with the geometric normal: sharp sky, treeline and sun.
  float coatRough = max(coatRoughness, 0.03);
  float coatFresnel = envBRDF(vec3(0.04), coatRough, ndv).x * coat;
  vec3 coatReflection = envSpecular(n, n, v, coatRough) * specularOcclusion(ndv, occlusion, coatRough);
  vec3 coatSun = sunSpecular(n, v, coatAlpha, vec3(0.04), shadow) * coat;
  gl_FragColor = carOutput(base * (1.0 - coatFresnel) + coatReflection * coatFresnel + coatSun);
}
`;

// Textured panels under a clear coat: the carbon-fibre weave and the bonnet crest.
const TEXTURED_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}
uniform sampler2D uMap;
uniform float uRoughness;

void main() {
  ${shadowPassEarlyOut}
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  float shadow = sunShadowFor(n, vWorldPos);
  float occlusion = groundOcclusion(vLocalPos.y);
  vec3 albedo = srgbToLinear(texture2D(uMap, vUv).rgb);
  float ndv = max(dot(n, v), 1e-3);
  float coatAlpha = specularAlpha(n, 0.04);
  float coatFresnel = envBRDF(vec3(0.04), 0.04, ndv).x;
  vec3 base = shadeSurface(albedo, 0.0, uRoughness, n, v, occlusion, shadow);
  vec3 coat = envSpecular(n, n, v, 0.04) * specularOcclusion(ndv, occlusion, 0.04) * coatFresnel;
  coat += sunSpecular(n, v, coatAlpha, vec3(0.04), shadow);
  gl_FragColor = carOutput(base * (1.0 - coatFresnel) + coat);
}
`;

// Perforated mesh in the vents and grilles: the texture's alpha cuts the holes.
const GRILLE_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}
uniform sampler2D uMap;

void main() {
  ${shadowPassEarlyOut}
  if (texture2D(uMap, vUv).a < 0.4) discard;
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  float shadow = sunShadowFor(n, vWorldPos);
  gl_FragColor = carOutput(shadeSurface(vec3(0.03), 0.5, 0.5, n, v, 0.6, shadow));
}
`;

/**
 * Windows: only the reflection is drawn; the cabin behind shows through by blending, with the
 * tint's transmission as the constant blend colour (see GLASS_BLENDING). Alpha writes TAG_CAR,
 * so TAA moves the window with the car.
 */
const GLASS_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}

void main() {
  ${shadowPassEarlyOut}
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  float alpha = specularAlpha(n, 0.0);
  // F0 a little above physical (0.04): on screen, glass that reflects nothing head-on reads as a
  // hole in the body. The cabin behind is dark, so the sky and treeline dominate, as on a real
  // tinted window.
  float f = fresnelSchlick(0.06, clamp(dot(n, v), 0.0, 1.0));
  vec3 reflection = envSpecular(n, n, v, 0.0) * f;
  reflection += sunSpecular(n, v, alpha, vec3(0.06), sunShadowFor(n, vWorldPos));
  gl_FragColor = vec4(carOutput(reflection).rgb, TAG_CAR);
}
`;

// out.rgb = reflection + transmission * behind (blendColor, set from the livery's window tint);
// out.a = the reflection's alpha, TAG_CAR.
const GLASS_BLENDING = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.ConstantColorFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.ZeroFactor,
};

/**
 * Share of light a window lets through for a tint 0..1, as the gamma-encoded factor the blend
 * applies to the gamma-encoded scene behind it (exact for a pure multiply).
 */
export function windowTransmission(tint) {
  const linear = 0.72 + (0.07 - 0.72) * unit(tint);
  return linear ** (1 / 2.2);
}

// Clear lamp covers, blended over the lamps behind them. Only the colour is blended: the material
// tag already in the target's alpha is kept (see LENS_BLENDING).
const LENS_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}

void main() {
  ${shadowPassEarlyOut}
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  float shadow = sunShadowFor(n, vWorldPos);
  float alpha = specularAlpha(n, 0.0);
  float f = fresnelSchlick(0.04, max(dot(n, v), 1e-3));
  // Blended with alpha max(f, 0.15), so the sun term is divided by it to land at full strength.
  vec3 reflection = envSpecular(n, n, v, 0.0) + sunSpecular(n, v, alpha, vec3(0.04), shadow) / max(f, 0.15);
  gl_FragColor = vec4(carOutput(reflection).rgb, max(f, 0.15));
}
`;

const LENS_BLENDING = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
};

// Trim, lamps, cabin and wheels: one shader, the look chosen per vertex by aPart.
const PART_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}
// x brake, y reverse, z headlights (each 0..1).
uniform vec3 uLights;
uniform sampler2D uPlate;
// Working share of the front and rear lamps; a hard hit breaks them.
uniform vec2 uLampHealth;
uniform vec3 uWheelColor;
uniform vec3 uCaliperColor;

void main() {
  ${shadowPassEarlyOut}
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  float shadow = sunShadowFor(n, vWorldPos);
  int part = int(vPart + 0.5);

  // Satin black plastic (bumpers, splitter, skirts). Darker and a little glossier than a
  // textbook 0.02 / 0.55: under the golden-hour exposure that read as grey primer.
  vec3 albedo = vec3(0.008);
  float metallic = 0.0;
  float roughness = 0.42;
  float occlusion = 1.0;
  vec3 emission = vec3(0.0);
  float brake = uLights.x;
  float frontLamps = uLampHealth.x;
  float rearLamps = uLampHealth.y;
#ifndef WHEEL
  occlusion = groundOcclusion(vLocalPos.y);
#endif

  if (part == ${PART.PLATE}) {
    albedo = srgbToLinear(texture2D(uPlate, vUv).rgb);
    roughness = 0.38;
  } else if (part == ${PART.GLOSS_BLACK}) {
    albedo = vec3(0.008);
    roughness = 0.1;
  } else if (part == ${PART.DARK_CHROME}) {
    albedo = vec3(0.1, 0.1, 0.11);
    metallic = 1.0;
    roughness = 0.25;
  } else if (part == ${PART.EXHAUST}) {
    albedo = vec3(0.5, 0.47, 0.44);
    metallic = 1.0;
    roughness = 0.3;
  } else if (part == ${PART.BADGE}) {
    albedo = vec3(0.06, 0.06, 0.065);
    metallic = 1.0;
    roughness = 0.3;
  } else if (part == ${PART.MIRROR_GLASS}) {
    albedo = vec3(0.6);
    metallic = 1.0;
    roughness = 0.02;
  } else if (part == ${PART.LAMP}) {
    albedo = vec3(0.7);
    metallic = 1.0;
    roughness = 0.15;
    // The lamps in the rear bumper are the reversing lights.
    if (vLocalPos.z < -1.5) emission = vec3(3.2, 3.2, 3.4) * uLights.y * rearLamps;
  } else if (part == ${PART.REFLECTOR_RED}) {
    albedo = vec3(0.25, 0.01, 0.01);
    roughness = 0.2;
    emission = vec3(0.04, 0.002, 0.001);
  } else if (part == ${PART.TAIL_LIGHT}) {
    albedo = vec3(0.3, 0.01, 0.01);
    roughness = 0.2;
    emission = vec3(3.2, 0.012, 0.006) * mix(0.12, 1.0, rearLamps);
  } else if (part == ${PART.BRAKE_LIGHT}) {
    // Unlit: a smoked red lens. Lit: bright enough to bloom.
    albedo = vec3(0.06, 0.003, 0.003);
    roughness = 0.2;
    emission = mix(vec3(0.05, 0.002, 0.001), vec3(7.0, 0.16, 0.08) * rearLamps, brake);
  } else if (part == ${PART.THIRD_BRAKE_LIGHT}) {
    // Black glass until the brakes go on, then a row of individual LEDs.
    albedo = vec3(0.006);
    roughness = 0.08;
    float bars = smoothstep(0.15, 0.35, abs(fract(vLocalPos.x * 70.0) - 0.5));
    emission = vec3(6.0, 0.14, 0.07) * brake * rearLamps * mix(0.35, 1.0, bars);
  } else if (part == ${PART.DRL}) {
    albedo = vec3(0.8);
    roughness = 0.2;
    emission = vec3(2.6, 2.7, 2.9) * (1.0 + 1.6 * uLights.z) * mix(0.04, 1.0, frontLamps);
  } else if (part == ${PART.HEADLIGHT_HOUSING}) {
    albedo = vec3(0.12, 0.12, 0.13);
    metallic = 1.0;
    roughness = 0.2;
    emission = vec3(0.35, 0.36, 0.4) * uLights.z * frontLamps;
  } else if (part == ${PART.TYRE}) {
    albedo = vec3(0.028, 0.028, 0.03);
    roughness = 0.85;
  } else if (part == ${PART.RIM}) {
    albedo = uWheelColor;
    metallic = 1.0;
    roughness = 0.38;
  } else if (part == ${PART.RIM_CENTRE}) {
    albedo = vec3(0.01);
    roughness = 0.2;
  } else if (part == ${PART.DISC}) {
    albedo = vec3(0.3, 0.3, 0.31);
    metallic = 1.0;
    roughness = 0.5;
  } else if (part == ${PART.CALIPER}) {
    albedo = uCaliperColor;
    roughness = 0.3;
  } else if (part == ${PART.BRAKE_SHIELD}) {
    albedo = vec3(0.04);
    metallic = 0.5;
    roughness = 0.6;
    occlusion = 0.6;
  } else if (part >= ${PART.INTERIOR} && part <= ${PART.CAGE}) {
    // Cabin: the roof and pillars block most sky and sun, so it reads dim behind the glass.
    albedo = part == ${PART.SEAT} ? vec3(0.03, 0.03, 0.032) : vec3(0.022);
    roughness = part == ${PART.CAGE} ? 0.4 : 0.8;
    if (part == ${PART.CAGE}) albedo = vec3(0.06, 0.06, 0.065);
    occlusion = 0.35;
    shadow *= 0.35;
  }

  gl_FragColor = carOutput(shadeSurface(albedo, metallic, roughness, n, v, occlusion, shadow) + emission);
}
`;

// ---------------------------------------------------------------------------------------------

/** onProgress(fraction) follows the download when the server reports its size. */
function loadCarModel(url, onProgress = null) {
  const progress = onProgress && ((event) => event.lengthComputable && onProgress(event.loaded / event.total));
  return new GLTFLoader().loadAsync(url, progress || undefined).then((gltf) => gltf.scene);
}

const wheelName = (centre) => `wheel${centre.z > 0 ? 'Front' : 'Rear'}${centre.x > 0 ? 'Left' : 'Right'}`;

const STRIPE_MODE = { none: 0, center: 1, twin: 2, side: 3, hood: 4 };

/**
 * A rear-engined coupe from a glTF model: every node is baked into car space and merged by look,
 * so the whole car draws in about a dozen calls. Paint, carbon, glass and the lamps use this
 * renderer's shaders and write TAG_CAR in alpha.
 *
 * The body hangs from a pivot (`carBodyPivot`) so it can pitch, roll and heave on its springs
 * while the wheels stay on the ground.
 *
 * `group` is returned straight away and filled in when the model has loaded (`ready`); every
 * setter may be called before then and takes effect once it has.
 */
export function createCar({ onProgress = null, model = loadCarModel(CAR_MODEL_URL, onProgress) } = {}) {
  const group = new THREE.Group();
  group.name = 'car';
  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'carBodyPivot';
  bodyPivot.rotation.order = 'YXZ';
  bodyPivot.position.y = BODY_PIVOT_HEIGHT;
  const body = new THREE.Group();
  body.name = 'carBody';
  body.position.y = -BODY_PIVOT_HEIGHT;
  bodyPivot.add(body);
  group.add(bodyPivot);

  // Shared by reference across every car material: one assignment updates them all.
  const envUniforms = {
    uEnvMap: { value: null },
    uEnvEnabled: { value: 0 },
    uEnvMaxLod: { value: 5 },
    uEnvCenter: { value: new THREE.Vector3() },
  };
  const rollUniform = { value: 0 };
  const partUniforms = {
    uPlate: { value: registration() },
    uLights: { value: new THREE.Vector3() },
    uLampHealth: { value: new THREE.Vector2(1, 1) },
    uWheelColor: { value: new THREE.Color() },
    uCaliperColor: { value: new THREE.Color() },
  };
  const paintUniforms = {
    uPaintColor: { value: new THREE.Color() },
    uAccentColor: { value: new THREE.Color() },
    uStripeColor: { value: new THREE.Color() },
    uStripeMode: { value: 0 },
    uFinish: { value: new THREE.Vector4() },
    uDecal: { value: null },
    uDecalEnabled: { value: 0 },
    uDamage: { value: new THREE.Vector4() },
  };
  const glassBlendColor = new THREE.Color();
  const numberDecal = createNumberDecal();
  paintUniforms.uDecal.value = numberDecal?.texture ?? null;

  const wheels = [];
  const wheelCompression = [0, 0, 0, 0];
  const wheelCamber = [0, 0, 0, 0];
  let wheelRadius = 0;
  let steerAngle = 0;
  let rollDistance = 0;
  let livery = sanitizeLivery(DEFAULT_LIVERY);
  let damage = damageLevels(null);

  const makeMaterial = (name, fragmentShader, { uniforms = {}, defines = {}, ...options } = {}) =>
    new THREE.ShaderMaterial({
      name,
      uniforms: withShared({ ...envUniforms, ...uniforms }),
      vertexShader: CAR_VERTEX_SHADER,
      fragmentShader,
      defines,
      side: THREE.DoubleSide,
      ...options,
    });

  // Textures are sampled raw and decoded in the shader, like every other gamma-encoded input here.
  const rawTexture = (texture) => {
    texture.colorSpace = THREE.NoColorSpace;
    texture.anisotropy = 4;
    return texture;
  };

  function applyWheels() {
    if (!wheelRadius) return;
    const roll = (rollDistance / wheelRadius) % (Math.PI * 2);
    wheels.forEach((wheel, i) => {
      // Turning right yaws the wheel toward -x, the car's right side.
      wheel.pivot.rotation.y = wheel.isFront ? -steerAngle : 0;
      // Camber about the wheel's own forward axis, applied before the steer (Euler XYZ).
      wheel.pivot.rotation.z = wheelCamber[i];
      wheel.pivot.position.y = wheel.restY + wheelCompression[i];
      wheel.spin.rotation.x = roll;
    });
    rollUniform.value = roll;
  }

  function applyLivery() {
    const finish = finishParams(livery);
    paintUniforms.uPaintColor.value.set(livery.paint);
    paintUniforms.uAccentColor.value.set(livery.accent);
    paintUniforms.uStripeColor.value.set(livery.stripeColor);
    paintUniforms.uStripeMode.value = STRIPE_MODE[livery.stripes];
    paintUniforms.uFinish.value.set(finish.coat, finish.coatRoughness, finish.flake, finish.pearl);
    paintUniforms.uDecalEnabled.value = numberDecal?.draw(livery.number, livery.numberColor) ? 1 : 0;
    partUniforms.uWheelColor.value.set(livery.wheelColor);
    partUniforms.uCaliperColor.value.set(livery.caliperColor);
    const transmission = windowTransmission(livery.windowTint);
    glassBlendColor.setRGB(transmission, transmission, transmission, THREE.NoColorSpace);
  }

  function applyDamage() {
    paintUniforms.uDamage.value.set(damage.front, damage.rear, damage.left, damage.right);
    // A lamp survives a moderate knock; a heavy one breaks it.
    const lampHealth = (level) => 1 - THREE.MathUtils.smoothstep(level, 0.55, 0.85);
    partUniforms.uLampHealth.value.set(lampHealth(damage.front), lampHealth(damage.rear));
    // Bent corners splay their wheel out at the bottom. A +z rotation tips a wheel's top toward
    // -x, which is inward for a left (+x) wheel, so the sign flips between sides.
    const levels = [damage.fl, damage.fr, damage.rl, damage.rr];
    wheels.forEach((wheel, i) => {
      const side = wheel.isLeft ? 1 : -1;
      wheelCamber[i] = side * MAX_DAMAGE_CAMBER * THREE.MathUtils.smoothstep(levels[i], 0.3, 1);
    });
    applyWheels();
  }

  let setModel = () => {};
  function build(scene) {
    scene.updateMatrixWorld(true);
    const sourceMeshes = [];
    scene.traverse((object) => object.isMesh && sourceMeshes.push(object));

    // Wheel centres and size come from the tyres: the car stands on them, centred between the axles.
    const tyres = sourceMeshes.filter((mesh) => matchRule(WHEEL_RULES, keyOf(mesh))?.[1] === PART.TYRE);
    if (tyres.length !== 4) throw new Error(`Expected 4 tyres in the car model, found ${tyres.length}`);
    const tyreBoxes = tyres.map((mesh) => new THREE.Box3().setFromObject(mesh));
    const centres = tyreBoxes.map((box) => box.getCenter(new THREE.Vector3()));
    const groundY = Math.min(...tyreBoxes.map((box) => box.min.y));
    wheelRadius = Math.max(...tyreBoxes.map((box) => box.max.y - box.min.y)) / 2;
    const frontZ = Math.max(...centres.map((c) => c.z));
    const rearZ = Math.min(...centres.map((c) => c.z));
    const centreX = centres.reduce((sum, c) => sum + c.x, 0) / centres.length;
    const toCarSpace = new THREE.Matrix4().makeTranslation(-centreX, -groundY, -(frontZ + rearZ) / 2);

    const bodyParts = new Map();
    const wheelParts = new Map(centres.map((centre) => [wheelName(centre), { centre, geometries: [] }]));
    const nearestWheel = (point) =>
      [...wheelParts.values()].reduce((best, wheel) =>
        wheel.centre.distanceToSquared(point) < best.centre.distanceToSquared(point) ? wheel : best,
      );

    for (const mesh of sourceMeshes) {
      const key = keyOf(mesh);
      // The third brake light's clear cover read as a red blob on the engine lid; the light
      // under it is shaded as black glass with LED bars instead.
      if (/tailgate_\d+\/glass002/.test(key)) continue;
      const wheelRule = matchRule(WHEEL_RULES, key);
      if (wheelRule) {
        const wheel = nearestWheel(new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3()));
        const toWheelSpace = new THREE.Matrix4().makeTranslation(-wheel.centre.x, -wheel.centre.y, -wheel.centre.z);
        const baked = bakeGeometry(mesh, toWheelSpace.multiply(mesh.matrixWorld), wheelRule[1]);
        wheel.geometries.push(wheelRule[1] === PART.TYRE ? latheTyre(baked) : baked);
        continue;
      }
      const rule = matchRule(BODY_RULES, key);
      if (!rule?.[1]) continue;
      const [, look, part = 0] = rule;
      // Textured looks need one mesh per texture.
      const map = look === 'carbon' || look === 'crest' || look === 'grille' ? mesh.material.map : null;
      const id = map ? `${look}:${map.uuid}` : look;
      if (!bodyParts.has(id)) bodyParts.set(id, { look, map, geometries: [] });
      const baked = bakeGeometry(mesh, toCarSpace.clone().multiply(mesh.matrixWorld), part);
      // Shorter wing supports and narrower blade for the touring configuration.
      if (/carbon_Wing|left_leg|right_leg/.test(key)) {
        baked.translate(0, -0.89, 0).scale(.84, .48, 1).translate(0, .89, 0);
      }
      bodyParts.get(id).geometries.push(baked);
    }
    bodyParts.get('trim').geometries.push(rollCageGeometry(), thirdBrakeLightGeometry(),
      asCarGeometry(new THREE.BoxGeometry(.51,.116,.038).translate(0,.552,-2.266), PART.PLATE));

    const paintMaterial = makeMaterial('carPaint', PAINT_FRAGMENT_SHADER, { uniforms: paintUniforms });
    const trimMaterial = makeMaterial('carTrim', PART_FRAGMENT_SHADER, { uniforms: partUniforms });
    const glassMaterial = makeMaterial('carGlass', GLASS_FRAGMENT_SHADER, GLASS_BLENDING);
    // The material keeps the Color instance, so setLivery only has to update it.
    glassMaterial.blendColor = glassBlendColor;
    const lensMaterial = makeMaterial('carLens', LENS_FRAGMENT_SHADER, LENS_BLENDING);
    const materialFor = ({ look, map }) => {
      if (look === 'paint') return paintMaterial;
      if (look === 'trim') return trimMaterial;
      if (look === 'glass') return glassMaterial;
      if (look === 'lens') return lensMaterial;
      if (!map) throw new Error(`The car model has no texture for its ${look} parts`);
      if (look === 'grille') return makeMaterial('carGrille', GRILLE_FRAGMENT_SHADER, { uniforms: { uMap: { value: rawTexture(map) } } });
      // Carbon weave is satin under its coat; the enamel crest is glossy.
      const roughness = look === 'carbon' ? 0.4 : 0.2;
      return makeMaterial(look === 'carbon' ? 'carCarbon' : 'carCrest', TEXTURED_FRAGMENT_SHADER, {
        uniforms: { uMap: { value: rawTexture(map) }, uRoughness: { value: roughness } },
      });
    };
    for (const [id, entry] of bodyParts) {
      const mesh = new THREE.Mesh(mergeOrThrow(entry.geometries, id), materialFor(entry));
      mesh.name = `car_${entry.look}`;
      body.add(mesh);
    }

    const stock = [...body.children];
    const variants = new Map();
    const loading = new Map();
    let selectedModel;
    const stockWheels = [];
    const externalWheels = new Map();
    const imported = {
      m4: {
        file: 'bmw_m4.glb', wheelSpan: [.77,.366,1.295,-1.348],
        scale: [.228,.238,.231], shift: [.673,0,-.08],
        wheel: /rim|caliper/,
        roles: name => (/body15|zx1|livery/.test(name)) ? 'paint'
          : name.includes('windows') ? 'glass'
          : name.includes('redlight') ? PART.TAIL_LIGHT
          : name.includes('led') ? PART.DRL
          : name.includes('headlight') ? 'lens'
          : name.includes('logo') ? PART.BADGE
          : name.includes('chrome') ? PART.DARK_CHROME : PART.SATIN_BLACK,
      },
      svj: {
        file: 'aventador-svj.glb', wheelSpan: [.89,.345,1.25,-1.25],
        scale: [1,1,.934], shift: [0,-.006,.1215],
        wheel: /tires|hubcap|wheel_screw|brake_/,
        roles: name => name === 'body' ? 'paint'
          : name === 'window_glass' ? 'glass'
          : name === 'red_lights' ? PART.TAIL_LIGHT
          : name === 'front_light' ? PART.DRL
          : name === 'gold' || name === 'aluminum' ? PART.DARK_CHROME
          : name === 'emblem' ? PART.BADGE
          : name === 'exhaust' ? PART.EXHAUST
          : name.includes('glass') || name.includes('lens') ? 'lens'
          : name.includes('carbon') ? PART.GLOSS_BLACK : PART.SATIN_BLACK,
        skip: /^(mirror|undercarriage)$/,
      },
      '720s': {
        file: 'road-720s.glb', scale: [1,1,1], shift:[0,0,0],
        // The model has no cabin, so clear glass shows an empty shell: its canopy is dark tinted
        // glass instead, as on the real car, and the roof panel under it is left out.
        roles: name => name === 'paint' ? name
          : ({glass: PART.GLOSS_BLACK, tail: PART.TAIL_LIGHT, drl: PART.DRL, alloy: PART.DARK_CHROME, exhaust: PART.EXHAUST})[name] ?? PART.SATIN_BLACK,
        skip: /^accent$/,
      },
    };
    async function loadImported(name) {
      const entry = imported[name];
      const url = new URL('../../assets/car/' + entry.file, import.meta.url).href;
      const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
      scene.updateMatrixWorld(true);
      const shell = new THREE.Group();
      const toCar = new THREE.Matrix4().makeScale(...entry.scale)
        .multiply(new THREE.Matrix4().makeTranslation(...entry.shift));
      const paintParts = [], windowParts = [], lensParts = [];
      const trim = [];
      const parts = new Map(WHEEL_NAMES.map(name => [name, []]));
      scene.traverse(object => {
        if (!object.isMesh) return;
        const material = object.material.name.toLowerCase();
        if (entry.skip?.test(material)) return;
        const transform = toCar.clone().multiply(object.matrixWorld);
        const wheelGroup = name==='svj' && /Wheels_|Brake_|Tires_/.test(object.parent.name);
        if (entry.wheel?.test(material) || wheelGroup) {
          const part = /caliper|brake_2|brake_wire/.test(material) ? PART.CALIPER
            : /rim001|tires/.test(material) ? PART.TYRE : material.includes('disk') ? PART.DISC : PART.RIM;
          const geometry = bakeGeometry(object, transform, part);
          const vertices = geometry.attributes.position;
          const indices = new Map(WHEEL_NAMES.map(name => [name, []]));
          const array = geometry.index.array;
          const centre = new THREE.Vector3();
          for (let i = 0; i < array.length; i += 3) {
            centre.set(vertices.getX(array[i]), 0, vertices.getZ(array[i]));
            indices.get(wheelName(centre)).push(array[i], array[i + 1], array[i + 2]);
          }
          for (const [name, index] of indices) {
            if (!index.length) continue;
            const piece = geometry.clone();
            piece.setIndex(index);
            parts.get(name).push(piece);
          }
          return;
        }
        const role = entry.roles(material);
        const geometry = bakeGeometry(object, transform, typeof role === 'number' ? role : Number(role==='accent'));
        if (role === 'paint' || role === 'accent') paintParts.push(geometry);
        else if (role === 'glass') windowParts.push(geometry);
        else if (role === 'lens') lensParts.push(geometry);
        else trim.push(geometry);
      });
      for (const [list, material, label] of [
        [paintParts, paintMaterial, 'Body panels'], [windowParts, glassMaterial, 'Cabin glazing'],
        [trim, trimMaterial, 'Trim and lights'], [lensParts, lensMaterial, 'Lamp lenses'],
      ]) if (list.length) shell.add(new THREE.Mesh(mergeOrThrow(list,label),material));
      const customWheels = [];
      if (entry.wheelSpan && [...parts.values()].every(pieces => pieces.length)) {
        const [halfWidth,restY,front,rear] = entry.wheelSpan;
        for (const wheelId of WHEEL_NAMES) {
          const isFront = wheelId.includes('Front');
          const isLeft = wheelId.includes('Left');
          const centre = new THREE.Vector3(isLeft ? halfWidth : -halfWidth, restY, isFront ? front : rear);
          const pivot = new THREE.Group();
          pivot.position.copy(centre);
          const spin = new THREE.Group();
          for (const geometry of parts.get(wheelId)) geometry.translate(-centre.x, -centre.y, -centre.z);
          spin.add(new THREE.Mesh(mergeOrThrow(parts.get(wheelId), wheelId), wheelMaterial));
          pivot.add(spin);
          pivot.visible = false;
          pivot.traverse(object => object.layers.enable(LAYER.MIRROR));
          group.add(pivot);
          customWheels.push({ pivot, spin, isFront, isLeft, restY });
        }
        externalWheels.set(name,customWheels);
      }
      shell.traverse(object => object.layers.enable(LAYER.MIRROR));
      shell.visible = false;
      variants.set(name, shell);
      body.add(shell);
    }
    setModel = async (name) => {
      selectedModel = name;
      if (Object.hasOwn(imported,name) && !variants.has(name)) {
        if (!loading.has(name)) loading.set(name,loadImported(name).finally(()=>loading.delete(name)));
        await loading.get(name);
        if (selectedModel !== name) return;
      }
      if (['sera','corsa'].includes(name) && !variants.has(name)) {
        const shell = berlinetta(PART, asCarGeometry, mergeOrThrow, paintMaterial, trimMaterial, name === 'corsa');
        shell.traverse(object => object.layers.enable(LAYER.MIRROR));
        variants.set(name, shell);
        body.add(shell);
      }
      for (const mesh of stock) mesh.visible = !variants.has(name);
      for (const [key, shell] of variants) shell.visible = key === name;
      const custom = externalWheels.get(name);
      for (const wheel of stockWheels) {
        wheel.pivot.visible = !custom;
        wheel.pivot.position.x = wheel.restX + (name === '720s' ? (wheel.isLeft ? .091 : -.091) : 0);
      }
      for (const [key, set] of externalWheels) for (const wheel of set) wheel.pivot.visible = name === key;
      wheels.splice(0, wheels.length, ...(custom || stockWheels));
      applyDamage();
    };

    // Wheels. pivot (steers, at the hub) -> spin (rolls) -> one merged mesh in hub space.
    const wheelMaterial = makeMaterial('carWheel', PART_FRAGMENT_SHADER, {
      uniforms: { ...partUniforms, uRoll: rollUniform },
      defines: { WHEEL: 1 },
    });
    for (const name of WHEEL_NAMES) {
      const { centre, geometries } = wheelParts.get(name);
      const pivot = new THREE.Group();
      pivot.name = name;
      pivot.position.copy(centre).applyMatrix4(toCarSpace);
      const spin = new THREE.Group();
      spin.name = `${name}Spin`;
      const mesh = new THREE.Mesh(mergeOrThrow(geometries, name), wheelMaterial);
      mesh.name = `${name}Mesh`;
      spin.add(mesh);
      pivot.add(spin);
      group.add(pivot);
      const wheel = { pivot, spin, isFront: centre.z > 0, isLeft: centre.x > 0, restY: pivot.position.y, restX: pivot.position.x };
      wheels.push(wheel);
      stockWheels.push(wheel);
    }

    group.traverse((object) => object.layers.enable(LAYER.MIRROR));
    applyDamage();
  }

  applyLivery();
  const ready = Promise.resolve(model).then(build);

  /**
   * steerAngle: radians, positive turns right (vehicle.js convention). rollDistance: metres the
   * car has rolled (signed); the wheels turn by rollDistance / radius.
   */
  function setWheels(steer, distance) {
    steerAngle = steer;
    rollDistance = distance;
    applyWheels();
  }

  /**
   * Suspension travel per wheel (FL, FR, RL, RR), metres, + pushes the wheel up into its arch.
   * For a body pose that does not match the ground under each wheel.
   */
  function setWheelCompression(travel) {
    for (let i = 0; i < 4; i++) wheelCompression[i] = clamp(finiteOr(travel?.[i], 0), -MAX_WHEEL_TRAVEL, MAX_WHEEL_TRAVEL);
    applyWheels();
  }

  /**
   * Body attitude on its springs, relative to the chassis frame main.js places on the road:
   * pitch radians (+ nose up), roll radians (+ right side down), heave metres (+ up).
   */
  function setBodyPose({ pitch = 0, roll = 0, heave = 0 } = {}) {
    // A positive x rotation tips +z (the nose) down; a positive z rotation lifts +x (the left).
    bodyPivot.rotation.x = -clamp(finiteOr(pitch, 0), -MAX_BODY_ANGLE, MAX_BODY_ANGLE);
    bodyPivot.rotation.z = clamp(finiteOr(roll, 0), -MAX_BODY_ANGLE, MAX_BODY_ANGLE);
    bodyPivot.position.y = BODY_PIVOT_HEIGHT + clamp(finiteOr(heave, 0), -MAX_HEAVE, MAX_HEAVE);
  }

  /** Lamp levels 0..1: brake lights (incl. the third one), reversing lights, headlights. */
  function setLights({ brake = 0, reverse = 0, headlights = 0 } = {}) {
    partUniforms.uLights.value.set(unit(brake), unit(reverse), unit(headlights));
  }

  /** Applies a livery (any shape; it is sanitized). Returns the livery actually applied. */
  function setLivery(next) {
    livery = sanitizeLivery(next);
    applyLivery();
    return { ...livery };
  }

  /** Visible damage from damage.js's report() or a { front, rear, left, right, fl, fr, rl, rr } object. */
  function setDamage(report) {
    damage = damageLevels(report);
    applyDamage();
  }

  /**
   * cubeTexture: prefiltered linear radiance (probe.js), level = roughness * maxLod. center: a
   * Vector3 the probe keeps at its capture point; it is shared by reference, so it stays current.
   */
  function setEnvMap(cubeTexture, { maxLod = 5, center = null } = {}) {
    envUniforms.uEnvMap.value = cubeTexture || null;
    envUniforms.uEnvEnabled.value = cubeTexture ? 1 : 0;
    envUniforms.uEnvMaxLod.value = maxLod;
    if (center) envUniforms.uEnvCenter.value = center;
  }

  return {
    group,
    ready,
    setWheels,
    setWheelCompression,
    setBodyPose,
    setLights,
    setLivery,
    setModel: name => setModel(name),
    getLivery: () => ({ ...livery }),
    setDamage,
    setEnvMap,
  };
}

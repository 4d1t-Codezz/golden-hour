import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { VEHICLE_GLSL, createEnvironmentUniforms, setEnvironment } from '../render/vehicleGlsl.js';
import { DEFAULT_LIVERY, crystalTint, finishParams, letteringColor, roundelColor, sanitizeLivery, wingNameColor } from '../game/livery.js';
import { CAR_MODELS, carModelOrDefault } from './carModels.js';
import { aheadOfCabin } from './cockpitFits.js';
import { BLOSSOM_GLSL, createBlossom } from './carBlossom.js';
import { createLettering, maskSize } from './carLettering.js';
import { createDoorMirrors } from './doorMirrors.js';
import { COCKPITS } from './cockpits/index.js';
import { createVehicleLamps } from './vehicleLamps.js';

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
// How a fully broken corner stands: its wheel leans and points out (radians) and is pushed in (metres).
const MAX_DAMAGE_CAMBER = 0.16;
const MAX_DAMAGE_TOE = 0.12;
const MAX_WHEEL_SHOVE = 0.05;
// What is left of the rubber's height between rim and road on a burst tyre.
const FLAT_TYRE = 0.4;

/** Wheel order used by setWheelCompression and the damage report: FL, FR, RL, RR. */
export const WHEEL_NAMES = Object.freeze(['wheelFrontLeft', 'wheelFrontRight', 'wheelRearLeft', 'wheelRearRight']);

// Looks chosen per vertex in the trim and wheel shaders. The parts from CALIPER on stay still
// while the wheel around them spins; the interior parts only ever appear in the trim mesh.
export const PART = {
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
  // Bare carbon fibre under a clear coat, and a honeycomb grille over a dark opening.
  CARBON: 23,
  MESH: 24,
  // A round lamp that is tail light and brake light in one, and the amber lenses of older cars.
  TAIL_BRAKE_LIGHT: 25,
  REFLECTOR_AMBER: 26,
};

// In the paint mesh aPart separates the body from the parts painted in the accent colour.
const PAINT_PART = { BODY: 0, ACCENT: 1 };

/**
 * How each part of the model is drawn, matched against "<part group>/<material>". The model's
 * glTF material names are shuffled, so the material is read from the node names, which keep the
 * original one. The first matching rule wins; anything unmatched (the cabin's small detail) is left
 * out: behind tinted glass only its big shapes read. The mechanicals ('works') show in a crystal body only.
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
  [/(carbon_Wing|mirror_[LR])_\d+\/carPaint003/, 'accent', PAINT_PART.ACCENT],
  [/\/carPaint003/, 'paint', PAINT_PART.BODY],
  [/\/carbon_roof/, 'carbon', PAINT_PART.BODY],
  [/\/carPaint_secondary/, 'crest'],
  [/\/metal_radiator/, 'grille'],
  [/(windshield|backlight|doorglass|quarterglass)[^/]*\/glass004/, 'glass'],
  // Clear covers over the lamps: headlights, the rear light bar and the small marker lights.
  [/\/glass00[24]/, 'lens'],
  [/\/(plastic_mgl|rubbertrim00[46]|plastic_smooth|int_chrome004)|underbody_gt3rs/, 'trim', PART.SATIN_BLACK],
  [/\/(blackGlass|carPaint008)/, 'trim', PART.GLOSS_BLACK],
  [/\/(chrome003|antichrome00)/, 'trim', PART.DARK_CHROME],
  [/\/exhausttip_antich/, 'trim', PART.EXHAUST],
  // The plate in the middle of the wing gives way to the name across it (wingLettering).
  [/carbon_Wing_\d+\/CSR2_Badge/, null],
  [/\/CSR2_Badge/, 'trim', PART.BADGE],
  [/\/mirror002/, 'trim', PART.MIRROR_GLASS],
  [/\/(headlight_high|headlight_1001)/, 'trim', PART.DRL],
  [/\/led_lights/, 'trim', PART.HEADLIGHT_HOUSING],
  [/\/taillight_running/, 'trim', PART.TAIL_LIGHT],
  [/\/brakelight_100[12]/, 'trim', PART.BRAKE_LIGHT],
  [/\/red001/, 'trim', PART.REFLECTOR_RED],
  [/\/(signal_L_bumper|headlight001)/, 'trim', PART.LAMP],
  [/_992_(engine|exhaust|muffler|heatshield)_\d+\//, 'works', PART.EXHAUST],
  [/_992_(coolantlines|hub_[FR]|(lower|upper|trailing)arm_[FR]|subframe_[FR]|transaxle|radiator|radiators_small)_\d+\//, 'works', PART.DARK_CHROME],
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

const IN_PLACE = new THREE.Matrix4();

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

/**
 * Where the lamps of a car's trim shine from, on its left: { front, rear }, each [x, y, z] or missing
 * if the model has none. Lamps are wide, and brightest toward the car's corners.
 */
export function lampPlaces(geometries) {
  const boxes = { front: new THREE.Box3(), rear: new THREE.Box3() };
  const point = new THREE.Vector3();
  for (const { attributes } of geometries) {
    for (let i = 0; i < attributes.position.count; i++) {
      const part = attributes.aPart.getX(i);
      point.fromBufferAttribute(attributes.position, i);
      if (point.x <= 0) continue;
      if (part === PART.DRL && point.z > 0) boxes.front.expandByPoint(point);
      if ((part === PART.TAIL_LIGHT || part === PART.BRAKE_LIGHT || part === PART.TAIL_BRAKE_LIGHT) && point.z < 0) boxes.rear.expandByPoint(point);
    }
  }
  const places = {};
  for (const [end, { min, max }] of Object.entries(boxes)) {
    if (min.x < max.x) places[end] = [THREE.MathUtils.lerp(min.x, max.x, 0.75), (min.y + max.y) / 2, end === 'front' ? max.z : min.z];
  }
  return places;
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
// Number plates

// Both designs share one canvas: the American plate at the top, the long European one at the bottom
// and black between them. Heights are shares of the canvas, measured up from its lower edge.
const PLATE_CANVAS = { width: 512, height: 384 };
const US_PLATE_BOTTOM = 128 / PLATE_CANVAS.height;
const LONG_PLATE_TOP = 116 / PLATE_CANVAS.height;
const PLATE_BLACK = (US_PLATE_BOTTOM + LONG_PLATE_TOP) / 2;
const PLATE_ASPECT = PLATE_CANVAS.height / PLATE_CANVAS.width;

function registration() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, PLATE_CANVAS);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#121318';
  ctx.fillRect(0, 0, 512, 384);
  ctx.textAlign = 'center';

  ctx.fillStyle = '#e6e2d7';
  ctx.fillRect(6, 6, 500, 244);
  ctx.fillStyle = '#162f65';
  ctx.fillRect(20, 20, 472, 5);
  ctx.fillRect(20, 231, 472, 5);
  ctx.fillStyle = '#15191e';
  ctx.font = 'bold 168px Arial';
  ctx.fillText('GH 047', 256, 188, 452);

  ctx.translate(0, 268);
  ctx.fillStyle = '#162f65';
  ctx.fillRect(8, 8, 496, 100);
  ctx.fillStyle = '#e6e2d7';
  ctx.fillRect(44, 8, 424, 100);
  ctx.fillStyle = '#15191e';
  ctx.font = 'bold 87px Arial';
  ctx.fillText('GH  047  GT', 256, 89, 395);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  return texture;
}

/**
 * A car's rear number plate (see carModels.js) on its mount. Only the face that looks back carries
 * the number, the other sides are black.
 */
function plateGeometry({ size: [width, height], at: [y, z], lean = 0, depth = 0.012 }) {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  const { normal, uv } = geometry.attributes;
  const [bottom, top] = width > 3 * height ? [0, LONG_PLATE_TOP] : [US_PLATE_BOTTOM, 1];
  for (let i = 0; i < uv.count; i++) {
    if (normal.getZ(i) < -0.5) uv.setY(i, THREE.MathUtils.lerp(bottom, top, uv.getY(i)));
    else uv.setXY(i, 0.5, PLATE_BLACK);
  }
  return asCarGeometry(geometry.translate(0, 0, depth / 2).rotateX(lean).translate(0, y, z), PART.PLATE);
}

// ---------------------------------------------------------------------------------------------
// Race number decal

const DECAL_SIZE = 256;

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
attribute vec3 aWound;
varying float vPart;
varying vec3 vWound;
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
  vWound = aWound;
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
${VEHICLE_GLSL}

varying float vPart;
// Damage at this point, see bodyDamage.js: scraped, crushed, torn away. Zero all over a sound car.
varying vec3 vWound;
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;

// Metallic flakes per metre of paint (about 4 mm cells).
#define FLAKE_CELLS_PER_METRE 260.0

// The model's surfaces are double-sided sheets, so back faces shade with the flipped normal.
vec3 surfaceNormal() {
  vec3 n = safeNormalize(vWorldNormal);
  return gl_FrontFacing ? n : -n;
}

float sunShadowFor(vec3 n, vec3 worldPos) {
  return dot(n, uSunDir) > 0.0 ? sunShadow(worldPos) : 1.0;
}

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// All the light a surface of the car returns. shadeDiffuse() would also apply the car's own contact
// shadow, which darkens the car itself; the car only takes the sun shadow from the atlas (trees,
// bridges). lampAccess is the share of the street lamps that reaches it: less inside the cabin.
vec3 shadeVehicle(VehicleSurface s, vec3 n, vec3 v, float occlusion, float shadow, float lampAccess) {
  float height = (uCarMatrixInv * vec4(vWorldPos, 1.0)).y;
  vec3 color = environmentLight(s, n, v, occlusion, vWorldPos, height) + sunLight(s, n, v, shadow);
  if (uNight <= 0.0) return color;
  float weight = uNight * lampAccess * tunnelSkyVisibility(vWorldPos);
  for (int i = 0; i < uStreetLamps.length(); i++) {
    color += lampLight(s, n, v, uStreetLamps[i].at.xyz - vWorldPos, uStreetLamps[i].color, uStreetLamps[i].at.w * weight);
  }
  return color;
}

vec4 carOutput(vec3 color) {
#ifdef LOOSE
  // A piece lying on the road no longer moves with the car.
  return finalColor(applyFog(color, vWorldPos), TAG_WORLD);
#else
  return finalColor(applyFog(color, vWorldPos), TAG_CAR);
#endif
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

// How far a scrape has gone through here, 0..1: fine lines along the car's flanks and across its
// ends, which close up into a bare patch where the scrape is worst.
float scrapedThrough(vec3 p, vec3 localNormal, float scraped) {
  bool end = abs(localNormal.z) > abs(localNormal.x);
  vec3 lines = end ? vec3(p.x * 6.0, p.y * 130.0, 0.0) : vec3(0.0, p.y * 130.0, p.z * 6.0);
  float fine = 1.0 - smoothstep(0.4, 1.2, length(fwidth(p)) * 110.0);
  float grain = 0.6 * mix(0.5, valueNoise(lines), fine) + 0.4 * valueNoise(p * 9.0);
  return smoothstep(0.0, 0.16, scraped * 1.1 - 1.5 * grain + 0.25);
}

// Whether the panel is torn away here. A piece that came off is there where the car's panel is not.
bool tornAway(vec3 p) {
  if (vWound.z < 0.01) return false;
  float edge = 0.5 + 0.16 * (valueNoise(p * 26.0) - 0.5);
  if (vWound.z >= 1.5) {
    if (vWound.z - 2.0 < edge) discard;
    return false;
  }
  return vWound.z > edge;
}

// Whether we see the bare back of a piece that came off.
bool pieceFromBehind(vec3 v) {
  return vWound.z >= 1.5 && dot(vWorldNormal, v) < 0.0;
}

// The crash structure and the dirt behind a panel that is gone.
VehicleSurface structure(vec3 p, vec3 n) {
  float grime = valueNoise(p * 23.0);
  return plainSurface(mix(vec3(0.008), vec3(0.035), grime), 0.3, 0.55, n);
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
// The model name: middle and half size on the flanks (z, y), all 0 where there is none.
uniform sampler2D uLettering;
uniform vec4 uSideWord;
uniform vec3 uLetteringColor;
// The maker's name across the wing: middle of the blade (z), half its span and half its chord, all 0 where there is none.
uniform sampler2D uWingLettering;
uniform vec3 uWingWord;
uniform vec3 uWingNameColor;
// 1 for a body of clear resin, see CRYSTAL_BLENDING.
uniform float uCrystal;
${BLOSSOM_GLSL}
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
    return max(band(p.y, SIDE_STRIPE_LOW, SIDE_STRIPE_HIGH), band(p.y, SIDE_PIN_LOW, SIDE_PIN_HIGH)) * sideFacing(p, localNormal);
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

float modelName(vec3 p, vec3 localNormal) {
  if (uSideWord.w <= 0.0) return 0.0;
  float side = p.x > 0.0 ? 1.0 : -1.0;
  vec2 uv = vec2((uSideWord.x - p.z) * side, p.y - uSideWord.y) / (2.0 * uSideWord.zw) + 0.5;
  // It follows the shoulder further round than a stripe does.
  return texture2D(uLettering, uv).r * smoothstep(0.08, 0.2, localNormal.x * side) * step(0.6, abs(p.x));
}

// It reads from behind the car on both faces of the blade: the upper one falls away from there, the lower one rises.
float wingName(vec3 p, vec3 localNormal) {
  if (uWingWord.y <= 0.0) return 0.0;
  float up = localNormal.y > 0.0 ? 1.0 : -1.0;
  vec2 uv = vec2(-p.x, (p.z - uWingWord.x) * up) / (2.0 * uWingWord.yz) + 0.5;
  return texture2D(uWingLettering, uv).r * step(0.5, abs(localNormal.y)) * step(abs(p.z - uWingWord.x), uWingWord.z);
}
`;

/**
 * Car paint, layered like the real thing:
 *  - Pigment, aluminium flakes and clear coat: paintSurface() in vehicleGlsl.js, lit by the sun, the
 *    street lamps and the environment probe. The coat has its own sharp highlight and reflection;
 *    satin and matte coats blur them into a soft sheen.
 *  - Individual ~4 mm flakes (metallic finishes) that catch the sun as sparkle. Flakes are hashed in
 *    car space, so TAA (which reprojects car pixels with the car) sees them hold still; once a flake
 *    is smaller than a pixel the sparkle fades to its average instead of shimmering.
 *  - Pearl mica shifts the hue toward grazing angles.
 * Stripes and the number roundel are solid colours under the same coat; damage dirties the
 * pigment and scrapes through the coat to the metal.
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
  bool accent = vPart > 0.5;

  vec3 color = accent ? uAccentColor : uPaintColor;
  float stripe = accent ? 0.0 : stripeMask(p, vLocalNormal);
  color = mix(color, uStripeColor, stripe);
  vec4 bloom = accent ? vec4(0.0) : blossom(p, vLocalNormal);
  color = mix(color, bloom.rgb, bloom.a);
  float ink = accent ? 0.0 : modelName(p, vLocalNormal);
  color = mix(color, uLetteringColor, ink);
  float name = accent ? wingName(p, vLocalNormal) : 0.0;
  color = mix(color, uWingNameColor, name);
  ink = max(ink, name);
  vec4 decal = accent ? vec4(0.0) : numberDecal(p, vLocalNormal);
  color = mix(color, decal.rgb, decal.a);
  float solid = max(max(stripe, ink), max(decal.a, bloom.a));

  float coat = uFinish.x;
  float coatRoughness = uFinish.y;
  float flake = uFinish.z * (1.0 - solid);
  float pearl = uFinish.w * (1.0 - solid);

  float bare = 0.0;
  if (vWound.x + vWound.y > 0.003) {
    // Folds hold dirt and dull the coat.
    float grime = valueNoise(p * 7.0) * 0.6 + valueNoise(p * 31.0 + 7.7) * 0.4;
    float dirt = vWound.y * smoothstep(0.25, 0.75, grime);
    color *= 1.0 - 0.45 * dirt;
    coatRoughness = mix(coatRoughness, 0.45, 0.8 * dirt);
    coat *= 1.0 - 0.5 * dirt;
    bare = scrapedThrough(p, vLocalNormal, vWound.x);
    // Grey primer shows around the bare metal.
    float primer = smoothstep(0.0, 0.35, bare);
    color = mix(color, vec3(0.2, 0.2, 0.21), primer);
    coat *= 1.0 - primer;
    flake *= 1.0 - max(primer, dirt);
  }

  if (pearl > 0.0) {
    float grazing = pow(1.0 - max(dot(n, v), 0.0), 2.0) * pearl;
    color = mix(color, color.gbr * 0.35 + color * 0.75 + 0.01, grazing * 0.7);
  }

#ifndef LOOSE
  // Resin scatters little of its colour back where we look straight through it, more along its edges.
  if (uCrystal > 0.5) color *= mix(mix(0.03, 0.22, pow(1.0 - abs(dot(n, v)), 2.5)), 1.0, max(solid, bare));
#endif
  VehicleSurface surface = paintSurface(color, flake, coat, coatRoughness, n);
  if (bare > 0.6) surface = plainSurface(vec3(0.33, 0.33, 0.34), 0.6, 0.45, n);
  if (tornAway(p) || pieceFromBehind(v)) {
    surface = structure(p, n);
    flake = 0.0;
  }

  // Individual flakes: about a sixth face the right way to glint at any moment. Tinted by the
  // paint and kept faint: brighter, near-white glints read as dust or grain on the body panels
  // rather than as metallic depth.
  vec3 flakeCell = floor(p * FLAKE_CELLS_PER_METRE);
  vec3 flakeRandom = hash33(flakeCell);
  float flakeFootprint = length(fwidth(p)) * FLAKE_CELLS_PER_METRE;
  float flakeDetail = 1.0 - smoothstep(0.5, 1.5, flakeFootprint);
  vec3 flakeNormal = normalize(n + (flakeRandom - 0.5) * 0.55);
  float glinting = step(0.83, hash33(flakeCell + 17.0).x) * flakeDetail * flake * shadow;
  vec3 sparkle = specularLobe(flakeNormal, v, uSunDir, 0.09, mix(surface.f0, vec3(1.0), 0.15)) * uSunColor * glinting * 0.1;

  // The letters are cut from reflective film, which hands the headlamps behind back to whoever looks.
  const float FILM_RETURN = 0.09;
  vec3 film = FILM_RETURN * uNight * ink * (1.0 - bare) * color;

  vec3 seen = shadeVehicle(surface, n, v, occlusion, shadow, 1.0) + sparkle + film;
#ifndef LOOSE
  if (uCrystal > 0.5) {
    const float WORKS_BRIGHTNESS = 0.05;
    gl_FragColor = vec4(overlay(seen, WORKS_BRIGHTNESS * uSkyAmbient.g), TAG_CAR);
    return;
  }
#endif
  gl_FragColor = carOutput(seen);
}
`;

// Panels with a picture: the carbon-fibre weave and the bonnet crest, and a racing car's printed livery,
// whose decals are cut out by the picture's alpha.
const TEXTURED_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}
uniform sampler2D uMap;
uniform float uRoughness;
uniform float uCoat;

void main() {
  ${shadowPassEarlyOut}
  vec4 print = texture2D(uMap, vUv);
  if (print.a < 0.5) discard;
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  float shadow = sunShadowFor(n, vWorldPos);
  float occlusion = groundOcclusion(vLocalPos.y);
  VehicleSurface surface = plainSurface(srgbToLinear(print.rgb), 0.0, uRoughness, n);
  surface.coat = uCoat;
  surface.coatRoughness = 0.04;
  surface.coatAlpha = specularAlpha(n, 0.04);
  if (tornAway(vLocalPos)) surface = structure(vLocalPos, n);
  gl_FragColor = carOutput(shadeVehicle(surface, n, v, occlusion, shadow, 1.0));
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
  // A torn grille leaves its hole open.
  if (tornAway(vLocalPos)) discard;
  gl_FragColor = carOutput(shadeVehicle(plainSurface(vec3(0.03), 0.5, 0.5, n), n, v, 0.6, shadow, 1.0));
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
// Radiance of the cabin seen through a window, as a share of the skylight.
const float CABIN_BRIGHTNESS = 0.03;

// Several models build a window from an outer and an inner skin. One skin already stands for the
// whole pane: a second one tints twice, and the far window's inner skin was drawn over a street
// lamp's reflection in the near window except where the steering wheel hid it, so the wheel glowed.
bool isInnerSkin() {
  // Windscreen and rear window slope, so the distance along the car counts less.
  vec3 fromCabin = (vLocalPos - vec3(0.0, 0.6, 0.0)) * vec3(1.0, 1.0, 0.3);
  return dot(vLocalNormal, fromCabin) < 0.0;
}

// Distance to the nearest line of a net of cracks with cells of about 1.
float crackNet(vec2 at) {
  vec2 cell = floor(at);
  float nearest = 8.0;
  float second = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 there = cell + vec2(x, y);
      float away = length(there + 0.9 * hash33(vec3(there, 4.7)).xy - at);
      if (away < nearest) { second = nearest; nearest = away; }
      else second = min(second, away);
    }
  }
  return second - nearest;
}

// Cracked safety glass: long splits that branch into an ever finer net toward the blow, where the
// pane turns white. level is 0 (whole) to 1.
float crackedGlass(vec3 p, vec3 localNormal, float level) {
  vec2 at = abs(localNormal.x) > 0.6 ? p.zy : vec2(p.x, p.y - p.z);
  float pixel = length(fwidth(at));
  float wide = 0.0014 + 0.6 * pixel;
  float splits = smoothstep(wide, 0.0, crackNet(at * 5.0) / 5.0) * smoothstep(0.02, 0.2, level);
  float net = smoothstep(wide, 0.0, crackNet(at * 21.0) / 21.0) * smoothstep(0.35, 0.8, level);
  // From farther away than a crack is wide only its share of the light is left.
  float seen = min(1.0, 0.003 / wide);
  return clamp(max(splits, 0.8 * net) * seen + 0.35 * smoothstep(0.75, 1.0, level), 0.0, 1.0);
}

void main() {
  ${shadowPassEarlyOut}
  if (isInnerSkin()) discard;
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  VehicleSurface pane = plainSurface(vec3(0.0), 0.0, 0.0, n);
  pane.f0 = TINTED_GLASS_F0;
  if (vWound.y > 0.0) {
    // Broken out, with a ragged edge of splinters left in the frame.
    if (vWound.z > 0.35 + 0.5 * valueNoise(vLocalPos * 34.0)) discard;
    float cracks = crackedGlass(vLocalPos, vLocalNormal, vWound.y);
    pane.diffuse = vec3(0.55, 0.6, 0.58) * cracks;
    pane.f0 *= 1.0 - 0.8 * cracks;
  }
  vec3 reflection = shadeVehicle(pane, n, v, 1.0, sunShadowFor(n, vWorldPos), 1.0);
  gl_FragColor = vec4(overlay(reflection, CABIN_BRIGHTNESS * uSkyAmbient.g), TAG_CAR);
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

// A crystal body is drawn like a window tinted in its own colour; every other finish covers what is behind.
const CRYSTAL_BLENDING = GLASS_BLENDING;
const PAINT_BLENDING = { transparent: false, depthWrite: true, blending: THREE.NormalBlending };

/**
 * Share of light a window lets through for a tint 0..1, as the gamma-encoded factor the blend
 * applies to the gamma-encoded scene behind it (exact for a pure multiply).
 */
export function windowTransmission(tint) {
  const linear = 0.72 + (0.07 - 0.72) * unit(tint);
  return linear ** (1 / 2.2);
}

// Clear lamp covers: a reflection added over the lamps behind them. The material tag already in the
// target's alpha is kept.
const LENS_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}
const float LAMP_BRIGHTNESS = 0.05;

void main() {
  ${shadowPassEarlyOut}
  if (vWound.y > 0.3 + 0.3 * valueNoise(vLocalPos * 40.0)) discard;
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  VehicleSurface cover = plainSurface(vec3(0.0), 0.0, 0.0, n);
  vec3 reflection = shadeVehicle(cover, n, v, 1.0, sunShadowFor(n, vWorldPos), 1.0);
  gl_FragColor = vec4(overlay(reflection, LAMP_BRIGHTNESS), 0.0);
}
`;

const LENS_BLENDING = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
};

// Weaves drawn by place on the car, so the models need neither textures nor texture coordinates.
export const WEAVE_GLSL = /* glsl */ `
// Where a point lies on a cloth or a mesh, metres: it is laid on from the side the surface faces.
vec2 onCloth(vec3 p, vec3 normal) {
  vec3 facing = abs(normal);
  if (facing.y > max(facing.x, facing.z)) return p.xz;
  return facing.x > facing.z ? p.zy : p.xy;
}

// Carbon fibre in a 2/2 twill: each bundle of threads runs over two and under two of those across it,
// one further on in every row, which draws the slanted lines. Threads shine where the view crosses
// them. Returns the brightness of the weave around 1. From farther away the bundles blend into the
// lines, and then the lines into an even sheet.
float carbonWeave(vec2 at, vec2 view, float pixel) {
  const float BUNDLE = 0.005;
  vec2 cell = floor(at / BUNDLE);
  vec2 inside = at / BUNDLE - cell - 0.5;
  float alongX = step(mod(cell.x + cell.y, 4.0), 1.5);
  float across = mix(inside.x, inside.y, alongX);
  float bundles = 1.0 - smoothstep(0.2, 0.6, pixel / BUNDLE);
  float lineBlur = 0.35 * pixel / BUNDLE;
  float line = smoothstep(0.25 - lineBlur, 0.25 + lineBlur, abs(fract(0.25 * (at.x + at.y) / BUNDLE) - 0.5));
  float crossing = 0.5 + 0.5 * clamp(0.5 + 2.0 * (view.y * view.y - view.x * view.x), -1.0, 1.0);
  float shine = mix(1.0 - crossing, crossing, mix(line, alongX, bundles));
  float weave = mix(0.2, 1.8, shine) * (1.0 + bundles * (0.12 - 1.4 * across * across));
  return mix(weave, 1.0, smoothstep(0.2, 0.5, lineBlur));
}

// Distance from the wall between two honeycomb cells, which are 1 from wall to opposite wall in x.
float honeycombWall(vec2 p) {
  const vec2 ROW = vec2(1.0, 1.7320508);
  vec2 a = mod(p, ROW) - 0.5 * ROW;
  vec2 b = mod(p + 0.5 * ROW, ROW) - 0.5 * ROW;
  vec2 fromCentre = abs(dot(a, a) < dot(b, b) ? a : b);
  return 0.5 - max(fromCentre.x, dot(fromCentre, 0.5 * ROW));
}

// How much of a honeycomb grille's light comes back from a point: 1 on its front edges, less on the
// walls seen through the cells, 0 in the opening behind. slope: how far the view slides sideways for
// each metre it goes in.
float honeycomb(vec2 at, vec2 slope, float pixel) {
  // Lying cells, nearly twice as wide as high; metres from wall to wall.
  const vec2 CELL = vec2(0.031, 0.02);
  const float DEPTH = 0.012;
  const float WALL = 0.1;
  float blur = max(pixel / CELL.y, 0.02);
  float front = smoothstep(WALL + blur, WALL - blur, honeycombWall((at / CELL).yx));
  float back = smoothstep(WALL + blur, WALL - blur, honeycombWall(((at - slope * DEPTH) / CELL).yx));
  return mix(max(front, 0.3 * back), 0.35, smoothstep(0.35, 0.9, blur));
}
`;

// Trim, lamps, cabin and wheels: one shader, the look chosen per vertex by aPart.
const PART_FRAGMENT_SHADER = /* glsl */ `
${LIGHTING_GLSL}
${CAR_COMMON_GLSL}
${WEAVE_GLSL}
// x brake, y reverse, z headlights (each 0..1).
uniform vec3 uLights;
uniform sampler2D uPlate;
// Working share of the front and rear lamps; a hard hit breaks them.
uniform vec2 uLampHealth;
uniform vec3 uWheelColor;
uniform vec3 uCaliperColor;
uniform vec3 uTrimColor;
uniform vec3 uTyreColor;

void main() {
  ${shadowPassEarlyOut}
  vec3 n = surfaceNormal();
  vec3 v = normalize(cameraPosition - vWorldPos);
  float shadow = sunShadowFor(n, vWorldPos);
  int part = int(vPart + 0.5);

  // Satin black plastic (bumpers, splitter, skirts).
  // The window frames, the cabin above the belt line and the air intake's inside stay black.
  bool dyed = vLocalPos.y < 0.95 || vLocalPos.z < -1.6;
  if (abs(vLocalPos.x) < 0.47 && vLocalPos.y > 0.25 && vLocalPos.y < 0.43 && vLocalPos.z > 1.5 && vLocalPos.z < 2.13) dyed = false;
  vec3 albedo = dyed ? uTrimColor : TRIM_ALBEDO;
  float metallic = 0.0;
  float roughness = TRIM_ROUGHNESS;
  float occlusion = 1.0;
  float lampAccess = 1.0;
  vec3 emission = vec3(0.0);
  float brake = uLights.x;
  // A lamp goes out where the metal around it is crushed, so one of a pair may live on.
  float whole = 1.0 - smoothstep(0.25, 0.5, vWound.y);
  float frontLamps = uLampHealth.x * whole;
  float rearLamps = uLampHealth.y * whole;
#ifndef WHEEL
  occlusion = groundOcclusion(vLocalPos.y);
#endif
  // Metres of the car that a pixel covers.
  float pixel = length(fwidth(vLocalPos));
  float weave = 1.0;

  if (part == ${PART.PLATE}) {
    albedo = srgbToLinear(texture2D(uPlate, vUv).rgb);
    roughness = 0.38;
    // Two small lamps over its upper edge, on with the tail lamps. Metres from the middle of that edge.
    vec2 below = vUv.y > ${PLATE_BLACK.toFixed(4)}
      ? vec2(vUv.x - 0.5, (1.0 - vUv.y) * ${PLATE_ASPECT}) * 0.305
      : vec2(vUv.x - 0.5, (${LONG_PLATE_TOP.toFixed(4)} - vUv.y) * ${PLATE_ASPECT}) * 0.5;
    for (float side = -1.0; side < 2.0; side += 2.0) {
      vec3 toLamp = vec3(below.x - 0.08 * side, below.y + 0.02, 0.09) / 0.09;
      emission += albedo * vec3(0.55, 0.52, 0.46) * pow(dot(toLamp, toLamp), -1.5);
    }
    emission *= uLights.z * rearLamps;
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
  } else if (part == ${PART.REFLECTOR_AMBER}) {
    albedo = vec3(0.5, 0.13, 0.008);
    roughness = 0.2;
    emission = vec3(0.05, 0.014, 0.001);
  } else if (part == ${PART.TAIL_LIGHT} || part == ${PART.TAIL_BRAKE_LIGHT}) {
    albedo = vec3(0.3, 0.01, 0.01);
    roughness = 0.2;
    // Light guides are brightest looking straight into them. By day they glow at running-lamp level.
    float guide = mix(0.45, 1.1, abs(dot(n, v)));
    emission = TAIL_LAMP * guide * mix(0.4, 1.0, uLights.z) * mix(0.12, 1.0, rearLamps);
    if (part == ${PART.TAIL_BRAKE_LIGHT}) emission += BRAKE_LAMP * rearLamps * brake;
  } else if (part == ${PART.BRAKE_LIGHT}) {
    // Unlit: a smoked red lens. Lit: bright enough to bloom.
    albedo = vec3(0.06, 0.003, 0.003);
    roughness = 0.2;
    emission = mix(TAIL_LAMP * 0.04, BRAKE_LAMP * rearLamps, brake);
  } else if (part == ${PART.THIRD_BRAKE_LIGHT}) {
    // Black glass until the brakes go on, then a row of individual LEDs.
    albedo = vec3(0.006);
    roughness = 0.08;
    float bars = smoothstep(0.15, 0.35, abs(fract(vLocalPos.x * 70.0) - 0.5));
    emission = BRAKE_LAMP * brake * rearLamps * mix(0.35, 1.0, bars);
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
    // Only the wall and the tread are dyed, not what the spokes show of the inside.
    albedo = mix(vec3(0.034), uTyreColor, smoothstep(0.262, 0.268, length(vLocalPos.yz)));
    roughness = 0.8;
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
    lampAccess = 0.35;
    shadow *= 0.35;
  } else if (part >= ${PART.CARBON}) {
    vec2 at = onCloth(vLocalPos, vLocalNormal);
    vec3 view = mat3(uCarMatrixInv) * v;
    vec2 sideways = onCloth(view, vLocalNormal);
    if (part == ${PART.CARBON}) {
      weave = carbonWeave(at, sideways, pixel);
      albedo = vec3(0.012);
      // Round fibres spread the sun over a wide fan; only the coat above them mirrors it.
      roughness = 0.65;
    } else {
      float seen = honeycomb(at, sideways / max(abs(dot(view, vLocalNormal)), 0.4), pixel);
      albedo = vec3(0.03);
      roughness = 0.35;
      occlusion *= seen;
      lampAccess = seen;
      shadow *= seen;
    }
  }

  bool lamp = part >= ${PART.LAMP} && part <= ${PART.HEADLIGHT_HOUSING} || part == ${PART.THIRD_BRAKE_LIGHT} || part >= ${PART.TAIL_BRAKE_LIGHT};
  if (lamp) albedo *= mix(0.12, 1.0, whole);
#ifndef WHEEL
  // Scraped plastic turns grey.
  if (vWound.x > 0.003) {
    float scraped = scrapedThrough(vLocalPos, vLocalNormal, vWound.x);
    albedo = mix(albedo, vec3(0.1), scraped);
    metallic *= 1.0 - scraped;
    roughness = mix(roughness, 0.8, scraped);
  }
#endif
  VehicleSurface surface = plainSurface(albedo, metallic, roughness, n);
  if (part == ${PART.SATIN_BLACK}) surface.layer = TRIM_SHEEN;
  if (tornAway(vLocalPos)) surface = structure(vLocalPos, n);
  const float CARBON_COAT_ROUGHNESS = 0.05;
  float carbonCoatAlpha = specularAlpha(n, CARBON_COAT_ROUGHNESS);
  if (part == ${PART.CARBON} && !(vWound.z > 0.5 && vWound.z < 1.5)) {
    surface.f0 = vec3(0.02) * weave;
    surface.coat = 1.0;
    surface.coatRoughness = CARBON_COAT_ROUGHNESS;
    surface.coatAlpha = carbonCoatAlpha;
  }
  gl_FragColor = carOutput(shadeVehicle(surface, n, v, occlusion, shadow, lampAccess) + emission);
}
`;

// ---------------------------------------------------------------------------------------------

/** onProgress(fraction) follows the download when the server reports its size. */
export function loadCarModel(url, onProgress = null) {
  const progress = onProgress && ((event) => event.lengthComputable && onProgress(event.loaded / event.total));
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url, progress || undefined).then((gltf) => gltf.scene);
}

// How a printed part (see carModels.js) shines: racing cars wear matt film, not lacquer.
const PRINT_ROUGHNESS = { TYRE: 0.8, RIM: 0.4, suit: 0.85 };
const FILM = { roughness: 0.36, coat: 0.25 };
// Metres from between a driver's eyes down to the joint on which the head turns.
const NECK = 0.16;

// Roles (see carModels.js) that belong to the wheels rather than the body.
const WHEEL_ROLES = new Set(['TYRE', 'RIM', 'RIM_CENTRE', 'DISC', 'CALIPER', 'BRAKE_SHIELD']);

/** Splits geometry that holds all four wheels into one geometry per wheel, keyed by wheel name. */
function splitByWheel(geometry) {
  const { index, attributes } = geometry;
  const corner = new THREE.Vector3();
  const wheels = new Map();
  for (let i = 0; i < index.count; i += 3) {
    const name = wheelName(corner.fromBufferAttribute(attributes.position, index.getX(i)));
    if (!wheels.has(name)) wheels.set(name, { vertices: new Map(), index: [] });
    const wheel = wheels.get(name);
    for (let c = i; c < i + 3; c++) {
      const vertex = index.getX(c);
      // Only this wheel's vertices are copied; keeping the shared arrays would upload them 4 times.
      if (!wheel.vertices.has(vertex)) wheel.vertices.set(vertex, wheel.vertices.size);
      wheel.index.push(wheel.vertices.get(vertex));
    }
  }
  return new Map([...wheels].map(([name, wheel]) => {
    const piece = new THREE.BufferGeometry().setIndex(wheel.index);
    for (const [key, attribute] of Object.entries(attributes)) {
      const size = attribute.itemSize;
      const array = new Float32Array(wheel.vertices.size * size);
      for (const [from, to] of wheel.vertices) for (let c = 0; c < size; c++) array[to * size + c] = attribute.array[from * size + c];
      piece.setAttribute(key, new THREE.BufferAttribute(array, size));
    }
    piece.computeBoundingBox();
    return [name, piece];
  }));
}

const wheelName = (centre) => `wheel${centre.z > 0 ? 'Front' : 'Rear'}${centre.x > 0 ? 'Left' : 'Right'}`;

/** The triangles of a body mesh that lie ahead of the cabin; `holdsCabin` if its parts include the cabin's own. */
function seenFromSeat(geometry, fit, holdsCabin) {
  const { position, aPart } = geometry.attributes;
  const index = geometry.index.array;
  const isAhead = aheadOfCabin(fit);
  const seen = Array.from({ length: position.count }, (_, i) =>
    isAhead(position.getX(i), position.getY(i), position.getZ(i)) &&
    !(holdsCabin && aPart.getX(i) >= PART.INTERIOR && aPart.getX(i) <= PART.CAGE));
  const kept = [];
  for (let i = 0; i < index.length; i += 3) {
    if (seen[index[i]] && seen[index[i + 1]] && seen[index[i + 2]]) kept.push(index[i], index[i + 1], index[i + 2]);
  }
  const ahead = new THREE.BufferGeometry().setIndex(kept);
  for (const [name, attribute] of Object.entries(geometry.attributes)) ahead.setAttribute(name, attribute);
  // It shares the vertices of the geometry it is cut from, so it goes when that one goes.
  geometry.addEventListener('dispose', () => ahead.dispose());
  return ahead;
}

const STRIPE_MODE = { none: 0, center: 1, twin: 2, side: 3, hood: 4 };
// A gap between two panels is dark, but its painted walls still show the car's colour.
const GAP_BRIGHTNESS = 1 / 3;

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
export function createCar({ onProgress = null, model = loadCarModel(CAR_MODEL_URL, onProgress), loadModel = loadCarModel } = {}) {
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
  const envUniforms = createEnvironmentUniforms();
  const rollUniform = { value: 0 };
  const partUniforms = {
    uPlate: { value: registration() },
    uLights: { value: new THREE.Vector3() },
    uLampHealth: { value: new THREE.Vector2(1, 1) },
    uWheelColor: { value: new THREE.Color() },
    uCaliperColor: { value: new THREE.Color() },
    uTrimColor: { value: new THREE.Color() },
    uTyreColor: { value: new THREE.Color() },
  };
  const paintUniforms = {
    uPaintColor: { value: new THREE.Color() },
    uAccentColor: { value: new THREE.Color() },
    uStripeColor: { value: new THREE.Color() },
    uStripeMode: { value: 0 },
    uFinish: { value: new THREE.Vector4() },
    uDecal: { value: null },
    uDecalEnabled: { value: 0 },
    uLettering: { value: null },
    uLetteringColor: { value: new THREE.Color() },
    uSideWord: { value: new THREE.Vector4() },
    uWingLettering: { value: null },
    uWingWord: { value: new THREE.Vector3() },
    uWingNameColor: { value: new THREE.Color() },
    uBlossom: { value: null },
    uBlossomOn: { value: 0 },
    uCrystal: { value: 0 },
  };
  // The gaps between panels: matt, and without the stripes and the number, which break off there.
  const gapUniforms = {
    ...paintUniforms,
    uPaintColor: { value: new THREE.Color() },
    uAccentColor: { value: new THREE.Color() },
    uStripeMode: { value: STRIPE_MODE.none },
    uFinish: { value: new THREE.Vector4(0, 0.6, 0, 0) },
    uDecalEnabled: { value: 0 },
    uSideWord: { value: new THREE.Vector4() },
    uWingWord: { value: new THREE.Vector3() },
    uBlossomOn: { value: 0 },
    uCrystal: { value: 0 },
  };
  const glassBlendColor = new THREE.Color();
  const numberDecal = createNumberDecal();
  const lettering = createLettering();
  paintUniforms.uDecal.value = numberDecal?.texture ?? null;

  const wheels = [];
  const wheelCompression = [0, 0, 0, 0];
  const wheelCamber = [0, 0, 0, 0];
  const wheelToe = [0, 0, 0, 0];
  const wheelShove = [0, 0, 0, 0];
  // Metres a wheel has sunk because its tyre burst, and the wheel geometries that shows on.
  const wheelSag = [0, 0, 0, 0];
  const burstTyres = new Map();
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
      // What the shader reads from a mesh that carries no damage.
      defaultAttributeValues: { aWound: [0, 0, 0] },
      ...options,
    });

  // Textures are sampled raw and decoded in the shader, like every other gamma-encoded input here.
  const rawTexture = (texture) => {
    texture.colorSpace = THREE.NoColorSpace;
    texture.anisotropy = 4;
    return texture;
  };

  function applyWheels() {
    if (!wheels.length) return;
    // One angle for all four: the shader that holds the calipers still knows a single roll.
    const roll = (rollDistance / wheels[0].radius) % (Math.PI * 2);
    wheels.forEach((wheel, i) => {
      // Turning right yaws the wheel toward -x, the car's right side.
      wheel.pivot.rotation.y = (wheel.isFront ? -steerAngle : 0) + wheelToe[i];
      // Camber about the wheel's own forward axis, applied before the steer (Euler XYZ).
      wheel.pivot.rotation.z = wheelCamber[i];
      wheel.pivot.position.y = wheel.restY + wheelCompression[i] - wheelSag[i];
      wheel.pivot.position.x = wheel.restX + wheelShove[i];
      wheel.spin.rotation.x = roll;
    });
    rollUniform.value = roll;
  }

  function applyLettering() {
    // A race number takes the place on the doors.
    const worn = livery.number ? null : CAR_MODELS[shownModel].lettering;
    const word = paintUniforms.uSideWord.value;
    if (lettering && worn) {
      const [long, tall] = maskSize(worn.size);
      word.set(...worn.at, long / 2, tall / 2);
      paintUniforms.uLettering.value = lettering.of(worn);
    } else word.set(0, 0, 0, 0);
    paintUniforms.uLetteringColor.value.set(letteringColor(livery));
    const { wingLettering } = CAR_MODELS[shownModel];
    const wingWord = paintUniforms.uWingWord.value.set(0, 0, 0);
    if (lettering && livery.wingName && wingLettering) {
      const [long, tall] = maskSize(wingLettering.size);
      wingWord.set(wingLettering.at, long / 2, tall / 2);
      paintUniforms.uWingLettering.value = lettering.of(wingLettering);
      paintUniforms.uWingNameColor.value.set(wingNameColor(livery));
    }
    // A car with a decal of its own wears that instead of the plain side stripes.
    paintUniforms.uStripeMode.value = STRIPE_MODE[worn && livery.stripes === 'side' ? 'none' : livery.stripes];
  }

  function applyLivery() {
    const finish = finishParams(livery);
    paintUniforms.uPaintColor.value.set(livery.paint);
    paintUniforms.uAccentColor.value.set(livery.accent);
    for (const color of ['uPaintColor', 'uAccentColor']) gapUniforms[color].value.copy(paintUniforms[color].value).multiplyScalar(GAP_BRIGHTNESS);
    paintUniforms.uStripeColor.value.set(livery.stripeColor);
    paintUniforms.uFinish.value.set(finish.coat, finish.coatRoughness, finish.flake, finish.pearl);
    paintUniforms.uDecalEnabled.value = numberDecal?.draw(livery.number, livery.numberColor) ? 1 : 0;
    applyLettering();
    partUniforms.uWheelColor.value.set(livery.wheelColor);
    partUniforms.uCaliperColor.value.set(livery.caliperColor);
    partUniforms.uTrimColor.value.set(livery.trimColor);
    partUniforms.uTyreColor.value.set(livery.tyreColor);
    if (livery.pattern === 'blossom') paintUniforms.uBlossom.value ??= createBlossom();
    paintUniforms.uBlossomOn.value = livery.pattern === 'blossom' && paintUniforms.uBlossom.value ? 1 : 0;
    applyCrystal();
    const transmission = windowTransmission(livery.windowTint);
    glassBlendColor.setRGB(transmission, transmission, transmission, THREE.NoColorSpace);
  }

  function applyDamage() {
    // A lamp survives a moderate knock; a heavy one breaks it.
    const lampHealth = (level) => 1 - THREE.MathUtils.smoothstep(level, 0.55, 0.85);
    partUniforms.uLampHealth.value.set(lampHealth(damage.front), lampHealth(damage.rear));
    // Bent corners splay their wheel out at the bottom. A +z rotation tips a wheel's top toward
    // -x, which is inward for a left (+x) wheel, so the sign flips between sides.
    const levels = [damage.fl, damage.fr, damage.rl, damage.rr];
    wheels.forEach((wheel, i) => {
      const side = wheel.isLeft ? 1 : -1;
      const bent = THREE.MathUtils.smoothstep(levels[i], 0.3, 1);
      wheelCamber[i] = side * MAX_DAMAGE_CAMBER * bent;
      wheelToe[i] = side * MAX_DAMAGE_TOE * bent;
      wheelShove[i] = -side * MAX_WHEEL_SHOVE * bent;
    });
    applyWheels();
  }

  // Glare and beams of the lamps, and where the shown car has them.
  const lamps = createVehicleLamps(4);
  lamps.group.position.copy(body.position);
  let lampsAt = {};
  let lampsWhole;
  /** How much of the { front, rear } lamps survived a crash, each [left, right] and 0..1. */
  function setLampsWhole({ front = [1, 1], rear = [1, 1] } = {}) {
    lampsWhole = { front, rear };
    applyLamps();
  }
  setLampsWhole();
  function applyLamps() {
    const { x: stopping, z: headlights } = partUniforms.uLights.value;
    const { x: front, y: rear } = partUniforms.uLampHealth.value;
    lamps.clear();
    if (lampsAt.front) lamps.add(IN_PLACE, 'led', lampsAt.front, { levels: lampsWhole.front.map((whole) => whole * headlights * front) });
    if (lampsAt.rear) lamps.add(IN_PLACE, 'tail', lampsAt.rear, { levels: lampsWhole.rear.map((whole) => whole * rear), stopping });
    lamps.finish();
  }

  let inside = false;
  const doorMirrors = createDoorMirrors();
  let applyInside = () => {};
  let applyDriver = () => {};
  let applyCrystal = () => {};
  let driverShown = true;
  const driverHead = { pitch: 0, yaw: 0, roll: 0 };
  let setModel = () => {};
  let shownModel = 'gt3';
  // The body's meshes of the car on show.
  let shownBody = [];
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
    const stockRadius = Math.max(...tyreBoxes.map((box) => box.max.y - box.min.y)) / 2;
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
    bodyParts.get('trim').geometries.push(rollCageGeometry(), thirdBrakeLightGeometry(), plateGeometry(CAR_MODELS.gt3.plate));

    const paintMaterial = makeMaterial('carPaint', PAINT_FRAGMENT_SHADER, { uniforms: paintUniforms });
    // The same paint, for the parts in the accent colour: in crystal they are tinted differently.
    const accentMaterial = makeMaterial('carPaint', PAINT_FRAGMENT_SHADER, { uniforms: paintUniforms });
    const gapMaterial = makeMaterial('carGap', PAINT_FRAGMENT_SHADER, { uniforms: gapUniforms });
    const trimMaterial = makeMaterial('carTrim', PART_FRAGMENT_SHADER, { uniforms: partUniforms });
    const glassMaterial = makeMaterial('carGlass', GLASS_FRAGMENT_SHADER, GLASS_BLENDING);
    // The material keeps the Color instance, so setLivery only has to update it.
    glassMaterial.blendColor = glassBlendColor;
    const lensMaterial = makeMaterial('carLens', LENS_FRAGMENT_SHADER, LENS_BLENDING);
    const materialFor = ({ look, map }) => {
      if (look === 'paint') return paintMaterial;
      if (look === 'accent') return accentMaterial;
      if (look === 'trim' || look === 'works') return trimMaterial;
      if (look === 'glass') return glassMaterial;
      if (look === 'lens') return lensMaterial;
      if (!map) throw new Error(`The car model has no texture for its ${look} parts`);
      if (look === 'grille') return makeMaterial('carGrille', GRILLE_FRAGMENT_SHADER, { uniforms: { uMap: { value: rawTexture(map) } } });
      // Carbon weave is satin under its coat; the enamel crest is glossy.
      const roughness = look === 'carbon' ? 0.4 : 0.2;
      return makeMaterial(look === 'carbon' ? 'carCarbon' : 'carCrest', TEXTURED_FRAGMENT_SHADER, {
        uniforms: { uMap: { value: rawTexture(map) }, uRoughness: { value: roughness }, uCoat: { value: 1 } },
      });
    };
    for (const [id, entry] of bodyParts) {
      const mesh = new THREE.Mesh(mergeOrThrow(entry.geometries, id), materialFor(entry));
      mesh.name = `car_${entry.look}`;
      body.add(mesh);
    }

    const printMaterials = new Map();
    function printMaterial({ map, transparent: isDecal }, part) {
      if (!printMaterials.has(map)) {
        const [roughness, coat] = part in PRINT_ROUGHNESS ? [PRINT_ROUGHNESS[part], 0] : [FILM.roughness, FILM.coat];
        printMaterials.set(map, makeMaterial('carPrint', TEXTURED_FRAGMENT_SHADER, {
          uniforms: { uMap: { value: rawTexture(map) }, uRoughness: { value: roughness }, uCoat: { value: coat } },
          // Decals lie on the paint, too close for the depth buffer to tell them apart.
          ...(isDecal && { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }),
        }));
      }
      return printMaterials.get(map);
    }

    // Not a part of the bodywork: crashes neither bend it nor tear it off.
    const works = body.getObjectByName('car_works');
    const stock = body.children.filter((mesh) => mesh !== works);
    shownBody = stock;
    const lampsOf = new Map([['gt3', lampPlaces(bodyParts.get('trim').geometries)]]);
    lampsAt = lampsOf.get('gt3');
    const variants = new Map();
    const drivers = new Map();
    const loading = new Map();
    let selectedModel;
    const stockWheels = [];
    const importedWheels = new Map();
    /** Puts the driver of an open racing car in the seat: the helmet turns on its neck, the shoulders do not. */
    async function seatDriver(name, { file, at }) {
      const scene = await loadModel(new URL(`../../assets/car/${file}`, import.meta.url).href);
      scene.updateMatrixWorld(true);
      const driver = new THREE.Group();
      driver.name = 'driver';
      driver.position.set(...at);
      driver.visible = false;
      const helmet = new THREE.Group();
      helmet.name = 'helmet';
      helmet.position.y = -NECK;
      driver.add(helmet);
      scene.traverse((object) => {
        if (!object.isMesh) return;
        const role = object.material.name;
        const [, printed] = /^printed-(.+)$/.exec(role) ?? [];
        const isHead = printed !== 'suit';
        const place = new THREE.Matrix4().makeTranslation(0, isHead ? NECK : 0, 0).multiply(object.matrixWorld);
        const mesh = printed
          ? new THREE.Mesh(bakeGeometry(object, place, 0), printMaterial(object.material, printed))
          : new THREE.Mesh(bakeGeometry(object, place, PART[role]), trimMaterial);
        mesh.layers.enable(LAYER.MIRROR);
        (isHead ? helmet : driver).add(mesh);
      });
      drivers.set(name, { driver, helmet });
      body.add(driver);
    }

    async function loadImported(name) {
      const entry = CAR_MODELS[name];
      const scene = await loadModel(new URL(`../../assets/car/${entry.file}`, import.meta.url).href);
      scene.updateMatrixWorld(true);
      const toCar = new THREE.Matrix4();
      if (entry.scale) toCar.makeScale(...entry.scale).multiply(new THREE.Matrix4().makeTranslation(...entry.shift));
      const looks = { paint: [], accent: [], gap: [], trim: entry.plate ? [plateGeometry(entry.plate)] : [], glass: [], lens: [] };
      const prints = [];
      const wheelPieces = new Map(WHEEL_NAMES.map((wheel) => [wheel, []]));
      const wheelPrints = new Map(WHEEL_NAMES.map((wheel) => [wheel, []]));
      const tyres = new Map();
      scene.traverse((object) => {
        if (!object.isMesh) return;
        const material = object.material.name;
        const role = entry.roles ? entry.roles(material.toLowerCase(), object.parent.name) : material;
        if (role === null) return;
        const transform = toCar.clone().multiply(object.matrixWorld);
        const [, printed] = /^printed-(.+)$/.exec(role) ?? [];
        if (printed && !WHEEL_ROLES.has(printed)) {
          prints.push(new THREE.Mesh(bakeGeometry(object, transform, 0), printMaterial(object.material, printed)));
        } else if (role === 'paint' || role === 'accent') {
          looks[role].push(bakeGeometry(object, transform, role === 'accent' ? PAINT_PART.ACCENT : PAINT_PART.BODY));
        } else if (role === 'gap' || role === 'accent_gap') {
          looks.gap.push(bakeGeometry(object, transform, role === 'accent_gap' ? PAINT_PART.ACCENT : PAINT_PART.BODY));
        } else if (role === 'glass' || role === 'lens') {
          looks[role].push(bakeGeometry(object, transform, 0));
        } else {
          const part = printed ?? role;
          if (!Object.hasOwn(PART, part)) throw new Error(`${entry.label}: unknown role ${role}`);
          const geometry = bakeGeometry(object, transform, PART[part]);
          if (!WHEEL_ROLES.has(part)) {
            looks.trim.push(geometry);
            return;
          }
          for (const [wheel, piece] of splitByWheel(geometry)) {
            if (printed) wheelPrints.get(wheel).push(new THREE.Mesh(piece, printMaterial(object.material, printed)));
            else wheelPieces.get(wheel).push(piece);
            if (part === 'TYRE') tyres.set(wheel, (tyres.get(wheel) ?? new THREE.Box3()).union(piece.boundingBox));
          }
        }
      });
      if (tyres.size !== 4) throw new Error(`${entry.label}: expected 4 tyres, found ${tyres.size}`);
      lampsOf.set(name, lampPlaces(looks.trim));

      const shell = new THREE.Group();
      shell.name = `car_${name}`;
      shell.visible = false;
      const materials = { paint: paintMaterial, accent: accentMaterial, gap: gapMaterial, trim: trimMaterial, glass: glassMaterial, lens: lensMaterial };
      for (const [look, geometries] of Object.entries(looks)) {
        if (geometries.length) shell.add(new THREE.Mesh(mergeOrThrow(geometries, `${name} ${look}`), materials[look]));
      }
      if (prints.length) shell.add(...prints);
      shell.traverse((object) => object.layers.enable(LAYER.MIRROR));
      variants.set(name, shell);
      body.add(shell);
      if (entry.driver) await seatDriver(name, entry.driver);

      const radius = Math.max(...[...tyres.values()].map((box) => box.max.y - box.min.y)) / 2;
      const set = WHEEL_NAMES.map((wheel) => {
        const tyre = tyres.get(wheel);
        const hub = tyre.getCenter(new THREE.Vector3());
        const pieces = wheelPieces.get(wheel).map((geometry) => geometry.translate(-hub.x, -hub.y, -hub.z));
        for (const { geometry } of wheelPrints.get(wheel)) geometry.translate(-hub.x, -hub.y, -hub.z);
        // Some models float an axle a few centimetres; every tyre belongs on the road.
        hub.y = (tyre.max.y - tyre.min.y) / 2;
        const added = addWheel(`${name}_${wheel}`, hub, mergeOrThrow(pieces, `${name} ${wheel}`), radius);
        if (wheelPrints.get(wheel).length) added.spin.add(...wheelPrints.get(wheel));
        return added;
      });
      for (const wheel of set) {
        wheel.pivot.visible = false;
        wheel.pivot.traverse((object) => object.layers.enable(LAYER.WET_MIRROR));
      }
      importedWheels.set(name, set);
    }
    setModel = async (requested) => {
      const name = carModelOrDefault(requested);
      selectedModel = name;
      if (CAR_MODELS[name].file && !variants.has(name)) {
        if (!loading.has(name)) loading.set(name, loadImported(name).finally(() => loading.delete(name)));
        await loading.get(name);
        // Another car may have been picked while this one downloaded.
        if (selectedModel !== name) return;
      }
      shownModel = name;
      applyLettering();
      shownBody = variants.get(name)?.children ?? stock;
      for (const mesh of stock) mesh.visible = !variants.has(name);
      for (const [key, shell] of variants) shell.visible = key === name;
      applyDriver();
      const selected = importedWheels.get(name) ?? stockWheels;
      for (const set of [stockWheels, ...importedWheels.values()]) for (const wheel of set) wheel.pivot.visible = set === selected;
      wheels.splice(0, wheels.length, ...selected);
      lampsAt = lampsOf.get(name);
      applyLamps();
      applyCrystal();
      applyInside();
      mendTyres();
      applyDamage();
    };

    const carbon = stock.filter((mesh) => mesh.name === 'car_carbon').map((mesh) => [mesh, mesh.material]);
    let isCrystal = false;
    applyCrystal = () => {
      const crystal = livery.finish === 'crystal';
      paintMaterial.blendColor.setRGB(...crystalTint(livery.paint), THREE.NoColorSpace);
      accentMaterial.blendColor.setRGB(...crystalTint(livery.accent), THREE.NoColorSpace);
      works.visible = crystal && !inside && shownModel === 'gt3';
      const isPainted = crystal || !livery.bareCarbon;
      for (const [mesh, weave] of carbon) mesh.material = isPainted ? paintMaterial : weave;
      if (crystal === isCrystal) return;
      isCrystal = crystal;
      paintUniforms.uCrystal.value = crystal ? 1 : 0;
      for (const material of [paintMaterial, accentMaterial]) {
        Object.assign(material, crystal ? CRYSTAL_BLENDING : PAINT_BLENDING);
        material.needsUpdate = true;
      }
      applyInside();
    };

    applyDriver = () => {
      for (const [key, { driver, helmet }] of drivers) {
        driver.visible = key === shownModel && driverShown;
        helmet.rotation.set(-driverHead.pitch, driverHead.yaw, -driverHead.roll, 'YXZ');
      }
    };

    // From the driver's seat meshes of their own stand in for the body's: the same vertices, but only the
    // triangles that lie ahead of the cabin. The body itself stays whole, for crashes to bend.
    const seatView = new THREE.Group();
    seatView.name = 'seatView';
    body.add(seatView);
    const aheadOf = new WeakMap();
    applyInside = () => {
      const { fit } = COCKPITS[shownModel];
      works.visible = isCrystal && !inside && shownModel === 'gt3';
      seatView.clear();
      const showMirrors = (geometry) => {
        doorMirrors.fit(geometry, PART.MIRROR_GLASS, fit.eye);
        seatView.add(doorMirrors.mesh);
      };
      for (const mesh of shownBody) {
        // The driver of an open car sees all of it.
        mesh.visible = !inside || Boolean(fit.open);
        if (inside && fit.open && mesh.material === trimMaterial) showMirrors(mesh.geometry);
        if (mesh.visible || mesh.material === glassMaterial) continue;
        if (!aheadOf.has(mesh.geometry)) aheadOf.set(mesh.geometry, seenFromSeat(mesh.geometry, fit, mesh.material === trimMaterial));
        const view = new THREE.Mesh(aheadOf.get(mesh.geometry), mesh.material);
        view.layers.mask = mesh.layers.mask;
        seatView.add(view);
        if (mesh.material === trimMaterial) showMirrors(view.geometry);
      }
      for (const wheel of wheels) wheel.pivot.visible = !inside || Boolean(fit.open);
    };

    // Wheels. pivot (steers, at the hub) -> spin (rolls) -> one merged mesh in hub space.
    const wheelMaterial = makeMaterial('carWheel', PART_FRAGMENT_SHADER, {
      uniforms: { ...partUniforms, uRoll: rollUniform },
      defines: { WHEEL: 1 },
    });
    function addWheel(name, hub, geometry, radius) {
      const pivot = new THREE.Group();
      pivot.name = name;
      pivot.position.copy(hub);
      const spin = new THREE.Group();
      spin.name = `${name}Spin`;
      const mesh = new THREE.Mesh(geometry, wheelMaterial);
      mesh.name = `${name}Mesh`;
      spin.add(mesh);
      pivot.add(spin);
      group.add(pivot);
      return { pivot, spin, isFront: hub.z > 0, isLeft: hub.x > 0, restX: hub.x, restY: hub.y, radius };
    }
    for (const name of WHEEL_NAMES) {
      const { centre, geometries } = wheelParts.get(name);
      stockWheels.push(addWheel(name, centre.clone().applyMatrix4(toCarSpace), mergeOrThrow(geometries, name), stockRadius));
    }
    wheels.push(...stockWheels);

    body.traverse((object) => object.layers.enable(LAYER.MIRROR));
    for (const wheel of stockWheels) wheel.pivot.traverse((object) => object.layers.enable(LAYER.WET_MIRROR));
    applyCrystal();
    applyInside();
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
    // The body leans onto a burst tyre.
    const [fl, fr, rl, rr] = wheelSag;
    const leanForward = (fl + fr - rl - rr) / (4 * WHEELBASE_HALF);
    const leanRight = (fr + rr - fl - rl) / (4 * TRACK_HALF);
    // A positive x rotation tips +z (the nose) down; a positive z rotation lifts +x (the left).
    bodyPivot.rotation.x = leanForward - clamp(finiteOr(pitch, 0), -MAX_BODY_ANGLE, MAX_BODY_ANGLE);
    bodyPivot.rotation.z = leanRight + clamp(finiteOr(roll, 0), -MAX_BODY_ANGLE, MAX_BODY_ANGLE);
    bodyPivot.position.y = BODY_PIVOT_HEIGHT + clamp(finiteOr(heave, 0), -MAX_HEAVE, MAX_HEAVE);
  }

  /** Leaves out what stands between the driver's eyes and the road, for a camera in the seat. */
  function setInside(next) {
    if (next === inside) return;
    inside = next;
    applyInside();
  }

  /**
   * The driver of an open racing car. shown: false for a camera in the driver's own eyes. head: the pitch
   * (+ up), yaw (+ left) and roll (as createDriverHead() has them) of the helmet against the car, radians.
   */
  function setDriver(shown, head) {
    driverShown = shown;
    Object.assign(driverHead, { pitch: head.pitch, yaw: head.yaw, roll: head.roll });
    applyDriver();
  }

  /** Lamp levels 0..1: brake lights (incl. the third one), reversing lights, headlights. */
  function setLights({ brake = 0, reverse = 0, headlights = 0 } = {}) {
    partUniforms.uLights.value.set(unit(brake), unit(reverse), unit(headlights));
    applyLamps();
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

  /** Lets the air out of tyre i (FL, FR, RL, RR): the rubber collapses onto the rim, which sinks. */
  function burstTyre(i) {
    const wheel = wheels[i];
    if (!wheel || wheelSag[i] > 0) return;
    const mesh = wheel.spin.children.find(({ geometry }) => geometry.attributes.aPart.array.includes(PART.TYRE));
    const pristine = mesh.geometry;
    const { position, aPart } = pristine.attributes;
    const rubber = [];
    for (let v = 0; v < position.count; v++) if (aPart.getX(v) === PART.TYRE) rubber.push([v, Math.hypot(position.getY(v), position.getZ(v))]);
    const rim = rubber.reduce((least, [, radius]) => Math.min(least, radius), Infinity);
    const flat = pristine.clone();
    for (const [v, radius] of rubber) {
      const scale = (rim + (radius - rim) * FLAT_TYRE) / radius;
      flat.attributes.position.setY(v, position.getY(v) * scale).setZ(v, position.getZ(v) * scale);
    }
    mesh.geometry = flat;
    burstTyres.set(mesh, pristine);
    wheelSag[i] = (wheel.radius - rim) * (1 - FLAT_TYRE);
    applyWheels();
  }

  function mendTyres() {
    for (const [mesh, pristine] of burstTyres) {
      mesh.geometry.dispose();
      mesh.geometry = pristine;
    }
    burstTyres.clear();
    wheelSag.fill(0);
  }

  const looseMaterials = new Map();
  /** The same look for a piece that has come off: it moves on its own, not with the car. */
  function looseMaterial(material) {
    if (!looseMaterials.has(material)) {
      const { name, uniforms, vertexShader, fragmentShader, defines, side, defaultAttributeValues } = material;
      looseMaterials.set(material, new THREE.ShaderMaterial({ name: `${name}Loose`, uniforms, vertexShader, fragmentShader, defines: { ...defines, LOOSE: 1 }, side, defaultAttributeValues }));
    }
    return looseMaterials.get(material);
  }

  /** Points every material at the reflection probe; see setEnvironment(). */
  function setEnvMap(cubeTexture, probe) {
    setEnvironment(envUniforms, cubeTexture, probe);
  }

  return {
    group,
    ready,
    setWheels,
    setWheelCompression,
    setBodyPose,
    setInside,
    setDriver,
    setLights,
    setLampsWhole,
    /** Glare and beams of its lamps, to be hung on 'carBodyPivot': beside the body, whose meshes can be dented. */
    lamps: lamps.group,
    setLivery,
    setModel: name => setModel(name),
    /** Which car is on show; the one asked for may still be loading. */
    get shownModel() {
      return shownModel;
    },
    getLivery: () => ({ ...livery }),
    setDamage,
    body,
    /** The meshes of the body on show, whole even while the driver sees only the part ahead. */
    bodyMeshes: () => [...shownBody],
    /** To be called when their geometry was replaced: the view from the seat follows. */
    bodyChanged() {
      if (inside) applyInside();
    },
    /** How the cockpit is fitted (see cockpitFits.js) while the camera sits in it, or null. */
    get seatFit() {
      return inside ? COCKPITS[shownModel].fit : null;
    },
    looseMaterial,
    burstTyre,
    mendTyres,
    wheels,
    setEnvMap,
    /** The picture of the road behind (rearView.js) that the door mirrors show the driver. */
    setRearView: doorMirrors.setRearView,
  };
}

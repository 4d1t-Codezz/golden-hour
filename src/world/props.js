import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';

/**
 * Roadside furniture: W-beam guardrails on posts, chevron signs on the outside of tight bends,
 * white delineator posts, and a concrete gutter-and-curb strip along both road edges.
 *
 * Everything is either instanced or one continuous strip, so the whole set costs five draws in
 * the main view. Placement is deterministic and pure (planRoadsideProps), so it is unit tested.
 */

// Distances from the centreline, in metres. The curb strip runs from the road edge outward.
const CURB_WIDTH = 1.0;
const RAIL_BACK_OFFSET = 1.25; // beyond the road edge: the back of the W-beam
const DELINEATOR_OFFSET = 1.3;
const CHEVRON_OFFSET = 2.0;

/** Guardrail sections span this many 2 m road samples. */
const RAIL_STATION_STRIDE = 2;
/** W-beam sections overlap at their splices, like the real lapped joints. */
const RAIL_OVERLAP = 0.18;
const RAIL_HEIGHT = 0.62;
/** Curvature (1/m) beyond which a bend counts as tight: radius under 150 m. */
const TIGHT_CURVATURE = 1 / 150;
const DELINEATOR_SPACING_SAMPLES = 20;
const CHEVRON_SPACING_SAMPLES = 6;

const PART = { RAIL: 0, STEEL: 1, PLASTIC: 2, BAND: 3, REFLECTOR: 4, SIGN: 5, CONCRETE: 6, GUTTER: 7 };

function hash1(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** Signed curvature (1/m, positive = turning left) from the heading change over +-5 samples. */
function curvatureAt(samplesXZ, i, count, spacing) {
  const span = 5;
  const a = (i - span + count) % count;
  const b = (i + span) % count;
  const h1 = Math.atan2(samplesXZ[i * 2] - samplesXZ[a * 2], samplesXZ[i * 2 + 1] - samplesXZ[a * 2 + 1]);
  const h2 = Math.atan2(samplesXZ[b * 2] - samplesXZ[i * 2], samplesXZ[b * 2 + 1] - samplesXZ[i * 2 + 1]);
  const turn = Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1));
  return turn / (span * spacing);
}

/** Point `distance` metres to one side (+1 left of travel, -1 right) of sample i. */
function offsetPoint(samplesXZ, tangentsXZ, i, side, distance) {
  const tx = tangentsXZ[i * 2];
  const tz = tangentsXZ[i * 2 + 1];
  // Left of travel is up x forward = (tz, -tx).
  return { x: samplesXZ[i * 2] + tz * side * distance, z: samplesXZ[i * 2 + 1] - tx * side * distance };
}

/** Sections that bring their own edges (tunnel walls, bridge parapets, town kerbs). */
const BUILT_UP_SECTIONS = new Set(['tunnel', 'bridge', 'town']);

/**
 * Per-sample roadside facts read from the track, which owns the physical barriers: the barrier
 * kind on each side (side +1 is the left of travel, -1 the right), whether the section brings its
 * own edges, and the road surface height extended sideways (banking included).
 */
export function roadsideFromTrack(track) {
  const count = track.count;
  const leftKinds = new Array(count);
  const rightKinds = new Array(count);
  const builtUp = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const s = i * track.spacing;
    const bounds = track.boundsAt(s);
    leftKinds[i] = bounds.leftKind;
    rightKinds[i] = bounds.rightKind;
    builtUp[i] = BUILT_UP_SECTIONS.has(track.sectionAt(s).kind) ? 1 : 0;
  }
  return {
    kindAt: (i, side) => (side > 0 ? leftKinds[i] : rightKinds[i]),
    builtUp: (i) => builtUp[i] === 1,
    // Track laterals are + to the right, the opposite of `side`.
    surfaceHeight: (i, side, distance) => track.surfaceHeightAt(i * track.spacing, -side * distance),
  };
}

/**
 * Where every prop goes. Guardrails stand exactly where the track has a guardrail barrier, so
 * what the driver sees is what the car hits. Delineators mark open edges; chevrons sit on the
 * outside of tight bends. Nothing is placed in sections that bring their own edges.
 *
 * @returns {{ rails: Array<{ side, from, to }>, posts: Array<{ side, index }>,
 *   delineators: Array<{ side, index }>, chevrons: Array<{ side, index, turn }> }}
 */
export function planRoadsideProps({ samplesXZ, tangentsXZ, roadside, spacing = 2 }) {
  const count = samplesXZ.length / 2;
  const curvature = new Float32Array(count);
  for (let i = 0; i < count; i++) curvature[i] = curvatureAt(samplesXZ, i, count, spacing);

  const stations = Math.floor(count / RAIL_STATION_STRIDE);
  const rails = [];
  const posts = [];
  const delineators = [];
  const chevrons = [];

  for (const side of [1, -1]) {
    let previousRailed = false;
    for (let station = 0; station < stations; station++) {
      const from = station * RAIL_STATION_STRIDE;
      const railed = roadside.kindAt(from, side) === 'guardrail';
      if (railed) {
        const to = Math.min(from + RAIL_STATION_STRIDE, count - 1);
        rails.push({ side, from, to });
        posts.push({ side, index: from });
      } else if (previousRailed) {
        // The post closing the run stands where the last section ends.
        posts.push({ side, index: from });
      }
      previousRailed = railed;
    }

    for (let i = 0; i < count; i += DELINEATOR_SPACING_SAMPLES) {
      if (roadside.kindAt(i, side) === 'none' && !roadside.builtUp(i)) delineators.push({ side, index: i });
    }
  }

  for (let i = 0; i < count; i += CHEVRON_SPACING_SAMPLES) {
    if (Math.abs(curvature[i]) <= TIGHT_CURVATURE || roadside.builtUp(i)) continue;
    const turn = Math.sign(curvature[i]);
    // A rock wall on the outside already reads as the edge.
    if (roadside.kindAt(i, -turn) === 'wall') continue;
    chevrons.push({ side: -turn, index: i, turn });
  }

  return { rails, posts, delineators, chevrons };
}

// ---- Geometry ------------------------------------------------------------------------------------

/** Accumulates non-indexed triangles with a material part per vertex. */
class PartMesh {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.parts = [];
  }

  quad(a, b, c, d, normal, part) {
    for (const p of [a, b, c, a, c, d]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      this.parts.push(part);
    }
  }

  /** Axis-aligned box from min to max corners. */
  box(min, max, part) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0], part);
    this.quad([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], [-1, 0, 0], part);
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0], part);
    this.quad([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [0, -1, 0], part);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], part);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], part);
  }

  toGeometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(this.parts, 1));
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/**
 * W-beam profile in (height, depth toward the road): two ridges either side of a central valley.
 * Heights are relative to the beam's centreline.
 */
const W_BEAM_PROFILE = [
  [-0.155, 0.0],
  [-0.13, 0.012],
  [-0.088, 0.078],
  [-0.055, 0.078],
  [-0.018, 0.022],
  [0.018, 0.022],
  [0.055, 0.078],
  [0.088, 0.078],
  [0.13, 0.012],
  [0.155, 0.0],
];

/** One rail section, x from 0 to 1 (scaled per instance to the section length), z toward the road. */
function buildRailGeometry() {
  const mesh = new PartMesh();
  for (let k = 0; k < W_BEAM_PROFILE.length - 1; k++) {
    const [y0, z0] = W_BEAM_PROFILE[k];
    const [y1, z1] = W_BEAM_PROFILE[k + 1];
    // Facing the road: rotate the profile edge direction a quarter turn toward +z.
    const dy = y1 - y0;
    const dz = z1 - z0;
    const length = Math.hypot(dy, dz);
    const normal = [0, -dz / length, dy / length];
    const ya = RAIL_HEIGHT + y0;
    const yb = RAIL_HEIGHT + y1;
    mesh.quad([0, ya, z0], [1, ya, z0], [1, yb, z1], [0, yb, z1], normal, PART.RAIL);
  }
  return mesh.toGeometry();
}

/** Post with its spacer block, behind the rail (negative z), rooted below ground. */
function buildRailPostGeometry() {
  const mesh = new PartMesh();
  mesh.box([-0.05, -0.45, -0.32], [0.05, RAIL_HEIGHT + 0.1, -0.17], PART.STEEL);
  mesh.box([-0.04, RAIL_HEIGHT - 0.1, -0.17], [0.04, RAIL_HEIGHT + 0.1, 0.0], PART.STEEL);
  return mesh.toGeometry();
}

/** White post with a black band and a reflector facing the road (+z). */
function buildDelineatorGeometry() {
  const mesh = new PartMesh();
  const half = 0.05;
  const depth = 0.06;
  mesh.box([-half, -0.2, -depth], [half, 0.72, depth], PART.PLASTIC);
  mesh.box([-half, 0.72, -depth], [half, 0.9, depth], PART.BAND);
  mesh.box([-half, 0.9, -depth], [half, 1.0, depth], PART.PLASTIC);
  mesh.box([-0.028, 0.75, depth], [0.028, 0.87, depth + 0.006], PART.REFLECTOR);
  return mesh.toGeometry();
}

/** Square chevron board on a post; the front faces +z. */
function buildChevronGeometry() {
  const mesh = new PartMesh();
  mesh.box([-0.035, -0.3, -0.06], [0.035, 1.2, 0.0], PART.STEEL);
  mesh.box([-0.32, 1.05, 0.0], [0.32, 1.85, 0.02], PART.SIGN);
  return mesh.toGeometry();
}

/**
 * Cross-section of the road edge, from the asphalt outward: a narrow concrete margin, a shallow
 * gutter, a low curb, then down into the soil. (offset from the road edge, height, part of the
 * segment that starts here). The gutter floor stays above the terrain, which sits 6 cm down.
 */
const CURB_PROFILE = [
  [0.0, 0.0, PART.CONCRETE],
  [0.1, 0.004, PART.GUTTER],
  [0.36, -0.028, PART.GUTTER],
  [0.62, 0.0, PART.CONCRETE],
  [0.66, 0.13, PART.CONCRETE],
  [0.88, 0.14, PART.CONCRETE],
  [0.93, 0.0, PART.CONCRETE],
  [CURB_WIDTH, -0.09, PART.CONCRETE],
];

/** Continuous gutter-and-curb strip along both edges; flat-shaded per profile segment. */
function buildCurbGeometry(samplesXZ, tangentsXZ, halfWidth, roadside) {
  const count = samplesXZ.length / 2;
  const segments = CURB_PROFILE.length - 1;
  const positions = [];
  const normals = [];
  const parts = [];
  const indices = [];
  let vertex = 0;

  for (const side of [1, -1]) {
    const firstVertex = vertex;
    for (let i = 0; i < count; i++) {
      const tx = tangentsXZ[i * 2];
      const tz = tangentsXZ[i * 2 + 1];
      const outX = tz * side;
      const outZ = -tx * side;
      for (let k = 0; k < segments; k++) {
        const [o0, y0, part] = CURB_PROFILE[k];
        const [o1, y1] = CURB_PROFILE[k + 1];
        // Normal of the segment in the (outward, up) plane, turned toward the sky.
        const dOut = o1 - o0;
        const dy = y1 - y0;
        const length = Math.hypot(dOut, dy);
        const nOut = -dy / length;
        const nUp = dOut / length;
        for (const [offset, y] of [
          [o0, y0],
          [o1, y1],
        ]) {
          const distance = halfWidth + offset;
          const ground = roadside.surfaceHeight(i, side, distance);
          positions.push(samplesXZ[i * 2] + outX * distance, ground + y, samplesXZ[i * 2 + 1] + outZ * distance);
          normals.push(outX * nOut, nUp, outZ * nOut);
          parts.push(part);
        }
      }
      vertex += segments * 2;
    }
    const ringSize = segments * 2;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      if (roadside.builtUp(i) || roadside.builtUp(next)) continue;
      const ring = firstVertex + i * ringSize;
      const nextRing = firstVertex + next * ringSize;
      for (let k = 0; k < segments; k++) {
        const a = ring + k * 2; // inner edge of the segment
        const b = a + 1; // outer edge
        const c = nextRing + k * 2;
        const d = c + 1;
        // Counter-clockwise seen from above on either side: the outward direction flips with side.
        if (side > 0) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 1));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(indices), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

// ---- Shading ---------------------------------------------------------------------------------------

const propsVertexShader = /* glsl */ `
attribute float aPart;
#ifdef USE_INSTANCING
// x: per-instance mirror or colour variant (+-1), y: random seed in [0, 1).
attribute vec2 aVariant;
#endif

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec2 vVariant;
varying float vPart;

void main() {
  mat4 placement = modelMatrix;
#ifdef USE_INSTANCING
  placement = modelMatrix * instanceMatrix;
  vVariant = aVariant;
#else
  vVariant = vec2(1.0, 0.5);
#endif
  vec4 worldPos = placement * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  // Rails are only stretched along x and their normals have no x component, so the plain
  // upper 3x3 transforms every normal here correctly.
  vNormal = normalize(mat3(placement) * normal);
  vLocalPos = position;
  vLocalNormal = normal;
  vPart = aPart;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const propsFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec2 vVariant;
varying float vPart;

const float PI = 3.14159265;

// What shiny roadside metal sees: dark forest and ground below and around, hazy sky above.
vec3 environment(vec3 dir) {
  vec3 forest = uGroundAmbient * 1.6;
  vec3 sky = mix(hazeColor(dir), uSkyAmbient * 1.3, smoothstep(0.1, 0.6, dir.y));
  return mix(forest, sky, smoothstep(-0.05, 0.35, dir.y));
}

// Yellow board, black border, one black chevron pointing toward the turn (-x when vVariant.x > 0).
vec3 chevronFace(vec2 local) {
  vec2 uv = vec2((local.x / 0.32) * vVariant.x, (local.y - 1.45) / 0.4);
  float border = step(0.88, max(abs(uv.x), abs(uv.y)));
  float arm = abs(uv.x - (abs(uv.y) * 0.75 - 0.3));
  float chevron = step(arm, 0.2) * step(abs(uv.y), 0.8);
  vec3 yellow = srgbToLinear(vec3(0.86, 0.66, 0.12));
  vec3 black = srgbToLinear(vec3(0.05, 0.05, 0.05));
  return mix(yellow, black, max(border, chevron));
}

void main() {
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }

  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  int part = int(vPart + 0.5);
  vec2 world = vWorldPos.xz;
  float seed = vVariant.y;
  float footprint = max(length(fwidth(vWorldPos)), 1e-4);
  float grime = fbmFiltered(vec2(world.x + world.y, vWorldPos.y * 3.0) * 1.7 + seed * 13.0, footprint * 1.7, 3);
  // Road spray and mud climb the bottom of everything.
  float splash = 1.0 - smoothstep(0.0, 0.45, vWorldPos.y + grime * 0.08);

  vec3 albedo;
  float f0 = 0.04;
  float roughness = 0.6;
  vec3 emissive = vec3(0.0);
  float occlusion = 1.0;

  if (part == ${PART.RAIL}) {
    // Weathered galvanised steel: dull, mottled, with rust-brown runs below the bolts and splices.
    float mottle = 0.5 + 0.5 * grime;
    albedo = srgbToLinear(vec3(0.36, 0.38, 0.39)) * (0.75 + 0.3 * mottle);
    float runs = smoothstep(0.55, 0.9, valueNoise(vec2(world.x * 3.0 + world.y * 3.0, vWorldPos.y * 0.6)) + splash * 0.3);
    albedo = mix(albedo, srgbToLinear(vec3(0.33, 0.25, 0.18)), runs * 0.45);
    f0 = 0.23;
    roughness = 0.42 + 0.2 * mottle + 0.2 * runs;
    // The valley of the W sits in its own shadow from sky light.
    occlusion = 0.75 + 0.25 * smoothstep(0.02, 0.07, vLocalPos.z);
  } else if (part == ${PART.STEEL}) {
    albedo = srgbToLinear(vec3(0.33, 0.33, 0.32)) * (0.8 + 0.25 * grime);
    f0 = 0.25;
    roughness = 0.6;
  } else if (part == ${PART.PLASTIC}) {
    albedo = srgbToLinear(vec3(0.72, 0.71, 0.68)) * (0.88 + 0.1 * grime);
    roughness = 0.45;
  } else if (part == ${PART.BAND}) {
    albedo = vec3(0.012);
    roughness = 0.5;
  } else if (part == ${PART.REFLECTOR}) {
    // Amber on the right-hand edge, white on the left; a faint self-lit lift keeps them reading
    // as reflectors in the dim forest even without headlights.
    vec3 tint = vVariant.x < 0.0 ? srgbToLinear(vec3(0.95, 0.45, 0.06)) : srgbToLinear(vec3(0.9, 0.9, 0.86));
    albedo = tint * 0.5;
    emissive = tint * 0.35;
    f0 = 0.08;
    roughness = 0.2;
  } else if (part == ${PART.SIGN}) {
    bool front = vLocalNormal.z > 0.5;
    albedo = front ? chevronFace(vLocalPos.xy) : srgbToLinear(vec3(0.42, 0.42, 0.41));
    // Retroreflective sheeting stays legible in shade.
    emissive = front ? albedo * 0.12 : vec3(0.0);
    f0 = front ? 0.05 : 0.2;
    roughness = front ? 0.35 : 0.5;
  } else if (part == ${PART.GUTTER}) {
    // Wet concrete channel with silt and leaves collected along its floor.
    float leafy = smoothstep(0.1, 0.6, fbmFiltered(world * 1.3 + 7.0, footprint * 1.3, 3));
    albedo = mix(srgbToLinear(vec3(0.26, 0.26, 0.25)), srgbToLinear(vec3(0.22, 0.17, 0.11)), leafy) * (0.85 + 0.2 * grime);
    albedo *= 0.5;
    // Damp rather than flooded: a mirror-smooth channel reflected the sky as a bright stripe.
    roughness = mix(0.35, 0.7, leafy);
    f0 = 0.03;
    occlusion = 0.75;
  } else {
    // Concrete curb: grey, darkened by damp and dirt toward the bottom, green with algae in places.
    albedo = srgbToLinear(vec3(0.36, 0.36, 0.34)) * (0.6 + 0.45 * grime);
    float algae = smoothstep(0.1, 0.5, fbmFiltered(world * 0.35 + 3.0, footprint * 0.35, 3) + splash * 0.3);
    albedo = mix(albedo, srgbToLinear(vec3(0.17, 0.2, 0.1)), algae * 0.75);
    // Black tyre-and-tar streaks along the road-facing face, and soil washed onto the top.
    float soil = smoothstep(0.0, 0.5, fbmFiltered(world * 1.1 + 17.0, footprint * 1.1, 3)) * step(0.5, n.y);
    albedo = mix(albedo, srgbToLinear(vec3(0.16, 0.13, 0.1)), soil * 0.6);
    // Damp from the road spray.
    albedo *= 0.55;
    roughness = 0.75;
  }
  if (part != ${PART.GUTTER} && part != ${PART.CONCRETE}) {
    albedo = mix(albedo, srgbToLinear(vec3(0.22, 0.19, 0.15)), splash * 0.55);
  }

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float NdotV = max(dot(n, viewDir), 1e-3);
  // Rough surfaces lose most of their grazing reflection to micro-shadowing; with a linear
  // (1 - roughness) term the damp concrete curb mirrored the bright sky as a pale strip.
  float smoothness = 1.0 - roughness;
  float fresnel = f0 + (max(smoothness * smoothness, f0) - f0) * pow(1.0 - NdotV, 5.0);

  float shadow = sunShadow(vWorldPos) * carSunShadow(vWorldPos);
  vec3 halfVector = normalize(uSunDir + viewDir);
  float NdotH = max(dot(n, halfVector), 0.0);
  float NdotL = max(dot(n, uSunDir), 0.0);
  float alpha = max(roughness * roughness, 0.004);
  float alpha2 = alpha * alpha;
  float denom = NdotH * NdotH * (alpha2 - 1.0) + 1.0;
  float distribution = alpha2 / (PI * denom * denom);
  float visibility = 0.25 / max(NdotL * NdotV, 0.05);
  vec3 sunSpecular = uSunColor * min(distribution * visibility * fresnel * NdotL, 1.5) * shadow;

  // Metals have little diffuse; the share they reflect comes from the environment instead.
  vec3 diffuse = shadeDiffuse(albedo * (1.0 - f0), n, vWorldPos, occlusion);
  // Metals tint what they reflect; paint, plastic and concrete reflect it untinted.
  vec3 reflectionTint = f0 > 0.2 ? albedo : vec3(1.0);
  vec3 reflection = environment(reflect(-viewDir, n)) * reflectionTint * fresnel * occlusion;
  vec3 color = diffuse + reflection + sunSpecular + emissive;

  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

// ---- Assembly ----------------------------------------------------------------------------------------

/** Orthonormal frame at a roadside point: x along the edge, y up, z toward the road. */
function edgeFrame(tangentsXZ, index, side) {
  const tx = tangentsXZ[index * 2];
  const tz = tangentsXZ[index * 2 + 1];
  // Toward the road from side `side` is minus that side's outward direction (tz, -tx) * side.
  const toward = new THREE.Vector3(-tz * side, 0, tx * side);
  const up = new THREE.Vector3(0, 1, 0);
  const along = new THREE.Vector3().crossVectors(up, toward);
  return { along, up, toward };
}

function makeInstanced(geometry, material, transforms, variants) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(transforms.length, 1));
  transforms.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
  mesh.count = transforms.length;
  geometry.setAttribute('aVariant', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(variants.length, 1) * 2).fill(0), 2));
  const variantArray = geometry.attributes.aVariant.array;
  variants.forEach(([a, b], i) => {
    variantArray[i * 2] = a;
    variantArray[i * 2 + 1] = b;
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/**
 * @param {{ road: { samplesXZ: Float32Array, tangentsXZ: Float32Array, halfWidth: number, track } }} options
 * @returns {{ group: THREE.Group }}
 */
export function createRoadsideProps({ road }) {
  const { samplesXZ, tangentsXZ, halfWidth } = road;
  const roadside = roadsideFromTrack(road.track);
  const plan = planRoadsideProps({ samplesXZ, tangentsXZ, roadside, spacing: road.track.spacing });

  const material = new THREE.ShaderMaterial({
    uniforms: withShared(),
    vertexShader: propsVertexShader,
    fragmentShader: propsFragmentShader,
    // The W-beam is a single sheet seen from both sides.
    side: THREE.DoubleSide,
  });

  const matrix = new THREE.Matrix4();
  const scaledAlong = new THREE.Vector3();

  function placeAt(index, side, distance) {
    const point = offsetPoint(samplesXZ, tangentsXZ, index, side, distance);
    // On the road's own (banked) plane: the shoulder beyond the edge continues it.
    return new THREE.Vector3(point.x, roadside.surfaceHeight(index, side, distance), point.z);
  }

  // Guardrail sections: straight chords between stations on the rail's offset line.
  const railTransforms = [];
  const railVariants = [];
  for (const { side, from, to } of plan.rails) {
    const start = placeAt(from, side, halfWidth + RAIL_BACK_OFFSET);
    const end = placeAt(to, side, halfWidth + RAIL_BACK_OFFSET);
    const frame = edgeFrame(tangentsXZ, from, side);
    const chord = new THREE.Vector3().subVectors(end, start);
    // The local x axis runs along `along`; build the section from whichever end that starts at.
    const forward = chord.dot(frame.along) >= 0;
    const origin = forward ? start : end;
    const length = chord.length() + RAIL_OVERLAP;
    const direction = chord.normalize().multiplyScalar(forward ? 1 : -1);
    // along x up = toward for the right-handed (along, up, toward) frame.
    const toward = new THREE.Vector3().crossVectors(direction, frame.up);
    origin.addScaledVector(direction, -RAIL_OVERLAP * 0.5);
    scaledAlong.copy(direction).multiplyScalar(length);
    matrix.makeBasis(scaledAlong, frame.up, toward).setPosition(origin);
    railTransforms.push(matrix.clone());
    railVariants.push([side, hash1(from * 0.37 + side)]);
  }

  function uprightTransforms(items, distance, yaw = () => null) {
    const transforms = [];
    for (const item of items) {
      const frame = edgeFrame(tangentsXZ, item.index, item.side);
      const position = placeAt(item.index, item.side, halfWidth + distance);
      const custom = yaw(item, frame);
      if (custom) matrix.makeBasis(custom.along, frame.up, custom.toward);
      else matrix.makeBasis(frame.along, frame.up, frame.toward);
      transforms.push(matrix.clone().setPosition(position));
    }
    return transforms;
  }

  const postTransforms = uprightTransforms(plan.posts, RAIL_BACK_OFFSET);
  const delineatorTransforms = uprightTransforms(plan.delineators, DELINEATOR_OFFSET);
  // Chevrons face the approaching driver: back along the road, turned a little toward it.
  const chevronTransforms = uprightTransforms(plan.chevrons, CHEVRON_OFFSET, (item, frame) => {
    const tx = tangentsXZ[item.index * 2];
    const tz = tangentsXZ[item.index * 2 + 1];
    const toward = new THREE.Vector3(-tx, 0, -tz).addScaledVector(frame.toward, 0.35).normalize();
    const along = new THREE.Vector3().crossVectors(frame.up, toward);
    return { along, toward };
  });

  const rails = makeInstanced(buildRailGeometry(), material, railTransforms, railVariants);
  rails.name = 'guardrailBeams';
  const posts = makeInstanced(
    buildRailPostGeometry(),
    material,
    postTransforms,
    plan.posts.map((p) => [p.side, hash1(p.index + 0.5)]),
  );
  posts.name = 'guardrailPosts';
  const delineators = makeInstanced(
    buildDelineatorGeometry(),
    material,
    delineatorTransforms,
    plan.delineators.map((p) => [p.side, hash1(p.index * 1.7)]),
  );
  delineators.name = 'delineators';
  const chevrons = makeInstanced(
    buildChevronGeometry(),
    material,
    chevronTransforms,
    plan.chevrons.map((p) => [p.turn, hash1(p.index * 2.3)]),
  );
  chevrons.name = 'chevronSigns';
  const curb = new THREE.Mesh(buildCurbGeometry(samplesXZ, tangentsXZ, halfWidth, roadside), material);
  curb.name = 'curbAndGutter';

  // Rails and signs are big and shiny enough to show in the wet road and on the car; the curb
  // and delineators are too small to matter in the reduced-resolution reflections.
  for (const mesh of [rails, posts, chevrons]) {
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
    mesh.layers.enable(LAYER.SHADOW_CASTER);
  }
  delineators.layers.enable(LAYER.MIRROR);

  const group = new THREE.Group();
  group.name = 'roadsideProps';
  group.add(curb, rails, posts, delineators, chevrons);
  return { group };
}

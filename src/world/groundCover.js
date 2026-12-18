import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, sharedUniforms, withShared } from '../render/sharedLighting.js';
import { createRng } from './vegetationNoise.js';
import { FOLIAGE_SAMPLING_GLSL } from './vegetation.js';
import {
  CellField,
  PLANT_KIND,
  PLANT_KIND_COUNT,
  PLANT_LAYERS,
  RECORD_FLOATS,
  ROCK_LAYER,
  ROCK_VERGE,
  scatterPlantCell,
  scatterRockCell,
} from './groundCoverScatter.js';

/**
 * Ground cover around the camera: real grass blades, wildflowers and ferns in two rings (fine
 * near, coarser further out), and rocks from pebbles to boulders. Without it the ground between
 * the trees was a smooth painted sheet, and the hillsides read as bare.
 *
 * Placement is cell based (groundCoverScatter.js): only the cells near the car are generated, and
 * the instance buffers are repacked when the car enters a new cell or turns. Everything else is on
 * the GPU, including the wind and the distance fades. The car position comes from the shared
 * uCarMatrixInv uniform, read just before the meshes are drawn, so nothing outside this module
 * has to drive it.
 */

const WIND_GLSL = /* glsl */ `
const vec2 WIND_DIR = vec2(0.8, 0.6);

// Rolling gusts sweep across the field, with a quicker flutter per plant.
vec2 windOffset(vec2 xz, float seed) {
  float gust = sin(dot(xz, WIND_DIR) * 0.21 - uTime * 1.7) * 0.5 + 0.5;
  gust *= gust * (0.65 + 0.35 * sin(dot(xz, vec2(-0.6, 0.8)) * 0.05 + uTime * 0.31));
  float flutter = sin(uTime * (3.1 + seed * 2.0) + seed * 40.0 + xz.x * 0.7 + xz.y * 0.3);
  return WIND_DIR * (0.06 + 0.3 * gust) + vec2(-WIND_DIR.y, WIND_DIR.x) * flutter * 0.06;
}

vec3 rotateYaw(vec3 v, float yaw) {
  float c = cos(yaw);
  float s = sin(yaw);
  return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

// uFade: distance where the layer starts to grow in, is fully grown, starts to go, is gone.
float layerFade(float distance) {
  return smoothstep(uFade.x, uFade.y, distance) * (1.0 - smoothstep(uFade.z, uFade.w, distance));
}
`;

// ---------------------------------------------------------------------------------------------
// Plants: grass clumps, flower clusters and ferns share their vertex stage.

const PLANT_VERTEX_HEAD = /* glsl */ `
${LIGHTING_GLSL}
uniform vec4 uFade;
${WIND_GLSL}

attribute vec4 aBase;    // x, y, z, yaw
attribute vec4 aParams;  // size, width, variant, seed
attribute vec3 aPart;    // t along the blade/stem/frond (0 base, 1 tip), per-part random, part id

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying vec3 vPart;
varying vec2 vVariant;   // instance variant, seed
`;

const PLANT_VERTEX_BODY = /* glsl */ `
void main() {
  float distance = length(aBase.xz - cameraPosition.xz);
  float fade = layerFade(distance);
  if (fade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // Growing in and out of the ground rather than dissolving keeps the fade free of noise.
  float grow = 0.15 + 0.85 * fade;
  vec3 local = vec3(position.x * aParams.y, position.y * aParams.x * grow, position.z * aParams.y);
  vec3 worldPos = aBase.xyz + rotateYaw(local, aBase.w);
  float t = aPart.x;
  float flex = t * t * aParams.x * grow;
  worldPos.xz += windOffset(aBase.xz, aParams.w + aPart.y) * flex;
  // Bent tips sink a little, so a blade keeps its length as it sways.
  worldPos.y -= 0.12 * flex * flex;

  vWorldPos = worldPos;
  vNormal = rotateYaw(normal, aBase.w);
  vUv = uv;
  vPart = aPart;
  vVariant = aParams.zw;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const PLANT_FRAGMENT_HEAD = /* glsl */ `
${LIGHTING_GLSL}
${FOLIAGE_SAMPLING_GLSL}

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying vec3 vPart;
varying vec2 vVariant;

// Shading shared by every plant part: soft normals bent toward the sky (a clump scatters light
// like a rough volume, not like a set of flat cards), sky occlusion low in the clump, and the
// low sun glowing through thin tissue.
vec3 shadePlant(vec3 albedo, vec3 faceNormal, float t, float upBend, float translucency) {
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  vec3 n = normalize(faceNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), upBend));
  float occlusion = mix(0.32, 1.0, pow(t, 0.7));
  vec3 color = shadeDiffuse(albedo * mix(0.55, 1.0, occlusion), n, vWorldPos + uSunDir * 0.15, occlusion);
  float lit = sunShadow(vWorldPos + uSunDir * 0.15);
  color += leafTransmission(albedo) * uSunColor * (translucency * leafTranslucency(viewDir, n) * t * lit);
  return applyFog(color, vWorldPos);
}
`;

const grassFragmentShader = /* glsl */ `
${PLANT_FRAGMENT_HEAD}

void main() {
  float t = vPart.x;
  float bladeRandom = vPart.y;
  float dry = vVariant.x;
  // Late-summer grass: dark green at the base, lighter toward the tip; sun-cured clumps turn
  // straw-gold from the tip down, and a few dead blades stay among the green ones.
  vec3 base = srgbToLinear(vec3(0.09, 0.15, 0.035));
  vec3 lush = srgbToLinear(mix(vec3(0.25, 0.40, 0.08), vec3(0.36, 0.47, 0.12), bladeRandom));
  vec3 straw = srgbToLinear(mix(vec3(0.55, 0.47, 0.22), vec3(0.66, 0.56, 0.3), bladeRandom));
  float deadBlade = step(0.9, fract(bladeRandom * 7.31 + vVariant.y));
  float cured = clamp(dry * smoothstep(0.1, 0.9, t + dry * 0.4) + deadBlade * 0.8, 0.0, 1.0);
  vec3 tip = mix(lush, straw, cured);
  vec3 albedo = mix(base, tip, smoothstep(0.0, 0.75, t));
  vec3 color = shadePlant(albedo, vNormal, t, 0.55, 0.9);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

const FLOWER_COLORS_GLSL = /* glsl */ `
// Daisy, buttercup, cornflower, poppy, clover (sRGB petal colour, centre colour).
vec3 petalColor(int species) {
  if (species == 0) return vec3(0.86, 0.85, 0.8);
  if (species == 1) return vec3(0.95, 0.76, 0.12);
  if (species == 2) return vec3(0.32, 0.42, 0.88);
  if (species == 3) return vec3(0.88, 0.22, 0.07);
  return vec3(0.82, 0.46, 0.66);
}
vec3 centreColor(int species) {
  if (species == 0) return vec3(0.92, 0.7, 0.1);
  if (species == 3) return vec3(0.08, 0.06, 0.05);
  return petalColor(species) * 0.75;
}
float petalCount(int species) {
  if (species == 0) return 14.0;
  if (species == 1) return 5.0;
  if (species == 2) return 9.0;
  if (species == 3) return 4.0;
  return 22.0;
}
`;

const flowerFragmentShader = /* glsl */ `
${PLANT_FRAGMENT_HEAD}
${FLOWER_COLORS_GLSL}

void main() {
  float t = vPart.x;
  int species = int(vVariant.x + 0.5);
  if (vPart.z < 0.5) {
    // Stem and leaves.
    vec3 albedo = srgbToLinear(vec3(0.16, 0.3, 0.06));
    gl_FragColor = finalColor(shadePlant(albedo, vNormal, t * 0.8, 0.4, 0.6), TAG_WORLD);
    return;
  }
  // Head: petals radiate round the centre; each petal is wide at the middle and round at the tip.
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float angle = atan(p.y, p.x);
  float count = petalCount(species);
  float petal = abs(cos(angle * count * 0.5));
  float edge = species == 4 ? 0.75 + 0.25 * petal : 0.5 + 0.5 * pow(petal, species == 0 ? 0.6 : 0.35);
  float coverage = smoothstep(edge + 0.04, edge - 0.04, r);
  if (foliageCoverageDiscard(coverage)) discard;
  float centre = species == 4 ? 0.0 : smoothstep(0.34, 0.26, r);
  vec3 albedo = srgbToLinear(mix(petalColor(species), centreColor(species), centre));
  albedo *= 0.85 + 0.3 * vPart.y;
  // Petals curve up from the centre: tilt the normal outward a little along the radius.
  vec3 n = normalize(vNormal + 0.35 * vec3(p.x, 0.0, p.y));
  gl_FragColor = finalColor(shadePlant(albedo, n, 1.0, 0.25, 0.5), TAG_WORLD);
}
`;

const fernFragmentShader = /* glsl */ `
${PLANT_FRAGMENT_HEAD}

void main() {
  float t = vPart.x;
  float across = vUv.x * 2.0 - 1.0;
  // Pinnate frond: a midrib with leaflets angled toward the tip, widest a third of the way out.
  float envelope = pow(sin(3.14159 * clamp(t * 1.05, 0.0, 1.0)), 0.7) * (1.0 - 0.35 * t);
  float along = fract(t * 15.0 - abs(across) * 0.9);
  float leaflet = envelope * (1.0 - pow(abs(along * 2.0 - 1.0), 2.0));
  float rib = smoothstep(0.1, 0.06, abs(across));
  float width = fwidth(across) + 0.02;
  float coverage = max(smoothstep(leaflet + width, leaflet - width, abs(across)), rib) * step(0.04, t);
  if (foliageCoverageDiscard(coverage)) discard;
  vec3 albedo = srgbToLinear(mix(vec3(0.14, 0.26, 0.05), vec3(0.3, 0.44, 0.1), t * (0.6 + 0.4 * vPart.y)));
  albedo *= 0.8 + 0.4 * vVariant.y;
  gl_FragColor = finalColor(shadePlant(albedo, vNormal, 0.35 + 0.65 * t, 0.35, 1.0), TAG_WORLD);
}
`;

// ---------------------------------------------------------------------------------------------
// Rocks

const ROCK_NOISE_GLSL = /* glsl */ `
float rockHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float rockNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(rockHash(i), rockHash(i + vec3(1, 0, 0)), u.x), mix(rockHash(i + vec3(0, 1, 0)), rockHash(i + vec3(1, 1, 0)), u.x), u.y),
    mix(mix(rockHash(i + vec3(0, 0, 1)), rockHash(i + vec3(1, 0, 1)), u.x), mix(rockHash(i + vec3(0, 1, 1)), rockHash(i + vec3(1, 1, 1)), u.x), u.y),
    u.z);
}
`;

const rockVertexShader = /* glsl */ `
${LIGHTING_GLSL}
uniform vec4 uFade;
uniform float uSmallRockReach;
${WIND_GLSL}
${ROCK_NOISE_GLSL}

attribute vec4 aBase;    // x, y, z, yaw
attribute vec4 aParams;  // size, squash, tilt seed, seed

varying vec3 vWorldPos;
varying vec3 vLocal;
varying float vSeed;
varying float vSize;

void main() {
  float size = aParams.x;
  float distance = length(aBase.xz - cameraPosition.xz);
  // Stones vanish (into the ground) long before boulders: below a pixel they only cost.
  float reach = size < ${ROCK_VERGE.smallMax.toFixed(2)} ? uSmallRockReach : uFade.w;
  float fade = uPass == PASS_SHADOW ? 1.0 : layerFade(distance) * (1.0 - smoothstep(reach * 0.8, reach, distance));
  if (fade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float seed = aParams.w;
  // Every rock is the same sphere, lumped by noise seeded per rock and flattened into a slab.
  vec3 dir = normalize(position);
  float lump = 0.28 * rockNoise(dir * 1.6 + seed * 37.0) + 0.12 * rockNoise(dir * 3.7 + seed * 11.0);
  vec3 local = dir * (0.78 + lump);
  local.y *= aParams.y;
  local.y = max(local.y, -0.35);
  vLocal = local;
  local *= size * (0.2 + 0.8 * fade);
  // A random lean, so the strata of neighbouring rocks do not line up.
  float lean = (aParams.z - 0.5) * 0.5;
  local = vec3(local.x, local.y * cos(lean) - local.z * sin(lean), local.y * sin(lean) + local.z * cos(lean));
  vec3 worldPos = aBase.xyz + rotateYaw(local, aBase.w);
  vWorldPos = worldPos;
  vSeed = seed;
  vSize = size;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const rockFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${ROCK_NOISE_GLSL}

varying vec3 vWorldPos;
varying vec3 vLocal;
varying float vSeed;
varying float vSize;

void main() {
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }
  // Faceted normals from the surface itself: crisp breaks between the low-poly faces read as
  // fractured stone.
  vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  vec3 p = vLocal * 2.3 + vSeed * 19.0;
  float grain = rockNoise(p * 3.0);
  float blotch = rockNoise(p * 0.9);
  float crack = smoothstep(0.08, 0.0, abs(rockNoise(p * 1.7 + 3.0) - 0.5));
  // Granite greys, some warmer; weathered, with pale lichen rosettes and moss on top.
  vec3 stone = mix(vec3(0.34, 0.33, 0.30), vec3(0.42, 0.38, 0.32), fract(vSeed * 5.7));
  vec3 albedo = srgbToLinear(stone * (0.72 + 0.36 * blotch) * (0.88 + 0.24 * grain));
  albedo *= 1.0 - 0.45 * crack;
  float lichen = smoothstep(0.72, 0.78, rockNoise(p * 2.4 + 7.0));
  albedo = mix(albedo, srgbToLinear(vec3(0.62, 0.6, 0.44)), lichen * 0.7);
  float mossy = smoothstep(0.45, 0.85, n.y + 0.35 * (blotch - 0.5)) * smoothstep(0.3, 0.6, rockNoise(p * 1.3 + 5.0) + 0.15);
  albedo = mix(albedo, srgbToLinear(vec3(0.17, 0.25, 0.06)) * (0.8 + 0.4 * grain), mossy * 0.85);
  // Grass and soil shade the foot of the rock.
  float foot = smoothstep(-0.35, 0.25, vLocal.y);
  float occlusion = mix(0.4, 1.0, foot) * (1.0 - 0.4 * crack);
  vec3 color = shadeDiffuse(albedo, n, vWorldPos + n * 0.05, occlusion);
  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

// ---------------------------------------------------------------------------------------------
// Geometry. Every plant is built in a unit frame: height 1 (scaled by the instance size) and a
// footprint of about a metre or less (scaled by the instance width).

function finishGeometry(positions, normals, uvs, parts, indices) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(parts, 3));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * A tuft of curved, tapering blades leaning out from a small footprint. Each blade is a strip of
 * `segments` quads ending in a point.
 */
export function createGrassClumpGeometry({ blades, segments, seed, footprint = 0.13, bladeWidth = 0.03 }) {
  const rng = createRng(seed);
  const positions = [];
  const normals = [];
  const uvs = [];
  const parts = [];
  const indices = [];
  for (let b = 0; b < blades; b++) {
    const angle = rng() * Math.PI * 2;
    const radius = footprint * Math.sqrt(rng());
    const baseX = Math.cos(angle) * radius;
    const baseZ = Math.sin(angle) * radius;
    const height = 0.55 + 0.45 * rng();
    // Outer blades lean further out; every blade also curls a little sideways.
    const leanAngle = angle + (rng() - 0.5) * 1.2;
    const lean = (0.12 + 0.35 * rng() * (0.4 + radius / footprint)) * height;
    const leanX = Math.cos(leanAngle);
    const leanZ = Math.sin(leanAngle);
    const face = leanAngle + Math.PI / 2 + (rng() - 0.5) * 0.8;
    const sideX = Math.cos(face);
    const sideZ = Math.sin(face);
    const width = bladeWidth * (0.7 + 0.6 * rng());
    const random = rng();
    const first = positions.length / 3;
    const pointAt = (t) => [baseX + leanX * lean * t * t, height * (t - 0.18 * t * t * (lean / height)), baseZ + leanZ * lean * t * t];
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const [x, y, z] = pointAt(t);
      const halfWidth = s === segments ? 0 : 0.5 * width * (1 - t ** 1.6);
      // Normal: perpendicular to the blade's side and its direction of growth.
      const [nx0, ny0, nz0] = pointAt(Math.min(t + 0.05, 1));
      const [px, py, pz] = pointAt(Math.max(t - 0.05, 0));
      const tx = nx0 - px;
      const ty = ny0 - py;
      const tz = nz0 - pz;
      // cross(side, tangent) with side = (sideX, 0, sideZ).
      const nx = -sideZ * ty;
      const ny = sideZ * tx - sideX * tz;
      const nz = sideX * ty;
      const nLength = Math.hypot(nx, ny, nz) || 1;
      const count = s === segments ? 1 : 2;
      for (let side = 0; side < count; side++) {
        const offset = count === 1 ? 0 : side === 0 ? -halfWidth : halfWidth;
        positions.push(x + sideX * offset, y, z + sideZ * offset);
        normals.push(nx / nLength, ny / nLength, nz / nLength);
        uvs.push(count === 1 ? 0.5 : side, t);
        parts.push(t, random, 0);
      }
    }
    for (let s = 0; s < segments; s++) {
      const a = first + s * 2;
      if (s === segments - 1) {
        indices.push(a, a + 1, a + 2);
      } else {
        indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
    }
  }
  return finishGeometry(positions, normals, uvs, parts, indices);
}

/** A few flowers on thin stems with a pair of leaves, each head two crossed petal discs. */
function createFlowerClusterGeometry(seed) {
  const rng = createRng(seed);
  const positions = [];
  const normals = [];
  const uvs = [];
  const parts = [];
  const indices = [];
  const quad = (corners, normal, part) => {
    const first = positions.length / 3;
    const uvCorners = [[0, 0], [1, 0], [1, 1], [0, 1]];
    corners.forEach((corner, k) => {
      positions.push(...corner);
      normals.push(...normal);
      uvs.push(...uvCorners[k]);
      parts.push(...part[k]);
    });
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };
  const flowers = 4;
  for (let f = 0; f < flowers; f++) {
    const angle = rng() * Math.PI * 2;
    const radius = 0.16 * Math.sqrt(rng());
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const height = 0.55 + 0.45 * rng();
    const random = rng();
    const tipX = x + (rng() - 0.5) * 0.08;
    const tipZ = z + (rng() - 0.5) * 0.08;
    // Stem: a thin ribbon facing a random way.
    const face = rng() * Math.PI;
    const sx = Math.cos(face) * 0.006;
    const sz = Math.sin(face) * 0.006;
    quad(
      [[x - sx, 0, z - sz], [x + sx, 0, z + sz], [tipX + sx, height, tipZ + sz], [tipX - sx, height, tipZ - sz]],
      [-Math.sin(face), 0, Math.cos(face)],
      [[0, random, 0], [0, random, 0], [1, random, 0], [1, random, 0]],
    );
    // Two leaves at the foot.
    for (let l = 0; l < 2; l++) {
      const leafAngle = face + l * Math.PI + (rng() - 0.5);
      const lx = Math.cos(leafAngle);
      const lz = Math.sin(leafAngle);
      const len = 0.12 + 0.08 * rng();
      quad(
        [[x - lz * 0.015, 0, z + lx * 0.015], [x + lz * 0.015, 0, z - lx * 0.015], [x + lx * len + lz * 0.01, 0.18 * height, z + lz * len - lx * 0.01], [x + lx * len - lz * 0.01, 0.18 * height, z + lz * len + lx * 0.01]],
        [0, 1, 0],
        [[0, random, 0], [0, random, 0], [0.4, random, 0], [0.4, random, 0]],
      );
    }
    // Head: one disc tipped toward the sky, one standing across it so it reads from the side.
    const size = 0.045 + 0.025 * rng();
    const tilt = 0.45 + 0.3 * rng();
    const yaw = rng() * Math.PI * 2;
    for (let d = 0; d < 2; d++) {
      const pitch = d === 0 ? tilt : tilt + Math.PI / 2;
      const yawD = yaw + d * 0.9;
      const ux = [Math.cos(yawD), 0, -Math.sin(yawD)];
      const v0 = [Math.sin(yawD), 0, Math.cos(yawD)];
      // v rotated up by `pitch` around u: lies in the plane of the disc.
      const vx = [v0[0] * Math.cos(pitch), Math.sin(pitch), v0[2] * Math.cos(pitch)];
      const n = [
        ux[1] * vx[2] - ux[2] * vx[1],
        ux[2] * vx[0] - ux[0] * vx[2],
        ux[0] * vx[1] - ux[1] * vx[0],
      ];
      const corner = (a, b) => [tipX + (ux[0] * a + vx[0] * b) * size, height + (ux[1] * a + vx[1] * b) * size, tipZ + (ux[2] * a + vx[2] * b) * size];
      quad([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], n[1] < 0 ? n.map((v) => -v) : n, [
        [1, random, 1], [1, random, 1], [1, random, 1], [1, random, 1],
      ]);
    }
  }
  return finishGeometry(positions, normals, uvs, parts, indices);
}

/** Fronds arching out from a crown; the leaflets are cut out in the fragment shader. */
function createFernGeometry(seed) {
  const rng = createRng(seed);
  const positions = [];
  const normals = [];
  const uvs = [];
  const parts = [];
  const indices = [];
  const fronds = 7;
  const segments = 6;
  for (let f = 0; f < fronds; f++) {
    const angle = (f / fronds) * Math.PI * 2 + (rng() - 0.5) * 0.6;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const length = 0.75 + 0.3 * rng();
    const rise = 0.55 + 0.35 * rng();
    const width = 0.2 + 0.06 * rng();
    const random = rng();
    const first = positions.length / 3;
    // Side vector across the frond, tipped so the frond is not quite flat.
    const sx = -dz;
    const sz = dx;
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const out = length * t;
      const up = length * (rise * t * 1.6 - 1.25 * t * t * rise);
      const cx = dx * out;
      const cz = dz * out;
      const tangentOut = length;
      const tangentUp = length * rise * (1.6 - 2.5 * t);
      // Normal = side x tangent, pointing up for a frond lying out.
      const nx = -dx * tangentUp;
      const ny = tangentOut;
      const nz = -dz * tangentUp;
      const nLength = Math.hypot(nx, ny, nz);
      for (let side = 0; side < 2; side++) {
        const offset = (side === 0 ? -0.5 : 0.5) * width;
        positions.push(cx + sx * offset, up + Math.abs(offset) * 0.15, cz + sz * offset);
        normals.push(nx / nLength, ny / nLength, nz / nLength);
        uvs.push(side, t);
        parts.push(t, random, 0);
      }
    }
    for (let s = 0; s < segments; s++) {
      const a = first + s * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  return finishGeometry(positions, normals, uvs, parts, indices);
}

function createRockGeometry() {
  const source = new THREE.IcosahedronGeometry(1, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', source.getAttribute('position'));
  geometry.setIndex(source.getIndex() ?? [...Array(source.getAttribute('position').count).keys()]);
  return geometry;
}

// ---------------------------------------------------------------------------------------------

function addInstanceAttributes(geometry) {
  for (const name of ['aBase', 'aParams']) {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
  }
  geometry.instanceCount = 0;
}

/**
 * Packs `count` records of 8 floats into the geometry's aBase / aParams. The buffers grow (and
 * are then re-created by three.js) only when a larger set than ever before is needed.
 */
function uploadRecords(geometry, records, count) {
  const base = geometry.getAttribute('aBase');
  const params = geometry.getAttribute('aParams');
  if (base.count < count) {
    const capacity = Math.ceil(count * 1.25);
    for (const name of ['aBase', 'aParams']) {
      geometry.getAttribute(name).dispose?.();
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
    }
    return uploadRecords(geometry, records, count);
  }
  const baseArray = base.array;
  const paramsArray = params.array;
  for (let i = 0; i < count; i++) {
    const r = i * RECORD_FLOATS;
    baseArray[i * 4] = records[r];
    baseArray[i * 4 + 1] = records[r + 1];
    baseArray[i * 4 + 2] = records[r + 2];
    baseArray[i * 4 + 3] = records[r + 3];
    paramsArray[i * 4] = records[r + 4];
    paramsArray[i * 4 + 1] = records[r + 5];
    paramsArray[i * 4 + 2] = records[r + 6];
    paramsArray[i * 4 + 3] = records[r + 7];
  }
  for (const attribute of [base, params]) {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, Math.max(count, 1) * 4);
    attribute.needsUpdate = true;
  }
  geometry.instanceCount = count;
}

function plantMaterial(fragmentShader, fade) {
  return new THREE.ShaderMaterial({
    uniforms: withShared({ uFade: { value: new THREE.Vector4(...fade) } }),
    vertexShader: `${PLANT_VERTEX_HEAD}\n${PLANT_VERTEX_BODY}`,
    fragmentShader,
    side: THREE.DoubleSide,
  });
}

// Cells generated per frame and layer, at about 0.05 ms each: enough to keep ahead of the car at
// full speed (a few cells a frame), small enough that crossing into a new cell never hitches.
// After a teleport the cover fills in over a second or so, nearest cells first.
const CELLS_PER_UPDATE = { near: 12, far: 6, rocks: 6 };

/** Draw order for alpha-tested ground cover and canopy, after the other opaque geometry. */
export const FOLIAGE_RENDER_ORDER = 10;

function instancedMesh(name, geometry, material, layers = []) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  // Alpha-tested foliage is the costliest thing per pixel: drawn after the solid scene, most of
  // what hides behind the car, trees and buildings is rejected by the depth test unshaded.
  mesh.renderOrder = FOLIAGE_RENDER_ORDER;
  for (const layer of layers) mesh.layers.enable(layer);
  return mesh;
}

/**
 * A group that runs `beforeRender` whenever the renderer refreshes the scene's world matrices,
 * which it does at the start of every render() call, before any object is culled or uploaded.
 * Instance buffers rewritten there are uploaded with the same frame; rewritten in a mesh's
 * onBeforeRender (after the upload) they would be drawn stale for a frame.
 */
class FrameHookGroup extends THREE.Group {
  beforeRender = null;

  updateMatrixWorld(force) {
    this.beforeRender?.();
    super.updateMatrixWorld(force);
  }
}

// Fade distances [grow in from, fully grown at, start to go at, gone at], metres from the camera.
const NEAR_FADE = [-2, -1, PLANT_LAYERS.near.radius - 14, PLANT_LAYERS.near.radius - 4];
const FAR_FADE = [PLANT_LAYERS.near.radius - 20, PLANT_LAYERS.near.radius - 8, PLANT_LAYERS.far.radius - 26, PLANT_LAYERS.far.radius - 6];
const ROCK_FADE = [-2, -1, ROCK_LAYER.radius - 50, ROCK_LAYER.radius - 10];
const SMALL_ROCK_REACH = 95;

/**
 * @param {object} site
 * @param {(x:number, z:number) => number} site.heightAt
 * @param {(x:number, z:number) => number} site.roadDistanceAt
 * @param {number} site.halfWidth road half width
 * @param {(x:number, z:number) => boolean} [site.exclude] no ground cover (town, water, tunnels)
 * @param {(x:number, z:number) => boolean} [site.meadow] kept-open meadow
 */
export function createGroundCover(site) {
  const group = new FrameHookGroup();
  group.name = 'groundCover';

  const layers = [
    {
      name: 'near',
      layer: PLANT_LAYERS.near,
      fade: NEAR_FADE,
      geometries: [
        createGrassClumpGeometry({ blades: 11, segments: 3, seed: 5 }),
        createFlowerClusterGeometry(7),
        createFernGeometry(9),
      ],
    },
    {
      name: 'far',
      layer: PLANT_LAYERS.far,
      fade: FAR_FADE,
      geometries: [
        createGrassClumpGeometry({ blades: 7, segments: 2, seed: 15, footprint: 0.16, bladeWidth: 0.04 }),
        createFlowerClusterGeometry(17),
        createFernGeometry(19),
      ],
    },
  ];
  const fragmentShaders = [grassFragmentShader, flowerFragmentShader, fernFragmentShader];
  const kindNames = ['grass', 'flowers', 'ferns'];

  const sets = [];
  for (const { name, layer, fade, geometries } of layers) {
    const field = new CellField({
      cellSize: layer.cellSize,
      radius: layer.radius,
      kinds: PLANT_KIND_COUNT,
      generate: (ix, iz) => scatterPlantCell(ix, iz, layer, site),
      cosHalfAngle: Math.cos((105 * Math.PI) / 180),
      nearRadius: 14,
      budget: CELLS_PER_UPDATE[name],
    });
    const meshes = geometries.map((geometry, kind) => {
      addInstanceAttributes(geometry);
      return instancedMesh(`groundCover:${name}:${kindNames[kind]}`, geometry, plantMaterial(fragmentShaders[kind], fade));
    });
    sets.push({ field, meshes });
  }

  const rockGeometry = createRockGeometry();
  addInstanceAttributes(rockGeometry);
  const rockMaterial = new THREE.ShaderMaterial({
    uniforms: withShared({
      uFade: { value: new THREE.Vector4(...ROCK_FADE) },
      uSmallRockReach: { value: SMALL_ROCK_REACH },
    }),
    vertexShader: rockVertexShader,
    fragmentShader: rockFragmentShader,
  });
  // Boulders throw real shadows across the grass; they are few enough to be cheap casters.
  const rockMesh = instancedMesh('groundCover:rocks', rockGeometry, rockMaterial, [LAYER.SHADOW_CASTER]);
  const rockField = new CellField({
    cellSize: ROCK_LAYER.cellSize,
    radius: ROCK_LAYER.radius,
    kinds: 1,
    generate: (ix, iz) => scatterRockCell(ix, iz, ROCK_LAYER, site),
    cosHalfAngle: Math.cos((110 * Math.PI) / 180),
    nearRadius: 40,
    budget: CELLS_PER_UPDATE.rocks,
  });
  sets.push({ field: rockField, meshes: [rockMesh] });

  for (const set of sets) group.add(...set.meshes);

  let scratch = new Float32Array(0);
  function repack(set) {
    set.meshes.forEach((mesh, kind) => {
      const count = set.field.count(kind);
      if (scratch.length < count * RECORD_FLOATS) scratch = new Float32Array(Math.ceil(count * 1.25) * RECORD_FLOATS);
      set.field.pack(kind, scratch);
      uploadRecords(mesh.geometry, scratch, count);
    });
  }

  /** Re-centres every ring on (x, z), facing (forwardX, forwardZ). */
  function update(x, z, forwardX, forwardZ) {
    for (const set of sets) {
      if (set.field.update(x, z, forwardX, forwardZ)) repack(set);
    }
  }

  // Driven from the car's own matrix, so the integrator only has to add the group to the scene.
  // Between cell crossings an update is a key comparison per ring.
  const carMatrix = new THREE.Matrix4();
  group.beforeRender = () => {
    carMatrix.copy(sharedUniforms.uCarMatrixInv.value).invert();
    const e = carMatrix.elements;
    // Column 2 is the car's +z (forward) axis in world space.
    update(e[12], e[14], e[8], e[10]);
  };

  function instanceCounts() {
    const counts = {};
    for (const set of sets) {
      for (const mesh of set.meshes) counts[mesh.name] = mesh.geometry.instanceCount;
    }
    return counts;
  }

  return { group, update, instanceCounts };
}

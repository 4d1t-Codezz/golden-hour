import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { fbm2, smoothstep } from './vegetationNoise.js';
import { FOLIAGE_SAMPLING_GLSL } from './vegetation.js';
import { FOLIAGE_RENDER_ORDER } from './groundCover.js';

/**
 * The forest beyond the trees: a canopy shell over the hillsides out to the edge of the world.
 *
 * The billboard trees (vegetation.js) are too sparse at a distance to read as forest, so the far
 * hills looked bare. This is one mesh that follows the terrain at canopy height wherever forest
 * would grow. The fragment shader marches the view ray down into a layer of spruce cones and
 * broadleaf domes, so the crowns stand up, overlap and break the skyline, with deep shade between
 * them and ragged edges where the forest thins out. Crowns fade in one by one with distance from
 * the camera, so close up only the real trees show. Only the top of the shell is drawn: from
 * below it would read as a flat ceiling.
 */

export const FAR_FOREST = Object.freeze({
  // Grid spacing of the shell, metres. The crowns come from the shader, not the mesh.
  spacing: 30,
  // Keeps clear of the road and its belt of real trees and billboards.
  roadClear: 34,
  roadFull: 70,
  // Canopy height range, metres above the ground.
  canopyMin: 13,
  canopyMax: 22,
  // Trees thin out above this altitude and stop at the treeline.
  treelineStart: 230,
  treeline: 310,
  // Gradient where the ground is too steep for a closed canopy (cliffs, rock faces).
  steepStart: 0.65,
  steepEnd: 1.0,
  // Open shore round the lake, metres beyond the open water's bounding radius. The lake meadow
  // itself reaches much further, but only to keep the near view to the lake free of trees; the
  // canopy only shows far from the camera, so the far shores and hills can stay wooded.
  shoreMeadow: 150,
  // Distance from the camera over which the shell rises out of the ground.
  growStart: 110,
  growEnd: 240,
});

const SEED = 811;

/**
 * Canopy cover in [0, 1] at (x, z): closed forest except near the road, on cliffs, above the
 * treeline, in open water and on kept-open ground, with natural glades. Exported for tests.
 */
export function forestCover(x, z, { roadDistance, height, slope, open, waterLevel = -Infinity }) {
  if (open) return 0;
  if (height < waterLevel + 1.5) return 0;
  const road = smoothstep(FAR_FOREST.roadClear, FAR_FOREST.roadFull, roadDistance);
  const steep = 1 - smoothstep(FAR_FOREST.steepStart, FAR_FOREST.steepEnd, slope);
  const altitude = 1 - smoothstep(FAR_FOREST.treelineStart, FAR_FOREST.treeline, height);
  // Glades and hay meadows break the cover, so the hills do not read as one green carpet.
  const glade = 1 - 0.9 * smoothstep(0.6, 0.7, fbm2(x / 240, z / 240, 3, SEED));
  return road * steep * altitude * glade;
}

const vertexShader = /* glsl */ `
${LIGHTING_GLSL}

uniform vec2 uGrow;

attribute float aCover;
attribute float aCanopy;

varying vec3 vWorldPos;
varying vec3 vShellNormal;
varying float vCover;
varying float vGrow;

void main() {
  // The canopy rises over the first half of the cover ramp, so a forest edge slopes up from the
  // ground like the young trees at a real edge; bare ground keeps the shell below the terrain.
  float lift = aCover > 0.01 ? aCanopy * smoothstep(0.0, 0.6, aCover) - 1.5 : -10.0;
  vec3 worldPos = position + vec3(0.0, lift, 0.0);
  vWorldPos = worldPos;
  vShellNormal = normal;
  vCover = aCover;
  vGrow = smoothstep(uGrow.x, uGrow.y, length(worldPos.xz - cameraPosition.xz));
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${FOLIAGE_SAMPLING_GLSL}

varying vec3 vWorldPos;
varying vec3 vShellNormal;
varying float vCover;
varying float vGrow;

const float CROWN_CELL = 7.0;
// Depth of the canopy layer below the shell: the floor between the crowns.
const float CANOPY_DEPTH = 12.0;
const int MARCH_STEPS = 8;

vec4 crownHash4(vec2 p) {
  vec4 p4 = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  p4 += dot(p4, p4.wzxy + 33.33);
  return fract((p4.xxyz + p4.yzzw) * p4.zywx);
}

float crownHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(crownHash(i), crownHash(i + vec2(1, 0)), u.x), mix(crownHash(i + vec2(0, 1)), crownHash(i + vec2(1, 1)), u.x), u.y);
}

// The crown whose surface is highest above p, as depth below the shell. Crowns are spruce cones
// or broadleaf domes on a jittered grid; they drop out at random where the cover is thin, and
// fade in one by one with distance, where the real trees and billboards near the camera end.
struct Crown {
  float depth;
  vec2 offset;
  float radius;
  float height;
  float id;
  float conifer;
};

// Crown centres sit in the middle 60% of their cell and reach at most 0.65 of a cell, so only the
// 2x2 cells nearest to p can cover it.
Crown canopyAt(vec2 p, float coniferShare) {
  Crown best = Crown(CANOPY_DEPTH, vec2(0.0), 1.0, 1.0, -1.0, 0.0);
  vec2 cell = floor(p / CROWN_CELL - 0.5);
  for (int j = 0; j <= 1; j++) {
    for (int i = 0; i <= 1; i++) {
      vec2 c = cell + vec2(float(i), float(j));
      // x, y: position in the cell; z: size and presence where the cover is thin; w: identity.
      vec4 h = crownHash4(c);
      if (h.z > vCover * 1.15 || fract(h.w * 17.31) > vGrow * 1.1) continue;
      float id = h.w;
      float conifer = step(id, coniferShare);
      float radius = CROWN_CELL * mix(0.42, 0.65, h.z) * (1.0 - 0.2 * conifer);
      vec2 o = p - (c + 0.2 + 0.6 * h.xy) * CROWN_CELL;
      float d = length(o) / radius;
      if (d >= 1.0) continue;
      float height = radius * mix(1.1, 2.6, conifer);
      float profile = conifer > 0.5 ? d : 1.0 - sqrt(1.0 - d * d);
      // Smaller trees stand lower in the canopy.
      float depth = (1.0 - h.z) * 4.0 + height * profile;
      if (depth < best.depth) best = Crown(depth, o, radius, height, id, conifer);
    }
  }
  return best;
}

void main() {
  if (vCover < 0.06 || vGrow < 0.01) discard;
  vec3 up = normalize(vShellNormal);
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  vec2 p = vWorldPos.xz;
  // Crowns resolve while a crown spans a few pixels; further out the canopy is shaded as a
  // rough average, which keeps distant hills from shimmering.
  float footprint = length(fwidth(p));
  float detail = 1.0 - smoothstep(0.25, 0.6, footprint / CROWN_CELL);

  // Mixed woodland: dark spruce, mid-green beech and oak, the odd pale birch, with regional
  // drifts in the mix so the slopes are not uniformly tinted.
  float region = valueNoise(p / 260.0 + 3.0);
  float coniferShare = 0.3 + 0.45 * region;
  vec3 spruce = vec3(0.09, 0.15, 0.08);
  // Kept olive rather than lime: in the low warm sun saturated greens read as plastic domes.
  vec3 broadleaf = vec3(0.17, 0.245, 0.095);
  vec3 birch = vec3(0.27, 0.31, 0.14);
  vec3 averageAlbedo = srgbToLinear(mix(broadleaf, spruce, coniferShare) * 0.8);

  vec3 n = up;
  vec3 albedo = averageAlbedo;
  float occlusion = 0.7;
  float sunAccess = 0.6;
  float coverage = smoothstep(0.1, 0.5, vCover) * vGrow;

  // How steeply the view ray sinks into the shell: 0 when it skims the canopy top.
  vec2 slope = -up.xz / up.y;
  float sink = dot(slope, viewDir.xz) - viewDir.y;
  // A canopy top at eye level and close by (the gorge beside the bridge deck) is seen exactly
  // edge-on, where neither the crown march nor the averaged canopy works: it drew a flat dark
  // sheet across the view. Fading it out there shows the land and trees behind instead; distant
  // forest seen at a glancing angle keeps its solid band.
  float grazingFade = max(smoothstep(0.03, 0.2, sink), smoothstep(350.0, 700.0, length(vWorldPos - cameraPosition)));
  coverage *= grazingFade;

  if (detail > 0.0) {
    // Relief: march the view ray down through the canopy layer until it meets a crown, so the
    // crowns stand up, hide the ones behind them and break the skyline. Heights are relative to
    // the shell, treated as a plane through this fragment.
    float along = length(viewDir.xz);
    float dt = min(1.5 / max(sink, 1e-3), 1.6 / max(along, 1e-3));
    float t = 0.0;
    Crown crown = canopyAt(p, coniferShare);
    bool hit = crown.depth <= 0.0;
    for (int i = 0; i < MARCH_STEPS && !hit; i++) {
      t += dt;
      crown = canopyAt(p + viewDir.xz * t, coniferShare);
      hit = t * sink >= crown.depth;
    }
    if (hit && t > 0.0) {
      float lo = t - dt;
      float hi = t;
      for (int i = 0; i < 2; i++) {
        float mid = 0.5 * (lo + hi);
        Crown probe = canopyAt(p + viewDir.xz * mid, coniferShare);
        if (mid * sink >= probe.depth) {
          hi = mid;
          crown = probe;
        } else {
          lo = mid;
        }
      }
      t = hi;
    }
    float depth = min(t * max(sink, 0.0), CANOPY_DEPTH);
    // A ray that reaches the floor sees deep shade where the cover is closed and the ground where
    // it is thin. One that runs out of steps in a gap high in the canopy passes to the sky: at a
    // ridge, seen edge-on, that breaks the skyline into crowns.
    bool onCrown = hit && crown.id >= 0.0;
    float closed = smoothstep(0.55, 0.8, vCover) * vGrow;
    float detailCoverage = onCrown ? 1.0 : hit ? closed : 0.0;

    vec3 crownAlbedo = averageAlbedo * 0.35;
    vec3 crownNormal = up;
    float crownRim = 0.0;
    if (onCrown) {
      float d = length(crown.offset) / crown.radius;
      vec2 outward = crown.offset / max(length(crown.offset), 1e-3);
      float steepness = crown.conifer > 0.5
        ? crown.height / crown.radius
        : crown.height / crown.radius * d / max(sqrt(1.0 - d * d), 0.2);
      crownNormal = normalize(vec3(outward.x * steepness, 1.0, outward.y * steepness) + up - vec3(0.0, 1.0, 0.0));
      // Leaf clumps a metre or two across break up each crown, so it reads as foliage rather
      // than a smooth dome.
      vec2 q = p + viewDir.xz * t;
      float clumps = 0.6 * valueNoise(q * 0.8 + crown.id * 31.0) + 0.4 * valueNoise(q * 2.1 + crown.id * 17.0);
      crownNormal = normalize(crownNormal + 0.75 * vec3(clumps - 0.5, 0.0, valueNoise(q * 1.3 + 9.0) - 0.5));
      crownRim = d * d;
      vec3 tint = crown.conifer > 0.5 ? spruce : fract(crown.id * 7.3) < 0.15 ? birch : broadleaf;
      crownAlbedo = srgbToLinear(tint * (0.8 + 0.4 * fract(crown.id * 13.7)) * (0.65 + 0.7 * clumps));
    }
    // Deep in the canopy little sky reaches and the low sun is blocked by the neighbours; the
    // flanks of each crown are shaded by its own outer leaves.
    float detailOcclusion = mix(1.0, 0.25, smoothstep(0.0, CANOPY_DEPTH, depth)) * mix(1.0, 0.55, crownRim);
    float detailSun = 1.0 - smoothstep(1.5, 8.0, depth);

    // Over flat ground seen at a glancing angle the march is too short to reach the crowns' sides,
    // so it gives way to the averaged canopy there, a solid band as distant forest is.
    detail *= smoothstep(0.04, 0.12, sink);
    n = normalize(mix(up, crownNormal, detail));
    albedo = mix(averageAlbedo, crownAlbedo, detail);
    occlusion = mix(occlusion, detailOcclusion, detail);
    sunAccess = mix(sunAccess, detailSun, detail);
    coverage = mix(coverage, detailCoverage * grazingFade, detail);
  }
  if (coverage < interleavedGradientNoise(gl_FragCoord.xy)) discard;

  vec3 color = shadeDiffuseSunScaled(albedo, n, vWorldPos, occlusion, sunAccess);
  color += leafTransmission(albedo) * uSunColor * (0.35 * leafTranslucency(viewDir, n) * sunAccess * occlusion);
  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

/**
 * @param {object} options
 * @param {(x:number, z:number) => number} options.heightAt
 * @param {(x:number, z:number) => number} options.roadDistanceAt
 * @param {number} options.extent terrain half-extent
 * @param {(x:number, z:number) => boolean} [options.open] no forest here (town, water, clearings)
 * @param {{ cx: number, cz: number, radius: number, level: number }} [options.lake] its shore stays open
 */
export function createFarForest({ heightAt, roadDistanceAt, extent, open = null, lake = null }) {
  const onShore = (x, z) => lake !== null && Math.hypot(x - lake.cx, z - lake.cz) < lake.radius + FAR_FOREST.shoreMeadow;
  const { spacing } = FAR_FOREST;
  const segments = Math.floor((extent * 2) / spacing);
  const row = segments + 1;
  const origin = -extent + (extent * 2 - segments * spacing) / 2;
  const heights = new Float32Array(row * row);
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) heights[j * row + i] = heightAt(origin + i * spacing, origin + j * spacing);
  }
  const heightOf = (i, j) => heights[Math.min(Math.max(j, 0), segments) * row + Math.min(Math.max(i, 0), segments)];

  const positions = new Float32Array(row * row * 3);
  const normals = new Float32Array(row * row * 3);
  const cover = new Float32Array(row * row);
  const canopy = new Float32Array(row * row);
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      const k = j * row + i;
      const x = origin + i * spacing;
      const z = origin + j * spacing;
      const height = heights[k];
      const dx = (heightOf(i + 1, j) - heightOf(i - 1, j)) / (2 * spacing);
      const dz = (heightOf(i, j + 1) - heightOf(i, j - 1)) / (2 * spacing);
      const normalLength = Math.hypot(dx, 1, dz);
      positions.set([x, height, z], k * 3);
      normals.set([-dx / normalLength, 1 / normalLength, -dz / normalLength], k * 3);
      // The rim of the world is left bare so the shell never overhangs the terrain's edge.
      const rim = Math.max(Math.abs(x), Math.abs(z)) > extent - spacing ? 0 : 1;
      const roadDistance = roadDistanceAt(x, z);
      cover[k] = rim * forestCover(x, z, {
        roadDistance,
        height,
        slope: Math.hypot(dx, dz),
        open: onShore(x, z) || (open ? open(x, z) : false),
        waterLevel: lake ? lake.level : -Infinity,
      });
      canopy[k] = (FAR_FOREST.canopyMin + (FAR_FOREST.canopyMax - FAR_FOREST.canopyMin) * fbm2(x / 90, z / 90, 2, SEED + 1)) *
        (1 - 0.4 * smoothstep(FAR_FOREST.treelineStart - 60, FAR_FOREST.treeline, height));
    }
  }

  // Softened over a few cells, so a single bare or wooded grid point does not raise a spike.
  const smoothCover = blurGrid(cover, row);
  const indices = [];
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      // Quads entirely without cover are never drawn.
      if (smoothCover[a] + smoothCover[b] + smoothCover[c] + smoothCover[d] <= 0) continue;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aCover', new THREE.BufferAttribute(smoothCover, 1));
  geometry.setAttribute('aCanopy', new THREE.BufferAttribute(canopy, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();

  const material = new THREE.ShaderMaterial({
    uniforms: withShared({ uGrow: { value: new THREE.Vector2(FAR_FOREST.growStart, FAR_FOREST.growEnd) } }),
    vertexShader,
    fragmentShader,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'farForest';
  // Drawn after the solid scene so the near trees and hills reject most hidden canopy unshaded.
  mesh.renderOrder = FOLIAGE_RENDER_ORDER;
  // The reflection probe sees the wooded hills too, so the paint does not mirror bare ones.
  mesh.layers.enable(LAYER.PROBE);
  return { mesh };
}

/** 3x3 binomial blur of a square grid of `row` x `row` values; edges clamp. */
export function blurGrid(values, row) {
  const out = new Float32Array(values.length);
  const weights = [1, 2, 1];
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      let sum = 0;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = Math.min(Math.max(j + dj, 0), row - 1);
        for (let di = -1; di <= 1; di++) {
          const ii = Math.min(Math.max(i + di, 0), row - 1);
          sum += weights[di + 1] * weights[dj + 1] * values[jj * row + ii];
        }
      }
      out[j * row + i] = sum / 16;
    }
  }
  return out;
}

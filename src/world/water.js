import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';

/**
 * Open water: the lake inside the loop and the river under the bridge (track.water). One flat
 * surface at the water level, meshed only where the carved bed lies below it; the terrain hides
 * the rest. The shader blends it over the bed: clear at the shore, dark and reflective offshore,
 * with drifting ripples (flowing downstream on the river), sky reflection and the sun's glitter.
 */

export const WATER = Object.freeze({
  /** Lake grid cell (metres); each vertex carries the depth of water over the bed beneath it. */
  lakeCell: 6,
  /** River ribbon: stations along the centre-line and vertices across it. */
  riverStep: 6,
  riverAcross: 8,
});

const vertexShader = /* glsl */ `
attribute float aDepth;
attribute vec2 aFlow;
attribute float aRiver;

varying vec3 vWorldPos;
varying float vDepth;
varying vec2 vFlow;
varying float vRiver;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vDepth = aDepth;
  vFlow = aFlow;
  vRiver = aRiver;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}

uniform vec3 uLake; // centre x, centre z, radius

varying vec3 vWorldPos;
varying float vDepth;
varying vec2 vFlow;
varying float vRiver;

const float PI = 3.14159265;

// One octave of ripple slope: noise advected by 'drift', at 'frequency' cycles per metre, faded
// out once it is finer than the pixel so distant water settles into a clean mirror.
vec2 rippleSlope(vec2 p, vec2 drift, float frequency, float amplitude, float footprint) {
  float fade = 1.0 - smoothstep(0.25, 0.6, footprint * frequency);
  return valueNoiseGrad((p - drift * uTime) * frequency).yz * frequency * amplitude * fade;
}

// What the surface mirrors: the hazy sky, and below a low horizon the dark wooded banks.
vec3 waterReflection(vec3 dir, float bankHeight) {
  float up = clamp(dir.y, 0.0, 1.0);
  vec3 sky = mix(hazeColor(dir), uSkyAmbient * 1.35, smoothstep(0.0, 0.45, up));
  vec3 banks = (uSkyAmbient * 0.22 + uSunColor * 0.025) * vec3(0.55, 0.7, 0.45);
  return mix(banks, sky, smoothstep(bankHeight * 0.3, bankHeight, up));
}

void main() {
  // Each body owns its side of the lake circle, so the two never blend over one another.
  bool insideLake = distance(vWorldPos.xz, uLake.xy) < uLake.z;
  if ((vRiver > 0.5) == insideLake) discard;

  vec2 p = vWorldPos.xz;
  float footprint = max(length(fwidth(p)), 1e-4);
  bool isRiver = vRiver > 0.5;
  vec2 flow = isRiver ? normalize(vFlow) : vec2(0.8, 0.6);
  vec2 across = vec2(-flow.y, flow.x);
  // The river's ripples are long across the current and short along it, and run with it.
  vec2 q = isRiver ? vec2(dot(p, flow) * 1.6, dot(p, across)) : p;
  float speed = isRiver ? 1.4 : 0.25;
  vec2 slope = rippleSlope(q, vec2(speed, 0.0), 0.11, 0.45, footprint)
    + rippleSlope(q.yx * vec2(1.0, -1.0), vec2(speed * 0.4, 0.15), 0.37, 0.12, footprint)
    + rippleSlope(q, vec2(speed * 1.3, -0.2), 1.3, 0.025, footprint);
  // Slopes were taken in the ripple frame; turn them back into world x / z.
  if (isRiver) slope = flow * slope.x * 1.6 + across * slope.y;
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

  vec3 toCamera = cameraPosition - vWorldPos;
  vec3 viewDir = normalize(toCamera);
  float NdotV = max(dot(n, viewDir), 1e-3);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);

  float shadow = sunShadow(vWorldPos) * carSunShadow(vWorldPos);
  // A gorge's walls stand higher in the reflection than the lake's distant shores.
  vec3 reflection = waterReflection(reflect(-viewDir, n), isRiver ? 0.32 : 0.1);

  // Sun glitter: GGX on the rippled normal, bright enough to bloom.
  float roughness = 0.08;
  vec3 halfVector = normalize(uSunDir + viewDir);
  float NdotH = max(dot(n, halfVector), 0.0);
  float NdotL = max(dot(n, uSunDir), 0.0);
  float alpha2 = roughness * roughness * roughness * roughness;
  float denom = NdotH * NdotH * (alpha2 - 1.0) + 1.0;
  float distribution = alpha2 / (PI * denom * denom);
  float visibility = 0.25 / max(NdotL * NdotV, 0.05);
  vec3 glint = uSunColor * min(distribution * visibility * fresnel * NdotL, 40.0) * shadow;

  // Light scattered back out of the water body: tea-green in the shallows, near black deep down.
  float depth = max(vDepth, 0.0);
  vec3 deepColor = srgbToLinear(vec3(0.04, 0.085, 0.085));
  vec3 shallowColor = srgbToLinear(vec3(0.2, 0.22, 0.14));
  vec3 bodyColor = mix(deepColor, shallowColor, exp(-depth * 0.6));
  vec3 body = bodyColor * (ambientLightAt(vec3(0.0, 1.0, 0.0), vWorldPos) + uSunColor * 0.35 * shadow);

  // Broken water where the river runs over its shallow edges.
  float foam = isRiver ? (1.0 - smoothstep(0.05, 0.4, depth)) * valueNoise(q * vec2(0.35, 1.2) - vec2(uTime * 1.5, 0.0)) : 0.0;
  body = mix(body, (uSkyAmbient + uSunColor * shadow) * 0.45, foam * 0.3);

  vec3 color = body * (1.0 - fresnel) + reflection * fresnel + glint;
  color = applyFog(color, vWorldPos);

  // Clear in the shallows, so the bed shows through, opaque offshore; reflection always shows.
  float opacity = mix(0.45, 0.96, smoothstep(0.2, 3.0, depth));
  opacity = max(opacity, fresnel);
  opacity *= smoothstep(0.0, 0.5, vDepth);
  gl_FragColor = vec4(finalColor(color, TAG_WORLD).rgb, opacity);
}
`;

/** Depth of water at `level` over the ground at (x, z); negative where the ground is above it. */
function depthAt(level, heightAt, x, z) {
  return level - heightAt(x, z);
}

function waterGeometry(positions, depths, flows, river, indices) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
  geometry.setAttribute('aFlow', new THREE.Float32BufferAttribute(flows, 2));
  geometry.setAttribute('aRiver', new THREE.Float32BufferAttribute(new Array(depths.length).fill(river ? 1 : 0), 1));
  geometry.setIndex(indices);
  return geometry;
}

/** Grid over the lake circle, keeping only cells with a corner over water. */
export function buildLakeGeometry(lake, heightAt) {
  const cell = WATER.lakeCell;
  const cells = Math.ceil((lake.radius * 2) / cell) + 2;
  const x0 = lake.cx - (cells * cell) / 2;
  const z0 = lake.cz - (cells * cell) / 2;
  const positions = [];
  const depths = [];
  const flows = [];
  for (let j = 0; j <= cells; j++) {
    for (let i = 0; i <= cells; i++) {
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      positions.push(x, lake.level, z);
      depths.push(depthAt(lake.level, heightAt, x, z));
      flows.push(0, 0);
    }
  }
  const indices = [];
  const at = (i, j) => j * (cells + 1) + i;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const centre = Math.hypot(x0 + (i + 0.5) * cell - lake.cx, z0 + (j + 0.5) * cell - lake.cz);
      if (centre > lake.radius + cell) continue;
      const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      // Counter-clockwise seen from above (+y): a, d, c then a, c, b.
      for (const tri of [
        [a, d, c],
        [a, c, b],
      ]) {
        if (tri.some((k) => depths[k] > 0)) indices.push(...tri);
      }
    }
  }
  return waterGeometry(positions, depths, flows, false, indices);
}

/** Resamples a polyline to stations about `step` apart: { x, z, tx, tz } with unit tangents. */
function resample(points, step) {
  const stations = [];
  for (let k = 0; k < points.length - 1; k++) {
    const [ax, az] = points[k];
    const [bx, bz] = points[k + 1];
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 1e-6) continue;
    const count = Math.max(1, Math.round(length / step));
    for (let i = 0; i < count; i++) {
      const t = i / count;
      stations.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, tx: (bx - ax) / length, tz: (bz - az) / length });
    }
  }
  const [lx, lz] = points[points.length - 1];
  const last = stations[stations.length - 1];
  stations.push({ x: lx, z: lz, tx: last.tx, tz: last.tz });
  // Average tangents at the joints so the ribbon's edges do not kink.
  for (let i = 1; i < stations.length - 1; i++) {
    const tx = stations[i - 1].tx + stations[i + 1].tx;
    const tz = stations[i - 1].tz + stations[i + 1].tz;
    const length = Math.hypot(tx, tz) || 1;
    stations[i] = { ...stations[i], tx: tx / length, tz: tz / length };
  }
  return stations;
}

/**
 * Ribbon along the river at its level, triangles kept only over water and outside the lake
 * circle (the lake mesh covers that). aFlow is the downstream direction.
 */
export function buildRiverGeometry(river, lake, heightAt) {
  const stations = resample(river.points, WATER.riverStep);
  const across = WATER.riverAcross;
  const positions = [];
  const depths = [];
  const flows = [];
  for (const station of stations) {
    for (let k = 0; k <= across; k++) {
      const lateral = (k / across - 0.5) * river.width;
      const x = station.x - station.tz * lateral;
      const z = station.z + station.tx * lateral;
      positions.push(x, river.level, z);
      depths.push(depthAt(river.level, heightAt, x, z));
      flows.push(station.tx, station.tz);
    }
  }
  const outsideLake = (k) => Math.hypot(positions[k * 3] - lake.cx, positions[k * 3 + 2] - lake.cz) >= lake.radius;
  const keep = (tri) => tri.some((k) => depths[k] > 0) && tri.some(outsideLake);
  const indices = [];
  const at = (station, k) => station * (across + 1) + k;
  for (let s = 0; s < stations.length - 1; s++) {
    for (let k = 0; k < across; k++) {
      const a = at(s, k);
      const b = at(s, k + 1);
      const c = at(s + 1, k + 1);
      const d = at(s + 1, k);
      // k runs toward the right bank, so a, b, c turns anticlockwise seen from above.
      for (const tri of [
        [a, b, c],
        [a, c, d],
      ]) {
        if (keep(tri)) indices.push(...tri);
      }
    }
  }
  return waterGeometry(positions, depths, flows, true, indices);
}

function mergeGeometries(geometries) {
  const merged = new THREE.BufferGeometry();
  for (const name of ['position', 'aDepth', 'aFlow', 'aRiver']) {
    const itemSize = geometries[0].getAttribute(name).itemSize;
    const values = geometries.flatMap((geometry) => Array.from(geometry.getAttribute(name).array));
    merged.setAttribute(name, new THREE.Float32BufferAttribute(values, itemSize));
  }
  const indices = [];
  let offset = 0;
  for (const geometry of geometries) {
    for (const index of geometry.getIndex().array) indices.push(index + offset);
    offset += geometry.getAttribute('position').count;
  }
  merged.setIndex(indices);
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

/** Distance from (x, z) to a polyline of [x, z] points. */
function polylineDistance(points, x, z) {
  let best = Infinity;
  for (let k = 0; k < points.length - 1; k++) {
    const [ax, az] = points[k];
    const [bx, bz] = points[k + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/**
 * @param {{ track: { water: Array<object> }, heightAt: (x: number, z: number) => number }} options
 * @returns {{ group: THREE.Group, isWaterAt: (x: number, z: number) => boolean }}
 */
export function createWater({ track, heightAt }) {
  const group = new THREE.Group();
  group.name = 'water';
  const lake = track.water.find((body) => body.kind === 'lake');
  const river = track.water.find((body) => body.kind === 'river');
  if (!lake) return { group, isWaterAt: () => false };

  const parts = [buildLakeGeometry(lake, heightAt)];
  if (river) parts.push(buildRiverGeometry(river, lake, heightAt));
  const material = new THREE.ShaderMaterial({
    uniforms: withShared({ uLake: { value: new THREE.Vector3(lake.cx, lake.cz, lake.radius) } }),
    vertexShader,
    fragmentShader,
    transparent: true,
    // The bed shows through in colour only: the destination alpha is the material tag TAA reads,
    // and the water is world like the bed beneath it, so it is kept as it is.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  mesh.name = 'waterSurface';
  group.add(mesh);
  for (const part of parts) part.dispose();

  // Scatter code asks about every candidate across the map, so the river's footprint is first
  // looked up in a coarse grid of the cells it touches before measuring the exact distance.
  const riverCellSize = 40;
  const cellKey = (x, z) => `${Math.floor(x / riverCellSize)},${Math.floor(z / riverCellSize)}`;
  const riverCells = new Set();
  if (river) {
    for (const station of resample(river.points, riverCellSize / 4)) {
      for (const dx of [-1, 0, 1]) {
        for (const dz of [-1, 0, 1]) riverCells.add(cellKey(station.x + dx * riverCellSize, station.z + dz * riverCellSize));
      }
    }
  }

  /** Whether (x, z) is over open water: below the level, in the lake or the river's ribbon. */
  function isWaterAt(x, z) {
    const inFootprint =
      Math.hypot(x - lake.cx, z - lake.cz) < lake.radius ||
      (riverCells.has(cellKey(x, z)) && polylineDistance(river.points, x, z) <= river.width / 2);
    return inFootprint && heightAt(x, z) < lake.level;
  }

  return { group, isWaterAt };
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { exitWidthAt } from './houstonExits.js';
import { largestParts, thinLeaves } from './treeLod.js';

const CHUNK_LENGTH = 240;
// Measured to a chunk's centre, so the closest simplified tree is about 130 m away.
const FAR_TREE_DISTANCE = 250;
const FAR_LEAF_STEP = 4;
const FAR_BRANCHES = 12;
// Parts smaller than this are pavement grates, invisible from a distance.
const FAR_MIN_TRIANGLES = 60;

const models = [
  'concrete-overpass',
  'office-tower',
  'apartment-block',
  'mixed-tenant-block',
  'plane-tree',
  'ginkgo-tree',
  'helsinki',
];

const vertexShader = `
varying vec3 world, worldNormal;
varying vec2 assetUv;
void main() {
  assetUv = uv;
  world = (modelMatrix * instanceMatrix * vec4(position, 1.)).xyz;
  worldNormal = normalize(transpose(inverse(mat3(modelMatrix * instanceMatrix))) * normal);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}`;

const fragmentShader = `
${LIGHTING_GLSL}
uniform sampler2D albedoMap, normalMap, emissionMap;
uniform vec3 baseColor, emission;
uniform float alphaCutoff, aerial, vegetation;
varying vec3 world, worldNormal;
varying vec2 assetUv;
void main() {
  vec4 texel = vec4(1.);
  #ifdef ALBEDO
    texel = texture2D(albedoMap, assetUv);
  #endif
  if (texel.a < alphaCutoff) discard;
  if (uPass == PASS_SHADOW) { gl_FragColor = vec4(1.); return; }
  vec3 normal = normalize(worldNormal) * (gl_FrontFacing ? 1. : -1.);
  #ifdef NORMAL
    vec3 dx = dFdx(world), dy = dFdy(world);
    vec2 tx = dFdx(assetUv), ty = dFdy(assetUv);
    float orientation = sign(tx.x * ty.y - tx.y * ty.x);
    vec3 tangent = normalize((dx * ty.y - dy * tx.y) * orientation + vec3(.000001));
    vec3 bitangent = normalize((dy * tx.x - dx * ty.x) * orientation + vec3(.000001));
    vec3 detail = texture2D(normalMap, assetUv).rgb * 2. - 1.;
    normal = normalize(normal + .48 * (tangent * detail.x + bitangent * detail.y));
  #endif
  vec3 albedo = texel.rgb * baseColor;
  float luminance = dot(albedo, vec3(.2126,.7152,.0722));
  albedo = mix(albedo, vec3(luminance) * vec3(.84,.91,.69), vegetation * .43 * uNight);
  float pools = pow(.5 + .5 * sin(dot(world.xz,vec2(.075,.1))), 4.);
  vec3 local = vec3(.21,.13,.064) * (.31 + .69 * pools) * uNight;
  vec3 color = shadeDiffuse(albedo, normal, world, .91);
  color += albedo * local * (1. - vegetation * .52) * (1. - smoothstep(15., 34., world.y));
  color = mix(color, albedo * mix(vec3(.87,.85,.81), vec3(.038,.048,.062), uNight), aerial*.94);
  vec3 lamps = emission;
  #ifdef EMISSION
    lamps *= texture2D(emissionMap, assetUv).rgb;
  #endif
  color += lamps * (.018 + .55 * uNight);
  gl_FragColor = finalColor(applyFog(color, world), TAG_WORLD);
}`;

function materialFor(source, name) {
  const defines = {};
  if (source.map) defines.ALBEDO = 1;
  if (source.normalMap) defines.NORMAL = 1;
  if (source.emissiveMap) defines.EMISSION = 1;
  return new THREE.ShaderMaterial({
    defines,
    side: source.side,
    vertexShader,
    fragmentShader,
    uniforms: withShared({
      albedoMap: { value: source.map },
      normalMap: { value: source.normalMap },
      emissionMap: { value: source.emissiveMap },
      baseColor: { value: source.color ?? new THREE.Color(1, 1, 1) },
      emission: { value: (source.emissive ?? new THREE.Color(0)).clone().multiplyScalar(source.emissiveIntensity ?? 1) },
      alphaCutoff: { value: source.alphaTest || 0.01 },
      aerial: { value: Number(name === 'helsinki') },
      vegetation: { value: Number(name.endsWith('-tree')) },
    }),
  });
}

export async function loadFreewayModels(renderer) {
  const root = new URL('../../', import.meta.url);
  const basis = new URL('./', import.meta.resolve('three/addons/libs/basis/basis_transcoder.js'));
  const ktx = new KTX2Loader().setTranscoderPath(basis.href).setWorkerLimit(2).detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
  try {
    const results = await Promise.allSettled(
      models.map((name) => loader.loadAsync(new URL('assets/environment/' + name + '.glb', root).href)),
    );
    return new Map(
      results.flatMap((result, i) => {
        if (result.status === 'fulfilled') return [[models[i], result.value.scene]];
        console.warn('Freeway asset unavailable', models[i], result.reason);
        return [];
      }),
    );
  } finally {
    ktx.dispose();
  }
}

export function freewayModels(track, assets, crossings) {
  const group = new THREE.Group();
  const placements = new Map();
  const transform = new THREE.Object3D();
  function place(name, station, lateral, elevation, yaw, scaleX = 1, scaleY = scaleX, scaleZ = scaleX) {
    if (!assets.has(name)) return;
    const p = track.lanePose(station, lateral);
    transform.position.set(p.x, elevation, p.z);
    transform.rotation.y = p.heading + yaw;
    transform.scale.set(scaleX, scaleY, scaleZ);
    transform.updateMatrix();
    const key = name + '/' + Math.floor(station / CHUNK_LENGTH);
    if (!placements.has(key)) placements.set(key, { name, matrices: [] });
    placements.get(key).matrices.push(transform.matrix.clone());
  }

  for (const station of crossings) {
    place('concrete-overpass', station, -13.4, track.roadHeightAt(station) + 0.62, 0.04 * Math.sin(station), 3.35, 1.07, 1.05);
  }

  // Existing textured buildings provide close detail. The distant city still
  // follows the surveyed Houston footprint and height data.
  for (const [station, lateral, yaw, name, scale] of [
    [13120, 64, -0.31, 'mixed-tenant-block', 1.12],
    [13158, -60, 0.45, 'apartment-block', 1.08],
    [13280, 97, -0.24, 'office-tower', 1.24],
    [13378, -86, 0.1, 'office-tower', 0.96],
    [13468, 211, -0.28, 'helsinki', 1.05],
    [13423, 91, 0.2, 'apartment-block', 0.78],
    [13508, 95, -0.17, 'mixed-tenant-block', 1.04],
    [13564, 113, 0.34, 'apartment-block', 0.98],
    [13612, -80, -0.16, 'apartment-block', 1.05],
    [13960, 97, 0.4, 'office-tower', 1.37],
    [14360, -60, 1.3, 'mixed-tenant-block', 1.3],
    [15060, 78, -0.4, 'apartment-block', 1.1],
  ])
    place(name, station, lateral, name === 'helsinki' ? -2.8 : -0.12, yaw, scale);

  let seed = 1451;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let station = 0; station < track.length; station += 17 + 22 * random()) {
    for (const side of [-1, 1]) {
      if (random() < 0.19) continue;
      const inside = side > 0 && exitWidthAt(station) < 0.1 && random() < 0.42;
      const lateral = side * (inside ? 16.5 + 3 * random() : 40 + 12 * random());
      const name = random() < 0.63 ? 'plane-tree' : 'ginkgo-tree';
      for (let i = 0; i < 2; i++) {
        const s = station + i * 8;
        const p = track.lanePose(s, lateral);
        if (track.project(p.x, p.z).distance < Math.abs(lateral) - 3) continue;
        const scale = 0.33 + 0.38 * random();
        place(name, s, lateral, -0.23, random() * 6.28, scale, scale * (0.8 + 0.38 * random()), scale);
      }
    }
  }

  const prototypes = new Map();
  for (const [name, asset] of assets) {
    asset.updateMatrixWorld(true);
    const parts = [];
    asset.traverse((object) => {
      if (!object.isMesh) return;
      parts.push({ geometry: object.geometry, material: materialFor(object.material, name), matrix: object.matrixWorld });
    });
    prototypes.set(name, parts);
  }
  const farTrees = new Map(
    [...prototypes].filter(([name]) => name.endsWith('-tree')).map(([name, parts]) => [name, farTreeParts(parts)]),
  );
  for (const { name, matrices } of placements.values()) {
    if (farTrees.has(name)) {
      group.add(treeChunk(name, prototypes.get(name), farTrees.get(name), matrices));
      continue;
    }
    for (const mesh of instancedParts(name, prototypes.get(name), matrices)) {
      mesh.layers.enable(LAYER.MIRROR);
      mesh.layers.enable(LAYER.PROBE);
      if (name !== 'helsinki') mesh.layers.enable(LAYER.SHADOW_CASTER);
      group.add(mesh);
    }
  }
  return group;
}

function instancedParts(name, parts, matrices) {
  const matrix = new THREE.Matrix4();
  return parts.map((part) => {
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, matrices.length);
    mesh.name = name;
    matrices.forEach((placement, index) => mesh.setMatrixAt(index, matrix.multiplyMatrices(placement, part.matrix)));
    return mesh;
  });
}

function farTreeParts(parts) {
  return parts
    .filter(({ geometry }) => geometry.index.count / 3 >= FAR_MIN_TRIANGLES)
    .map((part) => {
      // Only leaves are cut out of their texture; bark is solid.
      const leaves = part.material.uniforms.alphaCutoff.value > 0.1;
      const geometry = leaves ? thinLeaves(part.geometry, FAR_LEAF_STEP) : largestParts(part.geometry, FAR_BRANCHES);
      return { ...part, geometry };
    });
}

/** Trees along one stretch of road: detailed up close, simplified far away and in every reflection. */
function treeChunk(name, nearParts, farParts, matrices) {
  const centre = new THREE.Vector3();
  const point = new THREE.Vector3();
  for (const matrix of matrices) centre.add(point.setFromMatrixPosition(matrix));
  centre.divideScalar(matrices.length);
  const toChunk = new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z);
  const local = matrices.map((matrix) => new THREE.Matrix4().multiplyMatrices(toChunk, matrix));

  const near = new THREE.Group();
  near.add(...instancedParts(name, nearParts, local));
  for (const mesh of instancedParts(name, farParts, local)) {
    mesh.layers.set(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
    near.add(mesh);
  }
  const far = new THREE.Group();
  for (const mesh of instancedParts(name, farParts, local)) {
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
    far.add(mesh);
  }
  const chunk = new THREE.LOD();
  chunk.position.copy(centre);
  chunk.addLevel(near, 0);
  chunk.addLevel(far, FAR_TREE_DISTANCE);
  return chunk;
}

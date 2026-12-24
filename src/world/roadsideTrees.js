import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { vergeHeightAt } from './freewayGround.js';
import { EXIT_LENGTH, HOUSTON_EXITS, JUNCTION, RAMP, exitAt, rampAt, vergesAt } from './houstonExits.js';
import { dataTexture } from './pavement.js';
import { tunnelNear } from './freewayTunnels.js';
import { soundWallAt } from './freewayStructures.js';
import { ONCOMING, frontageAt } from './sideRoads.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';

/**
 * Trees and shrubs along the freeway. Each is a photograph of a detailed model on a card that turns
 * to face the viewer, with the model's own normals, so thousands cost a few draw calls and still
 * shade as solid crowns. scripts/bake-trees.py takes the pictures and scripts/pack-trees.py lays
 * them out, in the order given here.
 */
const SPECIES = Object.freeze({
  // Views in the atlas, side of the square picture in metres, how much of its width the tree needs,
  // and range of sizes relative to the model.
  oak: { first: 0, views: 6, frame: 15.6, width: 1, sizes: [0.72, 1.12] },
  smallOak: { first: 6, views: 6, frame: 5.4, width: 1, sizes: [1.3, 2.1] },
  myrtle: { first: 12, views: 4, frame: 5.3, width: 1, sizes: [0.85, 1.3] },
  shrub: { first: 16, views: 4, frame: 2.5, width: 1, sizes: [0.7, 1.2] },
  pine: { first: 20, views: 7, frame: 21.5, width: 0.52, sizes: [0.62, 1.05] },
  palm: { first: 27, views: 3, frame: 11.5, width: 0.5, sizes: [0.75, 1.15] },
});
const LAYERS = 30;
const TILE = 512;
const COLUMNS = 6;
const CHUNK_LENGTH = 480;

const vertexShader = /* glsl */ `
${LIGHTING_GLSL}
// Foot of the tree and the side of its picture in metres.
attribute vec4 place;
// Picture, share of its width to show (negative to mirror it), and two random numbers for its colour.
attribute vec4 look;
// Metres right of the centre line and along the loop.
attribute vec2 road;
varying vec3 vWorld, vRight, vUp, vFacing;
varying vec3 vPicture;
varying vec4 vLook;
varying float vSize;
varying vec2 vRoad;
varying float vSun;
void main() {
  bool shadow = uPass == PASS_SHADOW;
  vec2 toViewer = shadow ? uSunDir.xz : cameraPosition.xz - place.xz;
  vFacing = normalize(vec3(toViewer.x, 0.0, toViewer.y) + vec3(1e-5, 0.0, 0.0));
  vRight = vec3(vFacing.z, 0.0, -vFacing.x);
  vUp = vec3(0.0, 1.0, 0.0);
  vec2 corner = position.xy;
  vec3 foot = place.xyz;
  if (shadow) {
    // Tilted square to the light about the middle of the crown, so a high sun casts a round shadow.
    vUp = normalize(cross(uSunDir, vRight));
    foot.y += place.w * 0.55;
    foot -= vUp * place.w * 0.55;
  }
  vWorld = foot + vRight * corner.x * abs(look.y) * place.w + vUp * corner.y * place.w;
  vPicture = vec3(corner.x * look.y + 0.5, corner.y, look.x);
  vLook = look;
  vSize = place.w;
  vRoad = road;
  // The card stands in for a whole crown, so its shadow is looked up on the crown's sunny side.
  // Light seeps through a crown, which blurs any shadow that falls on it: the corners are enough.
  vec3 crown = place.xyz + vec3(0.0, 0.6 * place.w, 0.0);
  vSun = shadow ? 1.0 : 0.12 + 0.88 * sunShadow(mix(crown, vWorld, 0.35) + uSunDir * place.w * 0.4);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const fragmentShader = /* glsl */ `
precision highp sampler2DArray;
${LIGHTING_GLSL}
${STREET_LIGHT_GLSL}
uniform sampler2DArray uTreeColor, uTreeShape;
uniform sampler2D uGroundCover;
uniform float uWetness;
varying vec3 vWorld, vRight, vUp, vFacing;
varying vec3 vPicture;
varying vec4 vLook;
varying float vSize;
varying vec2 vRoad;
varying float vSun;
// What a leaf lets through is yellower than what it reflects.
const vec3 THROUGH_LEAVES = vec3(1.1, 1.38, 0.45);
void main() {
  vec4 texel = texture(uTreeColor, vPicture, texelBias());
  vec3 albedo = srgbToLinear(texel.rgb);
  float leaf = smoothstep(0.9, 1.04, albedo.g / max(albedo.r, 1e-3));
  // Sprays of leaves are finer than the picture. A photo of grass stands in for them: it frays the
  // outlines, opens gaps near the rim and breaks up flat clumps, and fades to its average with distance.
  float leaves = texture2D(uGroundCover, vPicture.xy * vSize / 7.0 + vLook.zw).r - 0.5;
  texel.a += 3.0 * leaves * leaf * step(0.02, texel.a);
  // Averaging thin twigs in small versions of the picture would dissolve them; a lower threshold
  // for those keeps the crown as full from afar as it is up close.
  float shrink = length(fwidth(vPicture.xy)) * uPixelScale * ${TILE.toFixed(1)};
  if (texel.a < 0.5 / (1.0 + 0.12 * max(0.0, log2(max(shrink, 1.0))))) discard;
  if (uPass == PASS_SHADOW) { gl_FragColor = vec4(1.0); return; }

  // No two trees are quite the same green.
  albedo *= (0.37 + 0.32 * vLook.z) * max(0.2, 1.0 + 2.5 * leaves);
  albedo.rb *= mix(vec2(1.0), mix(vec2(0.88, 1.05), vec2(1.08, 0.85), vLook.w), leaf);
  // Bark and dead fronds weather to grey.
  albedo = mix(albedo, vec3(1.0, 0.93, 0.84) * dot(albedo, vec3(0.3, 0.5, 0.2)), 0.6 * (1.0 - leaf));

  vec2 lean = texture(uTreeShape, vPicture).xy * 2.0 - 1.0;
  lean.x *= sign(vLook.y);
  vec3 n = normalize(vRight * lean.x + vUp * lean.y + vFacing * sqrt(max(0.05, 1.0 - dot(lean, lean))));

  vec3 ray = normalize(vWorld - cameraPosition);
  float front = max(dot(n, uSunDir) * 0.85 + 0.15, 0.0);
  float through = leaf * (0.25 * max(-dot(n, uSunDir), 0.0) + 0.28 * pow(max(dot(ray, uSunDir), 0.0), 5.0));
  vec3 color = albedo * (ambientLightAt(n, vWorld) + uSunColor * front * vSun);
  // Without a strong sun the open sky lights a crown from all sides, and what is behind it glows
  // through the leaves. In full sun the eye adapts to the lit leaves, and the gaps stay dark.
  float soft = leaf * tunnelSkyVisibility(vWorld) * (1.0 - smoothstep(0.4, 1.8, uSunColor.g));
  color += albedo * soft * (uSkyAmbient * 2.2 * max(lean.y, 0.0) + THROUGH_LEAVES * 0.75 * hazeColor(ray));
  color += albedo * THROUGH_LEAVES * uSunColor * through * vSun;
  color += albedo * headlightDiffuse(n, vWorld);
  // Lamps light the side of the crown that faces the road, and some of it from inside.
  vec3 toRoad = vec3(-sign(vRoad.x) * 0.6, 0.5 + 0.5 * lean.y, 0.3);
  // Leaves shade the ones below them.
  color += albedo * streetLight(vec3(vRoad.x, vWorld.y, vRoad.y), toRoad, 0.0) * mix(0.3, 0.9, vPicture.y);
  // Light off the pavement and the haze above it is all that reaches a crown higher than the lamps.
  float fromRoad = vRoad.x / 24.0;
  color += albedo * streetLampColor(vRoad.y) * uNight * 0.3 * (1.0 - 0.5 * lean.y) / (1.0 + fromRoad * fromRoad);
  color *= mix(1.0, 0.75, uWetness);
  gl_FragColor = finalColor(applyFog(color, vWorld), TAG_WORLD);
}`;

/** Uploads an atlas as one picture per layer, so that no picture bleeds into its neighbours. */
function layered(atlases, tile, write) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = tile;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(tile * tile * 4 * LAYERS);
  for (let layer = 0; layer < LAYERS; layer++) {
    const pixels = atlases.map((atlas) => {
      context.drawImage(atlas, (layer % COLUMNS) * TILE, Math.floor(layer / COLUMNS) * TILE, TILE, TILE, 0, 0, tile, tile);
      return context.getImageData(0, 0, tile, tile).data;
    });
    const out = data.subarray(layer * tile * tile * 4);
    // Rows run upward in a texture.
    for (let y = 0; y < tile; y++)
      for (let x = 0; x < tile; x++) write(out, ((tile - 1 - y) * tile + x) * 4, pixels, (y * tile + x) * 4);
  }
  const texture = new THREE.DataArrayTexture(data, tile, tile, LAYERS);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** The pictures of every tree: { color, shape }, or null if they are missing. */
export async function loadTreePictures() {
  const load = (name) => new THREE.ImageLoader().loadAsync(new URL(`../../assets/environment/roadside-trees-${name}.webp`, import.meta.url).href);
  try {
    const [color, shape] = await Promise.all([load('color'), load('shape')]);
    return {
      color: layered([color, shape], TILE, (out, to, [rgb, cover], from) => {
        for (let c = 0; c < 3; c++) out[to + c] = rgb[from + c];
        out[to + 3] = cover[from + 2];
      }),
      shape: layered([shape], TILE / 2, (out, to, [normal], from) => {
        for (let c = 0; c < 2; c++) out[to + c] = normal[from + c];
      }),
    };
  } catch (error) {
    console.warn('Roadside trees unavailable', error);
    return null;
  }
}

/**
 * Where everything grows: { species, s, lateral, ... } in groups that change along the route the way
 * planting does, from oaks to pine woods to rows of palms. `isBuilt(x, z)` marks ground taken by buildings.
 */
export function plantTrees(track, crossings, isBuilt = () => false) {
  let seed = 1451;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const between = (a, b) => a + (b - a) * random();
  const plants = [];
  function plant(species, s, lateral, y = 0) {
    const { first, views, frame, width, sizes } = SPECIES[species];
    const at = track.lanePose(s, lateral);
    // On the inside of a bend, or where the loop passes itself, this may be on another road.
    if (track.project(at.x, at.z).distance < Math.abs(lateral) - 2 || isBuilt(at.x, at.z)) return;
    plants.push({
      species, s, lateral, x: at.x, y, z: at.z,
      size: frame * between(...sizes),
      layer: first + Math.floor(random() * views),
      width: random() < 0.5 ? -width : width,
      tint: random(),
      warmth: random(),
    });
  }
  /** The side streets at the exits' traffic lights leave the frontage road here. */
  const inSideStreet = (s, side) => side > 0 && HOUSTON_EXITS.some(({ start }) => Math.abs(start + JUNCTION - s) < 9);
  const underBridge = (s, margin) => crossings.some((station) => Math.abs(station - s) < margin);

  for (let s = 0; s < track.length; s += 260) {
    const downtown = s > 11900 && s < 15600;
    for (const side of [-1, 1]) {
      const theme = random();
      const tall = downtown ? 'palm' : theme < 0.45 ? 'oak' : theme < 0.8 ? 'pine' : 'palm';
      const spacing = { oak: 13, pine: 7.5, palm: 15 }[tall] * (downtown ? 1.6 : 1);
      const rows = tall === 'palm' ? 1 : 2;
      for (let row = 0; row < rows; row++) {
        for (let along = between(0, spacing); along < 260; along += spacing * between(0.6, 1.6)) {
          const station = s + along;
          // The streets that cross come down to the ground here.
          if (station >= track.length || underBridge(station, 13) || inSideStreet(station, side)) continue;
          const wall = soundWallAt(side, station);
          const edge = side < 0 ? -ONCOMING[0] + (wall ? 9 : 5.5) : frontageAt(station)[1] + (wall ? 8 : 4);
          const species = tall === 'oak' && random() < 0.35 ? 'smallOak' : tall === 'pine' && random() < 0.22 ? 'oak' : tall;
          plant(species, station, side * (edge + row * 7.5 + between(0, tall === 'palm' ? 0.8 : 6)));
        }
      }
      // Undergrowth fills in below the tall trees.
      if (tall !== 'palm') {
        for (let along = between(0, 9); along < 260; along += between(3, 14)) {
          const station = s + along;
          if (station >= track.length || underBridge(station, 13) || soundWallAt(side, station) || inSideStreet(station, side)) continue;
          plant(random() < 0.75 ? 'shrub' : 'myrtle', station, side * ((side < 0 ? -ONCOMING[0] : frontageAt(station)[1]) + between(3, 13)));
        }
      }
    }
    // Between the freeway and the frontage road, where there is room.
    const strip = random();
    for (let along = 0; along < 260 && strip < 0.75; along += strip < 0.3 ? between(9, 13) : between(2.4, 9)) {
      const station = s + along;
      const inner = 13.6;
      const outer = frontageAt(station)[0] - 1.8;
      if (station >= track.length || exitAt(station) || outer - inner < 1.5 || underBridge(station, 12) || tunnelNear(station, 8)) continue;
      plant(strip < 0.3 ? 'myrtle' : strip < 0.38 ? 'palm' : 'shrub', station, between(inner, outer));
    }
    // Hedges in the median, with gaps.
    if (random() < 0.7) {
      for (let along = between(0, 60); along < between(150, 260); along += between(1.7, 3.4)) {
        const station = s + along;
        if (station >= track.length || underBridge(station, 5) || tunnelNear(station, 8)) continue;
        plant('shrub', station, -13.7 + between(-0.35, 0.35));
      }
    }
  }
  for (const { start } of HOUSTON_EXITS) plantExit(start);
  return plants;

  /** Rows of crape myrtles in the wide verge, with beds of shrubs between them and on the banks of the ramps. */
  function plantExit(start) {
    const end = start + EXIT_LENGTH;
    const sight = 30;
    const put = (species, s, lateral) => {
      if (!underBridge(s, 12)) plant(species, s, lateral, vergeHeightAt(track, s, lateral));
    };
    for (let s = start + RAMP.NOSE + sight; s < end - RAMP.NOSE - sight; s += between(8, 11)) {
      const [[inner, outer]] = vergesAt(s);
      if (outer - inner > 9) put('myrtle', s, (inner + outer) / 2 + between(-0.7, 0.7));
    }
    for (let s = start + RAMP.NOSE + sight; s < end - RAMP.NOSE - sight; s += between(1.3, 2.6)) {
      // In beds, with grass between them.
      if (Math.sin(s / 11) < -0.1) continue;
      const [[inner, outer]] = vergesAt(s);
      const lateral = between(inner + 1.6, inner + Math.max(1.8, (outer - inner) * 0.42));
      if (outer - lateral > 1.8) put('shrub', s, lateral);
    }
    for (let s = start + 20; s < end - 20; s += between(2, 4.5)) {
      const ramp = rampAt(s);
      if (ramp.joined || Math.sin(s / 17) < 0.15) continue;
      const [inner, outer] = vergesAt(s).at(-1);
      const lateral = between(inner + (outer - inner) * 0.45, outer - 1.6);
      if (lateral - inner > 1.6) put('shrub', s, lateral);
    }
  }
}

/** Everything plantTrees() chose, in stretches that can be culled. */
export function createRoadsideTrees(track, crossings, pictures, isBuilt) {
  const group = new THREE.Group();
  group.name = 'trees';
  const material = new THREE.ShaderMaterial({
    uniforms: withShared({ uTreeColor: { value: pictures.color }, uTreeShape: { value: pictures.shape }, uGroundCover: { value: dataTexture('ground-cover.jpg') } }),
    vertexShader,
    fragmentShader,
    // Cards turned toward the sun for the shadow pass may show it their back.
    side: THREE.DoubleSide,
  });
  const chunks = Map.groupBy(plantTrees(track, crossings, isBuilt), ({ s }) => Math.floor(s / CHUNK_LENGTH));
  for (const plants of chunks.values()) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.setAttribute('place', new THREE.InstancedBufferAttribute(new Float32Array(plants.flatMap(({ x, y, z, size }) => [x, y - 0.12, z, size])), 4));
    geometry.setAttribute('look', new THREE.InstancedBufferAttribute(new Float32Array(plants.flatMap(({ layer, width, tint, warmth }) => [layer, width, tint, warmth])), 4));
    geometry.setAttribute('road', new THREE.InstancedBufferAttribute(new Float32Array(plants.flatMap(({ lateral, s }) => [lateral, s])), 2));
    geometry.instanceCount = plants.length;
    const box = new THREE.Box3();
    for (const { x, z, size } of plants) box.expandByPoint(new THREE.Vector3(x - size, 0, z - size)).expandByPoint(new THREE.Vector3(x + size, size, z + size));
    geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(geometry, material);
    for (const layer of [LAYER.MIRROR, LAYER.PROBE, LAYER.SHADOW_CASTER]) mesh.layers.enable(layer);
    group.add(mesh);
  }
  return group;
}

import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { dataTexture } from './pavement.js';
import { SPECIES, plantRoadside } from './roadsidePlanting.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';

/**
 * Draws what roadsidePlanting.js plants along the freeway. Each plant is a photograph of a detailed model
 * on a card that turns to face the viewer, with the model's own normals, so thousands cost a few draw calls
 * and still shade as solid crowns. scripts/bake-trees.py takes the pictures and scripts/pack-trees.py lays
 * them out in two atlases, in the order that SPECIES counts them.
 */
const ATLASES = [{ name: 'trees', layers: 30 }, { name: 'plants', layers: 18 }];
const LAYERS = ATLASES.reduce((sum, { layers }) => sum + layers, 0);
const TILE = 512;
const COLUMNS = 6;

/**
 * Plants are drawn in groups: metres of road to a chunk, how far off the last of them are still drawn
 * (they thin out before that), `low` for grass, and the passes that see them besides the main one. What is
 * low, or stands behind other trees, shows neither in the wet road nor by its shadow on it, and those
 * passes are costly.
 */
const GROUPS = [
  { holds: ({ species }) => SPECIES[species].grass, chunk: 120, reach: 210, passes: [], low: 1 },
  { holds: ({ species }) => !SPECIES[species].grass && !SPECIES[species].tree, chunk: 240, reach: 560, passes: [] },
  { holds: ({ wood }) => wood, chunk: 240, reach: 2600, passes: [] },
  { holds: ({ species, wood }) => SPECIES[species].tree && !wood, chunk: 240, reach: Infinity, passes: [LAYER.WET_MIRROR, LAYER.PROBE, LAYER.SHADOW_CASTER] },
];

const vertexShader = /* glsl */ `
${LIGHTING_GLSL}
// Foot of the tree and the side of its picture in metres.
attribute vec4 place;
// Picture, shares of its width (negative to mirror it) and height to show, and a random number.
attribute vec4 look;
// Factors for the colour of its leaves, and how much of it is in blossom.
attribute vec4 tint;
// Metres right of the centre line and along the loop.
attribute vec2 road;
// Metres at which the last of these plants are gone.
uniform float uReach;
varying vec4 vTint;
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
  vec2 corner = position.xy * vec2(1.0, look.z);
  vec3 foot = place.xyz;
  // Every plant shrinks away at a distance of its own, so they thin out rather than end in a line.
  float reach = uReach * (0.5 + 0.5 * look.w);
  float size = place.w * smoothstep(reach, 0.8 * reach, distance(cameraPosition.xz, place.xz));
  if (shadow) {
    // Tilted square to the light about the middle of the crown, so a high sun casts a round shadow.
    vUp = normalize(cross(uSunDir, vRight));
    size = place.w;
    foot.y += size * 0.55;
    foot -= vUp * size * 0.55;
  }
  vWorld = foot + vRight * corner.x * abs(look.y) * size + vUp * corner.y * size;
  vPicture = vec3(corner.x * look.y + 0.5, corner.y, look.x);
  vLook = look;
  vTint = tint;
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
// 1 for grass, which takes the light as the ground below it does rather than as a round crown.
uniform float uLow;
varying vec3 vWorld, vRight, vUp, vFacing;
varying vec3 vPicture;
varying vec4 vLook;
varying float vSize;
varying vec2 vRoad;
varying float vSun;
varying vec4 vTint;
// What a leaf lets through is yellower than what it reflects.
const vec3 THROUGH_LEAVES = vec3(1.1, 1.38, 0.45);
void main() {
  vec4 texel = texture(uTreeColor, vPicture, texelBias());
  vec3 albedo = srgbToLinear(texel.rgb);
  float leaf = smoothstep(0.9, 1.04, albedo.g / max(albedo.r, 1e-3));
  // Sprays of leaves are finer than the picture. A photo of grass stands in for them: it frays the
  // outlines, opens gaps near the rim and breaks up flat clumps, and fades to its average with distance.
  float leaves = texture2D(uGroundCover, vPicture.xy * vSize / 7.0 + vec2(vLook.w, fract(61.0 * vLook.w))).r - 0.5;
  texel.a += 3.0 * leaves * leaf * step(0.02, texel.a);
  // Averaging thin twigs in small versions of the picture would dissolve them; a lower threshold
  // for those keeps the crown as full from afar as it is up close.
  float shrink = length(fwidth(vPicture.xy)) * uPixelScale * ${TILE.toFixed(1)};
  if (texel.a < 0.5 / (1.0 + 0.12 * max(0.0, log2(max(shrink, 1.0))))) discard;
  if (uPass == PASS_SHADOW) { gl_FragColor = vec4(1.0); return; }

  // No two plants are quite the same green.
  albedo *= 0.53 * max(0.2, 1.0 + 2.5 * leaves);
  albedo *= mix(vec3(1.0), vTint.rgb, leaf);
  // Bark and dead fronds weather to grey.
  albedo = mix(albedo, vec3(1.0, 0.93, 0.84) * dot(albedo, vec3(0.3, 0.5, 0.2)), 0.6 * (1.0 - leaf));
  if (vTint.a > 0.0) {
    // Flowers sit in clusters among the leaves: crimson, pink or white, one kind to a bush.
    vec3 petals = fract(17.0 * vLook.w) < 0.4 ? vec3(0.42, 0.06, 0.16) : fract(17.0 * vLook.w) < 0.7 ? vec3(0.5, 0.24, 0.3) : vec3(0.52, 0.5, 0.44);
    float cluster = texture2D(uGroundCover, vPicture.xy * vSize / 1.9 + vLook.w).b;
    albedo = mix(albedo, petals, leaf * smoothstep(0.62, 0.7, cluster + 0.14 * vTint.a) * smoothstep(0.1, 0.5, vPicture.y * vSize));
  }

  vec2 lean = texture(uTreeShape, vPicture).xy * 2.0 - 1.0;
  lean.x *= sign(vLook.y);
  vec3 n = normalize(vRight * lean.x + vUp * lean.y + vFacing * sqrt(max(0.05, 1.0 - dot(lean, lean))));

  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.75 * uLow));

  // How much foliage lies round this place, from a small version of the picture: it is dark deep inside
  // a crown and below it, while light comes through the thin rim.
  float thick = smoothstep(0.35, 1.0, textureLod(uTreeColor, vPicture, 4.5).a);
  float foot = smoothstep(0.0, 0.3, vPicture.y / vLook.z);
  float open = (1.0 - 0.62 * (1.0 - uLow) * thick * smoothstep(0.55, -0.45, lean.y)) * (0.45 + 0.55 * foot);
  float rim = 1.7 - 1.2 * thick;

  vec3 ray = normalize(vWorld - cameraPosition);
  float front = max(dot(n, uSunDir) * 0.85 + 0.15, 0.0);
  float through = leaf * rim * (0.25 * max(-dot(n, uSunDir), 0.0) + 0.28 * pow(max(dot(ray, uSunDir), 0.0), 5.0));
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
  float fromRoad = vRoad.x / 34.0;
  color += albedo * streetLampColor(vRoad.y) * uNight * 0.42 * (1.0 - 0.5 * lean.y) / (1.0 + fromRoad * fromRoad);
  color *= open * mix(1.0, 0.75, uWetness);
  gl_FragColor = finalColor(applyFog(color, vWorld), TAG_WORLD);
}`;

/** Uploads atlases as one picture per layer, so that no picture bleeds into its neighbours. `sets` has the images of each. */
function layered(sets, tile, write) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = tile;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(tile * tile * 4 * LAYERS);
  const slots = ATLASES.flatMap(({ layers }, set) => Array.from({ length: layers }, (_, slot) => ({ images: sets[set], slot })));
  for (const [layer, { images, slot }] of slots.entries()) {
    const pixels = images.map((image) => {
      context.drawImage(image, (slot % COLUMNS) * TILE, Math.floor(slot / COLUMNS) * TILE, TILE, TILE, 0, 0, tile, tile);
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
  const load = (part) => Promise.all(ATLASES.map(({ name }) =>
    new THREE.ImageLoader().loadAsync(new URL(`../../assets/environment/roadside-${name}-${part}.webp`, import.meta.url).href)));
  try {
    const [colors, shapes] = await Promise.all([load('color'), load('shape')]);
    return {
      color: layered(colors.map((color, i) => [color, shapes[i]]), TILE, (out, to, [rgb, cover], from) => {
        for (let c = 0; c < 3; c++) out[to + c] = rgb[from + c];
        out[to + 3] = cover[from + 2];
      }),
      shape: layered(shapes.map((shape) => [shape]), TILE / 2, (out, to, [normal], from) => {
        for (let c = 0; c < 2; c++) out[to + c] = normal[from + c];
      }),
    };
  } catch (error) {
    console.warn('Roadside trees unavailable', error);
    return null;
  }
}

/** Everything that plantRoadside() plants with these arguments, in stretches that can be culled. */
export function createRoadsideTrees(track, crossings, pictures, ground) {
  const group = new THREE.Group();
  group.name = 'trees';
  const shared = { uTreeColor: { value: pictures.color }, uTreeShape: { value: pictures.shape }, uGroundCover: { value: dataTexture('ground-cover.jpg') } };
  const plants = plantRoadside(track, crossings, ground);
  for (const { holds, chunk, reach, passes, low = 0 } of GROUPS) {
    const material = new THREE.ShaderMaterial({
      uniforms: withShared({ ...shared, uReach: { value: Math.min(reach, 1e6) }, uLow: { value: low } }),
      vertexShader,
      fragmentShader,
      // Cards turned toward the sun for the shadow pass may show it their back.
      side: THREE.DoubleSide,
    });
    const chunks = Map.groupBy(plants.filter(holds), ({ s }) => Math.floor(s / chunk));
    for (const grown of chunks.values()) {
      const { geometry, centre } = cards(grown);
      const mesh = new THREE.Mesh(geometry, material);
      // The cards have their own places in the world; this one is for sorting the chunks by distance.
      mesh.position.copy(centre);
      mesh.userData.reach = reach;
      for (const layer of passes) mesh.layers.enable(layer);
      group.add(mesh);
    }
  }
  return group;
}

/** One card per plant, and the middle of them all. */
function cards(plants) {
  // Drivers travel along the loop, so the nearest are drawn first and hide the rest from the costly shader.
  plants.sort((a, b) => a.s - b.s);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const perPlant = (name, size, values) => geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(plants.flatMap(values)), size));
  perPlant('place', 4, ({ x, y, z, size }) => [x, y - Math.min(0.12, 0.03 * size), z, size]);
  perPlant('look', 4, ({ layer, width, species, chance }) => [layer, width, SPECIES[species].height, chance]);
  perPlant('tint', 4, ({ tint, bloom }) => [...tint, bloom]);
  perPlant('road', 2, ({ lateral, s }) => [lateral, s]);
  geometry.instanceCount = plants.length;
  const box = new THREE.Box3();
  for (const { x, y, z, size } of plants) box.expandByPoint(new THREE.Vector3(x - size, y, z - size)).expandByPoint(new THREE.Vector3(x + size, y + size, z + size));
  const { center: centre, radius } = box.getBoundingSphere(new THREE.Sphere());
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  return { geometry, centre };
}

/** Leaves out the stretches of `trees` whose plants are all too far from `eye` to be drawn. Once per frame. */
export function showNearPlants(trees, eye) {
  for (const mesh of trees.children) mesh.visible = mesh.position.distanceTo(eye) - mesh.geometry.boundingSphere.radius < mesh.userData.reach;
}

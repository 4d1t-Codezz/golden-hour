import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { TravelTrigger } from '../core/schedule.js';
import { selectVisible } from './vegetationSelect.js';
import { SPRITE_KINDS, paintSpriteAtlas } from './vegetationSprites.js';
import { FOREST_CORRIDOR, scatterVegetation } from './vegetationScatter.js';

/**
 * Billboard vegetation: ~40k painted sprites in 24 instanced sets (one per sprite kind).
 *
 * The CPU picks the visible set only every few metres of travel and writes it straight into the
 * instance matrices; between re-selections the GPU just redraws the same buffers. The vertex shader
 * turns each quad toward the eye around the vertical axis, which also holds for the shadow camera,
 * the mirror camera and the probe's cube faces, so one material serves every pass.
 *
 * Tall billboards inside the forest corridor (see FOREST_CORRIDOR) hand over to the real 3D trees
 * of forest.js near the car: they dissolve in only beyond the distance where those trees fade out.
 */

const TARGET_INSTANCES = 40000;
const RESELECT_STEP_M = 5.5;
const SELECTION = {
  radius: 900,
  nearRadius: 70,
  cosHalfAngle: Math.cos((110 * Math.PI) / 180),
};
// Turning on the spot uncovers the culled sector behind the car without any travel, so a large
// heading change forces a re-selection too.
const RESELECT_COS_HEADING = Math.cos((35 * Math.PI) / 180);
// The atlas cells have ~15 texel margins; deeper mips than this would filter in neighbouring sprites.
const MAX_ATLAS_LOD = 3.5;
const IDENTITY_ELEMENTS = new THREE.Matrix4().elements;

/**
 * Alpha-tested sampling of a painted foliage atlas, shared with the forest cards. Mip averaging
 * thins alpha-tested foliage with distance, so coverage is boosted per mip level to keep far
 * canopies solid; deeper mips than MAX_ATLAS_LOD would filter in neighbouring cells.
 * Returns the albedo with coverage in alpha, and the gradients to sample the shape atlas with.
 */
export const FOLIAGE_SAMPLING_GLSL = /* glsl */ `
const float MAX_ATLAS_LOD = ${MAX_ATLAS_LOD.toFixed(2)};

vec4 sampleFoliageAtlas(sampler2D atlas, vec2 uv, out vec2 uvDx, out vec2 uvDy) {
  vec2 atlasSize = vec2(textureSize(atlas, 0));
  uvDx = dFdx(uv);
  uvDy = dFdy(uv);
  vec2 texelDx = uvDx * atlasSize;
  vec2 texelDy = uvDy * atlasSize;
  float lod = max(0.5 * log2(max(dot(texelDx, texelDx), dot(texelDy, texelDy)) + 1e-12), 0.0);
  // Shrink the gradients rather than clamping a textureLod, so anisotropic filtering still applies.
  float gradientScale = exp2(-max(lod - MAX_ATLAS_LOD, 0.0));
  uvDx *= gradientScale;
  uvDy *= gradientScale;
  vec4 albedo = textureGrad(atlas, uv, uvDx, uvDy);
  albedo.a *= 1.0 + 0.22 * min(lod, MAX_ATLAS_LOD);
  return albedo;
}

// 0 right at the alpha-test edge, 1 inside the foliage. Filtered edge texels mix in the dilated
// colour, so darkening them keeps silhouettes from drawing a pale outline against the sky.
float foliageSilhouette(float coverage) {
  return smoothstep(0.5, 0.95, coverage);
}

float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

// Alpha test with a per-pixel threshold spread around 0.5: a poor man's alpha-to-coverage. The
// TAA jitter moves the surface under the fixed noise pattern every frame, so partly covered
// texels resolve to soft, stable edges instead of a hard stair-stepped silhouette that crawls
// as the camera moves.
bool foliageCoverageDiscard(float coverage) {
  return coverage < 0.5 + 0.3 * (interleavedGradientNoise(gl_FragCoord.xy + 17.0) - 0.5);
}

// Light that passes through a leaf: strongest looking into the sun (forward-scattering through
// thin tissue) with a broad diffuse share for leaves whose back is lit from any angle.
float leafTranslucency(vec3 viewDir, vec3 n) {
  float forward = pow(max(dot(viewDir, uSunDir), 0.0), 3.0);
  float diffuseBack = max(-dot(n, uSunDir), 0.0);
  return 0.7 * forward + 0.18 * diffuseBack;
}

// Linear foliage albedo from the painted sRGB atlas, with saturation restored: the atlas is
// painted muted so that mip averaging stays clean, and under a saturated sky the muted greens
// read grey-olive.
vec3 foliageAlbedo(vec3 painted) {
  vec3 linear = srgbToLinear(painted);
  float level = dot(linear, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(level), linear, 1.1), vec3(0.0));
}

// Colour of sunlight after passing through a leaf. Chlorophyll absorbs red and blue far more
// than it reflects them, so transmitted light is a richer yellow-green than the leaf's albedo;
// this is what makes a backlit canopy glow instead of turning flat grey-olive.
vec3 leafTransmission(vec3 albedo) {
  float level = max(dot(albedo, vec3(0.3333)), 1e-4);
  return albedo * (albedo / level) * vec3(1.05, 1.15, 0.6);
}

// Sunlight scattered on through the leaves above. In a stand of plants most of the light reaching
// shaded leaves, bark and undergrowth arrives this way, green-gold and from every side, not as
// blue open-sky light: that is why a canopy seen from below glows green instead of sinking to
// blue-black. The light is tinted by the leaves it passed through; the receiving surface reflects
// it by its own albedo (bark stays brown). "shaded" is the share the direct sun does not reach.
const vec3 CANOPY_LIGHT = vec3(0.05, 0.075, 0.025);
vec3 canopyScatter(vec3 albedo, float shaded) {
  return albedo * uSunColor * CANOPY_LIGHT * shaded;
}
`;

/**
 * Where the real forest corridor is drawn: 1 near the car, 0 beyond FOREST_CORRIDOR.fadeEnd.
 * Measured from the live car position (recovered from uCarMatrixInv, which every material already
 * receives) so the shadow, mirror and probe passes agree with the main view.
 */
export const FOREST_CORRIDOR_GLSL = /* glsl */ `
vec3 carWorldPosition() {
  mat3 inverseRotation = mat3(uCarMatrixInv);
  return -(transpose(inverseRotation) * uCarMatrixInv[3].xyz);
}

float forestCorridorAmount(vec3 worldPos) {
  float distance = length(worldPos.xz - carWorldPosition().xz);
  return smoothstep(${FOREST_CORRIDOR.fadeEnd.toFixed(1)}, ${FOREST_CORRIDOR.fadeStart.toFixed(1)}, distance);
}
`;

const vertexShader = /* glsl */ `
${LIGHTING_GLSL}
${FOREST_CORRIDOR_GLSL}

uniform float uFadeDistance;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vRight;
varying vec3 vFacing;
varying vec3 vTint;
varying float vFlip;
varying float vLocalY;
varying float vHalfWidth;
varying float vFade;
varying float vCorridorHidden;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // Instance matrix layout: column 0 x = width (negative = mirrored sprite), column 0 w = 1 for a
  // tall plant inside the forest corridor, column 1 y = height, column 3 = ground anchor.
  vec3 base = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
  float hidden = instanceMatrix[0].w > 0.5 ? forestCorridorAmount(base) : 0.0;
  // The shadow map has no dither: hand over at the middle of the fade band.
  if (uPass == PASS_SHADOW) hidden = step(0.5, hidden);
  vCorridorHidden = hidden;
  if (hidden >= 1.0) {
    // Fully replaced by real trees: place the quad outside the clip volume so it costs no fill.
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float signedWidth = instanceMatrix[0].x;
  float width = abs(signedWidth);
  float height = instanceMatrix[1].y;
  vFlip = signedWidth < 0.0 ? -1.0 : 1.0;

  // An orthographic view (the shadow camera) has no eye point: face along its view axis instead,
  // so every caster shows its full silhouette to the sun.
  vec3 toEye = projectionMatrix[3][3] == 1.0
    ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])
    : cameraPosition - base;
  toEye.y = 0.0;
  float eyeDistance = length(toEye);
  vec3 facing = eyeDistance > 1e-4 ? toEye / eyeDistance : vec3(0.0, 0.0, 1.0);
  vec3 right = vec3(facing.z, 0.0, -facing.x);

  float seed = hash12(base.xz * 0.37);
  // Gentle sway, strongest in the crown. Frozen in the shadow pass, which is only re-rendered as the
  // car travels and must not jitter.
  float sway = uPass == PASS_SHADOW ? 0.0
    : sin(uTime * (0.8 + 0.6 * seed) + seed * 6.2831) * 0.012 * height * position.y * position.y;
  vec3 worldPos = base + right * (position.x * width * vFlip + sway) + vec3(0.0, position.y * height, 0.0);

  vUv = uv;
  vWorldPos = worldPos;
  vRight = right;
  vFacing = facing;
  vLocalY = position.y;
  vHalfWidth = 0.5 * width;
  // Per-plant variation in brightness and warmth so neighbouring plants of one kind differ.
  // Per-plant brightness and a warm axis from sun-crown yellow-green to shade-leaf blue-green:
  // a stand of one species is never one green, and uniform tints read as a painted backdrop.
  float warmth = hash12(base.zx * 0.71) - 0.5;
  vTint = (0.85 + 0.3 * seed) * vec3(1.0 + 0.28 * warmth, 1.0 + 0.06 * warmth, 1.0 - 0.34 * warmth);
  // Dissolve toward the selection radius so plants do not pop in at its edge.
  float horizontalDistance = length(base.xz - cameraPosition.xz);
  vFade = uPass == PASS_SHADOW ? 1.0 : smoothstep(uFadeDistance, uFadeDistance * 0.88, horizontalDistance);

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${FOLIAGE_SAMPLING_GLSL}

uniform sampler2D uAtlasColor;
uniform sampler2D uAtlasShape;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vRight;
varying vec3 vFacing;
varying vec3 vTint;
varying float vFlip;
varying float vLocalY;
varying float vHalfWidth;
varying float vFade;
varying float vCorridorHidden;

void main() {
  vec2 uvDx;
  vec2 uvDy;
  vec4 albedoSample = sampleFoliageAtlas(uAtlasColor, vUv, uvDx, uvDy);
  float coverage = albedoSample.a;
  if (foliageCoverageDiscard(coverage)) discard;
  float dither = interleavedGradientNoise(gl_FragCoord.xy);
  if (vFade < 1.0 && vFade < dither) discard;
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }
  // Complementary to the forest's own fade, so the two layers cross-fade pixel for pixel.
  if (vCorridorHidden > 0.0 && dither <= vCorridorHidden) discard;

  vec4 shape = textureGrad(uAtlasShape, vUv, uvDx, uvDy);
  vec2 spriteNormal = shape.rg * 2.0 - 1.0;
  float facingAmount = sqrt(max(1.0 - dot(spriteNormal, spriteNormal), 0.0));
  vec3 normal = normalize(vRight * (spriteNormal.x * vFlip) + vec3(0.0, spriteNormal.y, 0.0) + vFacing * facingAmount);

  vec3 albedo = foliageAlbedo(albedoSample.rgb) * vTint;
  // Grass hides the base of every plant from sky light.
  float groundOcclusion = mix(0.55, 1.0, smoothstep(0.0, 0.12, vLocalY));
  float occlusion = shape.b * groundOcclusion;
  // Look up the sun shadow half a crown toward the sun: the caster billboard faces the sun while
  // this one faces the eye, so sampling at the surface would shadow half of every tree by itself.
  vec3 shadowLookup = vWorldPos + uSunDir * vHalfWidth;
  // Leaves deep in the crown receive less of every light, not only less sky; light scattered
  // between leaves keeps the interior a deep green rather than a black hole in the crown.
  vec3 color = shadeDiffuse(albedo * (0.45 + 0.55 * occlusion), normal, shadowLookup, occlusion * (0.55 + 0.45 * occlusion));

  // Backlit foliage: thin, exposed leaves let warm sunlight through toward the viewer. Kept off the
  // filtered silhouette texels, where it would otherwise trace a bright outline around every crown.
  float silhouette = foliageSilhouette(coverage);
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float thinness = (1.0 - 0.6 * facingAmount) * shape.b * silhouette;
  float lit = sunShadow(shadowLookup);
  color += leafTransmission(albedo) * uSunColor * (0.65 * leafTranslucency(viewDir, normal) * thinness * lit);
  color += canopyScatter(albedo, 1.0 - lit);
  color *= mix(0.85, 1.0, silhouette);

  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

function createAtlasTexture(pixels, width, height) {
  const texture = new THREE.DataTexture(
    new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
    width,
    height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** A bottom-anchored unit quad (x in [-0.5, 0.5], y in [0, 1]) whose uvs cover one atlas sprite. */
function createSpriteQuad(rect) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([rect.u0, rect.v0, rect.u1, rect.v0, rect.u1, rect.v1, rect.u0, rect.v1], 2),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

/**
 * @param {{ heightAt: (x:number, z:number) => number, roadDistanceAt: (x:number, z:number) => number, extent: number,
 *   exclude?: (x:number, z:number) => boolean }} terrain  exclude is true where nothing may grow
 */
export function createVegetation({ heightAt, roadDistanceAt, extent, exclude = null }) {
  const atlas = paintSpriteAtlas();
  const scatter = scatterVegetation({ heightAt, roadDistanceAt, extent, kinds: SPRITE_KINDS, targetCount: TARGET_INSTANCES, exclude });

  const material = new THREE.ShaderMaterial({
    uniforms: withShared({
      uAtlasColor: { value: createAtlasTexture(atlas.color, atlas.width, atlas.height) },
      uAtlasShape: { value: createAtlasTexture(atlas.shape, atlas.width, atlas.height) },
      uFadeDistance: { value: SELECTION.radius },
    }),
    vertexShader,
    fragmentShader,
    // Billboards always face the eye, but the mirror pass flips winding; drawing both sides is free here.
    side: THREE.DoubleSide,
  });

  const capacityPerKind = new Uint32Array(SPRITE_KINDS.length);
  for (let i = 0; i < scatter.count; i++) capacityPerKind[scatter.kind[i]]++;

  const group = new THREE.Group();
  group.name = 'vegetation';
  const meshes = SPRITE_KINDS.map((kind, k) => {
    const mesh = new THREE.InstancedMesh(createSpriteQuad(atlas.rects[k]), material, Math.max(capacityPerKind[k], 1));
    mesh.name = `vegetation:${kind.name}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Every slot keeps the constant part of the matrix; re-selection only rewrites scale and position.
    const elements = mesh.instanceMatrix.array;
    for (let slot = 0; slot < elements.length / 16; slot++) elements.set(IDENTITY_ELEMENTS, slot * 16);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
    mesh.layers.enable(LAYER.SHADOW_CASTER);
    group.add(mesh);
    return mesh;
  });
  group.layers.enable(LAYER.MIRROR);
  group.layers.enable(LAYER.PROBE);
  group.layers.enable(LAYER.SHADOW_CASTER);

  const trigger = new TravelTrigger(RESELECT_STEP_M);
  const selected = new Uint32Array(scatter.count);
  const visiblePerKind = new Uint32Array(SPRITE_KINDS.length);
  let visibleTotal = 0;
  let selectedForwardX = 0;
  let selectedForwardZ = 1;
  let hasSelection = false;

  function reselect(x, z, forwardX, forwardZ) {
    const count = selectVisible(scatter.positionsXZ, x, z, forwardX, forwardZ, SELECTION, selected);
    visiblePerKind.fill(0);
    for (let n = 0; n < count; n++) {
      const i = selected[n];
      const k = scatter.kind[i];
      const offset = visiblePerKind[k]++ * 16;
      const elements = meshes[k].instanceMatrix.array;
      elements[offset] = scatter.mirrored[i] ? -scatter.width[i] : scatter.width[i];
      elements[offset + 3] = scatter.corridor[i];
      elements[offset + 5] = scatter.height[i];
      elements[offset + 12] = scatter.positionsXZ[i * 2];
      elements[offset + 13] = scatter.y[i];
      elements[offset + 14] = scatter.positionsXZ[i * 2 + 1];
    }
    meshes.forEach((mesh, k) => {
      mesh.count = visiblePerKind[k];
      if (mesh.count === 0) return;
      // Upload only the slots in use rather than the whole capacity.
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
      mesh.instanceMatrix.needsUpdate = true;
    });
    visibleTotal = count;
    selectedForwardX = forwardX;
    selectedForwardZ = forwardZ;
    hasSelection = true;
  }

  /** Re-selects after 5.5 m of travel (or a large turn). Returns true when it re-selected. */
  function update(x, z, forwardX, forwardZ) {
    const length = Math.hypot(forwardX, forwardZ);
    const fx = length > 1e-6 ? forwardX / length : selectedForwardX;
    const fz = length > 1e-6 ? forwardZ / length : selectedForwardZ;
    const turned = hasSelection && fx * selectedForwardX + fz * selectedForwardZ < RESELECT_COS_HEADING;
    if (turned) trigger.force();
    if (!trigger.update(x, z)) return false;
    reselect(x, z, fx, fz);
    return true;
  }

  /** Makes the next update() re-select regardless of how far the car moved (e.g. after a teleport). */
  function forceUpdate() {
    trigger.force();
  }

  function instanceCounts() {
    return { visible: visibleTotal, scattered: scatter.count, perKind: Array.from(visiblePerKind) };
  }

  return { group, update, forceUpdate, instanceCounts };
}

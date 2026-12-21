import { surfaceTexture } from './surfaceTexture.js';
import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { TravelTrigger } from '../core/schedule.js';
import { selectVisible } from './vegetationSelect.js';
import { CANOPY_CARD_KINDS, UNDERGROWTH_KINDS, paintForestAtlas } from './vegetationSprites.js';
import {
  FOREST_CORRIDOR,
  TRUNK_TOP_FRACTION,
  buildCanopyCards,
  scatterForestTrees,
  scatterUndergrowth,
} from './vegetationScatter.js';
import { FOLIAGE_SAMPLING_GLSL, FOREST_CORRIDOR_GLSL } from './vegetation.js';

/**
 * The forest corridor along the road: real 3D trunks, leaf-cluster cards hung high on them so the
 * canopy closes over the road, and crossed-quad undergrowth on the verges. Three instanced draws.
 *
 * Like the billboards, the CPU only picks the visible instances every few metres of travel and
 * copies their attributes into the instance buffers; the GPU redraws those buffers in between.
 * Near the car these trees replace the billboards of the same band; both layers cross-fade
 * between FOREST_CORRIDOR.fadeStart and fadeEnd metres from the car (see vegetation.js).
 */

const RESELECT_STEP_M = 6;
const RESELECT_COS_HEADING = Math.cos((35 * Math.PI) / 180);
// The selection must still hold every tree out to fadeEnd after the car has travelled a full step.
const TREE_SELECTION = {
  radius: FOREST_CORRIDOR.fadeEnd + 3 * RESELECT_STEP_M,
  nearRadius: 70,
  cosHalfAngle: Math.cos((110 * Math.PI) / 180),
};
const PLANT_FADE = { start: 100, end: 125 };
const PLANT_SELECTION = {
  radius: PLANT_FADE.end + 3 * RESELECT_STEP_M,
  nearRadius: 40,
  cosHalfAngle: Math.cos((110 * Math.PI) / 180),
};
const TRUNK_RADIAL_SEGMENTS = 6;
const TRUNK_HEIGHT_SEGMENTS = 6;

// ---------------------------------------------------------------------------------------------
// Trunks

// Collision radius over the scattered trunk radius: the drawn root flare swells the base.
const TRUNK_COLLIDER_FLARE = 1.3;

const trunkVertexShader = /* glsl */ `
${LIGHTING_GLSL}
${FOREST_CORRIDOR_GLSL}

attribute vec4 aBase;   // ground x, y, z, height
attribute vec4 aLean;   // top offset x, z; mid-trunk bend x, z
attribute vec4 aTrunk;  // base radius, species, seed, gap beyond the road edge

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vBark;
varying float vSpecies;
varying float vSeed;
varying float vGap;
varying float vFade;

const float PI = 3.14159265;

void main() {
  int species = int(aTrunk.y + 0.5);
  // The drawn trunk stops inside the crown. Seen from afar the small top boughs vanish below a
  // pixel while the trunk does not, and a full-height trunk poked out of every crown as a bare
  // spike (the palm silhouettes over the corridor). The axis itself is unchanged, so the cards
  // hung by trunkPointAt() still sit on it.
  float trunkTop = species == 0 ? 0.8 : 0.85;
  float t = position.y * trunkTop;
  float height = aBase.w;
  float topFraction = species == 0 ? ${TRUNK_TOP_FRACTION[0].toFixed(3)}
    : species == 1 ? ${TRUNK_TOP_FRACTION[1].toFixed(3)} : ${TRUNK_TOP_FRACTION[2].toFixed(3)};
  float heightAboveBase = t * height;
  // Root flare: trunks swell where they meet the ground.
  float flare = 1.0 + 0.6 * exp(-heightAboveBase * 1.8);
  float radius = aTrunk.x * mix(1.0, topFraction, pow(t, 0.8)) * flare;
  // Must match trunkPointAt() in vegetationScatter.js, which hangs the canopy cards on this axis.
  float leanAmount = pow(t, 1.5);
  float bendAmount = sin(PI * t);
  vec3 axis = vec3(
    aBase.x + aLean.x * leanAmount + aLean.z * bendAmount,
    aBase.y + heightAboveBase,
    aBase.z + aLean.y * leanAmount + aLean.w * bendAmount
  );
  vec2 ring = position.xz;
  vec3 worldPos = axis + vec3(ring.x, 0.0, ring.y) * radius;

  vWorldPos = worldPos;
  vNormal = vec3(ring.x, 0.0, ring.y);
  // Bark coordinates in metres (around the base circumference, up the trunk), turned per tree so
  // neighbouring trunks never show the same pattern.
  float turn = aTrunk.z * 6.2831853;
  vec2 turned = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * ring;
  vBark = vec3(turned * aTrunk.x + aTrunk.z * 17.0, heightAboveBase);
  vSpecies = aTrunk.y;
  vSeed = aTrunk.z;
  vGap = aTrunk.w;
  vFade = uPass == PASS_SHADOW ? 1.0 : forestCorridorAmount(aBase.xyz);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const trunkFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${FOLIAGE_SAMPLING_GLSL}

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec3 vBark;
varying float vSpecies;
varying float vSeed;
varying float vGap;
varying float vFade;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float valueNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x);
  float b = mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x);
  float c = mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x);
  float d = mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}

uniform sampler2D uBarkPhoto;
void main() {
  if (vFade < 1.0 && vFade < interleavedGradientNoise(gl_FragCoord.xy)) discard;
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }

  vec3 n = normalize(vNormal);
  vec3 around = normalize(cross(vec3(0.0, 1.0, 0.0), n));
  vec2 p = vBark.xy;
  float h = vBark.z;
  int species = int(vSpecies + 0.5);
  vec3 albedo;
  float relief;
  if (species == 0) {
    // Spruce: deep vertical furrows between grey-brown scaly plates.
    float furrow = valueNoise3(vec3(p * 9.0, h * 1.1));
    float plates = valueNoise3(vec3(p * 22.0, h * 6.0));
    float ridge = smoothstep(0.3, 0.7, furrow);
    albedo = mix(vec3(0.028, 0.021, 0.016), vec3(0.105, 0.085, 0.066), ridge) * (0.8 + 0.4 * plates);
    relief = ridge;
  } else if (species == 1) {
    // Beech: smooth grey bark, mottled, with a green algae film in patches.
    float mottle = valueNoise3(vec3(p * 3.0, h * 0.9));
    float fine = valueNoise3(vec3(p * 14.0, h * 10.0));
    albedo = mix(vec3(0.12, 0.12, 0.11), vec3(0.19, 0.19, 0.17), mottle) * (0.92 + 0.16 * fine);
    float algae = smoothstep(0.55, 0.8, valueNoise3(vec3(p * 1.5, h * 0.4)));
    albedo = mix(albedo, vec3(0.07, 0.09, 0.045), algae * 0.6);
    relief = 0.5 + 0.25 * (fine - 0.5);
  } else {
    // Birch: chalky white with dark horizontal lenticels and black marks; rough and dark at the foot.
    float lenticel = valueNoise3(vec3(p * 3.0, h * 24.0));
    float mark = valueNoise3(vec3(p * 1.6, h * 1.7));
    albedo = vec3(0.5, 0.48, 0.44) * (0.88 + 0.12 * valueNoise3(vec3(p * 8.0, h * 3.0)));
    albedo = mix(albedo, vec3(0.03, 0.028, 0.025), smoothstep(0.72, 0.8, lenticel) * 0.85);
    albedo = mix(albedo, vec3(0.025, 0.022, 0.02), smoothstep(0.74, 0.82, mark));
    float foot = 1.0 - smoothstep(0.4, 1.6 + 0.8 * vSeed, h + 0.4 * valueNoise3(vec3(p * 5.0, h * 2.0)));
    albedo = mix(albedo, vec3(0.055, 0.047, 0.04), foot);
    relief = 0.5 + 0.3 * (lenticel - 0.5) - 0.3 * foot;
  }

  // Moss grows on the side away from the sun and climbs highest near the damp ground.
  float shadedSide = dot(n.xz, -normalize(uSunDir.xz)) * 0.5 + 0.5;
  float nearGround = 1.0 - smoothstep(0.2, 4.0, h);
  float moss = smoothstep(0.55, 0.85, 0.55 * shadedSide + 0.45 * nearGround + 0.35 * (valueNoise3(vec3(p * 4.0, h * 1.5)) - 0.5));
  moss *= species == 2 ? 0.4 : 1.0;
  albedo = mix(albedo, vec3(0.04, 0.055, 0.016), moss);
  vec3 bark = texture2D(uBarkPhoto, p*vec2(.92,.58)).rgb;
  albedo *= mix(vec3(.71),.42+bark*3.,species==2?.49:.77);

  // Furrow relief turns the surface around the trunk, so plates catch the light and furrows do not.
  n = normalize(n + around * (relief - 0.5) * 0.9);
  // Deep in the forest and at the foot of the trunk little sky gets through the canopy.
  float interior = smoothstep(2.0, 20.0, vGap);
  float occlusion = mix(0.35, 1.0, smoothstep(0.0, 5.0, h)) * mix(1.0, 0.55, interior) * (0.7 + 0.3 * relief);
  // A low sun reaches a trunk almost square-on, so without this every trunk the atlas misses
  // (beyond its 90 m window, or through the gaps between sparse cards) glowed as a pale pole.
  // In a real stand the surrounding crowns intercept most of that light, leaving moving dapples
  // that open up toward the crowns and stay rarer deep in the stand.
  float dapple = smoothstep(0.5, 0.78, valueNoise3(vWorldPos * vec3(0.7, 0.22, 0.7) + vSeed * 31.0));
  float sunAccess = mix(0.1, 1.0, dapple) * mix(1.0, 0.45, interior);
  sunAccess = mix(sunAccess, 1.0, smoothstep(10.0, 22.0, h) * 0.5);
  vec3 color = shadeDiffuseSunScaled(albedo, n, vWorldPos, occlusion, sunAccess);
  // Inside a stand the light scattered by the crowns outweighs the blue skylight reaching a trunk;
  // without it the bark went grey-blue.
  color += canopyScatter(albedo, 0.55 * occlusion);
  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

// ---------------------------------------------------------------------------------------------
// Canopy cards and undergrowth share the foliage atlas and most of their shading.

const CARD_ROTATION_GLSL = /* glsl */ `
// Pitch tips the card's +x axis downward, then yaw turns +x to (cos yaw, 0, -sin yaw).
vec3 orientCard(vec3 v, float yaw, float pitch) {
  float cp = cos(pitch);
  float sp = sin(pitch);
  v = vec3(v.x * cp + v.y * sp, -v.x * sp + v.y * cp, v.z);
  float cy = cos(yaw);
  float sy = sin(yaw);
  return vec3(v.x * cy + v.z * sy, v.y, -v.x * sy + v.z * cy);
}

// Per-spray colour variety: brightness, a warm (yellow-green, sun-crown) to cool (deep blue-green,
// shade leaf) axis and a little olive. A real canopy is never one green; uniform tints were a
// large part of why the corridor read as a painted backdrop.
vec3 foliageTint(float seed) {
  float warmth = fract(seed * 7.13) - 0.5;
  float olive = fract(seed * 13.7) - 0.5;
  vec3 tint = vec3(1.0 + 0.26 * warmth + 0.06 * olive, 1.0 + 0.05 * warmth, 1.0 - 0.32 * warmth - 0.08 * olive);
  return (0.82 + 0.36 * seed) * tint;
}
`;

const canopyVertexShader = /* glsl */ `
${LIGHTING_GLSL}
${FOREST_CORRIDOR_GLSL}
${CARD_ROTATION_GLSL}

attribute vec4 aCenter;  // x, y, z, size
attribute vec4 aOrient;  // yaw, pitch, atlas variant, seed
attribute vec4 aCrown;   // crown centre x, y, z, crown radius

uniform vec4 uCardRects[${CANOPY_CARD_KINDS.length}];

varying vec2 vUv;
varying vec2 photoUv;
varying vec3 vWorldPos;
varying vec3 vPlaneNormal;
varying vec3 vCrownCentre;
varying float vCrownRadius;
varying vec3 vTint;
varying float vFade;

void main() {
  float yaw = aOrient.x;
  float pitch = aOrient.y;
  float seed = aOrient.w;
  vec3 worldPos = aCenter.xyz + orientCard(position * aCenter.w, yaw, pitch);
  // Slow sway of the whole spray, stronger at its rim. Frozen for the shadow pass, which is only
  // re-rendered as the car travels and must not jitter.
  if (uPass != PASS_SHADOW) {
    float phase = uTime * (0.7 + 0.5 * seed) + seed * 6.2831 + aCenter.x * 0.07;
    worldPos += vec3(sin(phase), 0.3 * sin(phase * 1.7), cos(phase * 0.8)) * 0.04 * (0.4 + length(position)) * aCenter.w * 0.25;
  }

  photoUv=vec2((aOrient.z+mix(.009,.991,uv.x))/3.,uv.y);
  vUv = mix(uCardRects[int(aOrient.z + 0.5)].xy, uCardRects[int(aOrient.z + 0.5)].zw, uv);
  vWorldPos = worldPos;
  vPlaneNormal = orientCard(normal, yaw, pitch);
  vCrownCentre = aCrown.xyz;
  vCrownRadius = aCrown.w;
  vTint = foliageTint(seed);
  vFade = uPass == PASS_SHADOW ? 1.0 : forestCorridorAmount(aCenter.xyz);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const canopyFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${FOLIAGE_SAMPLING_GLSL}

uniform sampler2D uForestColor;
uniform sampler2D uForestShape;
uniform sampler2D uCanopyPhoto;
uniform float uPhotoReady;

varying vec2 vUv;
varying vec2 photoUv;
varying vec3 vWorldPos;
varying vec3 vPlaneNormal;
varying vec3 vCrownCentre;
varying float vCrownRadius;
varying vec3 vTint;
varying float vFade;

void main() {
  vec2 uvDx;
  vec2 uvDy;
  vec4 albedoSample = sampleFoliageAtlas(uForestColor, vUv, uvDx, uvDy);
  // Close branches carry real leaf silhouettes. Beyond the canopy corridor the thick
  // procedural atlas still meshes with the distant tree impostors.
  float photoBlend=uPhotoReady*(1.-smoothstep(34.,96.,length(cameraPosition-vWorldPos)));
  vec4 photo=texture2D(uCanopyPhoto,photoUv);
  photo.a=min(1.,photo.a*1.3);
  albedoSample.a=mix(albedoSample.a,photo.a,photoBlend*.78);
  if (foliageCoverageDiscard(albedoSample.a)) discard;
  if (vFade < 1.0 && vFade < interleavedGradientNoise(gl_FragCoord.xy)) discard;
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }
  vec4 shape = textureGrad(uForestShape, vUv, uvDx, uvDy);

  // Light the spray as part of a rounded crown rather than as a flat card.
  vec3 planeNormal = normalize(vPlaneNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 fromCrown = vWorldPos - vCrownCentre;
  float crownDepth = clamp(length(fromCrown) / max(vCrownRadius, 0.5), 0.0, 1.0);
  vec3 crownNormal = normalize(fromCrown + vec3(0.0, 0.3 * vCrownRadius, 0.0));
  vec2 leafTilt = shape.rg * 2.0 - 1.0;
  vec3 n = normalize(crownNormal + 0.35 * planeNormal + 0.25 * vec3(leafTilt.x, leafTilt.y, -leafTilt.x));

  float silhouette = foliageSilhouette(albedoSample.a);
  // Leaves deep inside the crown see little sky, and its underside sees none from above; the
  // painted occlusion adds the spray's own depth.
  float underside = smoothstep(-0.7, 0.5, fromCrown.y / max(vCrownRadius, 0.5));
  float occlusion = shape.b * mix(0.4, 1.0, smoothstep(0.1, 1.0, crownDepth)) * mix(0.55, 1.0, underside);
  vec3 albedo = mix(foliageAlbedo(albedoSample.rgb), photo.rgb*.85, photoBlend * smoothstep(.18,.48,photo.a)) * vTint;
  // The sun shadow is looked up toward the sun so the card does not shadow itself; the crown's
  // upper sprays still shade its lower and inner ones.
  vec3 shadowLookup = vWorldPos + uSunDir * 0.8;
  vec3 color = shadeDiffuse(albedo * (0.45 + 0.55 * occlusion), n, shadowLookup, occlusion * (0.55 + 0.45 * occlusion));

  // The low sun shining through the leaves toward the eye lights the canopy from within.
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float lit = sunShadow(shadowLookup);
  color += leafTransmission(albedo) * uSunColor * (0.85 * leafTranslucency(viewDir, n) * silhouette * shape.b * lit);
  color += canopyScatter(albedo, 1.0 - lit);
  // Waxy leaf cuticle: a soft sun sheen on the leaves angled toward the eye, damp after rain.
  vec3 halfVector = normalize(uSunDir - viewDir);
  float sheen = pow(max(dot(n, halfVector), 0.0), 24.0) * max(dot(n, uSunDir), 0.0);
  color += uSunColor * (0.06 * sheen * silhouette * lit);
  color *= mix(0.85, 1.0, silhouette);

  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

const undergrowthVertexShader = /* glsl */ `
${LIGHTING_GLSL}
${FOREST_CORRIDOR_GLSL}
${CARD_ROTATION_GLSL}

attribute vec4 aBase;    // ground x, y, z, yaw
attribute vec4 aParams;  // width, height, kind, seed

uniform vec4 uPlantRects[${UNDERGROWTH_KINDS.length}];

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vPlaneNormal;
varying vec3 vTint;
varying float vLocalY;
varying float vFade;

void main() {
  float seed = aParams.w;
  vec3 scaled = vec3(position.x * aParams.x, position.y * aParams.y, position.z * aParams.x);
  vec3 worldPos = aBase.xyz + orientCard(scaled, aBase.w, 0.0);
  float phase = uTime * (1.1 + 0.6 * seed) + seed * 6.2831 + aBase.x * 0.2;
  worldPos.xz += vec2(sin(phase), cos(phase * 1.3)) * 0.05 * position.y * position.y * aParams.y;

  int kind = int(aParams.z + 0.5);
  vUv = mix(uPlantRects[kind].xy, uPlantRects[kind].zw, uv);
  vWorldPos = worldPos;
  vPlaneNormal = orientCard(normal, aBase.w, 0.0);
  vTint = foliageTint(seed);
  vLocalY = position.y;
  float distance = length(aBase.xz - carWorldPosition().xz);
  vFade = smoothstep(${PLANT_FADE.end.toFixed(1)}, ${PLANT_FADE.start.toFixed(1)}, distance);
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const undergrowthFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${FOLIAGE_SAMPLING_GLSL}

uniform sampler2D uForestColor;
uniform sampler2D uForestShape;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vPlaneNormal;
varying vec3 vTint;
varying float vLocalY;
varying float vFade;

void main() {
  vec2 uvDx;
  vec2 uvDy;
  vec4 albedoSample = sampleFoliageAtlas(uForestColor, vUv, uvDx, uvDy);
  if (foliageCoverageDiscard(albedoSample.a)) discard;
  if (vFade < 1.0 && vFade < interleavedGradientNoise(gl_FragCoord.xy)) discard;
  vec4 shape = textureGrad(uForestShape, vUv, uvDx, uvDy);

  vec3 planeNormal = normalize(vPlaneNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec2 leafTilt = shape.rg * 2.0 - 1.0;
  vec3 n = normalize(vec3(0.0, 0.8, 0.0) + 0.5 * planeNormal + 0.3 * vec3(leafTilt.x, leafTilt.y, 0.0));
  float silhouette = foliageSilhouette(albedoSample.a);
  // The base of every plant sits in the shade of its own leaves and of the litter around it.
  float occlusion = shape.b * mix(0.3, 1.0, smoothstep(0.0, 0.7, vLocalY));
  vec3 albedo = foliageAlbedo(albedoSample.rgb) * vTint;
  vec3 color = shadeDiffuse(albedo * (0.45 + 0.55 * occlusion), n, vWorldPos + uSunDir * 0.3, occlusion * (0.55 + 0.45 * occlusion));

  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float lit = sunShadow(vWorldPos + uSunDir * 0.3);
  color += leafTransmission(albedo) * uSunColor * (0.7 * leafTranslucency(viewDir, n) * silhouette * shape.b * lit);
  color += canopyScatter(albedo, 1.0 - lit);
  color *= mix(0.85, 1.0, silhouette);

  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

// ---------------------------------------------------------------------------------------------
// Geometry

/** A unit open cylinder: y in [0, 1], unit-circle rings in xz, faces wound to point outward. */
function createTrunkGeometry() {
  const positions = [];
  const indices = [];
  const ringSize = TRUNK_RADIAL_SEGMENTS;
  for (let j = 0; j <= TRUNK_HEIGHT_SEGMENTS; j++) {
    for (let i = 0; i < ringSize; i++) {
      const angle = (i / ringSize) * Math.PI * 2;
      positions.push(Math.cos(angle), j / TRUNK_HEIGHT_SEGMENTS, Math.sin(angle));
    }
  }
  for (let j = 0; j < TRUNK_HEIGHT_SEGMENTS; j++) {
    for (let i = 0; i < ringSize; i++) {
      const a = j * ringSize + i;
      const b = j * ringSize + ((i + 1) % ringSize);
      const c = b + ringSize;
      const d = a + ringSize;
      indices.push(a, c, b, a, d, c);
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Two crossed unit quads centred on the origin: one lying in the xz plane (seen from below as a
 * canopy layer), one standing in the xy plane (seen from the side). u runs along +x on both.
 */
function createCardGeometry() {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5,
    -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
  ], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
  ], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geometry;
}

/** Two crossed upright unit quads standing on the origin (x and z in [-0.5, 0.5], y in [0, 1]). */
function createPlantGeometry() {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
    0, 0, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5,
  ], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
    1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
  ], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geometry;
}

/** Adds per-instance vec4 attributes (sized for `capacity` instances) that re-selection rewrites. */
function addInstanceAttributes(geometry, names, capacity) {
  for (const name of names) {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(capacity, 1) * 4), 4);
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
  }
  geometry.instanceCount = 0;
}

/** Copies vec4 records [from, from + count) of `source` into `attribute` at record `to`. */
function copyRecords(attribute, source, from, count, to) {
  attribute.array.set(source.subarray(from * 4, (from + count) * 4), to * 4);
}

function commitAttributes(geometry, names, count) {
  geometry.instanceCount = count;
  for (const name of names) {
    const attribute = geometry.getAttribute(name);
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, Math.max(count, 1) * 4);
    attribute.needsUpdate = true;
  }
}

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
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const rectsToVectors = (rects) => rects.map((rect) => new THREE.Vector4(rect.u0, rect.v0, rect.u1, rect.v1));

function createInstancedMesh(name, geometry, material, layers) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.visible = false;
  for (const layer of layers) mesh.layers.enable(layer);
  return mesh;
}

// ---------------------------------------------------------------------------------------------

/**
 * @param {object} options
 * @param {(x:number, z:number) => number} options.heightAt terrain height
 * @param {(x:number, z:number) => number} options.roadDistanceAt distance to the road centreline
 * @param {{ samplesXZ: Float32Array, halfWidth: number }} options.road the road (centreline samples)
 * @param {number} [options.extent] terrain half-extent; trees beyond it are dropped
 * @param {(x:number, z:number) => boolean} [options.exclude] true where nothing may grow (towns,
 *   bridges, tunnel mouths, lakes)
 */
export function createForest({ heightAt, roadDistanceAt, road, extent = Infinity, exclude = null }) {
  const placement = { roadSamplesXZ: road.samplesXZ, heightAt, roadDistanceAt, roadHalfWidth: road.halfWidth, exclude };
  const trees = keepInsideTerrain(scatterForestTrees(placement), extent);
  const cards = buildCanopyCards(trees);
  const plants = scatterUndergrowth({ ...placement, kinds: UNDERGROWTH_KINDS });
  const atlas = paintForestAtlas();
  const atlasUniforms = {
    uForestColor: { value: createAtlasTexture(atlas.color, atlas.width, atlas.height) },
    uForestShape: { value: createAtlasTexture(atlas.shape, atlas.width, atlas.height) },
  };

  const trunkGeometry = createTrunkGeometry();
  const trunkAttributes = ['aBase', 'aLean', 'aTrunk'];
  addInstanceAttributes(trunkGeometry, trunkAttributes, trees.count);
  const trunkMaterial = new THREE.ShaderMaterial({
    uniforms: withShared({uBarkPhoto:{value:surfaceTexture('bark.jpg')}}),
    vertexShader: trunkVertexShader,
    fragmentShader: trunkFragmentShader,
  });

  const cardGeometry = createCardGeometry();
  const cardAttributes = ['aCenter', 'aOrient', 'aCrown'];
  addInstanceAttributes(cardGeometry, cardAttributes, cards.count);
  const photo=surfaceTexture('canopy.png');
  photo.wrapS=photo.wrapT=THREE.ClampToEdgeWrapping;
  const photoReady={value:0};
  if (photo.image) photoReady.value=1;
  else photo.onUpdate=()=> { photoReady.value=1; };
  const canopyMaterial = new THREE.ShaderMaterial({
    uniforms: withShared({ ...atlasUniforms, uCanopyPhoto:{value:photo}, uPhotoReady:photoReady, uCardRects: { value: rectsToVectors(atlas.cardRects) } }),
    vertexShader: canopyVertexShader,
    fragmentShader: canopyFragmentShader,
    // Cards are seen from above and below; the shading flips the normal for back faces.
    side: THREE.DoubleSide,
  });

  const plantGeometry = createPlantGeometry();
  const plantAttributes = ['aBase', 'aParams'];
  addInstanceAttributes(plantGeometry, plantAttributes, plants.count);
  const undergrowthMaterial = new THREE.ShaderMaterial({
    uniforms: withShared({ ...atlasUniforms, uPlantRects: { value: rectsToVectors(atlas.plantRects) } }),
    vertexShader: undergrowthVertexShader,
    fragmentShader: undergrowthFragmentShader,
    side: THREE.DoubleSide,
  });

  const casterLayers = [LAYER.MIRROR, LAYER.PROBE, LAYER.SHADOW_CASTER];
  const trunkMesh = createInstancedMesh('forest:trunks', trunkGeometry, trunkMaterial, casterLayers);
  const canopyMesh = createInstancedMesh('forest:canopy', cardGeometry, canopyMaterial, casterLayers);
  // Undergrowth is too low and too fine to matter in the 1024² shadow tile; it is not a caster.
  const undergrowthMesh = createInstancedMesh('forest:undergrowth', plantGeometry, undergrowthMaterial, [LAYER.MIRROR, LAYER.PROBE]);

  const group = new THREE.Group();
  group.name = 'forest';
  group.add(trunkMesh, canopyMesh, undergrowthMesh);

  const trigger = new TravelTrigger(RESELECT_STEP_M);
  const selectedTrees = new Uint32Array(trees.count);
  const selectedPlants = new Uint32Array(plants.count);
  const visible = { trunks: 0, cards: 0, plants: 0 };
  let selectedForwardX = 0;
  let selectedForwardZ = 1;
  let hasSelection = false;

  function reselect(x, z, forwardX, forwardZ) {
    const treeCount = selectVisible(trees.positionsXZ, x, z, forwardX, forwardZ, TREE_SELECTION, selectedTrees);
    let cardCount = 0;
    for (let n = 0; n < treeCount; n++) {
      const i = selectedTrees[n];
      copyRecords(trunkGeometry.getAttribute('aBase'), trees.base, i, 1, n);
      copyRecords(trunkGeometry.getAttribute('aLean'), trees.lean, i, 1, n);
      copyRecords(trunkGeometry.getAttribute('aTrunk'), trees.trunk, i, 1, n);
      const first = cards.first[i];
      const count = cards.perTree[i];
      copyRecords(cardGeometry.getAttribute('aCenter'), cards.center, first, count, cardCount);
      copyRecords(cardGeometry.getAttribute('aOrient'), cards.orient, first, count, cardCount);
      copyRecords(cardGeometry.getAttribute('aCrown'), cards.crown, first, count, cardCount);
      cardCount += count;
    }
    commitAttributes(trunkGeometry, trunkAttributes, treeCount);
    commitAttributes(cardGeometry, cardAttributes, cardCount);

    const plantCount = selectVisible(plants.positionsXZ, x, z, forwardX, forwardZ, PLANT_SELECTION, selectedPlants);
    for (let n = 0; n < plantCount; n++) {
      const i = selectedPlants[n];
      copyRecords(plantGeometry.getAttribute('aBase'), plants.base, i, 1, n);
      copyRecords(plantGeometry.getAttribute('aParams'), plants.params, i, 1, n);
    }
    commitAttributes(plantGeometry, plantAttributes, plantCount);

    trunkMesh.visible = treeCount > 0;
    canopyMesh.visible = cardCount > 0;
    undergrowthMesh.visible = plantCount > 0;
    visible.trunks = treeCount;
    visible.cards = cardCount;
    visible.plants = plantCount;
    selectedForwardX = forwardX;
    selectedForwardZ = forwardZ;
    hasSelection = true;
  }

  /** Re-selects after 6 m of travel (or a large turn). Returns true when it re-selected. */
  function update(x, z, forwardX, forwardZ) {
    const length = Math.hypot(forwardX, forwardZ);
    const fx = length > 1e-6 ? forwardX / length : selectedForwardX;
    const fz = length > 1e-6 ? forwardZ / length : selectedForwardZ;
    // Turning on the spot uncovers the culled sector behind the car without any travel.
    if (hasSelection && fx * selectedForwardX + fz * selectedForwardZ < RESELECT_COS_HEADING) trigger.force();
    if (!trigger.update(x, z)) return false;
    reselect(x, z, fx, fz);
    return true;
  }

  /** Makes the next update() re-select regardless of how far the car moved (e.g. after a teleport). */
  function forceUpdate() {
    trigger.force();
  }

  function instanceCounts() {
    return { ...visible, totalTrees: trees.count, totalCards: cards.count, totalPlants: plants.count };
  }

  /** Trunks as collision circles; the root flare makes the base wider than the scattered radius. */
  function trunkColliders() {
    const colliders = [];
    for (let i = 0; i < trees.count; i++) {
      colliders.push({ x: trees.base[i * 4], z: trees.base[i * 4 + 2], r: trees.trunk[i * 4] * TRUNK_COLLIDER_FLARE, kind: 'tree' });
    }
    return colliders;
  }

  return { group, update, forceUpdate, instanceCounts, trunkColliders };
}

/** Drops trees outside the terrain (the road loop stays well inside it, but be safe at the rim). */
function keepInsideTerrain(trees, extent) {
  if (!Number.isFinite(extent)) return trees;
  const keep = [];
  for (let i = 0; i < trees.count; i++) {
    if (Math.abs(trees.base[i * 4]) < extent && Math.abs(trees.base[i * 4 + 2]) < extent) keep.push(i);
  }
  if (keep.length === trees.count) return trees;
  const pick = (source, stride) => {
    const out = new Float32Array(keep.length * stride);
    keep.forEach((i, n) => out.set(source.subarray(i * stride, (i + 1) * stride), n * stride));
    return out;
  };
  return {
    count: keep.length,
    base: pick(trees.base, 4),
    lean: pick(trees.lean, 4),
    trunk: pick(trees.trunk, 4),
    roadward: pick(trees.roadward, 2),
    positionsXZ: pick(trees.positionsXZ, 2),
  };
}

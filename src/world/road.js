import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { ROAD_HALF_WIDTH } from './terrainField.js';
import { createTrack } from './track.js';

const CROSS_SEGMENTS = 6;
const TARGET_DASH_PERIOD = 12;

const roadVertexShader = /* glsl */ `
varying vec3 vWorldPos;
varying vec2 vUv;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const roadFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}

uniform sampler2D uMirrorMap;
uniform mat4 uMirrorMatrix;
uniform float uMirrorEnabled;
uniform float uHalfWidth;
uniform float uDashPeriod;

varying vec3 vWorldPos;
varying vec2 vUv;

const float PI = 3.14159265;

// Coverage of a stripe |x - centre| < halfWidth, filtered over the pixel footprint so distant
// lines thin out smoothly instead of breaking into dashes of aliasing.
float stripe(float x, float centre, float halfWidth, float footprint) {
  float aa = max(footprint, 1e-4);
  return clamp((halfWidth - abs(x - centre)) / aa + 0.5, 0.0, 1.0);
}

// A thin crack where a noise field crosses zero. |field| / fwidth(field) is the distance to the
// zero line in pixels, so the crack keeps a constant width in metres. A width in field units made
// cracks swell into thick black worms wherever the noise was flat, which read as cables on the
// road. Cracks narrower than a pixel fade instead of aliasing into bright-dark stair steps.
float crackLine(float field, float widthMetres, float footprint) {
  float distancePixels = abs(field) / max(fwidth(field), 1e-6);
  float widthPixels = widthMetres / footprint;
  float line = 1.0 - smoothstep(widthPixels * 0.5, widthPixels * 0.5 + 1.0, distancePixels);
  return line * clamp(widthPixels * 1.5, 0.0, 1.0);
}

// Interleaved gradient noise: a cheap per-pixel rotation for the blur kernel that TAA averages out.
float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

vec3 analyticSkyReflection(vec3 dir) {
  float up = clamp(dir.y, 0.0, 1.0);
  return mix(hazeColor(dir), uSkyAmbient * 1.35, smoothstep(0.0, 0.45, up));
}

vec3 sampleMirror(vec3 n, float roughness, out bool valid) {
  vec4 projected = uMirrorMatrix * vec4(vWorldPos, 1.0);
  valid = projected.w > 1e-4;
  if (!valid) return vec3(0.0);
  vec2 uv = projected.xy / projected.w;
  // Bumps bend the reflected ray; wet roads mostly smear reflections vertically, so the
  // distortion and blur kernels are stretched along screen y.
  uv += n.xz * vec2(0.06, 0.15);
  float radius = roughness * roughness * 0.09 + 0.0015;
  float angle = interleavedGradientNoise(gl_FragCoord.xy + uTime * 61.0) * 2.0 * PI;
  mat2 rotation = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  vec2 stretch = vec2(1.0, 2.8) * radius;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 0.5 * PI + 0.785;
    float r = (float(i) + 0.5) / 4.0;
    vec2 offset = rotation * vec2(cos(a), sin(a)) * sqrt(r);
    vec2 tapUv = clamp(uv + offset * stretch, vec2(0.001), vec2(0.999));
    sum += srgbToLinear(textureLod(uMirrorMap, tapUv, 0.0).rgb);
  }
  return sum * 0.25;
}

void main() {
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }

  vec2 world = vWorldPos.xz;
  float across = vUv.x * uHalfWidth;
  float absAcross = abs(across);
  float along = vUv.y;
  float footprint = max(length(fwidth(world)), 1e-4);
  // Small details (cracks, stones, leaves) fade out once they shrink below a few pixels.
  float detailFade = 1.0 - smoothstep(0.03, 0.12, footprint);

  // --- Layout ---------------------------------------------------------------------------------
  // Wheel tracks sit 0.85 m either side of each lane centre: rubbered darker, polished smoother
  // and slightly sunken, so they are where the water collects.
  float laneOffset = absAcross - uHalfWidth * 0.5;
  float trackOffset = (abs(laneOffset) - 0.85) / 0.3;
  float tracks = exp(-trackOffset * trackOffset) * (0.75 + 0.25 * valueNoise(vec2(along * 0.05, across)));
  float edgeZone = smoothstep(uHalfWidth - 1.2, uHalfWidth, absAcross);

  float grain = fbmFiltered(world * 5.0, footprint * 5.0, 3);
  float blotches = fbmFiltered(world * 0.11, footprint * 0.11, 4);
  float stains = fbmFiltered(world * 0.6 + 17.0, footprint * 0.6, 3);
  float age = fbmFiltered(world * 0.02 + 5.0, footprint * 0.02, 2);

  // --- Base asphalt: weathered grey binder with light aggregate showing through -------------------
  // Light aggregate stones; each lattice cell may hold one round stone at a jittered position (a
  // bare cell test would read as square pixels close to the camera).
  vec2 stoneGrid = world * 22.0;
  vec2 stoneCell = floor(stoneGrid);
  vec2 stoneCentre = 0.5 + (vec2(hash21(stoneCell + vec2(37.0, 0.0)), hash21(stoneCell + vec2(0.0, 53.0))) - 0.5) * 0.4;
  float stoneRadius = 0.16 + 0.14 * hash21(stoneCell + vec2(91.0, 17.0));
  float stoneEdge = max(footprint * 22.0, 0.04);
  float stoneShape = 1.0 - smoothstep(stoneRadius - stoneEdge, stoneRadius + stoneEdge, length(fract(stoneGrid) - stoneCentre));
  float stoneFade = 1.0 - smoothstep(0.02, 0.06, footprint);
  float stones = step(0.75, hash21(stoneCell)) * stoneShape * stoneFade;
  // Their average contribution stands in for them once they are sub-pixel.
  float stoneAverage = 0.2 * 0.17 * (1.0 - stoneFade);

  vec3 binder = srgbToLinear(vec3(0.235, 0.235, 0.232)) * (1.0 + 0.08 * age);
  vec3 asphalt = binder * (1.0 + 0.22 * grain + 0.18 * blotches);
  asphalt += srgbToLinear(vec3(0.44, 0.43, 0.41)) * (stones * (0.4 + 0.6 * hash21(stoneCell + 5.0)) + stoneAverage) * 0.15;
  asphalt = mix(asphalt, asphalt * 0.72, smoothstep(0.25, 0.7, stains) * 0.5);
  asphalt *= mix(1.0, 0.7, tracks);

  // --- Repairs: rectangular patches of newer, blacker asphalt with tar-sealed seams --------------
  float cellLength = 17.0;
  float cellIndex = floor(along / cellLength);
  float laneSide = across > 0.0 ? 1.0 : 0.0;
  vec2 patchKey = vec2(cellIndex, laneSide);
  float hasPatch = step(0.72, hash21(patchKey + 7.0));
  float patchStart = hash21(patchKey + 13.0) * cellLength * 0.5;
  float patchLength = 2.5 + hash21(patchKey + 19.0) * (cellLength * 0.5 - 2.5);
  // Most patches cover the wheel tracks of one lane; a few run across the whole width.
  bool fullWidth = hash21(patchKey + 23.0) > 0.8;
  float patchInner = fullWidth ? -uHalfWidth : 0.3 + hash21(patchKey + 29.0) * 0.6;
  float patchOuter = fullWidth ? uHalfWidth : uHalfWidth - 0.4 - hash21(patchKey + 31.0) * 0.8;
  float localAlong = along - cellIndex * cellLength;
  float sideAcross = fullWidth ? across : absAcross;
  vec2 patchDistance = vec2(
    min(localAlong - patchStart, patchStart + patchLength - localAlong),
    min(sideAcross - patchInner, patchOuter - sideAcross)
  );
  float patchEdgeDistance = min(patchDistance.x, patchDistance.y);
  float patchAA = max(footprint, 0.01);
  float repairPatch = hasPatch * smoothstep(-patchAA, patchAA, patchEdgeDistance);
  float patchSeam = hasPatch * (1.0 - smoothstep(0.04, 0.04 + patchAA, abs(patchEdgeDistance)));
  vec3 freshAsphalt = srgbToLinear(vec3(0.17, 0.17, 0.175)) * (1.0 + 0.15 * grain);
  asphalt = mix(asphalt, freshAsphalt, repairPatch);

  // --- Cracks ----------------------------------------------------------------------------------
  // Mostly longitudinal cracks (traffic and frost open them along the road) in old, unpatched
  // areas; denser block cracking along the edges; a few transverse cracks; and the centre joint.
  // Some older cracks have been sealed with glossy tar. Road coordinates are stretched along the
  // road so the noise isolines run with it.
  vec2 roadCoords = vec2(across, along);
  float crackZone = smoothstep(-0.1, 0.35, age + blotches * 0.4) * (1.0 - repairPatch);
  float network = crackLine(fbmFiltered(roadCoords * vec2(0.9, 0.22) + 71.0, footprint * 0.9, 3), 0.008, footprint) * crackZone;
  float blockCracks = crackLine(fbmFiltered(world * 1.3 + 9.0, footprint * 1.3, 2), 0.01, footprint)
    * edgeZone * smoothstep(0.0, 0.3, blotches + 0.2) * (1.0 - repairPatch);
  float transverseCell = floor(along / 11.0);
  float transversePos = transverseCell * 11.0 + 2.0 + hash21(vec2(transverseCell, 3.0)) * 7.0
    + (valueNoise(vec2(across * 1.3, transverseCell)) - 0.5) * 0.35;
  float transverse = step(0.55, hash21(vec2(transverseCell, 5.0)))
    * stripe(along, transversePos, 0.012, fwidth(along) * 1.5)
    * smoothstep(0.0, 0.4, valueNoise(vec2(across * 0.6, transverseCell * 3.1)) - 0.25) * (1.0 - repairPatch);
  float centreJoint = stripe(across + (valueNoise(vec2(along * 0.4, 0.0)) - 0.5) * 0.12, 0.0, 0.01, fwidth(across) * 1.5)
    * smoothstep(-0.2, 0.2, fbmFiltered(vec2(along * 0.05, 1.0), 0.0, 2));
  float cracks = max(max(network, blockCracks), max(transverse, centreJoint)) * detailFade;
  // Kept rare and only partly opaque: long, fully black sealant loops read as cables on the road.
  float sealedCracks = crackLine(fbmFiltered(roadCoords * vec2(0.7, 0.09) + 33.0, footprint * 0.7, 3), 0.025, footprint)
    * smoothstep(0.3, 0.55, -age) * detailFade * 0.6;
  sealedCracks = max(sealedCracks, patchSeam * 0.9);
  asphalt *= 1.0 - 0.65 * cracks;
  asphalt = mix(asphalt, asphalt * 0.35, sealedCracks);

  // --- Markings: worn white paint, scrubbed away where the tyres run ----------------------------
  float acrossFootprint = fwidth(across);
  float alongFootprint = fwidth(along);
  float dashPhase = fract(along / uDashPeriod) * uDashPeriod;
  float dashOn = stripe(dashPhase, 2.25, 2.25, alongFootprint);
  float centreLine = stripe(across, 0.0, 0.07, acrossFootprint) * dashOn;
  float edgeLines = stripe(absAcross, uHalfWidth - 0.3, 0.075, acrossFootprint);
  float wear = smoothstep(-0.45, 0.35, fbmFiltered(world * 0.9 + 41.0, footprint * 0.9, 4)) * (0.65 + 0.35 * grain);
  // Speckled loss of paint at close range: the aggregate shows through. Fine (1.25 cm) and only
  // partial, because full-depth 2.5 cm holes read as a blocky checkerboard in the garage close-up.
  wear *= mix(1.0, 0.55 + 0.45 * step(0.3, hash21(floor(world * 80.0))), stoneFade * 0.6);
  float paint = max(centreLine, edgeLines) * wear * (1.0 - repairPatch * 0.85) * (1.0 - cracks);
  vec3 paintColor = srgbToLinear(vec3(0.78, 0.77, 0.73));
  vec3 albedo = mix(asphalt, paintColor * (0.85 + 0.15 * grain), paint);

  // --- Leaf litter blown against the edges -------------------------------------------------------
  vec2 leafGrid = world * 7.0;
  vec2 leafCell = floor(leafGrid);
  vec2 leafCentre = 0.5 + (vec2(hash21(leafCell + 3.0), hash21(leafCell + 11.0)) - 0.5) * 0.5;
  // Each leaf is a randomly turned, randomly sized ellipse so the scatter has no visible lattice.
  float leafAngle = hash21(leafCell + 17.0) * PI;
  vec2 leafOffset = mat2(cos(leafAngle), sin(leafAngle), -sin(leafAngle), cos(leafAngle)) * (fract(leafGrid) - leafCentre);
  float leafSize = 0.1 + 0.14 * hash21(leafCell + 23.0);
  float leafShape = 1.0 - smoothstep(leafSize * 0.7, leafSize, length(leafOffset * vec2(1.0, 1.8)));
  float leafDensity = smoothstep(uHalfWidth - 1.6, uHalfWidth - 0.1, absAcross) * smoothstep(-0.2, 0.4, stains + 0.2);
  float leaves = leafShape * step(1.0 - leafDensity * 0.6, hash21(leafCell + 5.0)) * stoneFade;
  // Far away the scattered leaves average into a brownish tint on the edges.
  float leafCover = mix(leafDensity * 0.12, leaves, stoneFade) * 0.85;
  vec3 leafTint = mix(srgbToLinear(vec3(0.33, 0.25, 0.15)), srgbToLinear(vec3(0.22, 0.18, 0.12)), hash21(leafCell + 9.0));
  albedo = mix(albedo, leafTint, leafCover);

  // --- Water ------------------------------------------------------------------------------------
  // A road drying after rain: standing water in the wheel tracks, cracks and along the edges, damp
  // asphalt around it, and raised crowns already dry and rough (sun-warmed stretches dry first).
  // The contrast between the three is what sells "wet"; a uniformly damp road reads as dark paint.
  float puddleField = fbmFiltered(world * 0.09 + 3.0, footprint * 0.09, 4) * 0.8
    + tracks * 0.45 + edgeZone * 0.3 + cracks * 0.15 - repairPatch * 0.1;
  // A narrow edge (in field units, widened to the pixel footprint) keeps puddle rims crisp up
  // close without aliasing far away.
  float puddleEdge = max(0.025, fwidth(puddleField));
  float puddle = smoothstep(0.55 - puddleEdge, 0.55 + puddleEdge, puddleField) * (1.0 - leafCover * 0.8);
  // Soaked rim: the asphalt around standing water stays darkest longest.
  float soaked = smoothstep(0.38, 0.55, puddleField);
  float dryness = smoothstep(0.05, 0.4, fbmFiltered(world * 0.035 + 61.0, footprint * 0.035, 3) + 0.25 * blotches - 0.3 * tracks);
  float damp = clamp((0.6 + 0.25 * smoothstep(-0.4, 0.4, blotches) + 0.15 * tracks) * (1.0 - 0.8 * dryness) + 0.5 * soaked, 0.0, 1.0);
  // Water darkens porous asphalt far more than it darkens paint or leaves.
  albedo *= mix(1.0, mix(0.5, 0.85, max(paint, leafCover)), damp);
  albedo *= mix(1.0, 0.75, puddle);

  float roughness = 0.75 + 0.1 * grain - 0.2 * tracks - 0.15 * paint + 0.1 * leafCover - 0.25 * sealedCracks;
  roughness = mix(roughness, roughness * 0.55, damp);
  roughness = mix(roughness, 0.02, puddle);
  roughness = clamp(roughness, 0.03, 1.0);

  // --- Normal ---------------------------------------------------------------------------------
  float bumpFade = 1.0 - smoothstep(0.1, 0.4, footprint * 2.0);
  // Kept shallow: with a sun this low, steep micro-normals would turn the grain into noisy lighting.
  vec2 bumpGrad = valueNoiseGrad(world * 2.0).yz * 2.0 * 0.035 + valueNoiseGrad(world * 9.0).yz * 9.0 * 0.005;
  vec2 rippleUv = world * 2.2 + vec2(uTime * 0.35, uTime * 0.21);
  vec2 rippleGrad = (valueNoiseGrad(rippleUv).yz - valueNoiseGrad(rippleUv * 1.7 + 5.0).yz) * 0.012;
  vec2 slope = bumpGrad * bumpFade * (1.0 - puddle) + rippleGrad * puddle;
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

  // --- Lighting -------------------------------------------------------------------------------
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float NdotV = max(dot(n, viewDir), 1e-3);
  float f0 = 0.03;
  // Roughness-aware Fresnel: a rough damp surface never becomes a full mirror at grazing angles,
  // only standing water does.
  float grazing = pow(1.0 - NdotV, 5.0);
  float fresnel = f0 + (max(1.0 - roughness, f0) - f0) * grazing;
  // Dry asphalt barely reflects at all; only a water film turns it into a mirror.
  float reflectivity = mix(mix(0.15, 0.6, damp), 1.0, puddle) * mix(1.0, 0.6, paint * (1.0 - puddle));

  vec3 reflected = reflect(-viewDir, n);
  vec3 reflection = analyticSkyReflection(reflected);
  if (uMirrorEnabled > 0.5 && uPass == PASS_MAIN) {
    bool valid;
    vec3 mirrored = sampleMirror(n, roughness, valid);
    if (valid) reflection = mirrored;
  }

  float contact = carContactShadow(vWorldPos);
  float shadow = sunShadow(vWorldPos) * carSunShadow(vWorldPos);
  reflection *= mix(1.0, contact, 0.85);

  // GGX sun highlight: the low sun streaks across the wet road toward the camera.
  vec3 halfVector = normalize(uSunDir + viewDir);
  float NdotH = max(dot(n, halfVector), 0.0);
  float NdotL = max(dot(n, uSunDir), 0.0);
  float alpha = max(roughness * roughness, 0.0025);
  float alpha2 = alpha * alpha;
  float denom = NdotH * NdotH * (alpha2 - 1.0) + 1.0;
  float distribution = alpha2 / (PI * denom * denom);
  float sunFresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(halfVector, viewDir), 0.0), 5.0);
  float visibility = 0.25 / max(NdotL * NdotV, 0.05);
  float wetness = max(damp * 0.7, puddle);
  vec3 glint = uSunColor * min(distribution * visibility * sunFresnel * NdotL, 16.0) * shadow * wetness;

  float reflectWeight = fresnel * reflectivity;
  vec3 diffuse = shadeDiffuse(albedo, n, vWorldPos, 1.0 - 0.3 * cracks);
  vec3 color = diffuse * (1.0 - reflectWeight) + reflection * reflectWeight + glint;

  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

/**
 * Ribbon along the centreline, following the track's elevation and banking. uv.x runs -1 (left
 * edge) to +1 (right edge); uv.y is metres along the road. The seam ring is duplicated so uv.y
 * reaches `length` without wrapping back to 0.
 */
function buildRibbonGeometry(track) {
  const { count, samplesXZ, tangentsXZ, heights, banking, spacing, length } = track;
  const rings = count + 1;
  const columns = CROSS_SEGMENTS + 1;
  const positions = new Float32Array(rings * columns * 3);
  const uvs = new Float32Array(rings * columns * 2);
  const normals = new Float32Array(rings * columns * 3);
  const step = length / count;

  for (let r = 0; r < rings; r++) {
    const i = r % count;
    const px = samplesXZ[i * 2];
    const pz = samplesXZ[i * 2 + 1];
    const tx = tangentsXZ[i * 2];
    const tz = tangentsXZ[i * 2 + 1];
    const bankTan = Math.tan(banking[i]);
    const grade = (heights[(i + 1) % count] - heights[(i - 1 + count) % count]) / (2 * spacing);
    // Surface normal = right x forward, with right = (-tz, -bankTan, tx), forward = (tx, grade, tz).
    let nx = -bankTan * tz - tx * grade;
    let ny = tx * tx + tz * tz;
    let nz = -tz * grade + bankTan * tx;
    const inv = 1 / Math.hypot(nx, ny, nz);
    nx *= inv;
    ny *= inv;
    nz *= inv;
    for (let c = 0; c < columns; c++) {
      const u = (c / CROSS_SEGMENTS) * 2 - 1;
      // + to the right of travel, which is (-tz, tx); banking lowers the right side.
      const lateral = u * ROAD_HALF_WIDTH;
      const k = r * columns + c;
      positions[k * 3] = px - tz * lateral;
      positions[k * 3 + 1] = heights[i] - lateral * bankTan;
      positions[k * 3 + 2] = pz + tx * lateral;
      normals[k * 3] = nx;
      normals[k * 3 + 1] = ny;
      normals[k * 3 + 2] = nz;
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = r * step;
    }
  }

  const indices = new Uint32Array((rings - 1) * CROSS_SEGMENTS * 6);
  let n = 0;
  for (let r = 0; r < rings - 1; r++) {
    for (let c = 0; c < CROSS_SEGMENTS; c++) {
      const a = r * columns + c;
      const b = a + 1;
      const d = a + columns;
      const e = d + 1;
      // Wound counter-clockwise when seen from above so the default FrontSide faces up.
      indices[n++] = a;
      indices[n++] = b;
      indices[n++] = d;
      indices[n++] = b;
      indices[n++] = e;
      indices[n++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * The drivable road of `track` (see track.js; built here when not given). Besides the mesh it
 * passes the track's centre-line data through, so older consumers keep working unchanged.
 */
export function createRoad({ track = createTrack() } = {}) {
  const { length } = track;

  const material = new THREE.ShaderMaterial({
    uniforms: withShared({
      uMirrorMap: { value: null },
      uMirrorMatrix: { value: new THREE.Matrix4() },
      uMirrorEnabled: { value: 0 },
      uHalfWidth: { value: ROAD_HALF_WIDTH },
      // A whole number of dash periods per lap so the dashes do not jump at the seam.
      uDashPeriod: { value: length / Math.round(length / TARGET_DASH_PERIOD) },
    }),
    vertexShader: roadVertexShader,
    fragmentShader: roadFragmentShader,
    // The terrain is only 6 cm below; at a few hundred metres the depth buffer cannot separate
    // them, so pull the road forward in depth.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mesh = new THREE.Mesh(buildRibbonGeometry(track), material);
  mesh.name = 'road';
  mesh.layers.enable(LAYER.PROBE);

  function setMirror(texture, textureMatrix) {
    material.uniforms.uMirrorMap.value = texture;
    // Keep the mirror's own matrix object so its per-frame updates reach the shader for free.
    if (textureMatrix) material.uniforms.uMirrorMatrix.value = textureMatrix;
    material.uniforms.uMirrorEnabled.value = texture ? 1 : 0;
  }

  return {
    curve: track.curve,
    length,
    halfWidth: ROAD_HALF_WIDTH,
    samplesXZ: track.samplesXZ,
    tangentsXZ: track.tangentsXZ,
    heights: track.heights,
    track,
    mesh,
    material,
    startPose: track.startPose,
    setMirror,
  };
}

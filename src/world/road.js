import { surfaceTexture } from './surfaceTexture.js';
import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';

import { createTrack } from './track.js';

const CROSS_SEGMENTS = 1;
const RINGS_PER_CHUNK = 144;
const TARGET_DASH_PERIOD = 12;

const roadVertexShader = /* glsl */ `
attribute vec2 travel;
varying vec3 vWorldPos;
varying vec2 vUv;
varying vec2 vTravel;

void main() {
  vTravel = travel;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const roadFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}

uniform sampler2D uAsphalt, uAsphaltNormal;
varying vec2 vTravel;
uniform sampler2D uMirrorMap;
uniform mat4 uMirrorMatrix;
uniform float uMirrorEnabled;
uniform float uHalfWidth;
uniform float uDashPeriod;
uniform float uWetness;
uniform float uRain;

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
  return line * clamp(widthPixels * 0.6, 0.0, 1.0);
}

// Interleaved gradient noise: a cheap per-pixel rotation for the blur kernel that TAA averages out.
float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

vec3 analyticSkyReflection(vec3 dir) {
  float up = clamp(dir.y, 0.0, 1.0);
  return mix(hazeColor(dir), uSkyAmbient * 1.35, smoothstep(0.0, 0.45, up));
}

// Squeezes radiance above knee toward ceiling by luminance, so the hue survives. The tone
// curve desaturates whatever is left very bright, and the low sun mirrored in water would
// otherwise burn into flat white blotches.
vec3 compressHighlights(vec3 c, float knee, float ceiling) {
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (luma <= knee) return c;
  float range = ceiling - knee;
  float compressed = knee + range * (1.0 - exp(-(luma - knee) / range));
  return c * (compressed / luma);
}

// The mirror seen through a water film of some roughness. The mirror target is mipmapped, so blur
// comes from coarser levels (stable under TAA) rather than wide scattered taps; four taps along a
// vertical streak give the stretched look of wet-road reflections. Calm puddles stay at level 0.
vec3 sampleMirror(vec3 n, float roughness, out bool valid) {
  vec4 projected = uMirrorMatrix * vec4(vWorldPos, 1.0);
  valid = projected.w > 1e-4;
  if (!valid) return vec3(0.0);
  vec2 uv = projected.xy / projected.w;
  uv += n.xz * vec2(0.05, 0.12);
  vec2 size = vec2(textureSize(uMirrorMap, 0));
  float alpha = roughness * roughness;
  vec2 radius = vec2(0.09, 0.3) * alpha;
  float lod = clamp(log2(max(radius.x * size.x, 1.0)), 0.0, 6.0);
  float jitter = interleavedGradientNoise(gl_FragCoord.xy + uTime * 61.0) - 0.5;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float t = (float(i) - 1.5 + jitter) / 1.5;
    vec2 tapUv = clamp(uv + vec2(0.0, t * radius.y), vec2(0.001), vec2(0.999));
    sum += srgbToLinear(textureLod(uMirrorMap, tapUv, lod).rgb);
  }
  return compressHighlights(sum * 0.25, 1.5, 4.0);
}

// Karis' fit of the split-sum environment BRDF: the share of the environment a surface reflects
// for its F0, roughness and view angle; rough surfaces lose the grazing boost.
float envBRDF(float f0, float roughness, float ndv) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}

const vec3 LAMP_COLOR = vec3(1.0, 0.74, 0.44);
// Street lamps stand every 56 m, 8.26 m either side of the centre line (see houston.js).
const float LAMP_SPACING = 56.0;
const float LAMP_LATERAL = 8.26;
const float LAMP_HEIGHT = 11.75;
const int LAMPS_AHEAD = 5;
// Tunnel strip lamps are nearly continuous; sampled this far apart their streaks run together.
const float STRIP_SPACING = 17.0;

// Two rows of lamps beyond this point (row = spacing, distance from the centre line, height) mirrored in the asphalt. Rough tarmac smears each one into a long
// streak toward the camera, which the blurred planar mirror is far too soft to show.
vec3 lampStreaks(vec3 row, vec3 lampColor, vec3 n, vec3 viewDir, float along, float across, float roughness, float f0) {
  vec2 right = vec2(-vTravel.y, vTravel.x);
  float heading = dot(viewDir.xz, vTravel) > 0.0 ? -1.0 : 1.0;
  float toNext = row.x - mod(along * heading, row.x);
  float a2 = pow(roughness, 4.0);
  float ndv = max(dot(n, viewDir), 0.02);
  float sum = 0.0;
  for (int k = 0; k < LAMPS_AHEAD; k++) {
    for (float side = -1.0; side <= 1.0; side += 2.0) {
      vec2 flatOffset = vTravel * heading * (toNext + row.x * float(k)) + right * (side * row.y - across);
      vec3 toLamp = vec3(flatOffset.x, row.z, flatOffset.y);
      float distanceSquared = dot(toLamp, toLamp);
      vec3 l = toLamp / sqrt(distanceSquared);
      vec3 h = normalize(l + viewDir);
      float ndh = max(dot(n, h), 0.0);
      float d = ndh * ndh * (a2 - 1.0) + 1.0;
      float ndl = max(dot(n, l), 0.0);
      float fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(h, viewDir), 0.0), 5.0);
      sum += a2 / (PI * d * d) * fresnel * ndl / (4.0 * max(ndl, ndv) * ndv + 0.02) * 46.0 / (distanceSquared + 300.0);
    }
  }
  return lampColor * sum / (1.0 + 2.2 * sum);
}

// One raindrop per lattice cell, each on its own clock: a ring that spreads from a jittered centre
// and fades. Returns the surface slope the ring adds.
vec2 rainRipples(vec2 p, float time) {
  vec2 cell = floor(p);
  float age = fract(time * 1.4 + hash21(cell) * 9.0);
  vec2 centre = 0.5 + (vec2(hash21(cell + 11.0), hash21(cell + 23.0)) - 0.5) * 0.5;
  vec2 offset = fract(p) - centre;
  float radius = length(offset);
  float front = age * 0.42;
  float ring = sin((radius - front) * 55.0) * smoothstep(0.07, 0.0, abs(radius - front)) * (1.0 - age);
  return offset / max(radius, 1e-3) * ring;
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
  bool freeway = uHalfWidth > 9.0;
  float laneOffset = freeway ? mod(across + 1.85, 3.7) - 1.85 : absAcross - uHalfWidth * 0.5;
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
  vec3 asphalt = binder * (1.0 + 0.24 * grain + (freeway ? 0.05 : 0.13) * blotches);
  asphalt += srgbToLinear(vec3(0.44, 0.43, 0.41)) * (stones * (0.4 + 0.6 * hash21(stoneCell + 5.0)) + stoneAverage) * 0.15;
  // Metre-wide stains suit a quiet country road; heavy traffic wears a freeway to an even grey.
  asphalt = mix(asphalt, asphalt * 0.72, smoothstep(0.25, 0.7, stains) * (freeway ? 0.16 : 0.5));
  asphalt *= mix(1.0, 0.79, tracks);
  vec3 surface = texture2D(uAsphalt, world * .31).rgb;
  // The photo adds stone-scale variation; a wide range tiles into visible light and dark blotches.
  asphalt *= mix(vec3(.82), vec3(1.3), smoothstep(.012, .12, surface));

  if (freeway) {
    // Lane pours, darker sealing compound and expansion joints across the deck.
    float joint = abs(fract(along/6.1+.035*floor(across/3.7+.5))-.5)*6.1;
    float seal = 1.-smoothstep(.008,.023+footprint*.6,joint);
    float seam = smoothstep(1.8,1.85,abs(laneOffset));
    float slab = hash21(vec2(floor((across+1.85)/3.7),floor(along/67.)));
    asphalt *= (.97+.19*slab)*(1.-.33*seal*detailFade-.19*seam);
    asphalt += vec3(.012,.013,.014)*(.4+.6*grain);
  }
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
  asphalt = mix(asphalt, freshAsphalt, repairPatch * .42);

  // --- Cracks ----------------------------------------------------------------------------------
  // Mostly longitudinal cracks (traffic and frost open them along the road) in old, unpatched
  // areas; denser block cracking along the edges; a few transverse cracks; and the centre joint.
  // Some older cracks have been sealed with glossy tar. Road coordinates are stretched along the
  // road so the noise isolines run with it.
  vec2 roadCoords = vec2(across, along);
  float crackZone = smoothstep(-0.1, 0.35, age + blotches * 0.4) * (1.0 - repairPatch);
  // Real cracks run in short broken runs; an unbroken noise isoline loops across the lane like a cable.
  float network = crackLine(fbmFiltered(roadCoords * vec2(0.9, 0.22) + 71.0, footprint * 0.9, 3), 0.008, footprint) * crackZone
    * smoothstep(0.55, 0.8, valueNoise(roadCoords * vec2(1.1, 0.6) + 17.0));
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
  // Kept rare, partly opaque and broken into short runs, for the same reason.
  float sealedCracks = crackLine(fbmFiltered(roadCoords * vec2(0.7, 0.09) + 33.0, footprint * 0.7, 3), 0.02, footprint)
    * smoothstep(0.3, 0.55, -age) * smoothstep(0.45, 0.7, valueNoise(roadCoords * vec2(0.6, 0.12) + 91.0)) * detailFade * 0.6;
  sealedCracks = max(sealedCracks, patchSeam * 0.9);
  asphalt *= 1.0 - 0.4 * cracks;
  asphalt = mix(asphalt, asphalt * 0.6, sealedCracks);

  // --- Markings: worn white paint, scrubbed away where the tyres run ----------------------------
  float acrossFootprint = fwidth(across);
  float alongFootprint = fwidth(along);
  float dashPhase = fract(along / uDashPeriod) * uDashPeriod;
  float dashOn = stripe(dashPhase, 2.25, 2.25, alongFootprint);
  float centreLine = stripe(across, 0.0, 0.07, acrossFootprint) * dashOn;
  float edgeLines = stripe(absAcross, uHalfWidth - 0.3, 0.075, acrossFootprint);
  if (freeway) {
    centreLine = stripe(abs(laneOffset), 1.85, .09, acrossFootprint) * dashOn * (1.0-step(8.5,absAcross));
    edgeLines = stripe(absAcross,9.25,.09,acrossFootprint);
  }
  float wear = smoothstep(-0.45, 0.35, fbmFiltered(world * 0.9 + 41.0, footprint * 0.9, 4)) * (0.65 + 0.35 * grain);
  // Speckled loss of paint at close range: the aggregate shows through. Fine (1.25 cm) and only
  // partial, because full-depth 2.5 cm holes read as a blocky checkerboard in the garage close-up.
  wear *= mix(1.0, 0.55 + 0.45 * step(0.3, hash21(floor(world * 80.0))), stoneFade * 0.6);
  wear *= 0.85 + 0.15 * grain;
  if (freeway) wear = .48 + .52*wear;
  float paint = max(centreLine, edgeLines) * wear * (1.0 - repairPatch * 0.85) * (1.0 - cracks);
  vec3 paintColor = srgbToLinear(vec3(0.78, 0.77, 0.73));
  if (freeway && across < -9.0) paintColor = vec3(.95,.52,.04);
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
  // After rain, low spots and worn tyre tracks hold the last standing water.
  float puddleField = fbmFiltered(world * 0.09 + 3.0, footprint * 0.09, 4) * 0.95
    + tracks * 0.28 + edgeZone * 0.3 + cracks * 0.15 - repairPatch * 0.1;
  // A narrow edge (in field units, widened to the pixel footprint) keeps puddle rims crisp up
  // close without aliasing far away.
  float puddleEdge = max(0.025, fwidth(puddleField));
  float puddle = smoothstep(0.29 - puddleEdge, 0.29 + puddleEdge, puddleField) * (1.0 - leafCover * 0.8);
  float pooled = smoothstep(.18,.55,puddleField);
  puddle = mix(puddle * (freeway ? .08 : .29), freeway ? pooled * (.60 + .22 * uRain) : smoothstep(.12,.21,puddleField), uWetness);
  // Soaked rim: the asphalt around standing water stays darkest longest.
  float soaked = smoothstep(0.12, 0.38, puddleField);
  float dryness = smoothstep(-0.05, 0.3, fbmFiltered(world * 0.035 + 61.0, footprint * 0.035, 3) + 0.25 * blotches - 0.3 * tracks);
  // A freeway drains and dries evenly under traffic: only faint damp patches remain when dry.
  float patchy = freeway ? mix(.4, 1., uWetness) : 1.;
  float damp = clamp(.085 + patchy * (.26 * (1.0 - dryness) + .25 * soaked) + .38 * uWetness, 0.0, 1.0);
  // Water darkens porous asphalt far more than it darkens paint or leaves.
  albedo *= mix(1.0, mix(0.45, 0.85, max(paint, leafCover)), damp);
  albedo *= mix(1.0, 0.7, puddle);

  // Dry asphalt is rough; a water film fills its texture only partly (the aggregate still pokes
  // through), so damp asphalt stays fairly rough and blurs what it reflects. Only standing water
  // is a mirror.
  float dryRoughness = clamp(0.82 + 0.1 * grain - 0.12 * tracks - 0.1 * paint + 0.08 * leafCover - 0.2 * sealedCracks, 0.4, 1.0);
  float roughness = mix(dryRoughness, 0.26 + 0.08 * grain, damp);
  // Falling rain keeps standing water moving, so it smears the lights it reflects a little.
  roughness = clamp(mix(roughness, 0.015 + 0.03 * uRain, puddle), 0.015, 1.0);

  // --- Normal ---------------------------------------------------------------------------------
  float bumpFade = 1.0 - smoothstep(0.1, 0.4, footprint * 2.0);
  // Kept shallow: with a sun this low, steep micro-normals would turn the grain into noisy lighting.
  // Standing water is calm and flat: no ripples, so puddles hold a clean image.
  vec2 bumpGrad = valueNoiseGrad(world * 2.0).yz * 2.0 * 0.035 + valueNoiseGrad(world * 9.0).yz * 9.0 * 0.005;
  vec2 asphaltGrain = texture2D(uAsphaltNormal,world*.31).rg*2.-1.;
  vec2 slope = (bumpGrad*(freeway ? .3 : .72) + .14*asphaltGrain) * bumpFade * (1.0-puddle);
  // Rain: every drop rings the water film. Sub-pixel in the distance, where the rougher water
  // above stands in for it; none under a tunnel roof.
  if (uRain > 0.0) {
    float rippleFade = (1.0 - smoothstep(0.02, 0.09, footprint)) * uRain * tunnelSkyVisibility(vWorldPos);
    slope += rainRipples(world * 2.7, uTime) * (0.06 + 0.2 * puddle) * rippleFade;
  }
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

  // --- Lighting -------------------------------------------------------------------------------
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float NdotV = max(dot(n, viewDir), 1e-3);
  // Water's F0 is 0.02, asphalt binder's about 0.04.
  float f0 = mix(0.04, 0.02, max(puddle, damp * 0.5));
  float reflectWeight = envBRDF(f0, roughness, NdotV) * mix(0.62, 0.85, puddle);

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

  // GGX sun highlight with height-correlated Smith visibility: the low sun streaks across the
  // wet road toward the camera. The lobe is widened by how much the normal varies within the
  // pixel (specular anti-aliasing), so the glint does not crawl under TAA.
  vec3 nDx = dFdx(n);
  vec3 nDy = dFdy(n);
  float normalVariance = 0.25 * (dot(nDx, nDx) + dot(nDy, nDy));
  float alpha = roughness * roughness;
  alpha = sqrt(clamp(alpha * alpha + min(2.0 * normalVariance, 0.18), 0.0004, 1.0));
  vec3 halfVector = normalize(uSunDir + viewDir);
  float NdotH = max(dot(n, halfVector), 0.0);
  float NdotL = max(dot(n, uSunDir), 0.0);
  float alpha2 = alpha * alpha;
  float denom = NdotH * NdotH * (alpha2 - 1.0) + 1.0;
  float distribution = alpha2 / (PI * denom * denom);
  float lambdaV = NdotL * sqrt(NdotV * NdotV * (1.0 - alpha2) + alpha2);
  float lambdaL = NdotV * sqrt(NdotL * NdotL * (1.0 - alpha2) + alpha2);
  float visibility = 0.5 / max(lambdaV + lambdaL, 1e-4);
  float sunFresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(halfVector, viewDir), 0.0), 5.0);
  vec3 glint = uSunColor * (distribution * visibility * sunFresnel * NdotL * shadow);
  glint = compressHighlights(glint, 0.055, 0.24) * (1.0 - 0.83 * uNight);

  vec3 diffuse = shadeDiffuse(albedo, n, vWorldPos, 1.0 - 0.3 * cracks);
  vec3 color = diffuse * (1.0 - reflectWeight) + reflection * reflectWeight + glint;

  // Rain lays an unbroken film, which draws the lamps out into long, sharp streaks.
  float streakRoughness = mix(.42, .26, max(damp, puddle)) - .08 * uRain;
  float insideTunnel = freeway && uPass == PASS_MAIN ? 1.0 - tunnelSkyVisibility(vWorldPos) : 0.0;
  if (insideTunnel > 0.0) {
    vec3 strips = vec3(STRIP_SPACING, uTunnelLampLateral, 6.0);
    color += lampStreaks(strips, uTunnelLampColor * .55, n, viewDir, along, across, streakRoughness, f0) * insideTunnel * (1.-.7*leafCover);
  }
  if (uNight > 0.0) {
    // Pools under the two rows of lamps and the two dipped beams in chassis space.
    vec3 local = (uCarMatrixInv * vec4(vWorldPos,1.)).xyz;
    float beam = headlightBeam(local);
    vec2 lampOffset = vec2((mod(along+28.,56.)-28.) / 13., (absAcross-8.) / 5.5);
    float pool = exp(-dot(lampOffset,lampOffset))*(.72+.28*valueNoise(vec2(along*.071,across*.12)));
    // Street lamps stop at a tunnel portal; the tunnel's own rows are in the diffuse light.
    float street = float(freeway)*tunnelSkyVisibility(vWorldPos);
    // A wet road throws the dipped beams forward, away from the driver, so their pool looks dimmer.
    vec3 light = vec3(1.6,1.72,1.86)*beam*(1.-.35*uRain) + LAMP_COLOR*2.4*pool*street;
    // Retroreflective studs between lane stripes catch the dipped beams.
    float studs = stripe(abs(laneOffset),1.85,.087,acrossFootprint)
      * stripe(dashPhase,6.4,.115,alongFootprint)*(1.-step(8.5,absAcross));
    color += vec3(.84,.89,.96)*studs*beam*2.2*uNight;
    color += uNight*(albedo*light + light*.021*(.12 + .88*(1.-roughness))*(.25 + .75*puddle));
    if (freeway && uPass == PASS_MAIN) color += lampStreaks(vec3(LAMP_SPACING, LAMP_LATERAL, LAMP_HEIGHT), LAMP_COLOR, n, viewDir, along, across, streakRoughness, f0) * uNight * street * (1. + 1.5 * uRain) * (1.-.7*leafCover);
  }
  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

/**
 * Ribbon along the centreline, following the track's elevation and banking. uv.x runs -1 (left
 * edge) to +1 (right edge); uv.y is metres along the road. The seam ring is duplicated so uv.y
 * reaches `length` without wrapping back to 0.
 */
function buildRibbonGeometry(track, start, stop) {
  const { count, samplesXZ, tangentsXZ, heights, banking, spacing, length } = track;
  const rings = stop - start + 1;
  const columns = CROSS_SEGMENTS + 1;
  const positions = new Float32Array(rings * columns * 3);
  const uvs = new Float32Array(rings * columns * 2);
  const normals = new Float32Array(rings * columns * 3);
  const travel = new Float32Array(rings * columns * 2);
  const step = length / count;

  for (let r = 0; r < rings; r++) {
    const i = (start + r) % count;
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
      const lateral = u * track.halfWidth;
      const k = r * columns + c;
      positions[k * 3] = px - tz * lateral;
      positions[k * 3 + 1] = heights[i] - lateral * bankTan;
      positions[k * 3 + 2] = pz + tx * lateral;
      normals[k * 3] = nx;
      normals[k * 3 + 1] = ny;
      normals[k * 3 + 2] = nz;
      travel[k * 2] = tx;
      travel[k * 2 + 1] = tz;
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = (start + r) * step;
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
  geometry.setAttribute('travel', new THREE.BufferAttribute(travel, 2));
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

  const surface = surfaceTexture('asphalt.jpg');
  const asphaltNormal = surfaceTexture('asphalt-normal.jpg');
  asphaltNormal.colorSpace = THREE.NoColorSpace;
  const material = new THREE.ShaderMaterial({
    uniforms: withShared({
      uAsphalt: { value: surface },
      uAsphaltNormal: { value: asphaltNormal },
      uMirrorMap: { value: null },
      uMirrorMatrix: { value: new THREE.Matrix4() },
      uMirrorEnabled: { value: 0 },
      uHalfWidth: { value: track.halfWidth },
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

  const mesh = new THREE.Group();
  mesh.name = 'road';
  for (let start = 0; start < track.count; start += RINGS_PER_CHUNK) {
    const portion = new THREE.Mesh(buildRibbonGeometry(track, start, Math.min(track.count, start + RINGS_PER_CHUNK)), material);
    portion.layers.enable(LAYER.PROBE);
    mesh.add(portion);
  }

  function setMirror(texture, textureMatrix) {
    material.uniforms.uMirrorMap.value = texture;
    // Keep the mirror's own matrix object so its per-frame updates reach the shader for free.
    if (textureMatrix) material.uniforms.uMirrorMatrix.value = textureMatrix;
    material.uniforms.uMirrorEnabled.value = texture ? 1 : 0;
  }

  return {
    curve: track.curve,
    length,
    halfWidth: track.halfWidth,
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

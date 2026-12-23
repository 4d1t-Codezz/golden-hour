import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { exitWidthAt } from './houstonExits.js';
import { PAVEMENT_GLSL, isConcreteAt, pavementUniforms } from './pavement.js';
import { SYMBOLS_GLSL, nearestSymbol, symbolTexture } from './pavementSymbols.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';
import { createTrack } from './track.js';

const CROSS_SEGMENTS = 1;
const RINGS_PER_CHUNK = 144;
// Ten-foot stripes and thirty-foot gaps.
const TARGET_DASH_PERIOD = 12.19;
// Above this height the road is a bridge deck with expansion joints.
const DECK_HEIGHT = 3.4;

const roadVertexShader = /* glsl */ `
attribute vec2 travel;
// 1 where the road is concrete, 1 where it is a bridge deck, and the width of a ramp beside it.
attribute vec3 build;
// See roadBend().
attribute vec2 bend;
// See nearestSymbol().
attribute vec2 symbol;
varying vec2 vSymbol;
varying vec3 vWorldPos;
varying vec2 vUv;
varying vec2 vTravel;
varying vec3 vBuild;
varying vec2 vBend;

void main() {
  vTravel = travel;
  vBend = bend;
  vBuild = build;
  vSymbol = symbol;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const roadFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}
${PAVEMENT_GLSL}
${SYMBOLS_GLSL}
${STREET_LIGHT_GLSL}

varying vec2 vTravel;
varying vec2 vSymbol;
varying vec3 vBuild;
varying vec2 vBend;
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

// Interleaved gradient noise: a cheap per-pixel rotation for the blur kernel that TAA averages out.
float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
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

// Solid lines either side of the five lanes.
const float EDGE_LINE = 9.25;

const int LAMPS_AHEAD = 5;
// Tunnel strip lamps are nearly continuous; sampled this far apart their streaks run together.
const float STRIP_SPACING = 17.0;

// Two rows of lamps beyond this point (row = spacing, distance from the centre line, height) mirrored in the asphalt. Rough tarmac smears each one into a long
// streak toward the camera, which the blurred planar mirror is far too soft to show.
vec3 lampStreaks(vec3 row, bool tunnelStrips, vec3 n, vec3 viewDir, float along, float across, float roughness, float f0) {
  vec2 right = vec2(-vTravel.y, vTravel.x);
  float heading = dot(viewDir.xz, vTravel) > 0.0 ? -1.0 : 1.0;
  float toNext = row.x - mod(along * heading, row.x);
  float bend = 0.5 * (heading > 0.0 ? vBend.x : vBend.y);
  float a2 = roughness * roughness * roughness * roughness;
  float ndv = max(dot(n, viewDir), 0.02);
  float sum = 0.0;
  vec3 light = vec3(0.0);
  for (int k = 0; k < LAMPS_AHEAD; k++) {
    float reach = heading * (toNext + row.x * float(k));
    vec3 lampColor = tunnelStrips ? uTunnelLampColor * .55 : streetLampColor(along + reach);
    for (float side = -1.0; side <= 1.0; side += 2.0) {
      vec2 flatOffset = vTravel * reach + right * (side * row.y - across + bend * reach * reach);
      vec3 toLamp = vec3(flatOffset.x, row.z, flatOffset.y);
      float distanceSquared = dot(toLamp, toLamp);
      vec3 l = toLamp / sqrt(distanceSquared);
      vec3 h = normalize(l + viewDir);
      float ndh = max(dot(n, h), 0.0);
      float d = ndh * ndh * (a2 - 1.0) + 1.0;
      float ndl = max(dot(n, l), 0.0);
      float grazing = 1.0 - max(dot(h, viewDir), 0.0);
      float fresnel = f0 + (1.0 - f0) * grazing * grazing * grazing * grazing * grazing;
      float streak = a2 / (PI * d * d) * fresnel * ndl / (4.0 * max(ndl, ndv) * ndv + 0.02) * 46.0 / (distanceSquared + 300.0);
      sum += streak;
      light += lampColor * streak;
    }
  }
  return light / (1.0 + 2.2 * sum);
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
  // Measured in world space: tens of kilometres in, a float station is too coarse to differentiate.
  vec2 pixel = max(vec2(fwidth(across), abs(dot(dFdx(world), vTravel)) + abs(dot(dFdy(world), vTravel))), vec2(1e-4));
  bool concrete = vBuild.x > 0.5;

  // --- Surface --------------------------------------------------------------------------------
  float lanes = 1.0 - smoothstep(EDGE_LINE - 0.1, EDGE_LINE + 0.25, absAcross);
  Pavement p = layPavement(world, vec2(across, along), pixel, concrete, lanes, step(0.5, vBuild.y));
  // Rumble strip: grooves milled across the shoulder every foot.
  float strip = stripe(absAcross, EDGE_LINE + 0.52, 0.19, pixel.x);
  float groove = mix(0.5, 0.5 + 0.5 * cos(along * 6.2831853 / 0.305), 1.0 - smoothstep(0.08, 0.2, pixel.y));
  p.albedo *= 1.0 - 0.5 * strip * groove * groove;
  addDebris(p, smoothstep(EDGE_LINE + 0.1, uHalfWidth + 0.2, absAcross));

  // --- Markings -------------------------------------------------------------------------------
  float laneOffset = mod(across + 0.5 * LANE_WIDTH, LANE_WIDTH) - 0.5 * LANE_WIDTH;
  float insideLanes = 1.0 - step(EDGE_LINE - 0.75, absAcross);
  // The joint between slabs runs just beside every stripe, as it does on a real freeway.
  const float BESIDE_JOINT = 0.13;
  float line = laneOffset + LANE_WIDTH * 0.5 - BESIDE_JOINT;
  float dashPhase = fract(along / uDashPeriod) * uDashPeriod;
  if (concrete) {
    // White on pale concrete is hard to see, so its stripes stand on a black band.
    float backing = stripe(line, 0.0, 0.14, pixel.x) * stripe(dashPhase, 1.9, 1.95, pixel.y) * insideLanes;
    p.albedo = mix(p.albedo, vec3(0.038), backing * (0.85 + 0.3 * p.cloud));
  }
  // Solid along both edges of the lanes, dashes between them.
  bool solid = insideLanes < 0.5;
  float fromLine = solid ? across - sign(across) * (EDGE_LINE + BESIDE_JOINT) : line;
  float fromDash = solid ? 0.0 : dashPhase - 1.53;
  const float HALF_LINE = 0.079;
  vec2 mark = markStripe(fromLine, 0.0, HALF_LINE, pixel.x);
  // Dust settles against the sides of the paint.
  p.albedo *= 1.0 - 0.3 * stripe(abs(fromLine), HALF_LINE + 0.011, 0.012, pixel.x) * step(abs(fromDash), 1.53);
  float paint = paintMarking(p, solid && across < 0.0 ? YELLOW_PAINT : WHITE_PAINT,
    solid ? mark : crossMarks(mark, markStripe(fromDash, 0.0, 1.53, pixel.y)), vec2(across, along), pixel);
  // It stands some 3 mm proud of the road, so its edges face sideways and catch the light.
  vec2 rim = paint * vec2(sign(fromLine) * stripe(abs(fromLine), HALF_LINE - 0.004, 0.004, pixel.x),
    sign(fromDash) * stripe(abs(fromDash), 1.523, 0.007, pixel.y));
  paint = max(paint, paintSymbol(p, vSymbol, vec2(across, along), laneOffset, pixel));
  // Raised reflective markers on their dark adhesive pads, halfway along each gap; some have been torn off.
  float markerAlong = dashPhase - 0.5 * (3.06 + uDashPeriod);
  float pad = stripe(line, 0.0, 0.07, pixel.x) * stripe(markerAlong, 0.0, 0.075, pixel.y) * insideLanes;
  float inPlace = insideLanes * step(0.12, hash21(vec2(floor(along / uDashPeriod), floor(across / LANE_WIDTH + 0.5))));
  float studs = stripe(line, 0.0, 0.052, pixel.x) * stripe(markerAlong, 0.0, 0.05, pixel.y) * inPlace;
  // The lens lies in the slope that faces the traffic.
  float lens = stripe(line, 0.0, 0.045, pixel.x) * stripe(markerAlong, -0.03, 0.02, pixel.y) * inPlace;
  p.albedo = mix(p.albedo, vec3(0.03), pad * mix(0.4, 0.8, inPlace));
  p.albedo = mix(p.albedo, vec3(0.44, 0.43, 0.39), studs);
  p.albedo = mix(p.albedo, vec3(0.2, 0.21, 0.22), lens);
  rim.y -= 0.6 * lens;
  // Both fall away from the middle: across to the right, and along the road.
  p.slope -= 2.2 * (rim.x * vec2(-vTravel.y, vTravel.x) + rim.y * vTravel);
  vec3 albedo = p.albedo;

  // --- Water ------------------------------------------------------------------------------------
  // Zero under a tunnel's roof, where neither rain nor the light of the street lamps falls.
  float openSky = tunnelSkyVisibility(vWorldPos);
  // Tyres carry only some water in there, and no rain ever washes off the soot and rubber.
  float wetness = uWetness * mix(0.35, 1.0, openSky);
  albedo *= 1.0 - (1.0 - openSky) * (0.14 + 0.3 * p.tracks);
  // After rain, low spots and the sunken tyre tracks hold the last standing water.
  float shoulder = smoothstep(uHalfWidth - 1.2, uHalfWidth, absAcross);
  float wide = texture2D(uRoadWear, world / 97.0).b - 0.5;
  float puddleField = 1.1 * p.cloud + 0.7 * wide + p.tracks * 0.28 + shoulder * 0.3 + p.joints * 0.12;
  // A narrow edge (in field units, widened to the pixel footprint) keeps puddle rims crisp up
  // close without aliasing far away.
  float puddleEdge = max(0.025, fwidth(puddleField));
  float puddle = smoothstep(0.29 - puddleEdge, 0.29 + puddleEdge, puddleField);
  puddle = mix(puddle * 0.08, smoothstep(0.18 - 0.12 * uRain, 0.55 - 0.13 * uRain, puddleField) * (0.6 + 0.22 * uRain), wetness);
  // Soaked rim: the asphalt around standing water stays darkest longest.
  float soaked = smoothstep(0.12, 0.38, puddleField);
  float dryness = smoothstep(-0.25, 0.3, wide + 0.4 * p.cloud - 0.2 * p.tracks);
  // A freeway drains and dries evenly under traffic: only faint damp patches remain when dry.
  float damp = clamp(0.03 + mix(0.12, 1.0, wetness) * (0.26 * (1.0 - dryness) + 0.25 * soaked) + 0.38 * wetness + 0.5 * uRain * openSky, 0.0, 1.0);
  albedo *= soakedTone(concrete, paint, damp);
  albedo *= mix(1.0, 0.7, max(puddle, 0.8 * uRain * openSky));

  // A water film fills the texture only partly (the aggregate still pokes through), so a damp road
  // stays fairly rough and blurs what it reflects. Rain keeps the film topped up, so it covers more of
  // the stones; only standing water is a mirror.
  float roughness = mix(p.roughness - 0.25 * p.stone, mix(0.3, 0.2, uRain * openSky) - 0.1 * p.stone, damp);
  // Falling rain keeps standing water moving, so it smears the lights it reflects a little.
  roughness = clamp(mix(roughness, 0.015 + 0.03 * uRain, puddle), 0.015, 1.0);

  // --- Normal ---------------------------------------------------------------------------------
  // Standing water is calm and flat: no texture, so puddles hold a clean image.
  vec2 slope = p.slope * 0.42 * (1.0 - puddle) * (1.0 - 0.5 * damp);
  // Rain: every drop rings the water film. Sub-pixel in the distance, where the rougher water
  // above stands in for it; none under a tunnel roof.
  if (uRain > 0.0) {
    float rippleFade = (1.0 - smoothstep(0.02, 0.09, footprint)) * uRain * openSky;
    slope += rainRipples(world * 2.7, uTime) * (0.06 + 0.2 * puddle) * rippleFade;
  }
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));

  // --- Lighting -------------------------------------------------------------------------------
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float NdotV = max(dot(n, viewDir), 1e-3);
  // Water's F0 is 0.02, asphalt binder's about 0.04.
  float f0 = mix(0.04, 0.02, max(puddle, damp * 0.5));
  float reflectWeight = envBRDF(f0, roughness, NdotV) * mix(mix(0.62, 0.95, uRain * openSky), 0.95, puddle);

  vec3 reflected = reflect(-viewDir, n);
  // The car hides what the road would mirror beyond it. The mirror's picture shows the car itself.
  float unhidden = uPass == PASS_MAIN ? reflectionPastCar(vWorldPos, reflect(-viewDir, vec3(0.0, 1.0, 0.0))) : 1.0;
  vec3 reflection = analyticSkyReflection(reflected) * openSky * unhidden;
  if (uMirrorEnabled > 0.5 && uPass == PASS_MAIN) {
    bool valid;
    vec3 mirrored = sampleMirror(n, roughness, valid);
    if (valid) reflection = mirrored;
  }

  float contact = carContactShadow(vWorldPos);
  float shadow = sunShadow(vWorldPos) * carSunShadow(vWorldPos);
  reflection *= smoothstep(0.0, 0.5, contact);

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

  // shadeDiffuse(), except that the shadow, whose filter costs more than all the rest, is looked up once.
  vec3 diffuse = albedo * (ambientLightAt(n, vWorldPos) * (1.0 - 0.3 * p.joints) * contact
    + uSunColor * NdotL * shadow + headlightDiffuse(n, vWorldPos));
  vec3 color = diffuse * (1.0 - reflectWeight) + reflection * reflectWeight + glint;

  // Tyres polish their tracks, so lamps shine brighter there; rain lays an unbroken film, which draws
  // them out into long, sharp streaks.
  float streakRoughness = mix(.46 - .1 * p.tracks - .12 * p.stone, .26, max(damp, puddle)) - .13 * uRain;
  float insideTunnel = uPass == PASS_MAIN ? 1.0 - openSky : 0.0;
  if (insideTunnel > 0.0) {
    vec3 strips = vec3(STRIP_SPACING, uTunnelLampLateral, 6.0);
    color += lampStreaks(strips, true, n, viewDir, along, across, streakRoughness, f0) * insideTunnel * unhidden;
  }
  if (uNight > 0.0) {
    vec3 local = (uCarMatrixInv * vec4(vWorldPos,1.)).xyz;
    float beam = headlightBeam(local);
    vec2 right = vec2(-vTravel.y, vTravel.x);
    vec3 roadNormal = vec3(dot(n.xz, right), n.y, dot(n.xz, vTravel));
    // A wet road throws the dipped beams forward, away from the driver, so their pool looks dimmer.
    vec3 light = DIPPED_BEAM*beam*uNight*(1.-.35*uRain) + streetLight(vec3(across, 0.0, along), roadNormal, vBuild.z)*openSky*contact;
    // The markers throw the dipped beams straight back, and so do the glass beads in the paint until
    // water covers them.
    color += vec3(.84,.89,.96)*lens*beam*6.5*uNight;
    color += albedo*DIPPED_BEAM*beam*uNight*paint*2.4*(1.+1.2*p.stone)*(1.-.85*max(puddle, uRain*openSky));
    color += albedo*light + light*.021*(.12 + .88*(1.-roughness))*(.25 + .75*puddle);
    if (uPass == PASS_MAIN) color += lampStreaks(vec3(LAMP_SPACING, LAMP_LATERAL, LAMP_HEIGHT), false, n, viewDir, along, across, streakRoughness, f0) * uNight * openSky * (1. + 1.2 * uRain) * unhidden;
  }
  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

/** The lamps whose reflections stand out most are about this far beyond the asphalt that mirrors them. */
const BEND_REACH = 130;

/**
 * Mean curvature of the centreline over the stretch ahead of sample `i` and over the one behind it,
 * positive to the right of travel: at a distance d the road has moved sideways by half of it times d^2.
 */
export function roadBend({ count, samplesXZ, tangentsXZ, spacing }, i) {
  const steps = Math.round(BEND_REACH / spacing);
  const [tx, tz] = [tangentsXZ[i * 2], tangentsXZ[i * 2 + 1]];
  return [steps, -steps].map((offset) => {
    const j = (i + offset + count) % count;
    const dx = samplesXZ[j * 2] - samplesXZ[i * 2];
    const dz = samplesXZ[j * 2 + 1] - samplesXZ[i * 2 + 1];
    return (2 * (dz * tx - dx * tz)) / (offset * spacing) ** 2;
  });
}

/**
 * Ribbon along the centreline, following the track's elevation and banking. uv.x runs -1 (left
 * edge) to +1 (right edge); uv.y is metres along the road. The seam ring is duplicated so uv.y
 * reaches `length` without wrapping back to 0.
 */
function buildRibbonGeometry(track, symbols, start, stop) {
  const { count, samplesXZ, tangentsXZ, heights, banking, spacing, length } = track;
  const rings = stop - start + 1;
  const columns = CROSS_SEGMENTS + 1;
  const positions = new Float32Array(rings * columns * 3);
  const uvs = new Float32Array(rings * columns * 2);
  const normals = new Float32Array(rings * columns * 3);
  const travel = new Float32Array(rings * columns * 2);
  const build = new Float32Array(rings * columns * 3);
  const symbol = new Float32Array(rings * columns * 2);
  const bend = new Float32Array(rings * columns * 2);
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
    const station = i * step;
    const nearest = nearestSymbol(symbols, station, length);
    const bends = roadBend(track, i);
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
      build[k * 3] = Number(isConcreteAt(station));
      build[k * 3 + 1] = Number(heights[i] > DECK_HEIGHT);
      build[k * 3 + 2] = exitWidthAt(station);
      symbol.set(nearest, k * 2);
      bend.set(bends, k * 2);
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
  geometry.setAttribute('build', new THREE.BufferAttribute(build, 3));
  geometry.setAttribute('symbol', new THREE.BufferAttribute(symbol, 2));
  geometry.setAttribute('bend', new THREE.BufferAttribute(bend, 2));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * The drivable road of `track` (see track.js; built here when not given). Besides the mesh it
 * passes the track's centre-line data through, so older consumers keep working unchanged. `symbols`
 * are painted on its lanes; see pavementSymbols.js.
 */
export function createRoad({ track = createTrack(), symbols = [] } = {}) {
  const { length } = track;

  const material = new THREE.ShaderMaterial({
    uniforms: withShared({
      ...pavementUniforms(),
      uSymbols: { value: symbolTexture() },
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
    const portion = new THREE.Mesh(buildRibbonGeometry(track, symbols, start, Math.min(track.count, start + RINGS_PER_CHUNK)), material);
    portion.layers.enable(LAYER.PROBE);
    mesh.add(portion);
  }

  function setMirror(texture, textureMatrix) {
    material.uniforms.uMirrorMap.value = texture;
    // Keep the mirror's own matrix object so its per-frame updates reach the shader for free.
    material.uniforms.uMirrorMatrix.value = textureMatrix;
  }

  /** Off, the road reflects the plain sky; the mirror's image is then not read, so it may be stale. */
  function showMirror(shown) {
    material.uniforms.uMirrorEnabled.value = shown ? 1 : 0;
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
    showMirror,
  };
}

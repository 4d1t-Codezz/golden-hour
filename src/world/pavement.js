import * as THREE from 'three';
import { EDGE_LINE } from './houstonExits.js';
import { surfaceTexture } from './surfaceTexture.js';

/**
 * The surface of every freeway road: aged concrete slabs or asphalt, worn by traffic. Shared by the
 * main carriageway (road.js) and the ramps and side roads (sideRoads.js), so they meet as one road.
 * All variation comes from mipmapped textures (scripts/bake-ground.py), which fade to their average
 * in the distance by themselves.
 */

/** Stations (metres) paved in concrete; the rest of the loop has an asphalt overlay. */
export const CONCRETE_STRETCHES = Object.freeze(
  [[0, 320], [3260, 9420], [11740, 17680], [23480, 27860], [29440, Infinity]].map(Object.freeze),
);

export function isConcreteAt(s) {
  return CONCRETE_STRETCHES.some(([start, end]) => s >= start && s < end);
}

/** A mipmapped texture of measurements rather than colours. */
export function dataTexture(file) {
  const texture = surfaceTexture(file);
  texture.colorSpace = THREE.NoColorSpace;
  // The road is always seen at a grazing angle, where a low setting blurs it a few metres ahead.
  texture.anisotropy = 8;
  return texture;
}

export function pavementUniforms() {
  return {
    uAsphaltDetail: { value: dataTexture('road-asphalt.jpg') },
    uConcreteDetail: { value: dataTexture('road-concrete.jpg') },
    uRoadWear: { value: dataTexture('road-wear.jpg') },
    uRoadPaint: { value: dataTexture('road-paint.jpg') },
  };
}

/** Needs LIGHTING_GLSL, and GROUND_NOISE_GLSL for hash21. Lengths are metres; `road` is (across, along). */
export const PAVEMENT_GLSL = /* glsl */ `
uniform sampler2D uAsphaltDetail, uConcreteDetail, uRoadWear, uRoadPaint;

const float LANE_WIDTH = 3.7;
// Sawn joints between concrete slabs, 15 feet apart.
const float SLAB_LENGTH = 4.57;

struct Pavement {
  vec3 albedo;
  // Slope of the texture along world x and z.
  vec2 slope;
  float roughness;
  // Height of the stones, centred on zero: paint wears off the high ones first.
  float stone;
  // Where tyres run, 0..1. These tracks are polished and slightly sunken, so they also hold water.
  float tracks;
  // Joints and sealed cracks, 0..1.
  float joints;
  // Soft uneven tone, centred on zero.
  float cloud;
};

// Share of a pixel covered by the stripe |x - centre| < halfWidth: distant lines thin out smoothly
// instead of breaking into dashes of aliasing.
float stripe(float x, float centre, float halfWidth, float footprint) {
  float pixel = max(footprint, 1e-4), d = x - centre;
  return (clamp(d + halfWidth, -0.5 * pixel, 0.5 * pixel) - clamp(d - halfWidth, -0.5 * pixel, 0.5 * pixel)) / pixel;
}

float gaussian(float x) { return exp(-x * x); }

// One lane is centred on across = 0 and the others lie LANE_WIDTH apart. traffic fades the wear to
// nothing on shoulders; deck is 1 on bridge decks.
Pavement layPavement(vec2 world, vec2 road, vec2 pixel, bool concrete, float traffic, float deck) {
  Pavement p;
  float across = road.x, along = road.y;
  float lane = floor(across / LANE_WIDTH + 0.5);
  float fromLane = across - lane * LANE_WIDTH;
  float footprint = max(pixel.x, pixel.y);

  // The second lookup is larger and turned, so the photo's repeat never lines up.
  const float FINE = 0.47;
  const mat2 COARSE = mat2(0.118, 0.071, -0.071, 0.118);
  vec2 dx = dFdx(world) * uPixelScale, dy = dFdy(world) * uPixelScale;
  vec3 fine, coarse;
  if (concrete) {
    fine = textureGrad(uConcreteDetail, world * FINE, dx * FINE, dy * FINE).rgb;
    coarse = textureGrad(uConcreteDetail, COARSE * world, COARSE * dx, COARSE * dy).rgb;
  } else {
    fine = textureGrad(uAsphaltDetail, world * FINE, dx * FINE, dy * FINE).rgb;
    coarse = textureGrad(uAsphaltDetail, COARSE * world, COARSE * dx, COARSE * dy).rgb;
  }
  p.stone = (fine.r - 0.5) + 0.55 * (coarse.r - 0.5);
  // The photo's y axis points along +z.
  p.slope = (fine.gb * 2.0 - 1.0) * 0.8 + (coarse.gb * 2.0 - 1.0) * 0.3;

  float streak = texture2D(uRoadWear, vec2(across / 9.7, along / 210.0)).g - 0.5;
  float fineStreak = texture2D(uRoadWear, vec2(across / 2.7 + 0.37, along / 67.0)).g - 0.5;
  p.cloud = texture2D(uRoadWear, road / vec2(23.0, 41.0)).b - 0.5;

  // Tyres polish two tracks; oil and exhaust darken the strip between them.
  p.tracks = gaussian((abs(fromLane) - 0.86) / 0.34) * traffic;
  float oil = gaussian(fromLane / 0.36) * traffic * (0.85 + 1.4 * streak);
  // Grit and rubber drawn out along the lanes: the only grain that is left at speed.
  float grain = texture2D(uRoadWear, vec2(across / 0.71, along / 19.0)).g - 0.5;
  float tone = 1.0 + 0.42 * streak + 0.34 * fineStreak + 0.3 * grain + 0.2 * p.cloud;

  float boundary = abs(abs(fromLane) - LANE_WIDTH * 0.5);
  float slab = floor(along / SLAB_LENGTH);
  float toSlabJoint = (abs(fract(along / SLAB_LENGTH) - 0.5) - 0.5) * SLAB_LENGTH;
  // Single slabs shrink below a pixel in the distance; their average has no pattern.
  float slabFade = 1.0 - smoothstep(1.2, 4.0, pixel.y);
  // Milled and refilled rectangles, sealed round the edge.
  float cell = floor(along / 46.0);
  float hasPatch = step(concrete ? 0.92 : 0.86, hash21(vec2(lane + 11.0, cell)));
  float start = 4.0 + 22.0 * hash21(vec2(cell, lane + 3.0));
  float size = 3.0 + (concrete ? 5.0 : 13.0) * hash21(vec2(cell, lane + 5.0));
  float local = along - cell * 46.0;
  vec2 inside = vec2(1.72 - abs(fromLane), size * 0.5 - abs(local - start - size * 0.5));
  // The cut wanders by a few centimetres, and the tar run into it is wider in some places than in others.
  // Streaks run along the road, so they may only bend the sides of the patch: its ends would come out torn.
  float wander = inside.x < inside.y ? fineStreak : 0.0;
  float edge = min(inside.x, inside.y) + 0.22 * wander + 0.12 * grain;
  float repaired = hasPatch * smoothstep(-0.5, 0.5, edge / max(footprint, 0.01)) * traffic;
  float sealed = hasPatch * traffic * stripe(edge, 0.0, max(0.015, 0.045 + 0.2 * wander), footprint);
  // Old patches have bleached almost to the colour of the road, and tyres wear the tar off their stones.
  repaired *= mix(1.0, 0.45, hash21(vec2(cell, lane + 7.0)));
  float patchTone = (1.0 + 1.1 * p.stone) * (1.0 + 0.3 * p.tracks);
  // Cracks filled with tar, on some stretches.
  float tar = texture2D(uRoadWear, road / vec2(18.5, 37.0)).r * step(concrete ? 0.78 : 0.62, hash21(vec2(floor(along / 37.0), 3.0)));

  if (concrete) {
    float slabTone = hash21(vec2(lane, slab)) - 0.5;
    float replaced = step(0.955, hash21(vec2(lane + 40.0, slab)));
    tone *= 1.0 + 0.07 * (hash21(vec2(lane, 7.0)) - 0.5) + slabFade * (0.2 * slabTone + 0.42 * replaced * (hash21(vec2(slab, lane)) - 0.62));
    // Dirt gathers along the joints, so they still show when the cut itself is thinner than a pixel.
    float cut = max(stripe(toSlabJoint, 0.0, 0.011, pixel.y), stripe(boundary, 0.0, 0.013, pixel.x));
    float grime = max(gaussian(toSlabJoint / 0.16) * slabFade, gaussian(boundary / 0.09) * (1.0 - smoothstep(0.06, 0.3, pixel.x)));
    p.joints = min(1.0, max(max(cut + 0.3 * grime, 0.8 * tar), sealed));
    // Rubber and oil take the brightness of bare concrete wherever wheels and engines pass.
    vec3 bare = mix(vec3(0.216, 0.209, 0.196), vec3(0.164, 0.163, 0.158), min(p.tracks + oil, 1.0));
    p.albedo = bare * tone * (1.0 + 0.95 * p.stone) * (1.0 - 0.15 * p.tracks - 0.5 * oil);
    p.albedo = mix(p.albedo, vec3(0.07, 0.07, 0.071) * tone * patchTone, repaired * 0.85) * (1.0 - 0.78 * p.joints);
    p.roughness = 0.88 - 0.1 * p.tracks;
    // Grooves cut along the lanes to drain them. The pattern leaves before it could shimmer.
    const float GROOVE = 0.0191;
    float grooveFade = 1.0 - smoothstep(0.2, 0.5, pixel.x / GROOVE);
    float groove = cos(6.2831853 * across / GROOVE) * grooveFade;
    p.albedo *= 1.0 - 0.13 * max(groove, 0.0) - 0.04 * (1.0 - grooveFade);
  } else {
    // Each lane was paved in one pull, a few hundred metres at a time.
    float pull = hash21(vec2(lane, floor(along / 340.0 + 0.37 * lane))) - 0.5;
    float seam = stripe(boundary, 0.0, 0.014, pixel.x) * smoothstep(-0.1, 0.15, streak + p.cloud);
    p.joints = min(1.0, max(max(0.7 * seam, tar), sealed));
    tone *= 1.0 + 0.24 * pull;
    p.albedo = vec3(0.118, 0.1165, 0.113) * tone * (1.0 + 1.5 * p.stone) * (1.0 - 0.12 * p.tracks - 0.4 * oil);
    p.albedo = mix(p.albedo, vec3(0.06, 0.06, 0.062) * tone * patchTone, repaired * 0.75);
    p.albedo = mix(p.albedo, vec3(0.022), 0.8 * p.joints);
    p.roughness = 0.86 - 0.1 * p.tracks - 0.3 * tar;
  }

  // Tyre marks: a pair of black streaks where somebody braked hard.
  float markCell = floor(along / 170.0);
  float braked = step(0.72, hash21(vec2(lane + 21.0, markCell))) * traffic;
  float markAlong = along - markCell * 170.0 - 20.0 - 90.0 * hash21(vec2(markCell, lane + 9.0));
  float drift = 0.5 * (hash21(vec2(markCell, 2.0)) - 0.5) + 0.00035 * markAlong * markAlong * (hash21(vec2(2.0, markCell)) - 0.5);
  float marks = braked * smoothstep(0.0, 4.0, markAlong) * (1.0 - smoothstep(12.0, 34.0, markAlong))
    * stripe(abs(fromLane - drift), 0.78, 0.1, pixel.x) * (0.75 + fineStreak);
  p.albedo *= 1.0 - 0.45 * marks;

  if (deck > 0.5) {
    // Bridge expansion joint: two steel edges and a black gap between lighter concrete headers.
    float toJoint = (fract(along / 40.0 + 0.5) - 0.5) * 40.0;
    float header = stripe(toJoint, 0.0, 0.42, pixel.y);
    float steel = stripe(abs(toJoint), 0.065, 0.025, pixel.y);
    float gap = stripe(toJoint, 0.0, 0.04, pixel.y);
    p.albedo = mix(p.albedo, vec3(0.3, 0.29, 0.27) * (1.0 + 0.6 * p.stone), header * 0.8);
    p.albedo = mix(mix(p.albedo, vec3(0.13), steel), vec3(0.012), gap);
    p.joints = max(p.joints, gap);
  }
  return p;
}

// A stripe of paint around centre as (its share of the pixel, metres from here to its edge).
vec2 markStripe(float x, float centre, float halfWidth, float footprint) {
  return vec2(stripe(x, centre, halfWidth, footprint), halfWidth - abs(x - centre));
}
// Chevrons in the gore between the freeway's edge line and a ramp's line. They point at the traffic where
// the ramp opens (way 1) and away from it where it closes (way -1), so either way they lead a car out.
vec2 goreChevrons(float lateral, float rampLine, float along, float way, vec2 pixel) {
  float fromMiddle = abs(lateral - 0.5 * (${EDGE_LINE.toFixed(2)} + rampLine));
  vec2 chevron = markStripe(fract((along - way * fromMiddle * 1.7) / 7.0) * 7.0, 3.5, 0.45, pixel.y + pixel.x);
  // Measured along the road, which these stripes cross at a slant.
  return vec2(chevron.x, chevron.y * 0.507);
}
vec2 crossMarks(vec2 a, vec2 b) { return vec2(a.x * b.x, min(a.y, b.y)); }
vec2 joinMarks(vec2 a, vec2 b) { return a.x > b.x ? a : b; }

// Lays a thermoplastic marking, which cracks, flakes off and crumbles at its edges; see worn_paint() in
// scripts/bake-ground.py. Returns how much of the pixel is still painted.
float paintMarking(inout Pavement p, vec3 color, vec2 mark, vec2 road, vec2 pixel) {
  if (mark.x <= 0.0) return 0.0;
  const vec2 TILE = vec2(1.3, 5.3);
  vec2 texels = pixel * uPixelScale / TILE;
  vec3 worn = textureGrad(uRoadPaint, road / TILE, vec2(texels.x, 0.0), vec2(0.0, texels.y)).rgb;
  // Some stretches are older than others; it goes first where tyres cross and off the highest stones.
  float lost = clamp(0.15 - 0.75 * p.cloud + 0.12 * p.tracks + 0.25 * p.stone, 0.015, 0.6);
  // Far away the picture blurs to its mean, and with it goes the threshold: only the share is left.
  float far = smoothstep(0.02, 0.09, max(pixel.x, 0.2 * pixel.y));
  float crumbled = 0.03 * max(worn.b - 0.45 + lost, 0.0);
  float left = smoothstep(lost - 0.06, lost + 0.06, worn.r) * clamp((mark.y - crumbled) / max(pixel.x, 0.003) + 0.5, 0.0, 1.0);
  // What came off has left a pale trace on the road.
  left = mix(0.12, 1.0, mix(left, 1.0 - lost, far));
  float paint = mark.x * left * (1.0 - 0.5 * p.joints);
  p.albedo = mix(p.albedo, color * worn.g * (0.97 + 0.25 * p.stone), paint);
  p.roughness = mix(p.roughness, 0.6, paint);
  p.slope *= 1.0 - 0.6 * paint;
  return paint;
}
// Water fills the pores and takes about half the brightness of the bare road, but little of paint's.
float soakedTone(bool concrete, float paint, float damp) {
  return mix(1.0, mix(concrete ? 0.5 : 0.45, 0.85, paint), damp);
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

// What a road mirrors where the planar mirror does not reach.
vec3 analyticSkyReflection(vec3 dir) {
  float up = clamp(dir.y, 0.0, 1.0);
  return mix(hazeColor(dir), uSkyAmbient * 1.35, smoothstep(0.0, 0.45, up));
}

const vec3 WHITE_PAINT = vec3(0.68, 0.67, 0.63);
const vec3 YELLOW_PAINT = vec3(0.63, 0.38, 0.06);

// Grit and rubber crumbs that traffic throws clear of the lanes; amount is 0..1.
void addDebris(inout Pavement p, float amount) {
  float dirt = clamp(amount * (0.62 + 1.5 * p.cloud), 0.0, 1.0);
  p.albedo = mix(p.albedo, vec3(0.152, 0.128, 0.098) * (1.0 + 1.2 * p.stone), dirt * 0.7);
  p.roughness = mix(p.roughness, 0.95, dirt);
}
`;

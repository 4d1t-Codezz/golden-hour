import * as THREE from 'three';

/**
 * What the nitrous does to the edges of the picture: small flames lick in from the sides and the
 * lower corners, in the colours of the exhaust (exhaust.js), and thin streaks of light fly past.
 * The middle of the picture is left alone and stops early.
 */

// 1/s. The level rises and falls at these rates; the surge is the lead of the level over a slower
// follower, so it starts and ends without a jump and is over within about half a second.
const RISE = 12;
const FALL = 5;
const SETTLE = 5;
const SURGE_SCALE = 3.2;
// Metres per second at which the flow runs at its natural pace.
const CRUISE = 60;

/**
 * How the boost shows over time: `level` 0..1 eases in and out, `kick` 0..1 is the surge right after
 * it fires, and `flow` is how far the flames and streaks have streamed: faster with speed, and
 * summed up, so that a change of speed changes their pace and not their place.
 */
export function createBoostEnvelope() {
  let settled = 0;
  const envelope = { level: 0, kick: 0, flow: 0 };
  envelope.update = (active, speed, dt) => {
    const target = active ? 1 : 0;
    const follow = (value, rate) => value + (target - value) * (1 - Math.exp(-rate * dt));
    envelope.level = follow(envelope.level, active ? RISE : FALL);
    settled = follow(settled, SETTLE);
    envelope.kick = Math.min(1, Math.max(0, envelope.level - settled) * SURGE_SCALE);
    if (envelope.level > 1e-3) envelope.flow += dt * THREE.MathUtils.clamp(Math.abs(speed) / CRUISE, 0.5, 1.5);
  };
  return envelope;
}

const ahead = new THREE.Vector3();

/** Where the road ahead runs to on the screen: straight on from the camera, on the horizon. */
export function vanishingPoint(camera, target) {
  camera.getWorldDirection(ahead);
  ahead.y = 0;
  ahead.multiplyScalar(1000).add(camera.position).project(camera);
  return target.set(0.5 + 0.5 * ahead.x, THREE.MathUtils.clamp(0.5 + 0.5 * ahead.y, 0.3, 0.75));
}

/** Needs the develop pass's own uniforms and helpers (tGlow, luma, hash, decodeBloom). */
export const BOOST_EDGES_GLSL = /* glsl */ `
uniform float uBoost;
uniform float uBoostKick;
uniform float uBoostFlow;
uniform float uBoostStill;  // 1 for players who asked for less motion
uniform float uBoostElectric;  // 1 for a car whose boost burns nothing
uniform vec2 uVanish;

const vec3 NITRO_GOLD = vec3(1.7, 0.95, 0.24);
const vec3 NITRO_ORANGE = vec3(1.6, 0.40, 0.05);
const vec3 NITRO_MAGENTA = vec3(1.05, 0.10, 0.72);
const vec3 NITRO_VIOLET = vec3(0.36, 0.12, 1.35);
const vec3 NITRO_WHITE = vec3(0.80, 1.05, 1.50);

// From the cooling tips of a flame (0) to its blue-white core (1).
vec3 nitroColor(float heat) {
  vec3 color = mix(NITRO_ORANGE, NITRO_MAGENTA, smoothstep(0.16, 0.42, heat));
  color = mix(color, NITRO_VIOLET, smoothstep(0.38, 0.62, heat));
  return mix(color, NITRO_WHITE, smoothstep(0.66, 1.0, heat));
}

// Without fuel there is no fire: the same light, all in the blues of an electric arc.
vec3 boostColor(vec3 flame) {
  float most = max(flame.r, flame.b);
  return mix(flame, vec3(0.4 * min(flame.r, flame.b), max(flame.g, 0.45 * most), most), uBoostElectric);
}

float boostNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = p - cell;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x), mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), f.x), f.y);
}

float boostTurbulence(vec2 p) {
  float sum = 0.0;
  float weight = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += weight * boostNoise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 5.3;
    weight *= 0.5;
  }
  return sum / 0.9375;
}

/**
 * Streaks of light flying past, one lane of directions each. They are straight lines in space along
 * the road: in 1/radius they all have a steady length and pace, and perspective stretches them and
 * speeds them up toward the edge of the screen by itself.
 *   polar: radius in screen heights, turn 0..1 around the vanishing point
 *   shape: length, thickness, share of the places that hold one
 *   returns brightness; chance is a random number of the streak's own
 */
float boostStreaks(vec2 polar, float lanes, float pace, vec3 shape, float seed, out float chance) {
  float x = polar.y * lanes;
  float lane = floor(x);
  float own = hash(vec2(lane, seed));
  float along = 0.6 / polar.x + uBoostFlow * pace * (0.7 + 0.6 * own) + own * 97.0;
  float cell = floor(along);
  float t = fract(along);
  chance = hash(vec2(cell + seed * 31.0, lane * 1.7 + 3.0));
  if (chance > shape.z) return 0.0;
  chance /= shape.z;
  // 0 at the head, which leads outward, 1 at the end of the tail.
  float s = t / (shape.x * mix(0.3, 0.95, fract(chance * 57.31)));
  if (s >= 1.0) return 0.0;
  float away = abs(fract(x) - mix(0.3, 0.7, fract(chance * 91.7))) * 6.2832 * polar.x / lanes;
  float slim = fract(chance * 23.9);
  float width = shape.y * polar.x * mix(0.3, 1.0, slim * slim) * (1.0 - 0.8 * s) * smoothstep(-0.02, 0.10, s);
  // Never thinner than a pixel: a thinner one gets fainter instead, or it would flicker.
  float drawn = max(width, 0.75 * uDisplayTexel.y);
  // The faint glow around it has to end before the lane does.
  float room = min(fract(x), 1.0 - fract(x));
  float haze = 0.14 * exp(-away / (2.2 * drawn)) * smoothstep(0.0, 0.3, room);
  float core = exp(-away * away / (drawn * drawn)) * width / drawn * smoothstep(0.0, 0.08, room);
  return (core + haze) * smoothstep(0.0, 0.12, s) * pow(1.0 - s, 1.3);
}

// Most streaks catch the light of the scene; about four in ten carry a colour of the flames.
vec3 streakColor(float chance, vec3 scene) {
  float pick = fract(chance * 37.7);
  return pick > 0.4 ? scene : boostColor(nitroColor(pick * 2.4));
}

vec3 boostLines(vec3 color, vec2 polar, float edge) {
  float a, b, c;
  vec3 light = vec3(
    boostStreaks(polar, 170.0, 3.6, vec3(0.9, 0.0023, 0.34), 1.0, a),
    boostStreaks(polar, 80.0, 4.6, vec3(1.0, 0.0050, 0.27), 2.0, b),
    boostStreaks(polar, 38.0, 5.6, vec3(1.0, 0.0085, 0.14 + 0.14 * uBoostKick), 3.0, c));
  // Each begins at a distance of its own, so that no ring shows where they start.
  vec3 chance = vec3(a, b, c);
  light *= smoothstep(vec3(0.0), vec3(0.5), vec3(edge) - 0.45 * fract(chance * 13.7));
  light *= vec3(0.5, 0.65, 0.9) + vec3(0.6, 0.6, 0.3) * chance;

  vec3 near = decodeBloom(texture(tGlow, mix(uVanish, vUv, 0.72)).rgb);
  vec3 scene = near / max(max(near.r, max(near.g, near.b)), 0.05);
  scene = mix(vec3(0.90, 0.95, 1.0), scene, 0.8 * smoothstep(0.001, 0.03, luma(near)));
  vec3 added = light.x * streakColor(a, scene) + light.y * streakColor(b, scene) + light.z * streakColor(c, scene);
  color *= 1.0 - 0.25 * edge * uBoost;
  return color + added * uBoost * (1.0 + 0.4 * uBoostKick) * (1.0 - 0.5 * clamp(color, 0.0, 1.0));
}

// body: 0 where no flame reaches, 1 at the edge of the picture.
vec3 boostFlames(vec3 color, vec2 polar, float body) {
  // Long along the flight, fine across it, and always torn outward by the wind.
  vec2 stream = vec2((polar.y - 0.5) * 58.0, log(polar.x) * 2.3 - uBoostFlow * 3.6);
  vec2 curl = vec2(boostNoise(stream * 0.7 + 3.1), boostNoise(stream * vec2(0.6, 1.1) + 17.7)) - 0.5;
  float gust = boostTurbulence(stream + curl * vec2(2.6, 1.0));
  float detail = boostTurbulence(stream * vec2(2.2, 1.2) + curl * vec2(4.5, 1.5) - vec2(0.0, uBoostFlow * 2.3));
  float strands = 0.5 * detail + 0.5 * boostNoise(stream * vec2(5.5, 0.9) + curl * vec2(6.0, 1.0));

  float heat = clamp(body * 1.15 + (gust - 0.5) * 2.4 - 0.45, 0.0, 1.0) * smoothstep(0.0, 0.25, body) * uBoost;
  // Sheets of gas with dark gaps between them, and bright threads where two streams meet.
  float sheet = 1.0 - abs(2.0 * gust - 1.0);
  float gas = smoothstep(0.0, 0.9, heat) * mix(0.15, 1.0, sheet * sheet) * mix(0.35, 1.45, strands);
  float thread = pow(1.0 - abs(2.0 * detail - 1.0), 9.0) * smoothstep(0.05, 0.6, heat);

  // Some places along the edge burn hotter than others, and they wander.
  float mixture = boostNoise(vec2((polar.y - 0.5) * 9.0, uBoostFlow * 0.8)) - 0.5;
  float shade = clamp(gas * 0.95 + 0.12 + mixture * 0.75, 0.0, 1.0);
  vec3 flame = nitroColor(shade) * gas + mix(NITRO_GOLD, NITRO_WHITE, smoothstep(0.35, 0.7, shade)) * thread * 0.7;

  float chance;
  flame += mix(NITRO_ORANGE, NITRO_GOLD, 0.4) * 1.5 * uBoost * smoothstep(0.0, 0.25, body)
    * boostStreaks(polar + vec2(0.0, 0.004 * curl.x), 110.0, 3.0, vec3(0.15, 0.0038, 0.30), 5.0, chance);

  // By day the light alone would vanish on pale concrete: the hot gas also hides what is behind.
  return color * (1.0 - 0.7 * smoothstep(0.0, 0.6, gas) * mix(1.0, 0.6, uNight)) + boostColor(flame);
}

vec3 boostEdges(vec3 color) {
  vec2 q = (vUv - 0.5) * 2.0;
  float edge = smoothstep(0.62, 1.2, length(q * vec2(1.0, 0.92)));
  if (uBoost < 0.001 || edge <= 0.0) return color;

  // Flames at the sides and most of all in the lower corners; the sky and the road stay clear.
  float reach = 0.10 * uBoostKick;
  float sides = smoothstep(0.80 - reach, 1.08, abs(q.x)) * mix(1.0, 0.2, smoothstep(-0.4, 0.8, q.y));
  float corners = smoothstep(1.02 - reach, 1.42, length(vec2(q.x, min(q.y + 0.05, 0.0))));
  float body = max(sides, corners);
  if (uBoostStill > 0.5) return color + boostColor(mix(NITRO_VIOLET, NITRO_ORANGE, smoothstep(-0.9, 0.3, q.y))) * 0.12 * body * uBoost;

  // Around the vanishing point: radius, and the turn, whose seam points straight up.
  vec2 p = (vUv - uVanish) * vec2(uAspect, 1.0);
  vec2 polar = vec2(length(p), atan(p.x, -p.y) / 6.28318 + 0.5);
  color = boostLines(color, polar, edge);
  return body > 0.0 ? boostFlames(color, polar, body) : color;
}
`;

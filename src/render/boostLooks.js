import * as THREE from 'three';
import { createFullscreenMaterial } from './fullscreen.js';

/**
 * PROTOTYPE: four candidate looks for the edges of the screen while boosting, to choose one from.
 * Each has its own GLSL block below; keep the chosen one and delete the others with their number.
 *
 * All of them leave the middle of the picture alone and stop early there. Two kinds of hook:
 * boostLens() replaces the picture (warp, glass) and boostLight() adds light to it (flame, lines).
 */
export const BOOST_LOOKS = { current: 0, warp: 1, glass: 2, flame: 3, lines: 4, still: 5 };

/** The look asked for with ?debug&boostlook=1..4; the present one for everybody else. */
export function boostLookFrom(search) {
  const params = new URLSearchParams(search);
  const look = Number(params.get('boostlook'));
  return params.has('debug') && look >= BOOST_LOOKS.warp && look <= BOOST_LOOKS.lines && Number.isInteger(look)
    ? look
    : BOOST_LOOKS.current;
}

/**
 * How the boost shows over time: `level` eases in and out, `kick` is a short surge right after it
 * fires. The surge is the lead of a quick follower over a slow one, so it has no jump to hide.
 */
export function createBoostEnvelope() {
  let settled = 0;
  const envelope = { level: 0, kick: 0 };
  envelope.update = (active, dt) => {
    const target = active ? 1 : 0;
    envelope.level += (target - envelope.level) * (1 - Math.exp(-(active ? 9 : 5) * dt));
    settled += (target - settled) * (1 - Math.exp(-(active ? 2.5 : 5) * dt));
    envelope.kick = Math.min(1, Math.max(0, envelope.level - settled) * 2.25);
  };
  return envelope;
}

const levelled = new THREE.Vector3();

/** Where the road ahead runs to on the screen: straight on from the camera, on the horizon. */
export function vanishingPoint(camera, target) {
  camera.getWorldDirection(levelled);
  levelled.y = 0;
  levelled.multiplyScalar(1000).add(camera.position).project(camera);
  return target.set(0.5 + 0.5 * levelled.x, THREE.MathUtils.clamp(0.5 + 0.5 * levelled.y, 0.3, 0.75));
}

// ---- 1. Warp -------------------------------------------------------------------------------

/** Share of the distance to the vanishing point that a corner is smeared over. */
const WARP_REACH = 0.42;

const WARP_EDGE_GLSL = /* glsl */ `
// 0 in the clear middle, 1 in the corners.
float warpEdge(vec2 uv) {
  return smoothstep(0.48, 1.2, length((uv - 0.5) * 2.0 * vec2(1.0, 0.94)));
}
`;

// A smear this long needs 64 samples per pixel to be free of steps and noise. Two passes of eight,
// the second in strides of the first's whole length, give the same at half resolution.
const WARP_PASS_GLSL = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uVanish;
uniform float uReach;
uniform float uFirst;
varying vec2 vUv;
${WARP_EDGE_GLSL}

// Light in proportion, with the tops the 8-bit picture cut off guessed back, so that lamps draw
// bright streaks instead of grey ones. The player's own car (tag 0) must not smear: weight 0.
vec4 lightAt(vec2 uv) {
  vec4 c = texture(tSource, uv);
  if (uFirst < 0.5) return c;
  float peak = max(c.r, max(c.g, c.b));
  float beyond = smoothstep(0.72, 1.0, peak);
  return vec4(c.rgb * c.rgb * (1.0 + 5.0 * beyond * beyond), 1.0) * step(0.25, c.a);
}

void main() {
  float reach = uReach * warpEdge(vUv);
  if (reach < 1e-4) {
    gl_FragColor = lightAt(vUv);
    return;
  }
  vec2 fromVanish = vUv - uVanish;
  vec4 sum = vec4(0.0);
  vec4 weights = vec4(0.0);
  for (int i = 0; i < 8; i++) {
    float t = float(i) / 8.0;
    // The tail fades, and red outlasts blue a little: the streaks cool toward their source.
    vec4 w = uFirst > 0.5 ? vec4(1.0) : vec4(exp(-1.5 * t), exp(-1.8 * t), exp(-2.2 * t), exp(-1.8 * t));
    sum += w * lightAt(uVanish + fromVanish * exp(-reach * (uFirst > 0.5 ? t / 8.0 : t)));
    weights += w;
  }
  gl_FragColor = sum / weights;
}
`;

const WARP_GLSL = /* glsl */ `
uniform sampler2D tWarp;
${WARP_EDGE_GLSL}

vec3 warpLens(vec3 col, float tag, out float covered) {
  float edge = warpEdge(vUv);
  covered = smoothstep(0.0, 0.1, edge * uBoost) * step(0.25, tag);
  if (covered <= 0.0) return col;
  vec4 smear = texture(tWarp, vUv);
  // Next to the car nearly every sample may have landed on it.
  covered *= smoothstep(0.02, 0.15, smear.a);
  return mix(col, sqrt(smear.rgb / max(smear.a, 0.02)), covered);
}
`;

/** The smeared copy of the picture: two passes at half resolution, only drawn while it shows. */
export function createWarp(renderer, fullscreen) {
  const target = () =>
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
  const first = target();
  const second = target();
  const vanish = { value: new THREE.Vector2(0.5, 0.5) };
  const reach = { value: 0 };
  const pass = (source, isFirst) =>
    createFullscreenMaterial({
      fragmentShader: WARP_PASS_GLSL,
      uniforms: { tSource: { value: source }, uVanish: vanish, uReach: reach, uFirst: { value: isFirst } },
    });
  const fine = pass(null, 1);
  const coarse = pass(first.texture, 0);
  return {
    texture: second.texture,
    setSize(width, height) {
      first.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
      second.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    },
    render(colorTexture, vanishing, boost, kick) {
      fine.uniforms.tSource.value = colorTexture;
      vanish.value.copy(vanishing);
      reach.value = WARP_REACH * boost * (1 + 0.6 * kick);
      fullscreen.render(renderer, fine, first);
      fullscreen.render(renderer, coarse, second);
    },
  };
}

// ---- 2. Liquid glass -----------------------------------------------------------------------

const GLASS_GLSL = /* glsl */ `
const float GLASS_HALF_WIDTH = 0.06; // of the round part of the rim, in screen heights
const float GLASS_DEPTH = 0.12;

// How far a point is inside the rim: a frame of glass around a hole with very round corners. Slow
// swells run outward along it, as if the wind drove them over the surface.
float glassDepth(vec2 p) {
  float swell = boostNoise(vec2(p.x * 2.3 + p.y * 0.7, p.y * 2.6 - abs(p.x) * 1.4 + uTime * 1.9)) - 0.5;
  float squeeze = uBoost * (1.0 + 0.35 * uBoostKick);
  vec2 inset = mix(vec2(-0.11), vec2(0.125, 0.044), squeeze);
  // A little thinner on top, where the score stands.
  vec2 q = abs(p - vec2(0.0, 0.017 * uBoost)) - (vec2(0.5 * uAspect, 0.5) - inset) + 0.32;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - 0.32 + swell * 0.022 * uBoost;
}

vec3 glassLens(vec3 col, out vec2 lightUv, out float covered) {
  lightUv = vUv;
  covered = 0.0;
  vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
  float d = glassDepth(p);
  // The rim's soft shadow on the road sets it off from a bright sky.
  if (d < -0.05) return col;
  float pixel = uDisplayTexel.y;
  covered = clamp(0.5 + d / pixel, 0.0, 1.0);
  vec3 shaded = col * (1.0 - 0.22 * smoothstep(-0.05, 0.0, d));
  if (covered <= 0.0) return shaded;

  vec2 e = vec2(0.004, 0.0);
  vec2 outward = normalize(vec2(glassDepth(p + e.xy) - glassDepth(p - e.xy), glassDepth(p + e.yx) - glassDepth(p - e.yx)) + 1e-5);
  // Across the rim the glass is round like a tube: -1 at the hole, 0 on the crest, falling again
  // toward the edge of the screen, more slowly where the corners make it wide.
  float across = d < GLASS_HALF_WIDTH ? d / GLASS_HALF_WIDTH - 1.0 : 0.8 * (1.0 - exp(-(d - GLASS_HALF_WIDTH) / 0.1));
  float slope = across / sqrt(1.06 - across * across);
  // Ripples streaming backward make the road seen through it swim.
  vec2 fromVanish = p - (uVanish - 0.5) * vec2(uAspect, 1.0);
  vec2 along = normalize(fromVanish);
  vec2 flow = vec2(atan(abs(along.x), -along.y) * 5.0 + p.x * 2.5, length(fromVanish) * 5.0 - uTime * 4.5);
  float ripple = boostNoise(flow) + 0.5 * boostNoise(flow * 2.1 + 7.0) - 0.75;
  vec2 side = vec2(-outward.y, outward.x);
  vec3 normal = normalize(vec3(outward * (slope + ripple * 0.32) + side * ripple * 0.22, 1.0));
  vec3 ray = refract(vec3(0.0, 0.0, -1.0), normal, 1.0 / 1.5);
  vec2 bend = ray.xy / -ray.z * GLASS_DEPTH;

  // One set of samples does for both the colours the glass spreads and the rush of the road.
  vec3 sum = vec3(0.0);
  vec3 weights = vec3(0.0);
  for (int i = 0; i < 10; i++) {
    float t = (float(i) + 0.5) / 10.0;
    vec2 at = p + bend * (0.94 + 0.12 * t) - along * 0.022 * (t - 0.5);
    vec3 spectrum = clamp(1.6 - abs(t * vec3(4.0) - vec3(0.8, 2.0, 3.2)), 0.0, 1.0);
    vec3 c = texture(tColor, clamp(at / vec2(uAspect, 1.0) + 0.5, 0.002, 0.998)).rgb;
    sum += c * c * spectrum;
    weights += spectrum;
  }
  lightUv = clamp((p + bend) / vec2(uAspect, 1.0) + 0.5, 0.0, 1.0);
  vec3 through = sum / weights;

  // What it reflects: the lights on the other side of the road, blurred, and a pale sky.
  vec2 mirrored = clamp(uVanish - (vUv - uVanish) * 0.55 + normal.xy * 0.12, 0.0, 1.0);
  vec3 around = decodeBloom(texture(tGlow, mirrored).rgb);
  float light = 0.25 + 0.75 * smoothstep(0.0, 0.35, luma(through) + luma(around));
  float grazing = pow(1.0 - normal.z, 1.6);
  through = through * (1.0 - 0.35 * grazing) + (around * 1.6 + vec3(0.03, 0.04, 0.05) * light) * grazing;

  // Light runs along the rim where it faces up to the left, and leaves opposite, like the panels.
  float facing = dot(outward, vec2(0.6, -0.8));
  facing *= facing;
  float line = smoothstep(0.0045, 0.0008, d);
  float halo = exp(-d / 0.014);
  float fromCrest = (d - GLASS_HALF_WIDTH * 1.05 - ripple * 0.02) / 0.0045;
  float crest = exp(-fromCrest * fromCrest);
  float glint = smoothstep(0.32, 0.62, ripple);
  vec3 tint = mix(vec3(0.86, 0.95, 1.0), vec3(1.0, 0.95, 0.88), facing);
  through += tint * light * (line * (0.22 + 0.75 * facing) + halo * 0.12 * (0.3 + facing) + crest * 0.10 * facing + glint * 0.10);
  return mix(shaded, sqrt(max(through, 0.0)), covered);
}
`;

// ---- 4. Speed lines (its streaks are also the sparks of 3) ---------------------------------

const STREAK_GLSL = /* glsl */ `
/**
 * Streaks of light flying past, one lane of directions each. They are straight lines in space along
 * the road: in 1/radius they all have a steady length and pace, and perspective stretches them and
 * speeds them up toward the edge of the screen by itself.
 *   radius in screen heights, turn 0..1 around the vanishing point
 *   returns brightness; chance is a random number of the streak's own
 */
float boostStreaks(float radius, float turn, float lanes, float pace, float lengthScale, float thickness, float density, float seed, out float chance) {
  float x = turn * lanes;
  float lane = floor(x);
  float own = hash(vec2(lane, seed));
  float along = 0.6 / radius + uTime * pace * (0.7 + 0.6 * own) + own * 97.0;
  float cell = floor(along);
  float t = fract(along);
  chance = hash(vec2(cell + seed * 31.0, lane * 1.7 + 3.0));
  if (chance > density) return 0.0;
  chance /= density;
  float other = fract(chance * 57.31);
  float extent = lengthScale * mix(0.3, 0.95, other);
  // 0 at the head, which leads outward, 1 at the end of the tail.
  float s = t / extent;
  if (s >= 1.0) return 0.0;
  float middle = mix(0.3, 0.7, fract(chance * 91.7));
  float perLane = 6.2832 * radius / lanes;
  float away = abs(fract(x) - middle) * perLane;
  float width = thickness * radius * mix(0.3, 1.0, pow(fract(chance * 23.9), 2.0)) * (1.0 - 0.8 * s) * smoothstep(-0.02, 0.10, s);
  // Never thinner than a pixel: a thinner one gets fainter instead, or it would flicker.
  float drawn = max(width, 0.75 * uDisplayTexel.y);
  float core = exp(-away * away / (drawn * drawn)) * width / drawn;
  // The faint glow around it has to end before the lane does.
  float room = min(fract(x), 1.0 - fract(x));
  float haze = 0.14 * exp(-away / (2.2 * drawn)) * smoothstep(0.0, 0.3, room);
  return (core * smoothstep(0.0, 0.08, room) + haze) * smoothstep(0.0, 0.12, s) * pow(1.0 - s, 1.3);
}

// Around the vanishing point: radius in screen heights, and the turn, whose seam points straight up.
vec2 boostPolar() {
  vec2 p = (vUv - uVanish) * vec2(uAspect, 1.0);
  return vec2(length(p), atan(p.x, -p.y) / 6.28318 + 0.5);
}
`;

const LINES_GLSL = /* glsl */ `
vec3 linesLight(vec3 linearColor) {
  float reach = length((vUv - 0.5) * 2.0 * vec2(1.0, 0.92));
  float edge = smoothstep(0.58, 1.15, reach);
  if (edge <= 0.0) return linearColor;
  vec2 polar = boostPolar();
  float a, b, c;
  float thin = boostStreaks(polar.x, polar.y, 170.0, 3.6, 0.9, 0.0028, 0.46, 1.0, a);
  float middle = boostStreaks(polar.x, polar.y, 80.0, 4.6, 1.0, 0.0068, 0.42, 2.0, b);
  float bold = boostStreaks(polar.x, polar.y, 38.0, 5.6, 1.0, 0.0150, 0.36 + 0.14 * uBoostKick, 3.0, c);
  // Each streak begins at a distance of its own, so that no ring shows where they start.
  vec3 starts = smoothstep(vec3(0.0), vec3(0.5), vec3(edge) - 0.45 * fract(vec3(a, b, c) * 13.7));
  float light = dot(vec3(thin * (0.5 + 0.6 * a), middle * (0.6 + 0.7 * b), bold * 1.2), starts);

  // They catch the light of the scene: the lamps they fly past, over a plain pale one.
  vec3 near = decodeBloom(texture(tGlow, mix(uVanish, vUv, 0.72)).rgb);
  vec3 tint = near / max(max(near.r, max(near.g, near.b)), 0.05);
  tint = mix(vec3(0.90, 0.95, 1.0), tint, 0.8 * smoothstep(0.001, 0.03, luma(near)));
  float strength = min(light, 1.0) * uBoost * (1.0 + 0.5 * uBoostKick);
  linearColor *= 1.0 - 0.38 * edge * uBoost;
  return linearColor + tint * strength * mix(1.0, 0.85, uNight) * (1.0 - 0.5 * clamp(linearColor, 0.0, 1.0));
}
`;

// ---- 3. Nitro flame ------------------------------------------------------------------------

const FLAME_GLSL = /* glsl */ `
float flameNoise(vec2 p) {
  float sum = 0.0;
  float weight = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += weight * boostNoise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 5.3;
    weight *= 0.5;
  }
  return sum / 0.9375;
}

vec3 flameLight(vec3 linearColor) {
  vec2 q = (vUv - 0.5) * 2.0;
  // Strong at the sides and most of all in the lower corners; the sky and the road stay clear.
  float sides = smoothstep(0.62, 1.12, abs(q.x)) * mix(1.0, 0.25, smoothstep(-0.3, 1.0, q.y));
  float corners = smoothstep(0.82, 1.45, length(vec2(q.x, min(q.y + 0.05, 0.0))));
  float body = max(sides, corners) * (1.0 + 0.4 * uBoostKick);
  if (body <= 0.0) return linearColor;

  vec2 polar = boostPolar();
  // Long along the flight, fine across it, and always torn outward by the wind.
  vec2 stream = vec2((polar.y - 0.5) * 44.0, log(polar.x) * 2.1 - uTime * 3.6);
  vec2 curl = vec2(boostNoise(stream * 0.7 + 3.1), boostNoise(stream * vec2(0.6, 1.1) + 17.7)) - 0.5;
  float turbulence = flameNoise(stream + curl * vec2(2.6, 1.0));
  float detail = flameNoise(stream * vec2(2.2, 1.2) + curl * vec2(4.5, 1.5) - vec2(0.0, uTime * 2.3));
  float strands = 0.5 * detail + 0.5 * boostNoise(stream * vec2(5.5, 0.9) + curl * vec2(6.0, 1.0));
  // Sheets of gas with dark gaps between them, and bright threads where two streams meet.
  float sheet = 1.0 - abs(2.0 * turbulence - 1.0);
  float thread = 1.0 - abs(2.0 * detail - 1.0);
  thread = pow(thread, 9.0);
  float heat = clamp(body * 1.3 + (turbulence - 0.5) * 2.4 - 0.42, 0.0, 1.0) * smoothstep(0.0, 0.2, body) * uBoost;
  float gas = smoothstep(0.0, 1.1, heat) * mix(0.10, 1.0, sheet * sheet) * mix(0.35, 1.45, strands);

  vec3 colour = mix(vec3(0.10, 0.06, 1.0), vec3(0.02, 0.36, 1.3), smoothstep(0.05, 0.4, gas));
  colour = mix(colour, vec3(1.0, 1.25, 1.4), smoothstep(0.42, 1.05, gas));
  vec3 flame = colour * gas + vec3(0.8, 1.05, 1.25) * thread * smoothstep(0.05, 0.7, heat) * 0.9;
  // Its light on the road and the air next to it.
  flame += vec3(0.01, 0.06, 0.24) * body * uBoost;

  float a, b;
  float sparks = boostStreaks(polar.x, polar.y + 0.004 * (curl.x), 120.0, 3.0, 0.16, 0.0036, 0.30, 5.0, a)
    + 0.7 * boostStreaks(polar.x, polar.y + 0.006 * (curl.y), 70.0, 2.4, 0.10, 0.0060, 0.26, 6.0, b);
  flame += vec3(2.4, 0.85, 0.16) * sparks * smoothstep(0.0, 0.3, body) * uBoost;

  // By day the light alone would vanish on pale concrete: the hot gas also hides what is behind.
  linearColor *= 1.0 - 0.7 * smoothstep(0.0, 0.6, heat) * mix(1.0, 0.6, uNight);
  return linearColor + flame;
}
`;

// ---- Common --------------------------------------------------------------------------------

/** Needs the develop pass's own uniforms and helpers (tColor, tGlow, luma, hash, decodeBloom). */
export const BOOST_LOOK_GLSL = /* glsl */ `
uniform int uBoostLook;
uniform float uBoostKick;
uniform vec2 uVanish;

float boostNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = p - cell;
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x), mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), f.x), f.y);
}
${WARP_GLSL}
${GLASS_GLSL}
${STREAK_GLSL}
${LINES_GLSL}
${FLAME_GLSL}

/** The picture as the look bends it. lightUv: where its glow is now; covered: how much is replaced. */
vec3 boostLens(vec3 col, float tag, out vec2 lightUv, out float covered) {
  lightUv = vUv;
  covered = 0.0;
  if (uBoost < 0.001) return col;
  if (uBoostLook == ${BOOST_LOOKS.warp}) return warpLens(col, tag, covered);
  if (uBoostLook == ${BOOST_LOOKS.glass}) return glassLens(col, lightUv, covered);
  return col;
}

vec3 boostLight(vec3 linearColor) {
  if (uBoost < 0.001) return linearColor;
  if (uBoostLook == ${BOOST_LOOKS.flame}) return flameLight(linearColor);
  if (uBoostLook == ${BOOST_LOOKS.lines}) return linesLight(linearColor);
  // Darker corners: a little for the warp, and all there is for players who asked for less motion.
  float corner = smoothstep(0.55, 1.4, length((vUv - 0.5) * 2.0));
  if (uBoostLook == ${BOOST_LOOKS.warp}) return linearColor * (1.0 - 0.45 * corner * uBoost);
  if (uBoostLook == ${BOOST_LOOKS.still}) return linearColor * (1.0 - 0.6 * corner * uBoost);
  return linearColor;
}
`;

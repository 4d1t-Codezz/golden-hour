import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { DETAIL_RANGE, SURFACE, SURFACE_METRES } from './facadeSurfaces.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { PATTERN_GLSL } from './patternGlsl.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';
import { BAY, BEAM, BORE, LAMP_GLASS, LAMP_LATERAL, NICHE, ONCOMING_BORE, TILE_TOP, lampHeight } from './tunnelProfile.js';

/**
 * What the parts of a freeway tunnel are made of: colour, how strongly it mirrors, the photo it is
 * seen through (see facadeSurfaces.js), and how much of the traffic's soot it has collected.
 */
const FINISHES = {
  TILE: { colour: [0.66, 0.64, 0.57], gloss: 1, surface: SURFACE.PLASTER, soot: 1 },
  TRIM: { colour: [0.3, 0.31, 0.31], gloss: 0.6, surface: SURFACE.METAL, soot: 0.5 },
  WALL: { colour: [0.42, 0.4, 0.35], gloss: 0, surface: SURFACE.STAINED, soot: 1 },
  SOFFIT: { colour: [0.34, 0.32, 0.29], gloss: 0, surface: SURFACE.FORMED, soot: 1 },
  WALKWAY: { colour: [0.27, 0.26, 0.24], gloss: 0, surface: SURFACE.AGED, soot: 0.6 },
  TRAY: { colour: [0.36, 0.37, 0.37], gloss: 0.45, surface: SURFACE.METAL, soot: 0.5 },
  DARK_STEEL: { colour: [0.05, 0.052, 0.055], gloss: 0.3, surface: SURFACE.METAL, soot: 0.3 },
  HOUSING: { colour: [0.33, 0.34, 0.34], gloss: 0.25, surface: SURFACE.METAL, soot: 0.45 },
  CABLES: { colour: [0.03, 0.03, 0.032], gloss: 0.15, surface: SURFACE.PLASTER, soot: 0.5 },
  FIRE_RED: { colour: [0.42, 0.028, 0.02], gloss: 0.5, surface: SURFACE.METAL, soot: 0.4 },
  ORANGE: { colour: [0.72, 0.2, 0.02], gloss: 0.4, surface: SURFACE.METAL, soot: 0.3 },
  NICHE: { colour: [0.1, 0.36, 0.2], gloss: 0.25, surface: SURFACE.PLASTER, soot: 0.25 },
  DOOR: { colour: [0.5, 0.53, 0.5], gloss: 0.4, surface: SURFACE.METAL, soot: 0.3 },
  GRILLE: { colour: [0.2, 0.2, 0.2], gloss: 0.2, surface: SURFACE.METAL, soot: 0.6 },
  PORTAL: { colour: [0.44, 0.42, 0.37], gloss: 0, surface: SURFACE.AGED, soot: 0 },
  COPING: { colour: [0.5, 0.48, 0.43], gloss: 0, surface: SURFACE.FORMED, soot: 0 },
  LETTERS: { colour: [0.085, 0.09, 0.09], gloss: 0.2, surface: SURFACE.GRANITE, soot: 0 },
  PLANTING: { colour: [0.05, 0.075, 0.022], gloss: 0, surface: SURFACE.LAWN, soot: 0 },
  // Painted signs, signs lit from inside, small guide lights and the glass of the lamps.
  PLATE: { colour: [1, 1, 1], gloss: 0.3, surface: SURFACE.PLASTER, soot: 0.25 },
  SIGN: { colour: [1, 1, 1], gloss: 0.4, surface: SURFACE.PLASTER, soot: 0 },
  GUIDE: { colour: [0.86, 1, 0.9], gloss: 0, surface: SURFACE.PLASTER, soot: 0 },
  GLASS: { colour: [1, 1, 1], gloss: 0, surface: SURFACE.PLASTER, soot: 0 },
};
const NAMES = Object.keys(FINISHES);
export const LINING = Object.freeze(Object.fromEntries(NAMES.map((name, i) => [name, i])));

const float = (value) => value.toFixed(4);
const rows = (row) => NAMES.map((name) => `vec4(${row(FINISHES[name]).map(float).join(', ')})`).join(', ');
const is = (...names) => names.map((name) => `finish == ${LINING[name]}`).join(' || ');
const boreConstants = (bore) => `vec4(${[bore.left - bore.centre, bore.right - bore.centre, bore.ceiling, lampHeight(bore)].map(float).join(', ')})`;

const vertexShader = /* glsl */ `
attribute vec3 tube;
attribute vec4 facing;
attribute vec3 surface;
varying vec3 vWorld;
varying vec3 vTube;
varying vec4 vFacing;
varying vec3 vSurface;
void main() {
  vWorld = position;
  vTube = tube;
  vFacing = facing;
  vSurface = surface;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

/**
 * Everything is worked out in the tunnel's own axes: metres along it, right of the road's centre
 * line, and above the road (vTube, and vectors named after no space). Light comes from the shared
 * model; what glazed tiles and steel mirror of the lamps and the daylight at the mouths is added here.
 */
const fragmentShader = /* glsl */ `
precision highp sampler2DArray;
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}
${PATTERN_GLSL}
${STREET_LIGHT_GLSL}
uniform sampler2DArray uSurfaces;
uniform sampler2D uSigns;
// Unit direction of the tunnel in the plan, its first station and its length.
uniform vec2 uAxis;
uniform float uStart;
uniform float uLength;
uniform vec3 uAccent;
varying vec3 vWorld;
varying vec3 vTube;
varying vec4 vFacing;
varying vec3 vSurface;

const vec4 COAT[${NAMES.length}] = vec4[](${rows(({ colour, gloss }) => [...colour, gloss])});
const vec4 WEAR[${NAMES.length}] = vec4[](${rows(({ surface, soot }) => [surface, SURFACE_METRES[surface], soot, 0])});
const float BAY = ${float(BAY)};
const float ROW = ${float(LAMP_LATERAL)};
const float TILE = 0.15;
// What the glass sends straight at a surface that mirrors it; far more than a picture can show directly.
const float LAMP_RADIANCE = 46.0;
const vec3 SOOT = vec3(0.034, 0.03, 0.026);
const vec3 SEEPAGE = vec3(0.1, 0.082, 0.06);

// Side walls, ceiling and lamp height of the bore that a point belongs to, right of its own centre.
vec4 bore;

// Radiance of the lamps overhead in the direction r from p, smeared by blur (metres per metre).
vec3 mirroredLamps(vec3 p, vec3 r, float blur) {
  if (r.z < 0.02) return vec3(0.0);
  float reach = (bore.w - p.z) / r.z;
  vec2 hit = p.xy + r.xy * reach;
  if (reach < 0.0 || hit.x < 0.0 || hit.x > uLength) return vec3(0.0);
  float soft = 0.05 + blur * reach;
  float across = abs(abs(hit.y) - ROW);
  float row = clamp((${float(LAMP_GLASS.halfWidth)} - across) / soft + 0.5, 0.0, 1.0) * min(1.0, ${float(2 * LAMP_GLASS.halfWidth)} / soft);
  float k = floor(hit.x / BAY);
  float past = abs(hit.x - (k + 0.5) * BAY);
  float lamp = clamp((${float(LAMP_GLASS.halfLength)} - past) / soft + 0.5, 0.0, 1.0) * min(1.0, ${float(2 * LAMP_GLASS.halfLength)} / soft);
  int side = hit.y > 0.0 ? 1 : 0;
  return uTunnelRowColor[side] * (tunnelLampPower(k, side) * tunnelLampBoost(min(hit.x, uLength - hit.x)) * LAMP_RADIANCE * row * lamp);
}

// The same lamps in an upright glazed wall. Its tiles lean a little this way and that, up and down more
// than along the wall, which draws every lamp out into a streak.
vec3 lampsInTiles(vec3 p, vec3 r, float blur) {
  const float LEAN = 0.13;
  vec3 light = vec3(0.0);
  float level = max(length(r.xy), 1e-3);
  for (int side = 0; side < 2; side++) {
    float over = ((side == 1 ? ROW : -ROW) - p.y) / r.y;
    float x = p.x + r.x * over;
    if (over < 0.0 || x < 0.0 || x > uLength) continue;
    float away = over * level;
    float rise = atan(bore.w - p.z, away);
    float lean = 0.5 * (rise - atan(r.z, level));
    float k = floor(x / BAY);
    float soft = 0.06 + blur * away * level / max(abs(r.y), 0.05);
    float past = abs(x - (k + 0.5) * BAY);
    float lamp = clamp((${float(LAMP_GLASS.halfLength)} - past) / soft + 0.5, 0.0, 1.0) * min(1.0, ${float(2 * LAMP_GLASS.halfLength)} / soft);
    // Height of the glass as seen from here, spread over the streak.
    float share = ${float(2 * LAMP_GLASS.halfWidth)} * sin(rise) * cos(rise) / (away * 5.0 * LEAN);
    light += uTunnelRowColor[side] * (tunnelLampPower(k, side) * tunnelLampBoost(min(x, uLength - x)) * LAMP_RADIANCE * share * lamp * exp(-lean * lean / (2.0 * LEAN * LEAN)));
  }
  return light;
}

// The daylight, or the lit street, that shows through the mouth ahead of the direction r.
vec3 mirroredMouth(vec3 p, vec3 r, float blur) {
  float run = r.x > 0.0 ? uLength - p.x : p.x;
  float reach = run / max(abs(r.x), 1e-3);
  vec2 through = p.yz + r.yz * reach;
  float soft = 0.2 + blur * reach;
  float open = within(through.x, bore.x, bore.y, soft) * within(through.y, 0.0, bore.z, soft);
  return open * mix(uSkyAmbient * 1.4 + uSunColor * 0.16, vec3(0.05, 0.045, 0.04), uNight);
}

struct Surface { vec3 albedo; vec3 normal; float gloss; float blur; float soot; };

// Dirty water that seeps out under a ledge, below metres down: in a few loose groups under joints and
// lamps, each run of its own length and fading as it goes.
float drips(float along, float below, float seed) {
  const float STEP = ${float(BAY / 2)};
  float group = floor(along / STEP + 0.5);
  vec3 draw = vec3(hash21(vec2(group, seed)), hash21(vec2(group, seed + 13.0)), hash21(vec2(group, seed + 29.0)));
  float strength = step(0.52, draw.x) * (0.35 + 0.65 * draw.y);
  float away = (along - (group + 0.35 * (draw.z - 0.5)) * STEP) / (0.18 + 0.75 * draw.z * draw.z);
  float wander = along + 0.05 * valueNoise(vec2(below * 1.7, group));
  float run = 0.6 * valueNoise(vec2(wander * 5.3, seed)) + 0.4 * valueNoise(vec2(wander * 13.0, seed + 7.0));
  float reach = 0.25 + 2.2 * pow(valueNoise(vec2(wander * 3.7, seed + 19.0)), 2.0);
  return strength * smoothstep(0.24, 0.62, run) * exp(-away * away) * exp(-max(below, 0.0) / reach);
}

// Glazed tiles: 15 cm square, a panel to every half bay, some replaced, some cracked, a few gone.
void tile(inout Surface s, vec2 at, vec2 w) {
  vec2 t = at / TILE;
  vec2 tw = w / TILE;
  vec2 id = floor(t);
  float fade = smoothstep(0.3, 0.8, max(tw.x, tw.y));
  float seed = vTube.y > 0.0 ? 17.0 : 53.0;
  float foot = 1.0 - step(10.0, id.y);
  float band = step(20.0, id.y) * step(id.y, 21.0);
  // Around the emergency exits the wall is green, so they can be found through smoke.
  float exit = abs(mod(at.x, ${float(NICHE.spacing)}) - ${float(NICHE.first)});
  float marked = step(exit, ${float(NICHE.length / 2 + 1.35)}) * step(0.0, vTube.y);
  vec3 glaze = mix(s.albedo, vec3(0.115, 0.125, 0.12), foot);
  glaze = mix(glaze, uAccent, band);
  glaze = mix(glaze, vec3(0.08, 0.4, 0.21), marked * (1.0 - foot));

  vec2 panel = floor(vec2(at.x / ${float(BAY / 2)}, id.y / 8.0));
  glaze *= 0.93 + 0.14 * hash21(panel + seed);
  float draw = hash21(id + seed);
  // Patches where a lorry scraped the wall and newer tiles went in, never quite the old colour.
  float patched = step(0.955, hash21(floor(id / vec2(7.0, 5.0)) + seed + 3.0)) * (1.0 - foot);
  vec3 newer = mix(vec3(0.74, 0.74, 0.71), vec3(0.6, 0.55, 0.43), hash21(floor(id / vec2(7.0, 5.0)) + 9.0));
  glaze = mix(glaze, newer, patched * (1.0 - marked) * (1.0 - band) * 0.85);
  glaze *= mix(0.9 + 0.2 * draw, 1.0, fade);
  float gone = step(0.99965, draw);
  float cracked = step(0.982, hash21(id + seed + 21.0)) * (1.0 - fade);
  vec2 inTile = fract(t) - 0.5;
  float turn = hash21(id + 5.0) * 3.14;
  float crack = cracked * (1.0 - smoothstep(0.02, 0.05, abs(dot(inTile, vec2(cos(turn), sin(turn))) + 0.12 * sin(inTile.x * 9.0))));
  float grout = max(seam(t.x, tw.x, TILE, 0.009), seam(t.y, tw.y, TILE, 0.009));
  float joint = seam(at.x / ${float(BAY / 2)}, w.x / ${float(BAY / 2)}, ${float(BAY / 2)}, 0.035);
  s.albedo = mix(glaze, vec3(0.2, 0.185, 0.16), grout * 0.8);
  s.albedo = mix(s.albedo, vec3(0.05, 0.045, 0.04), max(joint * 0.65, crack * 0.7));
  // Where a tile has come off, its bed of mortar shows.
  s.albedo = mix(s.albedo, vec3(0.17, 0.155, 0.13), gone);
  s.gloss *= 1.0 - max(max(grout, joint), gone);
  // No two tiles are set in quite the same plane, which breaks the lamps' reflection into scales.
  vec2 tilt = (vec2(hash21(id + 31.0), hash21(id + 67.0)) - 0.5) * (1.0 - fade);
  s.normal = normalize(s.normal + vec3(tilt.x, 0.0, tilt.y) * 0.035);
  s.blur = mix(0.012, 0.035, fade);

  // Soot settles above the traffic, thickest under the capping, and runs down from it and from the joints.
  float height = at.y;
  float cloud = valueNoise(vec2(at.x * 0.31 + seed, height * 0.9));
  float soot = smoothstep(2.3, 4.5, height + 0.9 * (cloud - 0.5)) * (0.32 + 0.34 * cloud);
  // The washing lorry's brush reaches the middle of the wall and leaves a wavering edge.
  float washed = within(height, 1.55 + 0.1 * cloud, 2.75 + 0.25 * valueNoise(vec2(at.x * 0.8, seed)), 0.22);
  soot += 0.2 * (1.0 - washed) + 0.06 * valueNoise(vec2(at.x * 0.7, height * 7.0)) * washed;
  // Spray from the road dries on the foot.
  soot += 0.4 * (1.0 - smoothstep(1.0, 1.7, height)) * (0.5 + 0.5 * cloud);
  s.soot = clamp(soot, 0.0, 0.92);
  float seep = 0.85 * drips(at.x, ${float(TILE_TOP)} - height, seed);
  s.albedo = mix(s.albedo, SEEPAGE, seep);
  s.gloss *= 1.0 - seep;
}

// Concrete cast against boards, with water marks, lime and the soot of the traffic.
void soffit(inout Surface s, vec2 at, vec2 w, vec3 n) {
  // Boards run along the ceiling and across the beams.
  bool beam = abs(n.x) > 0.7 || (n.z < -0.7 && vTube.z < bore.z - 0.1);
  vec2 board = beam && abs(n.x) < 0.7 ? at.yx : at;
  float row = board.y / 0.17;
  float line = floor(row);
  float plank = floor(board.x / 2.7 + hash21(vec2(line, 3.0)));
  float fade = smoothstep(0.3, 0.8, w.y / 0.17);
  s.albedo *= mix(0.94 + 0.12 * hash21(vec2(line, plank) + 11.0), 1.0, fade);
  s.albedo *= 1.0 - 0.32 * seam(row, w.y / 0.17, 0.17, 0.011);
  // Pours of different days, and the clouds that every casting shows.
  s.albedo *= 0.8 + 0.4 * valueNoise(vTube.xy * vec2(0.3, 0.24) + 7.0);
  // Water finds its way in along the joints beside the beams and leaves lime at its edge.
  float beside = abs(fract(vTube.x / BAY + 0.5) - 0.5) * BAY;
  float wet = (0.7 * valueNoise(vec2(vTube.x * 0.4, vTube.y * 0.8) + uStart) + 0.3 * valueNoise(vTube.xy * vec2(1.7, 3.1))) * smoothstep(3.6, 0.6, beside);
  s.albedo *= 1.0 - 0.3 * smoothstep(0.46, 0.66, wet);
  s.albedo = mix(s.albedo, vec3(0.52, 0.5, 0.45), 0.55 * within(wet, 0.45, 0.52, 0.03) * valueNoise(vTube.xy * 5.0));
  s.soot = 0.3 + 0.35 * valueNoise(vTube.xy * vec2(0.12, 0.5));
}

// Painted concrete over the tiles.
void upperWall(inout Surface s, vec2 at) {
  float spring = bore.z - 0.7;
  // Lime runs from the joint under the haunch.
  float lime = smoothstep(0.72, 0.9, valueNoise(vec2(at.x * 2.1, 4.0))) * exp(-(spring - at.y) * 1.6);
  s.albedo = mix(s.albedo, vec3(0.62, 0.6, 0.54), 0.7 * lime * valueNoise(vec2(at.x * 14.0, at.y * 1.2)));
  s.albedo = mix(s.albedo, SEEPAGE, 0.6 * drips(at.x, spring - at.y, vTube.y > 0.0 ? 5.0 : 71.0));
  s.soot = 0.32 + 0.3 * valueNoise(at * vec2(0.4, 0.8));
}

// Cast panels with tie holes, darkened by rain from the cornice down and by the traffic round the mouth.
void portal(inout Surface s, vec2 at, vec2 w, vec3 n) {
  vec2 size = vec2(3.6, 2.4);
  vec2 p = (at + vec2(0.0, 0.5)) / size;
  vec2 pw = w / size;
  s.albedo *= 0.9 + 0.2 * hash21(floor(p) + 5.0 * n.xy);
  float joint = max(seam(p.x, pw.x, size.x, 0.028), seam(p.y, pw.y, size.y, 0.028));
  vec2 tie = abs(fract(p) - 0.5) * size - size * 0.27;
  float soft = max(w.x, w.y);
  float hole = (1.0 - smoothstep(0.035, 0.035 + 1.5 * soft, length(tie))) * min(1.0, 0.0012 / (soft * soft));
  float runs = valueNoise(vec2(at.x * 2.3, at.y * 0.17)) * 0.65 + valueNoise(vec2(at.x * 7.1, at.y * 0.4)) * 0.35;
  float fromTop = max(10.4 - at.y, 0.0);
  float rain = smoothstep(0.34, 0.85, runs) * exp(-fromTop * 0.3) * (0.3 + 0.8 * valueNoise(vec2(at.x * 0.29, 8.0)));
  s.albedo *= 1.0 - 0.38 * rain;
  s.albedo *= mix(vec3(1.0), vec3(0.66, 0.6, 0.52), (1.0 - smoothstep(-0.8, 1.0, at.y)) * (0.5 + 0.5 * runs));
  s.albedo *= 1.0 - max(0.6 * joint, 0.75 * hole);
  // Exhaust rises out of the mouth.
  float over = within(vTube.y, -10.0, 11.0, 3.0) * exp(-max(at.y - 6.9, 0.0) * 0.55) * step(6.8, at.y) * step(0.7, abs(n.x));
  s.soot = 0.6 * over * (0.4 + 0.6 * runs);
}

void leaves(inout Surface s, vec2 at, float footprint) {
  float clump = valueNoise(vWorld.xz * 0.45 + vWorld.y);
  float leaf = fbmFiltered(vec2(dot(vWorld, vec3(1.0, 0.4, 0.3)), dot(vWorld, vec3(-0.3, 0.9, 1.0))) * 5.0, footprint * 5.0, 4);
  s.albedo = mix(s.albedo, vec3(0.105, 0.12, 0.034), clump * 0.6) * (1.0 + 0.95 * leaf);
  s.normal = normalize(s.normal + 0.5 * vec3(leaf, -leaf, 0.3 * leaf));
}

// Guard and blades of a jet fan.
void grille(inout Surface s) {
  vec2 q = vSurface.xy - 0.5;
  float r = length(q) * 2.0;
  float w = max(fwidth(r), 1e-3);
  float blade = 0.5 + 0.5 * sin(atan(q.y, q.x) * 9.0 + r * 3.0);
  s.albedo = mix(vec3(0.012), vec3(0.075), blade * smoothstep(0.25, 0.6, r));
  s.albedo = mix(s.albedo, vec3(0.32), seam(r * 7.0, w * 7.0, 1.0, 0.22));
  s.albedo = mix(s.albedo, vec3(0.2), 1.0 - smoothstep(0.24, 0.24 + w, r));
}

void main() {
  if (uPass == PASS_SHADOW) { gl_FragColor = vec4(1.0); return; }
  int finish = int(vSurface.z + 0.5);
  vec3 n = normalize(vFacing.xyz);
  vec3 toPoint = vWorld - cameraPosition;
  vec3 dirWorld = normalize(toPoint);
  vec3 dir = vec3(dot(dirWorld.xz, uAxis), dirWorld.z * uAxis.x - dirWorld.x * uAxis.y, dirWorld.y);
  vec2 at = abs(n.y) > 0.7 ? vTube.xz : abs(n.x) > 0.7 ? vTube.yz : vTube.xy;
  vec2 w = max(fwidth(at) * 1.3, vec2(1e-4));
  float footprint = max(length(fwidth(vWorld)), 1e-4);
  bool oncoming = vTube.y < -13.0;
  bore = oncoming ? ${boreConstants(ONCOMING_BORE)} : ${boreConstants(BORE)};
  vec3 p = vec3(vTube.x, vTube.y - (oncoming ? ${float(ONCOMING_BORE.centre)} : ${float(BORE.centre)}), vTube.z);
  float depth = min(p.x, uLength - p.x);
  float lampBay = floor(p.x / BAY);
  int row = p.y > 0.0 ? 1 : 0;
  vec3 lampColor = uTunnelRowColor[row] * tunnelLampPower(lampBay, row) * tunnelLampBoost(depth);

  Surface s = Surface(COAT[finish].rgb, n, COAT[finish].a, 0.06, WEAR[finish].z * 0.5);
  float layer = WEAR[finish].x;
  vec3 photo = texture(uSurfaces, vec3(at / WEAR[finish].y, layer), texelBias()).rgb * ${DETAIL_RANGE.toFixed(2)};
  s.albedo *= mix(vec3(1.0), photo, finish == ${LINING.TILE} ? 0.25 : 0.8);
  vec3 emission = vec3(0.0);

  if (finish == ${LINING.TILE}) tile(s, at, w);
  else if (finish == ${LINING.SOFFIT}) soffit(s, at, w, n);
  else if (finish == ${LINING.WALL}) upperWall(s, at);
  else if (finish == ${LINING.PORTAL}) portal(s, at, w, n);
  else if (finish == ${LINING.PLANTING}) leaves(s, at, footprint);
  else if (finish == ${LINING.GRILLE}) grille(s);
  else if (finish == ${LINING.CABLES}) {
    float cable = fract(at.y / 0.055);
    s.albedo *= 0.4 + 1.6 * mix(sin(cable * 3.14), 0.64, smoothstep(0.3, 0.8, w.y / 0.055));
  } else if (finish == ${LINING.COPING}) {
    s.albedo *= 1.0 - 0.4 * seam(at.x / 1.8, w.x / 1.8, 1.8, 0.02);
    s.albedo *= 0.75 + 0.35 * valueNoise(at * vec2(1.7, 0.4));
  } else if (finish == ${LINING.GUIDE}) emission = s.albedo * 2.2 * mix(1.0, 0.6, uNight);

  if (${is('PLATE', 'SIGN', 'LETTERS')}) {
    vec4 ink = texture2D(uSigns, vSurface.xy, texelBias());
    // Letters of cast metal throw a short shadow on the stone behind them.
    if (finish == ${LINING.LETTERS}) s.albedo *= 1.0 - 0.6 * texture2D(uSigns, vSurface.xy + vec2(-0.0025, 0.005), texelBias()).a;
    s.albedo = mix(s.albedo, ink.rgb * 0.62, ink.a);
    if (finish == ${LINING.SIGN}) {
      emission = ink.rgb * mix(1.1, 0.75, uNight);
      s.albedo *= 0.3;
    }
  }

  // Under the glass burns a bright tube, dimmer at its ends.
  if (finish == ${LINING.GLASS}) {
    float across = (abs(p.y) - ROW) / ${float(LAMP_GLASS.halfWidth)};
    float along = abs(p.x - (lampBay + 0.5) * BAY) / ${float(LAMP_GLASS.halfLength)};
    float soft = max(fwidth(across), 0.02);
    float tubeGlow = (1.0 - smoothstep(0.24, 0.42 + soft, abs(across))) * (1.0 - smoothstep(0.86, 0.95, along));
    emission = lampColor * mix(mix(1.6, 14.0, tubeGlow), 5.0, smoothstep(0.4, 1.2, soft));
    s.albedo = vec3(0.3);
  }

  s.albedo = mix(s.albedo, SOOT, s.soot);
  s.gloss *= 1.0 - 0.75 * s.soot;
  // Round bars turn through many directions within a pixel.
  s.blur += 0.1 * s.soot + length(fwidth(n));

  vec3 nWorld = vec3(uAxis.x * s.normal.x - uAxis.y * s.normal.y, s.normal.z, uAxis.y * s.normal.x + uAxis.x * s.normal.y);
  float occlusion = vFacing.w;
  float openSky = tunnelSkyVisibility(vWorld);
  float inside = 1.0 - openSky;
  vec3 light = ambientLightAt(nWorld, vWorld) * occlusion + headlightDiffuse(nWorld, vWorld);
  if (inside > 0.0) {
    // The road and the walls throw light back at the ceiling, and each lamp lights what hangs around it.
    vec2 fromLamp = vec2(abs(p.x - (lampBay + 0.5) * BAY) * 0.75, abs(p.y) - ROW);
    float spill = 0.16 / (0.35 + dot(fromLamp, fromLamp)) * smoothstep(3.4, 5.6, p.z);
    light += inside * occlusion * (uTunnelLampColor * 0.07 * max(-n.z, 0.0) * tunnelLampBoost(depth) + lampColor * spill);
  }
  float sun = max(dot(nWorld, uSunDir), 0.0);
  if (sun > 0.0 && tunnelSunVisibility(vWorld) > 0.0) light += uSunColor * sun * sunShadow(vWorld) * carSunShadow(vWorld);
  if (openSky > 0.01 && uNight > 0.0) {
    vec3 upright = vec3(s.normal.y, s.normal.z, s.normal.x);
    light += openSky * streetLight(vec3(vTube.y, vTube.z, uStart + vTube.x), upright, 0.0);
    // A strip of light under the cornice washes the headwall.
    if (abs(n.x) > 0.7 && at.y > 3.0) light += openSky * uNight * vec3(0.62, 0.56, 0.47) * exp(-max(10.4 - at.y, 0.0) * 0.42);
  }
  vec3 color = s.albedo * light + emission;

  if (s.gloss > 0.02 && uPass == PASS_MAIN) {
    float facing = clamp(-dot(dir, s.normal), 0.0, 1.0);
    float share = s.gloss * (0.045 + 0.8 * pow(1.0 - facing, 5.0));
    vec3 r = reflect(dir, s.normal);
    vec3 mirrored = mix(uTunnelLampColor * mix(0.13, 0.035, smoothstep(-0.2, 0.5, r.z)), uSkyAmbient * 0.8, openSky);
    if (inside > 0.0) mirrored += inside * ((finish == ${LINING.TILE} ? lampsInTiles(p, r, s.blur) : mirroredLamps(p, r, s.blur)) + mirroredMouth(p, r, s.blur));
    color += share * mirrored;
  }
  gl_FragColor = finalColor(applyFog(color, vWorld), TAG_WORLD);
}`;

/** @param {{ surfaces, signs, axis: [number, number], start: number, length: number, accent: number[] }} options */
export function createTunnelMaterial({ surfaces, signs, axis, start, length, accent }) {
  return new THREE.ShaderMaterial({
    name: 'freeway tunnel',
    uniforms: withShared({
      uSurfaces: { value: surfaces },
      uSigns: { value: signs },
      uAxis: { value: new THREE.Vector2(...axis) },
      uStart: { value: start },
      uLength: { value: length },
      uAccent: { value: new THREE.Color(...accent) },
    }),
    vertexShader,
    fragmentShader,
  });
}

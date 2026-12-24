import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { PATTERN_GLSL } from './patternGlsl.js';
import { SIGN_ALBEDO, SIGN_LIGHT_GLSL } from './citySigns.js';
import { DETAIL_RANGE, SURFACE, SURFACE_METRES } from './facadeSurfaces.js';
import { CELL_RANGE, DROP_STEPS } from './facadeGeometry.js';
import { MIRRORED_CLOUD_LOD } from './sky.js';
import { FINISH, RECORD_TEXELS, RECORD_TEXTURE_WIDTH } from './facadeRecords.js';

/** Metres; cityLots.js stands cars and lamps on the same grid. */
export const STALL_WIDTH = 2.75;
export const LOT_LAMP_SPACING = 22;

/**
 * One shader for every building. A face carries a grid of cells (a bay wide, a storey high) and a
 * record that says what stands in each cell: see facadeRecords.js.
 *
 * Anti-aliasing: a window is a pair of intervals, one across the bay and one up the storey. The
 * glass behind the reveal, the frames, the panel under it and the sun patch on it are intervals
 * too, only shifted. pulse() (patternGlsl.js) filters each exactly. Only what is drawn at random per
 * window (lights, blinds) has to be faded to its mean by hand.
 */

const vertexShader = /* glsl */ `
attribute vec3 facing;
attribute vec2 cell;
attribute vec2 cellSize;
attribute vec2 record;

varying vec3 vWorld;
varying vec2 vCell;
varying float vDrop;
flat varying vec3 vNormal;
flat varying vec2 vCellSize;
flat varying int vRecord;

void main() {
  vWorld = position;
  vNormal = facing;
  vCell = cell;
  vCellSize = cellSize * ${CELL_RANGE.toFixed(1)};
  vRecord = int(record.x + 0.5);
  vDrop = record.y / ${DROP_STEPS.toFixed(1)};
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const fragmentShader = /* glsl */ `
precision highp sampler2DArray;
precision highp int;
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}
${PATTERN_GLSL}

uniform highp sampler2D uRecords;
uniform sampler2DArray uSurfaces;
uniform sampler2D uSigns;
uniform sampler2D uCloudMap;
uniform sampler2D uSunset;
uniform float uDuskPhoto;
uniform vec3 uDuskTint;

varying vec3 vWorld;
varying vec2 vCell;
// Metres below the top edge of the wall.
varying float vDrop;
flat varying vec3 vNormal;
flat varying vec2 vCellSize;
flat varying int vRecord;

// The face's record, field by field as facadeRecords.js lays it out. Read per pixel: handed over by
// the vertices it would have to be stored for every corner of the city, seen or not.
vec4 rWall, rFrame, rGlass, rSpandrel, rOpening, rDepth, rRoom, rMood, rWear, rLamp, rInlay;
// For what is drawn by lot window by window: the walls of a building share a record, but not their tenants.
float faceSeed;

void readRecord() {
  int first = vRecord * ${RECORD_TEXELS};
  ivec2 at = ivec2(first % ${RECORD_TEXTURE_WIDTH}, first / ${RECORD_TEXTURE_WIDTH});
  rWall = texelFetch(uRecords, at, 0);
  rFrame = texelFetch(uRecords, at + ivec2(1, 0), 0);
  rRoom = texelFetch(uRecords, at + ivec2(6, 0), 0);
  rMood = texelFetch(uRecords, at + ivec2(7, 0), 0);
  rWear = texelFetch(uRecords, at + ivec2(8, 0), 0);
  rLamp = texelFetch(uRecords, at + ivec2(9, 0), 0);
  faceSeed = rRoom.x + floor(vNormal.x * 53.0 + vNormal.z * 97.0 + 150.0);
  if (int(rMood.w + 0.5) != ${FINISH.FACADE}) return;
  rGlass = texelFetch(uRecords, at + ivec2(2, 0), 0);
  rSpandrel = texelFetch(uRecords, at + ivec2(3, 0), 0);
  rOpening = texelFetch(uRecords, at + ivec2(4, 0), 0);
  rDepth = texelFetch(uRecords, at + ivec2(5, 0), 0);
  rInlay = texelFetch(uRecords, at + ivec2(10, 0), 0);
}

const float PI = 3.14159265;
const float SURFACE_METRES[${SURFACE_METRES.length}] = float[](${SURFACE_METRES.map((m) => m.toFixed(2)).join(', ')});
const vec3 COOL = vec3(0.74, 0.88, 1.0);
const vec3 NEUTRAL = vec3(1.0, 0.86, 0.66);
const vec3 AMBER = vec3(1.0, 0.62, 0.3);

${SIGN_LIGHT_GLSL}
vec3 lampColor(float warmth) {
  return warmth < 0.5 ? mix(COOL, NEUTRAL, warmth * 2.0) : mix(NEUTRAL, AMBER, warmth * 2.0 - 1.0);
}

// How far the lamps indoors are on: they come on while the sky is still bright, before the street's do.
float lampsOn() {
  return smoothstep(0.02, 0.3, uNight);
}

// One at dusk, when most people are still in and lamps look warm beside the blue daylight.
float duskHour() {
  return lampsOn() * (1.0 - smoothstep(0.72, 1.0, uNight));
}

// Street lamps and shop fronts light the ground and the foot of the walls at night, in pools.
vec3 streetGlow(float pools) {
  return vec3(0.15, 0.09, 0.041) * uNight * pools * exp(-max(vWorld.y, 0.0) * 0.11);
}

// The lamps fixed to a wall: the light they throw on it, and in a how much of the pixel is lamp itself.
vec4 wallLamps(vec2 metres, float footprint) {
  if (rLamp.x == 0.0) return vec4(0.0);
  float every = rLamp.y > 0.0 ? rLamp.y : -rLamp.y * vCellSize.x;
  float place = rLamp.y > 0.0 ? metres.x / every : metres.x / every + 0.5;
  float across = (fract(place) - 0.5) * every;
  float up = vWorld.y - abs(rLamp.x);
  // One in a dozen is out, and no two burn quite alike.
  float own = hash21(vec2(floor(place), faceSeed + 400.0));
  float power = rLamp.w * uNight * step(0.08, own) * (0.75 + 0.5 * own);
  if (rLamp.x < 0.0) {
    float beam = 0.3 + 0.17 * max(up, 0.0) + footprint;
    float reach = max(up, 0.0) / 3.6;
    return vec4(lampColor(rLamp.z) * power * smoothstep(-0.1, 0.4, up) * exp(-across * across / (beam * beam)) / (1.0 + reach * reach), 0.0);
  }
  float away = dot(vec2(across, up), vec2(across, up)) + 0.9 + 4.0 * footprint * footprint;
  // Shielded above, so that the light falls down the wall in a scallop.
  float shield = smoothstep(-0.12, 0.6, -up / sqrt(away));
  vec2 head = clamp((vec2(0.2, 0.12) - abs(vec2(across, up))) / footprint + 0.5, 0.0, 1.0) * min(vec2(0.4, 0.24) / footprint, 1.0);
  return vec4(lampColor(rLamp.z) * power * 2.6 * shield / (away * sqrt(away)), head.x * head.y);
}

// Dirt that the rain washes over the top of a wall and down it, in runs of all lengths: how much of it lies here.
float topStains(float across, float footprint) {
  float cluster = valueNoise(vec2(across * 0.5 + rRoom.x, 1.0));
  float run = mix(valueNoise(vec2(across * 2.9 + rRoom.x, vDrop * 0.12)), 0.5, smoothstep(0.1, 0.35, footprint));
  return smoothstep(0.25, 0.8, run + 0.6 * (cluster - 0.5)) * exp(-vDrop / (0.7 + 7.5 * cluster * cluster));
}

// The sky as the sky shader draws it, without the disk and at a fraction of the cost.
vec3 skyLight(vec3 dir) {
  float elevation = max(dir.y, 0.0);
  float clearAir = 1.0 - exp(-elevation * 9.0);
  vec3 body = uSkyAmbient * vec3(0.8, 0.93, 1.18) * mix(0.8, 0.45, smoothstep(0.0, 0.75, elevation));
  float night = smoothstep(0.8, 1.0, uNight);
  vec3 sky = mix(hazeColor(dir), body * mix(1.0, 0.12, night), clearAir);
  if (uPass == PASS_MAIN) {
    float turn = atan(dir.x, dir.z) / (2.0 * PI);
    vec4 clouds = textureLod(uCloudMap, vec2(turn + 0.5, sqrt(asin(min(elevation, 1.0)) / (0.5 * PI))), ${MIRRORED_CLOUD_LOD.toFixed(1)});
    float cover = clouds.a * smoothstep(0.0, 0.07, elevation);
    sky = mix(sky, pow(clouds.rgb, vec3(2.2)) * 4.0 / max(clouds.a, 0.05) * mix(1.0, 0.3, uNight), cover);
    if (uDuskPhoto > 0.0) {
      vec3 photo = textureLod(uSunset, vec2(0.63 - turn, 0.5 + asin(elevation) / PI), 2.0).rgb;
      sky = mix(sky, photo * uDuskTint, uDuskPhoto);
    }
  }
  // Neither the haze nor the photo holds how bright the sky is round a low sun, which sets west windows ablaze.
  float low = 1.0 - smoothstep(0.1, 0.4, uSunDir.y);
  sky += uSunColor * low * 4.0 * pow(max(dot(dir, uSunDir), 0.0), 42.0);
  return sky + vec3(0.052, 0.026, 0.013) * exp(-elevation * 11.0) * night;
}

// One random value per plot of ground, blending over the gap to its neighbours.
float plotValue(vec2 plot, float salt) {
  vec2 cell = floor(plot) + salt;
  vec2 f = smoothstep(0.35, 0.65, fract(plot));
  return mix(
    mix(hash21(cell), hash21(cell + vec2(1.0, 0.0)), f.x),
    mix(hash21(cell + vec2(0.0, 1.0)), hash21(cell + vec2(1.0, 1.0)), f.x), f.y);
}

// What a window mirrors: the sky, and below it the city across the street. The blocks stand on a
// grid a street's width away, so the reflection slides over the facade as the camera moves. They are
// large, soft and duller than the sky, sunlit or not, or the panes would break them into squares.
vec3 mirrored(vec3 from, vec3 dir, float footprint) {
  const float AWAY = 95.0, LOWEST = 6.0, HIGHEST = 64.0, SOFT = 5.0;
  float level = max(length(dir.xz), 1e-3);
  vec2 across = dir.xz / level;
  float reach = from.y + dir.y / level * AWAY;
  vec3 street = mix(uGroundAmbient, uSkyAmbient, 0.3) * 0.22 + uSunColor * max(uSunDir.y, 0.0) * 0.05
    + vec3(0.05, 0.03, 0.013) * uNight;
  if (reach < -0.8) return street;
  vec2 plot = (from.xz + across * AWAY) / 62.0;
  float blocked = 0.0;
  if (reach < HIGHEST + SOFT) {
    float height = LOWEST + (HIGHEST - LOWEST) * pow(plotValue(plot, 0.0), 2.4);
    blocked = 1.0 - smoothstep(-SOFT, SOFT, reach - height);
  }
  vec3 light = blocked < 1.0 ? skyLight(vec3(dir.x, abs(dir.y), dir.z)) : vec3(0.0);
  if (blocked > 0.0) {
    float facing = max(-dot(across, uSunDir.xz), 0.0);
    float tone = 0.2 + 0.16 * plotValue(plot, 7.0);
    // Floors of the block across the street, until they are too small for the pixels.
    float storeys = mix(smoothstep(0.25, 0.45, abs(fract(reach / 3.6) - 0.5)), 0.5, smoothstep(0.4, 1.2, footprint));
    vec3 block = tone * (uSkyAmbient * 0.9 + uSunColor * facing * 0.32) * (0.8 + 0.2 * storeys);
    block += mix(NEUTRAL, COOL, plotValue(plot, 3.0)) * 0.05 * uNight * (1.0 - storeys);
    light = mix(light, block, blocked);
  }
  return mix(street, light, smoothstep(-0.8, 0.8, reach));
}

// What hangs behind a pane: how much of the view it takes, its tone against the building's own cloth,
// whether a tenant brought it, its folds by day, and how brightly it glows by lamplight.
struct Hanging { float cover; float tone; float odd; float relief; float glow; };

// Office blinds, let down from the head of each pane to a height of their own.
Hanging blind(vec2 pane, float up, float bottom, float top, float w, float fade) {
  float hung = step(hash21(pane + faceSeed + 130.0), rMood.z);
  float drop = hung * (0.25 + 0.75 * hash21(pane + faceSeed + 170.0));
  float edge = mix(top, bottom, drop);
  float cover = mix(smoothstep(edge - w * 0.5, edge + w * 0.5, up), rMood.z * 0.62, fade);
  float own = hash21(pane + faceSeed + 210.0);
  return Hanging(cover, 0.72 + 0.4 * own, step(0.9, own) * (1.0 - fade), 1.0, 1.0);
}

// Curtains of a home or a hotel room, drawn from both sides of the window, some with a sheer one between
// them. across and up run from 0 to 1 over the window, width is in metres, w is the pixel across.
Hanging curtains(vec2 room, float across, float up, float width, float w, float fade) {
  float own = hash21(room + faceSeed + 210.0);
  float draw = hash21(room + faceSeed + 130.0);
  float lean = hash21(room + faceSeed + 170.0);
  // Quite closed, or pushed aside, one further than the other.
  float reach = draw < -rMood.z * 0.4 ? 0.5 : 0.09 + 0.2 * own;
  vec2 sides = reach * vec2(0.65 + 0.7 * lean, 1.35 - 0.7 * lean);
  float open = reach > 0.45 ? 0.0 : clamp(pulse(across, w, sides.x, 1.0 - sides.y), 0.0, 1.0);
  float sheer = step(fract(draw * 7.0), 0.5) * 0.4;
  float folds = sin(across * width * 48.0 + 3.0 * sin(across * 5.0 + own * 6.0)) * (1.0 - smoothstep(0.2, 0.5, w * width * 48.0 / 6.283));
  // A lamp by the bed or on the ceiling lights the part of the cloth in front of it.
  vec2 fromLamp = vec2(across - 0.15 - 0.7 * lean, (up - (own > 0.6 ? 1.05 : 0.35)) * 1.2);
  float glow = 0.42 + 1.35 * exp(-dot(fromLamp, fromLamp) * 3.4);
  Hanging h;
  h.cover = mix(1.0 - open * (1.0 - sheer), -rMood.z * 0.62, fade);
  h.tone = mix(0.8 + 0.35 * own, 1.15, open * (1.0 - fade));
  h.odd = step(0.88, own) * (1.0 - open) * (1.0 - fade);
  h.relief = 1.0 + 0.24 * folds * (1.0 - 0.6 * open);
  h.glow = mix(glow * (1.0 + 0.2 * folds) * mix(0.8, 1.25, open), 1.0, fade);
  return h;
}

// The lit or dark room behind a pane. at: position in cells on the glass; dir: metres across, up
// and in, for each metre in.
vec3 roomLight(vec2 at, vec3 dir, float power, vec3 lamp, float footprint) {
  float bays = rRoom.w;
  vec3 size = vec3(bays * vCellSize.x, vCellSize.y, rMood.x);
  vec3 start = vec3(fract(at.x / bays) * size.x, fract(at.y) * size.y, 0.0);
  dir.xy += vec2(lessThan(abs(dir.xy), vec2(1e-4))) * 2e-4;
  vec3 travel = (step(vec3(0.0), dir) * size - start) / dir;
  float reach = min(travel.x, min(travel.y, travel.z));
  vec3 hit = start + dir * reach;
  vec2 room = vec2(floor(at.x / bays), floor(at.y)) + faceSeed;
  float tone = hash21(room + 21.0);
  vec3 paint = mix(vec3(0.5, 0.47, 0.42), vec3(0.62, 0.62, 0.6), tone);
  float fixtures = 0.0;
  float shade = 1.0;
  if (reach == travel.y) {
    if (dir.y > 0.0) {
      // Rows of ceiling panels.
      vec2 grid = hit.xz / vec2(2.4, 1.9);
      vec2 w = clamp(footprint * vec2(1.0, dir.z / dir.y) / vec2(2.4, 1.9), vec2(0.01), vec2(1.0));
      fixtures = pulse(grid.x, w.x, 0.27, 0.73) * pulse(grid.y, w.y, 0.36, 0.64);
      paint = vec3(0.68);
    } else {
      paint = vec3(0.2, 0.18, 0.16);
    }
  } else {
    // Partitions, doors and shelving: tall panels of differing tone over a darker foot.
    float along = reach == travel.x ? hit.z : hit.x;
    shade = 0.6 + 0.4 * hash21(vec2(floor(along / 1.1) + room.x * 7.0, room.y));
    shade *= mix(0.45, 1.0, smoothstep(0.5, 1.3, hit.y));
    if (rWear.w > 0.0) {
      // Behind shop windows: shelves of goods up to head height in some rooms, stone or timber in the rest.
      // One product fills a stretch of shelf, packet by packet; its neighbours differ in colour, most of them pale or dull.
      vec2 shelf = vec2(along / 0.9 + 0.37 * floor(hit.y / 0.4), hit.y / 0.4);
      vec2 item = floor(shelf) + room.x * 13.0;
      vec3 hues = vec3(hash21(item), hash21(item + 5.0), hash21(item + 9.0));
      float packet = mix(0.75 + 0.5 * hash21(vec2(floor(along / 0.15), item.y)), 1.0, smoothstep(0.05, 0.15, footprint));
      vec3 goods = (0.05 + 0.3 * mix(vec3(hues.x * hues.x), hues, 0.16)) * packet;
      float stocked = step(hash21(room + 47.0), rWear.w) * step(hit.y, 2.0) * smoothstep(1.2, 0.4, footprint / 0.4);
      paint = mix(mix(paint, vec3(0.34, 0.21, 0.12), step(0.6, tone)), goods * (0.5 + 0.5 * step(0.14, fract(shelf.y))), stocked);
      shade *= mix(1.0, 0.75 + 0.25 * smoothstep(0.0, 3.0, hit.y), 1.0 - stocked);
    }
  }
  float deep = exp(-hit.z * 0.32);
  vec3 lit = lamp * power * (paint * shade * (0.55 + 0.45 * smoothstep(0.0, 1.5, hit.z)) + fixtures * 3.2);
  vec3 dark = paint * shade * (uSkyAmbient * 0.42 + uSunColor * 0.035) * deep;
  return lit + dark;
}

void main() {
  if (uPass == PASS_SHADOW) { gl_FragColor = vec4(1.0); return; }
  readRecord();
  int finish = int(rMood.w + 0.5);
  vec3 n = normalize(vNormal);
  vec3 toPoint = vWorld - cameraPosition;
  vec3 dir = normalize(toPoint);
  vec2 metres = vCell * vCellSize;
  // A little wider than the pixel: a box of exactly one pixel still lets fins about as fine as that beat into moire.
  vec2 w = max(fwidth(vCell) * 1.4, vec2(1e-5));
  // Stripes about two pixels apart beat against the pixel grid, so they are blurred together sooner.
  w *= 1.0 + smoothstep(0.45, 0.7, w);
  float footprint = max(length(fwidth(vWorld)), 1e-4);
  int layer = int(rWall.a + 0.5);
  vec2 offset = vec2(hash21(vec2(rRoom.x, 3.0)), hash21(vec2(rRoom.x, 8.0)));
  vec3 photo = texture(uSurfaces, vec3(metres / SURFACE_METRES[layer] + offset, float(layer)), texelBias()).rgb * ${DETAIL_RANGE.toFixed(2)};
  bool upright = abs(n.y) < 0.5;
  // Over a whole wall the photo at full strength reads as damp stains.
  if (upright) photo = mix(vec3(1.0), photo, 0.65);
  vec3 albedo = rWall.rgb * photo;
  // Slow drift in tone over tens of metres, so no large face is one flat colour.
  float drift = valueNoise(vec2(metres.x * 0.11 + rRoom.x, metres.y * 0.07));
  albedo *= 0.86 + 0.28 * drift;
  float foot = upright ? 1.0 - exp(-max(vWorld.y + 0.3, 0.0) * 0.55) : 1.0;
  float occlusion = upright ? 0.62 + 0.36 * foot : 0.95;
  float near = 1.0 - smoothstep(0.05, 0.22, footprint);
  float soil = rWear.y;

  if (upright && near > 0.0 && soil > 0.0) {
    // Rain carries dirt down the wall in narrow runs.
    float runs = valueNoise(vec2(metres.x * 2.7 + rRoom.x, metres.y * 0.16));
    albedo *= 1.0 - near * soil * 0.28 * smoothstep(0.45, 0.95, runs);
    // It also splashes earth on to the foot.
    float splash = 1.0 - smoothstep(0.0, 0.5 + 0.9 * valueNoise(vec2(metres.x * 1.4 + rRoom.x, 5.0)), vWorld.y);
    albedo *= mix(vec3(1.0), vec3(0.74, 0.66, 0.56), near * soil * splash);
  }
  if (upright && soil > 0.0) {
    // Years of weather, from a photo of stained concrete blown up to the size of a few rooms, so that they show from the road.
    float weathered = texture(uSurfaces, vec3(metres / 11.0 + offset.yx, ${SURFACE.AGED.toFixed(1)}), texelBias()).g * ${DETAIL_RANGE.toFixed(2)};
    albedo *= mix(1.0, weathered, 0.25 + 0.5 * soil);
    albedo *= 1.0 - min(soil * 1.3, 0.9) * vec3(0.52, 0.56, 0.6) * topStains(metres.x, footprint);
  }
  albedo *= mix(1.0, 0.62 + 0.38 * foot, soil);
  vec4 lamps = upright ? wallLamps(metres, footprint) : vec4(0.0);

  vec3 color;
  if (finish == ${FINISH.FACADE}) {
    vec3 tangent = normalize(cross(vec3(0.0, 1.0, 0.0), n));
    float into = max(-dot(dir, n), 0.05);
    vec2 slope = vec2(dot(dir, tangent), dir.y) / into;
    vec2 lo = rOpening.xz;
    vec2 hi = rOpening.yw;
    vec2 endless = step(vec2(0.999), hi - lo);
    float recess = rDepth.x;
    vec2 shift = slope * recess / vCellSize;

    // g is the same point carried through the reveal on to the glass.
    vec2 g = vCell + shift;
    vec2 seenLo = mix(clamp(lo + shift, lo, hi), lo, endless);
    vec2 seenHi = mix(clamp(hi + shift, lo, hi), hi, endless);
    vec2 cellId = floor(g);
    float cellFade = smoothstep(0.35, 0.8, max(w.x, w.y));

    float has = 1.0;
    if (rRoom.y < 0.999) has = mix(step(hash21(cellId + faceSeed + 40.0), rRoom.y), rRoom.y, cellFade);

    vec2 hole = vec2(pulse(vCell.x, w.x, lo.x, hi.x), pulse(vCell.y, w.y, lo.y, hi.y));
    vec2 seen = vec2(pulse(g.x, w.x, seenLo.x, seenHi.x), pulse(g.y, w.y, seenLo.y, seenHi.y));
    float opening = hole.x * hole.y * has;
    float behind = min(seen.x * seen.y * has, opening);

    // Frames: uprights between the panes, rails round the panel below and the glass above it.
    vec2 rail = vec2(rDepth.z) / vCellSize;
    float perPane = (hi.x - lo.x) / rDepth.y;
    float paneX = (g.x - lo.x) / perPane;
    float reach = 0.5 * rail.x / perPane;
    float clearX = pulse(paneX, w.x / perPane, reach, 1.0 - reach);
    float panelTop = max(rSpandrel.a, lo.y);
    float glassLo = panelTop + rail.y;
    float glassHi = hi.y - rail.y * (1.0 - endless.y);
    float visionY = pulse(g.y, w.y, max(glassLo, seenLo.y), min(glassHi, seenHi.y));
    if (rDepth.w > 0.0) {
      float bar = mix(glassLo, glassHi, rDepth.w);
      visionY -= pulse(g.y, w.y, max(bar - rail.y * 0.5, seenLo.y), min(bar + rail.y * 0.5, seenHi.y));
    }
    float panelY = pulse(g.y, w.y, max(lo.y + rail.y * (1.0 - endless.y), seenLo.y), min(panelTop, seenHi.y));
    float clear = seen.x * clearX * has;
    float vision = min(clear * max(visionY, 0.0), behind);
    float panel = min(clear * max(panelY, 0.0), behind - vision);
    float frames = max(behind - vision - panel, 0.0);
    float reveal = max(opening - behind, 0.0);

    // Sun on the glass: the opening's outline, slid along by the light instead of the view.
    float sunFacing = dot(uSunDir, n);
    float sunIn = 0.0;
    if (sunFacing > 0.0) {
      vec2 sunShift = vec2(dot(uSunDir, tangent), uSunDir.y) / max(sunFacing, 0.04) * recess / vCellSize;
      vec2 litLo = mix(max(lo, lo - sunShift), lo, endless);
      vec2 litHi = mix(min(hi, hi - sunShift), hi, endless);
      vec2 lit = vec2(
        pulse(g.x, w.x, max(litLo.x, seenLo.x), min(litHi.x, seenHi.x)),
        pulse(g.y, w.y, max(litLo.y, seenLo.y), min(litHi.y, seenHi.y)));
      sunIn = clamp(lit.x * lit.y / max(seen.x * seen.y, 1e-3), 0.0, 1.0);
    }
    float shadow = sunFacing > 0.0 && uPass == PASS_MAIN ? sunShadow(vWorld) : 1.0;
    vec3 sun = uSunColor * max(sunFacing, 0.0) * shadow;
    // Copings, canopies and ledges keep the sky off the wall right under them.
    vec3 ambient = ambientLight(n) * occlusion * (1.0 - 0.35 * exp(-vDrop * 2.2));
    vec3 street = streetGlow(0.45 + 0.55 * valueNoise(vec2(metres.x * 0.09, rRoom.x))) + lamps.rgb;
    vec3 uplight = lampColor(rMood.y) * rWear.z * uNight * exp(-metres.y * 0.09);

    // The wall itself.
    if (rInlay.a != 0.0) albedo = mix(albedo, rInlay.rgb * photo * (0.86 + 0.28 * drift), abs(rInlay.a) * (rInlay.a > 0.0 ? hole.x : hole.y));
    float bayTone = hash21(floor(vCell) + faceSeed + 11.0);
    albedo *= 1.0 + (0.06 + 0.1 * rWear.x) * (bayTone - 0.5) * (1.0 - cellFade);
    if (rWear.x > 0.0) {
      float gap = 0.035 * max(rWear.x, 1.0);
      float joint = max(seam(vCell.x, w.x, vCellSize.x, gap), seam(vCell.y, w.y, vCellSize.y, gap));
      albedo *= 1.0 - min(0.6 * rWear.x, 0.75) * joint;
    }
    if (lo.y > 0.12 && endless.x < 0.5) {
      // A sill of its own stone under each window, and its shadow on the wall.
      vec2 over = vec2(0.07, 0.09) / vCellSize;
      float wide = pulse(vCell.x, w.x, lo.x - over.x, hi.x + over.x) * has;
      float sill = wide * pulse(vCell.y, w.y, lo.y - over.y, lo.y);
      float under = wide * pulse(vCell.y, w.y, lo.y - 2.0 * over.y, lo.y - over.y);
      albedo = mix(albedo, albedo * 0.45 + vec3(0.25, 0.24, 0.215), sill) * (1.0 - 0.4 * under);
    }
    float sharp = 1.0 - smoothstep(0.1, 0.3, footprint);
    if (sharp > 0.0 && soil > 0.0 && lo.y > 0.02) {
      // Runs start under each sill, where the rain drips off the glass, most of it at the two ends.
      float below = (lo.y - fract(vCell.y)) * vCellSize.y;
      vec2 fromEnds = abs(fract(vCell.x) - vec2(lo.x, hi.x)) * vCellSize.x;
      float ends = exp(-min(fromEnds.x, fromEnds.y) * 7.0) * (1.0 - endless.x);
      float run = step(0.0, below) * exp(-below * 1.1) * max(hole.x * valueNoise(vec2(metres.x * 6.0, floor(vCell.y) * 3.0)), ends);
      albedo *= 1.0 - sharp * soil * (0.25 + 0.75 * bayTone) * run * has;
    }
    vec3 wallLight = ambient + sun + street + uplight;
    vec3 wall = mix(albedo * wallLight, 0.12 * (ambient + sun) + lampColor(rLamp.z) * 5.0 * rLamp.w * uNight, lamps.a);
    if (rFrame.a > 0.0) {
      float grazing = pow(1.0 - into, 5.0);
      vec3 sheen = skyLight(normalize(reflect(dir, n) + vec3(0.0, 0.25, 0.0)));
      wall += sheen * mix(vec3(1.0), rWall.rgb * 1.6, 0.5) * rFrame.a * (0.12 + 0.6 * grazing);
    }

    vec3 result = wall * (1.0 - opening);

    if (reveal > 0.0) {
      // The visible jamb faces back toward the viewer; overhead it is the soffit of the head.
      vec3 jamb = -sign(slope.x) * tangent;
      float side = (hole.x - seen.x) * hole.y + 1e-4;
      float ends = hole.x * max(hole.y - seen.y, 0.0) + 1e-4;
      vec3 jambLight = ambientLight(jamb) * 0.6 + uSunColor * max(dot(jamb, uSunDir), 0.0) * step(0.0, sunFacing) * 0.7 * shadow;
      vec3 endLight = slope.y > 0.0
        ? uGroundAmbient * 0.6 + sun * 0.12
        : uSkyAmbient * 0.6 + uSunColor * max(uSunDir.y, 0.0) * step(0.0, sunFacing) * 0.6 * shadow;
      vec3 light = (jambLight * side + endLight * ends) / (side + ends) + (street + uplight) * 0.6;
      result += reveal * albedo * light;
    }

    vec3 inLight = ambient * 0.85 + sun * sunIn + street + uplight * 0.7;
    result += frames * rFrame.rgb * inLight;

    float power = 0.0;
    vec3 behindGlass = vec3(0.0);
    if (vision > 0.0) {
      // Rooms: whole floors stay lit for the cleaners or go dark, the rest are lit room by room.
      vec2 room = vec2(floor(cellId.x / rRoom.w), cellId.y);
      // Tenants of work places take several rooms in a row, on each floor of other widths, and light them
      // together; people at home and in hotels keep their own hours.
      vec2 suite = room;
      if (rMood.z >= 0.0 && rWear.w == 0.0) {
        float width = 1.0 + floor(5.0 * pow(hash21(vec2(cellId.y, faceSeed + 140.0)), 1.6));
        suite.x = floor((room.x + floor(width * hash21(vec2(cellId.y, faceSeed + 145.0)))) / width) + 50.0 * width;
      }
      float roomFade = smoothstep(0.35, 0.8, max(w.x / rRoom.w, w.y));
      float floorFade = smoothstep(0.35, 0.8, w.y);
      float floorDraw = hash21(vec2(cellId.y, rRoom.x + 5.0));
      float busy = rRoom.z * (0.45 + 1.1 * hash21(vec2(floor(cellId.y / 3.0), rRoom.x + 9.0)));
      busy = floorDraw > 0.93 ? 0.96 : floorDraw < 0.16 ? busy * 0.15 : busy;
      busy = mix(busy, rRoom.z, floorFade);
      // Shops side by side keep their own hours.
      if (rWear.w > 0.0) busy = rRoom.z;
      busy = min(busy * (1.0 + 0.55 * duskHour()), 0.97);
      float draw = hash21(suite + faceSeed);
      // Somebody in the suite has gone home.
      float left = suite == room ? 1.0 : step(0.14, hash21(room + faceSeed + 90.0));
      float on = mix(step(draw, busy) * left, busy, roomFade);
      float bright = 0.35 + 1.3 * pow(hash21(suite + faceSeed + 60.0), 2.0);
      bright = mix(bright, 0.8, roomFade);
      float warmth = rMood.y + 0.3 * duskHour();
      float hue = warmth + (hash21(suite + faceSeed + 80.0) - 0.5) * 0.7;
      vec3 lamp = lampColor(clamp(mix(hue, warmth, roomFade), 0.0, 1.0));
      // Shops keep theirs on all day.
      float switchedOn = mix(rWear.w > 0.0 ? 0.4 : 0.1, 1.0, lampsOn());
      power = on * bright * switchedOn * (0.95 + 0.55 * duskHour());
      // Open parking decks have no glass and far weaker lamps than rooms do; shops light their goods, not the window.
      if (rGlass.a == 0.0) power *= 0.3;
      else if (rWear.w > 0.0) power *= 0.62;

      // Close by, the room is traced; further off it is one tone, matched to the traced average.
      float traced = uPass == PASS_MAIN ? 1.0 - smoothstep(0.1, 0.3, max(w.x / rRoom.w, w.y)) : 0.0;
      vec3 flatRoom = lamp * power * 0.62 + (uSkyAmbient * 0.1 + uSunColor * 0.008);
      behindGlass = flatRoom;
      if (traced > 0.0) {
        vec3 inward = vec3(slope, 1.0);
        behindGlass = mix(flatRoom, roomLight(g, inward, power, lamp, footprint), traced);
      }

      if (rMood.z != 0.0) {
        // One kind of cloth for the whole building, aged differently, with the odd one a tenant brought along.
        vec3 cloth = mix(vec3(0.5, 0.47, 0.41), vec3(0.6, 0.6, 0.58), hash21(vec2(rRoom.x, 71.0)));
        // Under the head of the window the wall keeps the sky off.
        float shaded = 0.62 + 0.38 * smoothstep(0.0, 0.45, (hi.y - fract(g.y)) * vCellSize.y);
        vec3 daylight = (ambient * 0.4 + sun * sunIn * 0.42) * shaded;
        vec3 lamplight = lamp * power * 0.34;
        // WebGL has no ?: for structs.
        Hanging hanging;
        if (rMood.z < 0.0) {
          vec2 opening = hi - lo;
          vec2 inOpening = (fract(g) - lo) / opening;
          hanging = curtains(cellId, inOpening.x, inOpening.y, opening.x * vCellSize.x, w.x / opening.x, cellFade);
        } else {
          hanging = blind(vec2(floor(paneX), cellId.y), fract(g.y), glassLo, glassHi, w.y, smoothstep(0.3, 0.7, max(w.x / perPane, w.y)));
        }
        cloth = mix(cloth * hanging.tone, vec3(0.3, 0.2, 0.15), 0.8 * hanging.odd);
        behindGlass = mix(behindGlass, cloth * daylight * hanging.relief + lamplight * hanging.glow, hanging.cover);
      }
    }

    vec3 panelColor = rSpandrel.rgb * inLight;
    if (rGlass.a > 0.0) {
      // Panes are never quite in one plane, so each mirrors a slightly different piece of sky. Any
      // more than this, or on panes a few pixels wide, clouds and blocks would turn to noise.
      vec2 pane = vec2(floor(paneX), floor(g.y * 2.0));
      float paneFade = smoothstep(0.3, 0.8, max(w.x / perPane, w.y));
      float levelled = smoothstep(0.12, 0.4, max(w.x / perPane, w.y));
      vec2 tilt = (vec2(hash21(pane + faceSeed), hash21(pane + faceSeed + 33.0)) - 0.5) * 0.007 * (1.0 - levelled);
      vec2 bow = (vec2(fract(paneX), fract(g.y)) - 0.5) * 0.005 * (1.0 - levelled);
      vec3 glassNormal = normalize(n + tangent * (tilt.x + bow.x) + vec3(0.0, tilt.y + bow.y, 0.0));
      float facing = clamp(-dot(dir, glassNormal), 0.0, 1.0);
      float mirrorShare = rGlass.a + (1.0 - rGlass.a) * pow(1.0 - facing, 5.0);
      // Panes replaced over the years differ a little; a few plain windows stand open.
      float paneDraw = hash21(pane + faceSeed + 300.0);
      mirrorShare *= mix(1.0, rGlass.a < 0.12 && paneDraw > 0.955 ? 0.12 : 0.82 + 0.36 * fract(paneDraw * 17.0), 1.0 - paneFade);
      vec3 bounced = reflect(dir, glassNormal);
      vec3 reflection = (vision + panel) > 0.002 ? mirrored(vWorld, bounced, footprint) : uSkyAmbient;
      // Far off a facade's panes blur into one broad glint; close by each pane flashes on its own.
      float spread = mix(2600.0, 420.0, smoothstep(0.02, 0.5, footprint));
      float glint = pow(max(dot(bounced, uSunDir), 0.0), spread) * spread * 0.016;
      reflection += uSunColor * min(glint, 14.0) * mix(sunIn, 1.0, 0.3) * shadow;
      reflection *= mix(rGlass.rgb, vec3(1.0), pow(1.0 - facing, 5.0));
      float through = mix(0.86, 0.24, clamp(rGlass.a * 3.6, 0.0, 1.0));
      behindGlass = behindGlass * through * (1.0 - mirrorShare) * mix(vec3(1.0), rGlass.rgb, 0.45) + reflection * mirrorShare;
      panelColor = panelColor * (1.0 - mirrorShare) + reflection * mirrorShare * 0.8;
    }
    result += vision * behindGlass + panel * panelColor;
    color = result;
  } else if (finish == ${FINISH.GLOW}) {
    // By day the lamps are off, and what shows is their pale housing.
    float on = lampsOn();
    color = shadeDiffuse(vec3(0.5), n, vWorld, 0.95) * (1.0 - on) + rWall.rgb * on * rWear.w;
  } else if (finish == ${FINISH.SIGN}) {
    // Lit from inside at night; the wall shows between loose letters. Cells are texture coordinates.
    vec4 ink = texture2D(uSigns, vCell, texelBias());
    vec3 face = mix(rWall.rgb, ink.rgb * ${SIGN_ALBEDO}, ink.a);
    // The letters light the board they are fixed to.
    vec4 halo = textureLod(uSigns, vCell, 3.4);
    vec3 spill = rWall.rgb * halo.rgb * halo.a * (1.0 - ink.a);
    color = shadeDiffuse(face, n, vWorld, 0.95) + (signLight(vCell, ink) + spill) * uNight * rWear.w;
  } else {
    float polish = rFrame.a;
    if (finish == ${FINISH.LOUVRE}) {
      // Level slats, or upright pickets when the count is negative.
      float along = rWear.w < 0.0 ? -metres.x * rWear.w : vWorld.y * rWear.w;
      albedo *= 0.3 + 0.7 * pulse(along, max(fwidth(along), 1e-4), 0.3, 1.0);
    } else if (finish == ${FINISH.LOT}) {
      // Parking: rows of stalls either side of an aisle, worn paint and oil where the cars stand.
      float depth = rWear.w;
      float row = metres.y / depth;
      float stall = metres.x / ${STALL_WIDTH.toFixed(2)};
      vec2 fw = vec2(fwidth(stall), fwidth(row));
      float inRow = pulse(row, max(fw.y, 1e-4), 0.0, 0.31) + pulse(row, max(fw.y, 1e-4), 0.69, 1.0);
      float bars = seam(stall, max(fw.x, 1e-4), ${STALL_WIDTH.toFixed(2)}, 0.11) * inRow;
      float ends = seam(row, max(fw.y, 1e-4), depth, 0.11);
      float worn = 0.45 + 0.55 * valueNoise(metres * 0.7);
      float oil = inRow * smoothstep(0.5, 0.95, valueNoise(vec2(stall + 0.5, metres.y * 0.6)));
      albedo *= 1.0 - 0.3 * oil;
      albedo = mix(albedo, vec3(0.5, 0.49, 0.45), clamp(max(bars, ends) * worn, 0.0, 1.0));
    }
    vec3 street = streetGlow(0.35 + 0.65 * pow(0.5 + 0.5 * sin(dot(vWorld.xz, vec2(0.075, 0.1))), 4.0));
    if (finish == ${FINISH.LOT}) {
      vec2 toLamp = vec2(fract(metres.x / ${LOT_LAMP_SPACING.toFixed(1)}) - 0.5, fract(metres.y / rWear.w + 0.5) - 0.5) * vec2(${LOT_LAMP_SPACING.toFixed(1)}, rWear.w);
      street = vec3(1.0, 0.8, 0.56) * uNight * (0.15 + 1.9 / pow(1.0 + dot(toLamp, toLamp) / 42.0, 1.5));
    }
    color = shadeDiffuse(albedo, n, vWorld, occlusion) + albedo * (street + lamps.rgb);
    color = mix(color, vec3(0.12) * uSkyAmbient + lampColor(rLamp.z) * 5.0 * rLamp.w * uNight, lamps.a);
    color += albedo * lampColor(rMood.y) * rWear.z * uNight;
    if (polish > 0.0) {
      vec3 sheen = skyLight(normalize(reflect(dir, n) + vec3(0.0, 0.2, 0.0)));
      vec3 bounced = reflect(dir, n);
      color += sheen * polish * (0.06 + 0.5 * pow(1.0 - max(-dot(dir, n), 0.0), 5.0));
      // The sun by day and the lamps overhead by night, as a soft glint.
      float shine = polish * polish;
      color += shine * uSunColor * pow(max(dot(bounced, uSunDir), 0.0), 60.0) * 1.6;
      color += shine * NEUTRAL * rWear.z * uNight * pow(max(bounced.y, 0.0), 12.0) * 0.5;
    }
  }
  gl_FragColor = finalColor(applyFog(color, vWorld), TAG_WORLD);
}
`;

/** @param {{ records, surfaces, signs, clouds, sunset }} textures */
export function createFacadeMaterial({ records, surfaces, signs, clouds, sunset }) {
  return new THREE.ShaderMaterial({
    name: 'facades',
    uniforms: withShared({
      uRecords: { value: records },
      uSurfaces: { value: surfaces },
      uSigns: { value: signs },
      uCloudMap: { value: clouds },
      uSunset: { value: sunset },
    }),
    vertexShader,
    fragmentShader,
  });
}

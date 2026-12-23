import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { DETAIL_RANGE, SURFACE, SURFACE_METRES } from './facadeSurfaces.js';
import { CELL_RANGE } from './facadeGeometry.js';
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
 * too, only shifted. pulse() integrates an interval over the pixel exactly, so a facade fades to
 * its true average with distance and never shimmers, whatever its proportions. Only what is drawn
 * at random per window (lights, blinds) has to be faded to its mean by hand.
 */

const vertexShader = /* glsl */ `
attribute vec3 facing;
attribute vec2 cell;
attribute vec2 cellSize;
attribute vec2 record;
uniform highp sampler2D uRecords;

varying vec3 vWorld;
varying vec2 vCell;
flat varying vec3 vNormal;
flat varying vec2 vCellSize;
flat varying vec4 vWall, vFrame, vGlass, vSpandrel, vOpening, vDepth, vRoom, vMood, vWear;

vec4 field(ivec2 at, int offset) { return texelFetch(uRecords, at + ivec2(offset, 0), 0); }

void main() {
  vWorld = position;
  vNormal = facing;
  vCell = cell;
  vCellSize = cellSize * ${CELL_RANGE.toFixed(1)};
  int first = int(record.x + 0.5) * ${RECORD_TEXELS};
  ivec2 at = ivec2(first % ${RECORD_TEXTURE_WIDTH}, first / ${RECORD_TEXTURE_WIDTH});
  vWall = field(at, 0);
  vFrame = field(at, 1);
  vGlass = field(at, 2);
  vSpandrel = field(at, 3);
  vOpening = field(at, 4);
  vDepth = field(at, 5);
  vRoom = field(at, 6);
  vMood = field(at, 7);
  vWear = field(at, 8);
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const fragmentShader = /* glsl */ `
precision highp sampler2DArray;
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}

uniform sampler2DArray uSurfaces;
uniform sampler2D uSigns;
uniform sampler2D uCloudMap;
uniform sampler2D uSunset;

varying vec3 vWorld;
varying vec2 vCell;
flat varying vec3 vNormal;
flat varying vec2 vCellSize;
flat varying vec4 vWall, vFrame, vGlass, vSpandrel, vOpening, vDepth, vRoom, vMood, vWear;

const float PI = 3.14159265;
const float SURFACE_METRES[${SURFACE_METRES.length}] = float[](${SURFACE_METRES.map((m) => m.toFixed(2)).join(', ')});
const vec3 COOL = vec3(0.74, 0.88, 1.0);
const vec3 NEUTRAL = vec3(1.0, 0.86, 0.66);
const vec3 AMBER = vec3(1.0, 0.62, 0.3);

// Share of a pixel w wide, centred on x, that lies inside [from, to] of the unit cells.
float pulse(float x, float w, float from, float to) {
  float inside = max(to - from, 0.0);
  float first = floor(x - 0.5 * w);
  vec2 ends = vec2(x - 0.5 * w, x + 0.5 * w) - first;
  vec2 total = floor(ends) * inside + clamp(fract(ends) - from, 0.0, inside);
  return (total.y - total.x) / w;
}

// A line of the given width (metres) round every whole number of a coordinate with unit metres.
float seam(float x, float w, float metres, float width) {
  float reach = 0.5 * width / metres;
  return 1.0 - pulse(x, w, reach, 1.0 - reach);
}

vec3 lampColor(float warmth) {
  return warmth < 0.5 ? mix(COOL, NEUTRAL, warmth * 2.0) : mix(NEUTRAL, AMBER, warmth * 2.0 - 1.0);
}

// Light on a wall, a deck or a roof. An upright face looks half at the ground, and sunlit ground is
// by day its strongest light after the sun itself.
vec3 surroundingLight(vec3 n) {
  float down = 0.5 - 0.5 * n.y;
  return ambientLight(n) + uSunColor * max(uSunDir.y, 0.0) * vec3(0.15, 0.14, 0.12) * down;
}

// The sky as the sky shader draws it, without the disk and at a fraction of the cost.
vec3 skyLight(vec3 dir) {
  float elevation = max(dir.y, 0.0);
  float clearAir = 1.0 - exp(-elevation * 9.0);
  vec3 body = uSkyAmbient * vec3(0.8, 0.93, 1.18) * mix(1.15, 0.6, smoothstep(0.0, 0.75, elevation));
  float night = smoothstep(0.8, 1.0, uNight);
  vec3 sky = mix(hazeColor(dir), body * mix(1.0, 0.12, night), clearAir);
  if (uPass == PASS_MAIN) {
    float turn = atan(dir.x, dir.z) / (2.0 * PI);
    vec4 clouds = textureLod(uCloudMap, vec2(turn + 0.5, sqrt(asin(min(elevation, 1.0)) / (0.5 * PI))), 0.0);
    float cover = clouds.a * smoothstep(0.0, 0.07, elevation);
    sky = mix(sky, pow(clouds.rgb, vec3(2.2)) * 4.0 / max(clouds.a, 0.05) * mix(1.0, 0.3, uNight), cover);
    float dusk = (1.0 - smoothstep(0.09, 0.5, uSunDir.y)) * (1.0 - night);
    if (dusk > 0.0) {
      vec3 photo = textureLod(uSunset, vec2(0.63 - turn, 0.5 + asin(elevation) / PI), 2.0).rgb;
      sky = mix(sky, photo * vec3(1.21, 0.93, 0.79), dusk * 0.9);
    }
  }
  return sky + vec3(0.052, 0.026, 0.013) * exp(-elevation * 11.0) * night;
}

// What a window mirrors: the sky, and below it the city across the street. The blocks stand on a
// grid a street's width away, so the reflection slides over the facade as the camera moves.
vec3 mirrored(vec3 from, vec3 dir) {
  float level = max(length(dir.xz), 1e-3);
  vec2 across = dir.xz / level;
  float rise = dir.y / level;
  vec3 street = mix(uGroundAmbient, uSkyAmbient, 0.3) * 0.22 + uSunColor * max(uSunDir.y, 0.0) * 0.05
    + vec3(0.05, 0.03, 0.013) * uNight;
  float away = 95.0;
  vec2 plot = (from.xz + across * away) / 38.0;
  float height = 6.0 + 58.0 * pow(hash21(floor(plot)), 3.0);
  float reach = from.y + rise * away;
  vec3 light = skyLight(vec3(dir.x, abs(dir.y), dir.z));
  float blocked = 1.0 - smoothstep(-1.0, 1.0, reach - height);
  if (blocked > 0.0) {
    float facing = max(-dot(across, uSunDir.xz), 0.0);
    float tone = 0.16 + 0.3 * hash21(floor(plot) + 7.0);
    vec3 block = tone * (uSkyAmbient * 0.75 + uSunColor * facing * 0.6);
    float storeys = 0.62 + 0.38 * smoothstep(0.25, 0.45, abs(fract(reach / 3.6) - 0.5));
    block *= storeys;
    block += mix(NEUTRAL, COOL, hash21(floor(plot) + 3.0)) * 0.05 * uNight * (1.0 - storeys) * 2.6;
    light = mix(light, block, blocked);
  }
  return mix(street, light, smoothstep(-0.8, 0.8, reach));
}

// The lit or dark room behind a pane. at: position in cells on the glass; dir: metres across, up
// and in, for each metre in.
vec3 roomLight(vec2 at, vec3 dir, float power, vec3 lamp, float footprint) {
  float bays = vRoom.w;
  vec3 size = vec3(bays * vCellSize.x, vCellSize.y, vMood.x);
  vec3 start = vec3(fract(at.x / bays) * size.x, fract(at.y) * size.y, 0.0);
  dir.xy += vec2(lessThan(abs(dir.xy), vec2(1e-4))) * 2e-4;
  vec3 travel = (step(vec3(0.0), dir) * size - start) / dir;
  float reach = min(travel.x, min(travel.y, travel.z));
  vec3 hit = start + dir * reach;
  vec2 room = vec2(floor(at.x / bays), floor(at.y)) + vRoom.x;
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
  }
  float deep = exp(-hit.z * 0.32);
  vec3 lit = lamp * power * (paint * shade * (0.55 + 0.45 * smoothstep(0.0, 1.5, hit.z)) + fixtures * 3.2);
  vec3 dark = paint * shade * (uSkyAmbient * 0.42 + uSunColor * 0.035) * deep;
  return lit + dark;
}

void main() {
  if (uPass == PASS_SHADOW) { gl_FragColor = vec4(1.0); return; }
  int finish = int(vMood.w + 0.5);
  vec3 n = normalize(vNormal);
  vec3 toPoint = vWorld - cameraPosition;
  vec3 dir = normalize(toPoint);
  vec2 metres = vCell * vCellSize;
  vec2 w = max(fwidth(vCell), vec2(1e-5));
  float footprint = max(length(fwidth(vWorld)), 1e-4);
  int layer = int(vWall.a + 0.5);
  vec2 offset = vec2(hash21(vec2(vRoom.x, 3.0)), hash21(vec2(vRoom.x, 8.0)));
  vec2 alongX = dFdx(metres);
  vec2 alongY = dFdy(metres);
  vec3 photo = texture(uSurfaces, vec3(metres / SURFACE_METRES[layer] + offset, float(layer))).rgb * ${DETAIL_RANGE.toFixed(2)};
  bool upright = abs(n.y) < 0.5;
  // Over a whole wall the photo at full strength reads as damp stains.
  if (upright) photo = mix(vec3(1.0), photo, 0.65);
  vec3 albedo = vWall.rgb * photo;
  // Slow drift in tone over tens of metres, so no large face is one flat colour.
  float drift = valueNoise(vec2(metres.x * 0.11 + vRoom.x, metres.y * 0.07));
  albedo *= 0.86 + 0.28 * drift;
  float foot = upright ? 1.0 - exp(-max(vWorld.y + 0.3, 0.0) * 0.55) : 1.0;
  float occlusion = upright ? 0.62 + 0.36 * foot : 0.95;
  float near = 1.0 - smoothstep(0.05, 0.22, footprint);
  float soil = vWear.y;

  if (upright && near > 0.0 && soil > 0.0) {
    // Rain carries dirt down the wall in narrow runs.
    float runs = valueNoise(vec2(metres.x * 2.7 + vRoom.x, metres.y * 0.16));
    albedo *= 1.0 - near * soil * 0.42 * smoothstep(0.45, 0.95, runs);
  }
  albedo *= mix(1.0, 0.62 + 0.38 * foot, soil);

  vec3 color;
  if (finish == ${FINISH.FACADE}) {
    vec3 tangent = normalize(cross(vec3(0.0, 1.0, 0.0), n));
    float into = max(-dot(dir, n), 0.05);
    vec2 slope = vec2(dot(dir, tangent), dir.y) / into;
    vec2 lo = vOpening.xz;
    vec2 hi = vOpening.yw;
    vec2 endless = step(vec2(0.999), hi - lo);
    float recess = vDepth.x;
    vec2 shift = slope * recess / vCellSize;

    // g is the same point carried through the reveal on to the glass.
    vec2 g = vCell + shift;
    vec2 seenLo = mix(clamp(lo + shift, lo, hi), lo, endless);
    vec2 seenHi = mix(clamp(hi + shift, lo, hi), hi, endless);
    vec2 cellId = floor(g);
    float cellFade = smoothstep(0.35, 0.8, max(w.x, w.y));

    float has = 1.0;
    if (vRoom.y < 0.999) has = mix(step(hash21(cellId + vRoom.x + 40.0), vRoom.y), vRoom.y, cellFade);

    vec2 hole = vec2(pulse(vCell.x, w.x, lo.x, hi.x), pulse(vCell.y, w.y, lo.y, hi.y));
    vec2 seen = vec2(pulse(g.x, w.x, seenLo.x, seenHi.x), pulse(g.y, w.y, seenLo.y, seenHi.y));
    float opening = hole.x * hole.y * has;
    float behind = min(seen.x * seen.y * has, opening);

    // Frames: uprights between the panes, rails round the panel below and the glass above it.
    vec2 rail = vec2(vDepth.z) / vCellSize;
    float perPane = (hi.x - lo.x) / vDepth.y;
    float paneX = (g.x - lo.x) / perPane;
    float reach = 0.5 * rail.x / perPane;
    float clearX = pulse(paneX, w.x / perPane, reach, 1.0 - reach);
    float panelTop = max(vSpandrel.a, lo.y);
    float glassLo = panelTop + rail.y;
    float glassHi = hi.y - rail.y * (1.0 - endless.y);
    float visionY = pulse(g.y, w.y, max(glassLo, seenLo.y), min(glassHi, seenHi.y));
    if (vDepth.w > 0.0) {
      float bar = mix(glassLo, glassHi, vDepth.w);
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
    vec3 ambient = surroundingLight(n) * occlusion;
    // Street lamps and shop fronts light the foot of a wall at night.
    float pools = 0.45 + 0.55 * valueNoise(vec2(metres.x * 0.09, vRoom.x));
    vec3 street = vec3(0.34, 0.2, 0.09) * uNight * pools * exp(-max(vWorld.y, 0.0) * 0.11);
    vec3 uplight = lampColor(vMood.y) * vWear.z * uNight * exp(-metres.y * 0.09);

    // The wall itself.
    float panelTone = hash21(floor(vCell) + vRoom.x + 11.0) - 0.5;
    albedo *= 1.0 + 0.12 * panelTone * vWear.x * (1.0 - cellFade);
    if (vWear.x > 0.0) {
      float joint = max(seam(vCell.x, w.x, vCellSize.x, 0.035), seam(vCell.y, w.y, vCellSize.y, 0.035));
      albedo *= 1.0 - 0.6 * joint * vWear.x;
    }
    if (near > 0.0 && soil > 0.0 && lo.y > 0.02) {
      // Runs start under each sill, where the rain drips off the glass.
      float below = (lo.y - fract(vCell.y)) * vCellSize.y;
      float run = step(0.0, below) * exp(-below * 1.1) * hole.x * valueNoise(vec2(metres.x * 6.0, floor(vCell.y) * 3.0));
      albedo *= 1.0 - near * soil * 0.55 * run * has;
    }
    vec3 wallLight = ambient + sun + street + uplight;
    vec3 wall = albedo * wallLight;
    if (vFrame.a > 0.0) {
      float grazing = pow(1.0 - into, 5.0);
      vec3 sheen = skyLight(normalize(reflect(dir, n) + vec3(0.0, 0.25, 0.0)));
      wall += sheen * mix(vec3(1.0), vWall.rgb * 1.6, 0.5) * vFrame.a * (0.12 + 0.6 * grazing);
    }

    vec3 result = wall * (1.0 - opening);

    if (reveal > 0.0) {
      // The visible jamb faces back toward the viewer; overhead it is the soffit of the head.
      vec3 jamb = -sign(slope.x) * tangent;
      float side = (hole.x - seen.x) * hole.y + 1e-4;
      float ends = hole.x * max(hole.y - seen.y, 0.0) + 1e-4;
      vec3 jambLight = surroundingLight(jamb) * 0.6 + uSunColor * max(dot(jamb, uSunDir), 0.0) * step(0.0, sunFacing) * 0.7 * shadow;
      vec3 endLight = slope.y > 0.0
        ? uGroundAmbient * 0.6 + sun * 0.12
        : uSkyAmbient * 0.6 + uSunColor * max(uSunDir.y, 0.0) * step(0.0, sunFacing) * 0.6 * shadow;
      vec3 light = (jambLight * side + endLight * ends) / (side + ends) + (street + uplight) * 0.6;
      result += reveal * albedo * light;
    }

    vec3 inLight = ambient * 0.85 + sun * sunIn + street + uplight * 0.7;
    result += frames * vFrame.rgb * inLight;

    float power = 0.0;
    vec3 behindGlass = vec3(0.0);
    if (vision > 0.0) {
      // Rooms: whole floors stay lit for the cleaners or go dark, the rest are lit room by room.
      vec2 room = vec2(floor(cellId.x / vRoom.w), cellId.y);
      float roomFade = smoothstep(0.35, 0.8, max(w.x / vRoom.w, w.y));
      float floorFade = smoothstep(0.35, 0.8, w.y);
      float floorDraw = hash21(vec2(cellId.y, vRoom.x + 5.0));
      float busy = vRoom.z * (0.45 + 1.1 * hash21(vec2(floor(cellId.y / 3.0), vRoom.x + 9.0)));
      busy = floorDraw > 0.93 ? 0.96 : floorDraw < 0.16 ? busy * 0.15 : busy;
      busy = mix(busy, vRoom.z, floorFade);
      float draw = hash21(room + vRoom.x);
      float on = mix(step(draw, busy), busy, roomFade);
      float bright = 0.35 + 1.3 * pow(hash21(room + vRoom.x + 60.0), 2.0);
      bright = mix(bright, 0.8, roomFade);
      float hue = clamp(vMood.y + (hash21(room + vRoom.x + 80.0) - 0.5) * 0.7, 0.0, 1.0);
      vec3 lamp = lampColor(mix(hue, vMood.y, roomFade));
      power = on * bright * (0.1 + 0.9 * uNight) * 0.95;
      // Open parking decks have no glass and far weaker lamps than rooms do.
      if (vGlass.a == 0.0) power *= 0.3;

      // Close by, the room is traced; further off it is one tone, matched to the traced average.
      float traced = uPass == PASS_MAIN ? 1.0 - smoothstep(0.1, 0.3, max(w.x / vRoom.w, w.y)) : 0.0;
      vec3 flatRoom = lamp * power * 0.62 + (uSkyAmbient * 0.1 + uSunColor * 0.008);
      behindGlass = flatRoom;
      if (traced > 0.0) {
        vec3 inward = vec3(slope, 1.0);
        behindGlass = mix(flatRoom, roomLight(g, inward, power, lamp, footprint), traced);
      }

      // Blinds hang from the head of the window to a height of their own.
      if (vMood.z > 0.0) {
        vec2 pane = vec2(floor(paneX), cellId.y);
        float paneFade = smoothstep(0.3, 0.7, max(w.x / perPane, w.y));
        float hung = step(hash21(pane + vRoom.x + 130.0), vMood.z);
        float drop = hung * (0.25 + 0.75 * hash21(pane + vRoom.x + 170.0));
        float edge = mix(glassHi, glassLo, drop);
        float cover = smoothstep(edge - w.y * 0.5, edge + w.y * 0.5, fract(g.y));
        cover = mix(cover, vMood.z * 0.62, paneFade);
        vec3 cloth = mix(vec3(0.52, 0.5, 0.45), vec3(0.6, 0.6, 0.58), hash21(vec2(vRoom.x, 71.0)));
        vec3 clothLight = cloth * (ambient * 0.5 + sun * sunIn * 0.55) + lamp * power * 0.34;
        behindGlass = mix(behindGlass, clothLight, cover);
      }
    }

    vec3 panelColor = vSpandrel.rgb * inLight;
    if (vGlass.a > 0.0) {
      // Panes are never quite in one plane, so each mirrors a slightly different piece of sky.
      vec2 pane = vec2(floor(paneX), floor(g.y * 2.0));
      float paneFade = smoothstep(0.3, 0.8, max(w.x / perPane, w.y));
      vec2 tilt = (vec2(hash21(pane + vRoom.x), hash21(pane + vRoom.x + 33.0)) - 0.5) * 0.028 * (1.0 - paneFade);
      vec2 bow = (vec2(fract(paneX), fract(g.y)) - 0.5) * 0.012 * (1.0 - paneFade);
      vec3 glassNormal = normalize(n + tangent * (tilt.x + bow.x) + vec3(0.0, tilt.y + bow.y, 0.0));
      float facing = clamp(-dot(dir, glassNormal), 0.0, 1.0);
      float mirrorShare = vGlass.a + (1.0 - vGlass.a) * pow(1.0 - facing, 5.0);
      vec3 bounced = reflect(dir, glassNormal);
      vec3 reflection = (vision + panel) > 0.002 ? mirrored(vWorld, bounced) : uSkyAmbient;
      // Far off a facade's panes blur into one broad glint; close by each pane flashes on its own.
      float spread = mix(2600.0, 420.0, smoothstep(0.02, 0.5, footprint));
      float glint = pow(max(dot(bounced, uSunDir), 0.0), spread) * spread * 0.016;
      reflection += uSunColor * min(glint, 14.0) * mix(sunIn, 1.0, 0.3) * shadow;
      reflection *= mix(vGlass.rgb, vec3(1.0), pow(1.0 - facing, 5.0));
      float through = mix(0.86, 0.34, clamp(vGlass.a * 2.6, 0.0, 1.0));
      behindGlass = behindGlass * through * (1.0 - mirrorShare) * mix(vec3(1.0), vGlass.rgb, 0.45) + reflection * mirrorShare;
      panelColor = panelColor * (1.0 - mirrorShare) + reflection * mirrorShare * 0.8;
    }
    result += vision * behindGlass + panel * panelColor;
    color = result;
  } else if (finish == ${FINISH.GLOW}) {
    color = vWall.rgb * mix(0.25, 1.0, uNight) * vWear.w;
  } else if (finish == ${FINISH.SIGN}) {
    // Lit from inside at night; the wall shows between loose letters. Cells are texture coordinates.
    vec4 ink = texture2D(uSigns, vCell);
    color = shadeDiffuse(mix(vWall.rgb, ink.rgb * 0.62, ink.a), n, vWorld, 0.95) + ink.rgb * ink.a * uNight * vWear.w;
  } else {
    if (finish == ${FINISH.LOUVRE}) {
      // Level slats, or upright pickets when the count is negative.
      float along = vWear.w < 0.0 ? -metres.x * vWear.w : vWorld.y * vWear.w;
      albedo *= 0.3 + 0.7 * pulse(along, max(fwidth(along), 1e-4), 0.3, 1.0);
    } else if (finish == ${FINISH.LOT}) {
      // Parking: rows of stalls either side of an aisle, worn paint and oil where the cars stand.
      float depth = vWear.w;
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
    } else if (finish == ${FINISH.GROUND}) {
      // Open ground between the buildings: dry grass, old asphalt and concrete in ragged patches.
      float shade = dot(photo, vec3(0.3, 0.6, 0.1));
      albedo = vWall.rgb * mix(vec3(shade), photo, 0.3) * (0.75 + 0.5 * drift);
      float ragged = 0.22 * (valueNoise(metres / 8.0) - 0.5);
      float patchA = valueNoise(metres / 57.0) + ragged;
      float patchB = valueNoise(metres / 83.0 + 40.0) + ragged;
      vec3 tar = textureGrad(uSurfaces, vec3(metres / 30.0, ${SURFACE.ASPHALT}.0), alongX / 30.0, alongY / 30.0).rgb * ${DETAIL_RANGE.toFixed(2)} * vec3(0.105, 0.102, 0.1);
      vec3 slabs = textureGrad(uSurfaces, vec3(metres / 6.0, ${SURFACE.STAINED}.0), alongX / 6.0, alongY / 6.0).rgb * ${DETAIL_RANGE.toFixed(2)} * vec3(0.24, 0.225, 0.2);
      albedo = mix(albedo, tar, smoothstep(0.62, 0.66, patchA));
      albedo = mix(albedo, slabs, smoothstep(0.74, 0.77, patchB));
    }
    float pools = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(dot(vWorld.xz, vec2(0.075, 0.1))), 4.0);
    vec3 street = vec3(0.3, 0.18, 0.085) * uNight * pools * exp(-max(vWorld.y, 0.0) * 0.11);
    if (finish == ${FINISH.LOT}) {
      vec2 toLamp = vec2(fract(metres.x / ${LOT_LAMP_SPACING.toFixed(1)}) - 0.5, fract(metres.y / vWear.w + 0.5) - 0.5) * vec2(${LOT_LAMP_SPACING.toFixed(1)}, vWear.w);
      street = vec3(1.0, 0.8, 0.56) * uNight * (0.1 + 0.95 / pow(1.0 + dot(toLamp, toLamp) / 42.0, 1.5));
    }
    color = shadeDiffuse(albedo, n, vWorld, occlusion) + albedo * (street + (surroundingLight(n) - ambientLight(n)) * occlusion);
    color += albedo * lampColor(vMood.y) * vWear.z * uNight;
    if (vFrame.a > 0.0) {
      vec3 sheen = skyLight(normalize(reflect(dir, n) + vec3(0.0, 0.2, 0.0)));
      color += sheen * vFrame.a * (0.06 + 0.5 * pow(1.0 - max(-dot(dir, n), 0.0), 5.0));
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

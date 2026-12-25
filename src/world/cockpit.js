import * as THREE from 'three';
import { LIGHTING_GLSL, sharedUniforms, withShared } from '../render/sharedLighting.js';
import { REAR_VIEW } from '../render/rearView.js';
import { VEHICLE_GLSL, createEnvironmentUniforms, setEnvironment } from '../render/vehicleGlsl.js';
import { cabinSeat } from '../game/chaseCamera.js';
import { createSteeringWheel, dialRpmFor, instrumentReading } from '../game/driverView.js';
import { songPosition } from '../music/musicPlayer.js';
import { BRANCH_POINTS, MAP_BEHIND, ROUTE_POINTS, ROUTE_STEP } from '../game/navigation.js';
import { formatDistance, speedInUnits } from '../ui/format.js';
import { WEAVE_GLSL, loadCarModel } from './car.js';
import { FACE, SIGN, createCockpitDisplays } from './cockpitDisplays.js';
import { FINISH, createFinishTexture } from './cockpitFinish.js';
import { passesMirror } from './cockpitFits.js';
import { buildCockpit } from './cockpitGeometry.js';
import { inShares, navigationPlaces, shareOut, songPlaces } from './cockpitLayout.js';
import { lampFill } from './cockpitLight.js';
import { COCKPIT_PART as PART, DISPLAY, MARK, wheelPlace } from './cockpitParts.js';
import { readCabin } from './cockpitCabin.js';
import { cockpitFileUrl, readWheel } from './cockpitWheel.js';
import { COCKPITS } from './cockpits/index.js';
import { RIM, createDriverHands } from './driverHands.js';

const PANE_COUNT = 3;
const PLANES_PER_PANE = 5;
// Most hands that a car's instruments have.
const NEEDLES = 2;
/** Metres from one street of the map to the next, and after which its land repeats: the shader counts from there. */
const MAP_BLOCK = 104;
const MAP_TILE = MAP_BLOCK * 64;
// Drawn before the sky and the rest of the world, the nearest first: the cabin covers half of the picture, and
// what lies behind it then costs nothing.
const DRAW_ORDER = Object.freeze({ hands: -1004, wheel: -1003, displays: -1002, cabin: -1001 });

/** place: the matrix (GLSL) that puts a vertex where it belongs in its mesh. */
const vertexShader = (place) => /* glsl */ `
attribute float aPart;
attribute vec4 aOpen;
// Of the gloves alone: see seamsOf() in driverHands.js.
attribute vec3 aSeam;
// From the mesh's own frame to the car body's.
uniform mat4 uInCar;
// Turns the sign with the wheel, and instruments that are on it.
uniform mat4 uTurned;
uniform bool uFaceTurns;
varying float vPart;
varying vec2 vUv;
varying vec3 vCabinPos;
varying vec3 vCabinNormal;
varying vec4 vOpen;
varying vec3 vSeam;
// In the mesh's own frame.
varying vec3 vOwn;

void main() {
  vPart = aPart;
  vUv = uv;
  vOpen = aOpen;
  vSeam = aSeam;
  vOwn = position;
  mat4 place = ${place};
  vec4 placed = place * vec4(position, 1.0);
  vCabinPos = (uInCar * placed).xyz;
  vCabinNormal = mat3(uInCar) * mat3(place) * normal;
  // By way of the world, as the car's shell goes, 32-bit numbers would round to a millimetre some
  // kilometres from the origin, and at arm's length that shows: the dashboard would tremble.
  gl_Position = projectionMatrix * modelViewMatrix * placed;
}
`;

// Light in the cabin. Everything is worked out in the car body's space and turned to the world for the
// shared light functions.
const CABIN_GLSL = /* glsl */ `
${LIGHTING_GLSL}
${VEHICLE_GLSL}
uniform mat4 uBody;
uniform vec3 uEye;
// The windscreen and the side windows, each as its own plane and its four edges looking inward.
uniform vec4 uPanes[${PANE_COUNT * PLANES_PER_PANE}];
// Middle of the instruments and of the middle screen, the way each shines, and the light it throws into the cabin.
uniform vec3 uGlowAt[2], uGlowDir[2], uGlowTint[2], uGlowColor;
// The light that some cars have under the trim of doors and dashboard; the height it shines down from, and
// the metres over which it sets in and fades.
uniform vec3 uAmbient, uAmbientSpan;
// Light of the street lamps that has come in and fills the cabin (cockpitLight.js).
uniform vec3 uLampFill, uLampFrom;
varying float vPart;
varying vec2 vUv;
varying vec3 vCabinPos;
varying vec3 vCabinNormal;
// Direction in which this point mostly sees out of the car, and the share of the outside light that arrives.
varying vec4 vOpen;

// The rear-view mirror's middle; w: 1 when the camera is held so close to it that only shreds would show.
uniform vec4 uMirror;
// The mirror with what it hangs from, from its middle.
const vec3 MIRROR_FROM = vec3(-0.25, -0.055, -0.035);
const vec3 MIRROR_TO = vec3(0.25, 0.09, 0.19);
bool isPassedMirror() {
  vec3 at = vCabinPos - uMirror.xyz;
  return uMirror.w > 0.5 && all(greaterThan(at, MIRROR_FROM)) && all(lessThan(at, MIRROR_TO));
}

// How much of a ray leaves the cabin through the glass; softness widens the edge with the distance.
float opening(vec3 from, vec3 along, float softness) {
  float through = 0.0;
  for (int pane = 0; pane < ${PANE_COUNT}; pane++) {
    int first = pane * ${PLANES_PER_PANE};
    float toward = dot(uPanes[first].xyz, along);
    if (abs(toward) < 1e-5) continue;
    float travel = -(dot(uPanes[first].xyz, from) + uPanes[first].w) / toward;
    if (travel <= 0.0) continue;
    vec4 at = vec4(from + along * travel, 1.0);
    float inside = min(min(dot(uPanes[first + 1], at), dot(uPanes[first + 2], at)), min(dot(uPanes[first + 3], at), dot(uPanes[first + 4], at)));
    float edge = 0.004 + softness * travel;
    through = max(through, smoothstep(-edge, edge, inside));
  }
  return through;
}

// Light bounced about inside, as a share of what falls on the roof. More at night, when eyes used to the
// dark still make out the wheel and its keys.
const float BOUNCE = 0.75;
const float NIGHT_BOUNCE = 0.8;
// Share of a street lamp's light that finds its way in through the glass and then fills the cabin: what makes
// the dashboard come and go as the lamps pass, also where none shines on it. Seen by eyes used to the dark.
const float LAMP_BOUNCE = 0.5;
// How bright the cabin is, on average, that shiny parts mirror.
const float CABIN_ALBEDO = 0.3;
// What the screens' light does by way of the driver and the wheel: it reaches what lies beside and behind
// them. Far more than is measured, as eyes used to the dark see it.
const float SPILL = 16.0;
// Metres over which it fades, so that it stays near them and leaves the pale roof dark.
const float SPILL_REACH = 0.25;
// Of the metal in the maker's sign.
const float SIGN_METALLIC = 0.25;

// More of the light inside comes from above, where the windows are, than from below; roof and pillars take
// what the seats and the dashboard throw back.
float insideFrom(vec3 along) { return 0.68 + (along.y > 0.0 ? 0.5 : 0.2) * along.y; }

// Whoever looks at the road, or exposes for it, sees next to nothing of the cabin: share of the light from
// outside that shows on it, by day and at night. The screens keep all of theirs.
const float CABIN_BY_DAY = 0.34;
const float CABIN_AT_NIGHT = 0.1;

// clear: how much of the light from all around reaches the surface past what lies on it or beside it, 0..1.
vec3 cabinLight(VehicleSurface s, vec3 n, float clear) {
  mat3 toWorld = mat3(uBody);
  vec3 worldPos = (uBody * vec4(vCabinPos, 1.0)).xyz;
  vec3 v = normalize(uEye - vCabinPos);
  float ndv = max(dot(n, v), 1e-3);
  float open = vOpen.w;
  // A point that sees little of the outside sees no lamp or reflection of it either.
  float access = smoothstep(0.0, 0.12, open);
  // Corners that see no window get less of the light inside as well.
  float around = clear * mix(0.5, 1.0, smoothstep(0.0, 0.25, open));
  vec3 bounce = envIrradiance(vec3(0.0, 1.0, 0.0), worldPos, vCabinPos.y) * (mix(BOUNCE, NIGHT_BOUNCE, uNight) * around);

  vec3 color = s.diffuse * (envIrradiance(toWorld * normalize(vOpen.xyz), worldPos, vCabinPos.y) * (open * clear) + bounce * insideFrom(n));
  vec3 r = reflect(-v, n);
  float through = opening(vCabinPos, r, 0.04 + 0.7 * s.roughness * s.roughness) * access * clear;
  bounce *= insideFrom(r);
  vec3 seen = mix(bounce, envRadiance(toWorld * r, s.roughness, worldPos, vCabinPos.y), through);
  color += seen * envBRDF(s.f0, s.roughness, ndv) * s.layer;
  if (s.coat > 0.0) color += mix(bounce, envRadiance(toWorld * r, s.coatRoughness, worldPos, vCabinPos.y), through) * envBRDF(COAT_F0, s.coatRoughness, ndv) * s.coat;

  vec3 worldNormal = toWorld * n;
  vec3 worldView = toWorld * v;
  vec3 sun = uSunDir * toWorld;
  if (dot(n, sun) > 0.0) {
    float lit = opening(vCabinPos, sun, 0.01) * access;
    if (lit > 0.0) color += sunLight(s, worldNormal, worldView, lit * sunShadow(worldPos));
  }
  if (uNight > 0.0) {
    float reaches = uNight * tunnelSkyVisibility(worldPos);
    float weight = reaches * access;
    for (int i = 0; i < uStreetLamps.length(); i++) {
      if (uStreetLamps[i].at.w <= 0.0) continue;
      vec3 toLamp = uStreetLamps[i].at.xyz - worldPos;
      vec3 along = normalize(toLamp) * toWorld;
      if (dot(n, along) <= 0.0) continue;
      float reaching = uStreetLamps[i].at.w * weight;
      vec3 towardLamp;
      if (streetLampIrradiance(toLamp, towardLamp) * reaching <= 2e-3) continue;
      color += lampLight(s, worldNormal, worldView, toLamp, uStreetLamps[i].color, reaching * opening(vCabinPos, along, 0.03));
    }
    // Metal and lacquer mirror the lit cabin around them.
    vec3 filled = uLampFill * (reaches * LAMP_BOUNCE * around * (0.45 + 0.55 * smoothstep(0.0, 0.3, open)));
    // Mostly from the side the lamp stands on: that draws the shapes.
    color += filled * (s.diffuse * (0.4 + 0.9 * max(dot(n, uLampFrom), 0.0)) + CABIN_ALBEDO * envBRDF(s.f0, s.roughness, ndv) * s.layer);
  }
  color *= mix(CABIN_BY_DAY, CABIN_AT_NIGHT, uNight);
  // Each screen is an area light a hand wide.
  for (int i = 0; i < 2; i++) {
    vec3 toGlow = uGlowAt[i] - vCabinPos;
    float away = length(toGlow);
    toGlow /= away;
    vec3 glow = uGlowColor * uGlowTint[i] / (away * away + 0.02);
    color += directLight(s, n, v, toGlow, 0.2) * glow * max(dot(uGlowDir[i], -toGlow), 0.0);
    color += s.diffuse * clear * glow * SPILL * exp(-away / SPILL_REACH) * uNight * (0.5 + 0.5 * dot(n, toGlow));
  }
  float below = uAmbientSpan.x - vCabinPos.y;
  color += s.diffuse * uAmbient * uNight * smoothstep(-0.004, uAmbientSpan.y, below) * exp(-max(below, 0.0) / uAmbientSpan.z);
  return color;
}
`;

const CABIN_FRAGMENT_SHADER = /* glsl */ `
${CABIN_GLSL}
${WEAVE_GLSL}
uniform vec3 uLeather, uSecond, uStitching, uAccent, uSign;
uniform float uBrightness;
uniform sampler2D uPicture;
// Relief of the materials, see cockpitFinish.js.
uniform sampler2D uFinish;
// Radius of the rim that this mesh is, from the hub to its outer edge, or 0; and where the driver's hands hold it.
uniform float uRim;
// Whether that rim has a mark in the accent's colour at its top, which this shader draws.
uniform bool uMarked;
uniform vec3 uHandAt[2];
varying vec3 vSeam;
varying vec3 vOwn;
// The line of light along the passenger's side of the dashboard and the doors that some cars have: its height,
// 0 for none, and how far it falls with each metre back along the doors.
uniform vec2 uLightLine;
uniform vec3 uLightLineColor;
const float LIGHT_LINE_HALF_WIDTH = 0.0018;
// Metres over which the panels around it catch its light.
const float LIGHT_LINE_REACH = 0.018;
vec3 lightLine(vec3 at, vec3 diffuse, float pixel) {
  float onDoor = step(0.71, abs(at.x));
  if (uLightLine.x <= 0.0 || (at.x > -0.15 && onDoor < 0.5)) return vec3(0.0);
  float away = abs(at.y - uLightLine.x + onDoor * uLightLine.y * max(0.45 - at.z, 0.0));
  float line = 1.0 - smoothstep(LIGHT_LINE_HALF_WIDTH, LIGHT_LINE_HALF_WIDTH + max(pixel, 0.0004), away);
  return uLightLineColor * (line + 1.6 * diffuse * exp(-away / LIGHT_LINE_REACH));
}
// How far up the shift lights are lit.
uniform float uLeds;
// Green, red and blue from left to right, as on a racing car.
uniform bool uLedsInThirds;
const vec3 LINE_OF_LIGHT = vec3(0.62, 0.74, 0.9);
const vec3 SHIFT_LIGHT = vec3(1.0, 0.05, 0.03);
vec3 shiftLightAt(float share) {
  return share < 0.34 ? vec3(0.04, 0.9, 0.08) : share < 0.67 ? SHIFT_LIGHT : vec3(0.1, 0.2, 1.0);
}
// Leather that hands hold all day is darker than that of a dashboard in the sun.
const float HANDLED = 0.6;
const vec3 SYMBOL = vec3(0.86, 0.9, 1.0);

// A symbol a few millimetres across in the middle of a key: 1 on its lines. at: metres from the middle.
float symbol(int mark, vec2 at, float pixel) {
  const float LINE = 0.00045;
  vec2 off = abs(at);
  float away = mark == ${MARK.RING} ? abs(length(at) - 0.0022)
    : mark == ${MARK.ARROW} ? max(abs(at.x + off.y - 0.0012), off.y - 0.0022)
    : mark == ${MARK.LINES} ? max(abs(off.y - 0.0013), off.x - 0.0022)
    : max(off.y, off.x - 0.0026);
  return 1.0 - smoothstep(LINE, LINE + max(pixel, 0.0002), away);
}

// The normal of a raised surface, whose height grows by perPixel metres to the next pixel right and up (Mikkelsen's
// bump mapping from screen derivatives).
vec3 raised(vec3 n, vec2 perPixel) {
  vec3 dx = dFdx(vCabinPos);
  vec3 dy = dFdy(vCabinPos);
  vec3 acrossX = cross(dy, n);
  vec3 acrossY = cross(n, dx);
  float area = dot(dx, acrossX);
  vec3 slope = sign(area) * (perPixel.x * acrossX + perPixel.y * acrossY);
  return normalize(max(abs(area), 1e-12) * n - slope);
}
// The same for a height that depends on a coordinate: slope is its growth for each step of that.
vec2 perPixel(float slope, float along) { return slope * vec2(dFdx(along), dFdy(along)); }

// A groove at 0, width metres to either side: x its depth, 0..1; y how that grows along at.
vec2 groove(float at, float width) {
  float deep = exp(-at * at / (width * width));
  return vec2(deep, -2.0 * at / (width * width) * deep);
}

// How sharply the surface bends, 1/metres: above 0 over an edge, below it in a corner.
float bending(vec3 n) {
  vec3 dx = dFdx(vCabinPos), dy = dFdy(vCabinPos);
  return (dot(dFdx(n), dx) + dot(dFdy(n), dy)) / max(dot(dx, dx) + dot(dy, dy), 1e-12);
}

void main() {
  if (isPassedMirror()) discard;
  int part = int(vPart + 0.5);
  vec3 n = normalize(vCabinNormal);
  vec3 v = normalize(uEye - vCabinPos);
  // Metres of the cabin that a displayed pixel covers.
  float pixel = length(fwidth(vCabinPos)) * uPixelScale;
  float bend = bending(n);

  bool isLeather = part == ${PART.LEATHER} || part == ${PART.SECOND};
  bool isGlove = part == ${PART.GLOVE};
  bool isMetal = part == ${PART.METAL};
  // Metres across a pebble of the grain, and its height over its width.
  float pebble = isLeather ? 0.0024 : isGlove ? 0.0015 : 0.0012;
  float relief = isLeather ? 0.13 : isGlove ? 0.06 : part == ${PART.SOFT} || part == ${PART.GRILLE} ? 0.1 : 0.0;
  // Brushed metal: the noise drawn out into fine lines.
  vec2 finishAt = isMetal ? vUv * vec2(6.0, 0.08) : vUv / (${FINISH.pebbles}.0 * pebble);
  vec4 finish = texture(uFinish, finishAt, texelBias());
  vec2 slope = isMetal ? vec2((finish.a - 0.5) * 0.22, 0.0) : (finish.rg * 2.0 - 1.0) * (${FINISH.steepest}.0 * relief);
  vec2 rise = perPixel(slope.x, vUv.x) + perPixel(slope.y, vUv.y);
  float crease = finish.b;
  // Patches a few centimetres wide, where hands and sun have worn the surface.
  float worn = texture(uFinish, vUv * (isGlove ? 0.16 : 0.09)).a - 0.5;
  // Soft leather is never quite flat.
  rise += (isGlove ? 0.0016 : isLeather ? 0.0006 : 0.0) * vec2(dFdx(worn), dFdy(worn));
  // Of the light from all around, what the shapes themselves let through: less in corners, and none in seams.
  float clear = 1.0 - 0.6 * smoothstep(40.0, 260.0, -bend);

  // The rim is sewn together of four pieces; those the hands hold are perforated.
  float hole = 0.0;
  bool isMark = false;
  if (uMarked && vOwn.y > uRim - 0.04) isMark = abs(vOwn.x) < 0.0075;
  if (uRim > 0.0 && (isLeather || part == ${PART.SUEDE})) {
    float reach = length(vOwn.xy);
    float around = atan(vOwn.y, abs(vOwn.x));
    float onRim = smoothstep(uRim - 0.04, uRim - 0.036, reach);
    float fromJoint = (abs(around - 0.18) - 0.68) * reach;
    vec2 joint = groove(fromJoint, 0.0011) * onRim;
    rise -= perPixel(0.0009 * joint.y, fromJoint);
    clear *= 1.0 - 0.75 * joint.x;
    if (isLeather && fromJoint < -0.004) {
      const float PITCH = 0.0034;
      vec2 at = vec2(around * reach, atan(vOwn.z, reach - uRim + ${RIM.toFixed(4)}) * ${RIM.toFixed(4)}) / PITCH;
      at.x += 0.5 * mod(floor(at.y), 2.0);
      float soft = max(0.5 * pixel / PITCH, 0.03);
      hole = (1.0 - smoothstep(0.2 - soft, 0.2 + soft, length(fract(at) - 0.5))) * onRim * (1.0 - smoothstep(0.35, 0.7, pixel / PITCH));
    }
  }
  if (isGlove) {
    // Folds over the joints, and seams along the fingers and the back of the hand.
    const float FOLD = 0.0034;
    float over = vSeam.z * exp(-vSeam.x * vSeam.x / 0.00003);
    rise += perPixel(0.0005 * over * 6.2831853 / FOLD * sin(vSeam.x * 6.2831853 / FOLD), vSeam.x);
    vec2 sewn = groove(vSeam.y, 0.0014) * vSeam.z;
    rise -= perPixel(0.0012 * sewn.y, vSeam.y);
    clear *= (1.0 - 0.7 * sewn.x) * (1.0 - 0.25 * over * (0.5 + 0.5 * cos(vSeam.x * 6.2831853 / FOLD)));
  } else if (part != ${PART.SLEEVE}) {
    // The hands keep the light from what they hold.
    for (int i = 0; i < 2; i++) {
      vec3 away = vCabinPos - uHandAt[i];
      clear *= 1.0 - 0.6 * exp(-dot(away, away) / 0.0036);
    }
  }
  if (part == ${PART.STITCHING}) {
    // Each stitch comes up out of the leather and goes down again.
    float along = fract(vUv.y / 0.0052) - 0.5;
    rise += perPixel(-1.5 * along * (1.0 - smoothstep(0.3, 1.2, pixel / 0.0052)), vUv.y);
  }
  n = raised(n, rise);
  // Light catches on edges, where the surface is also worn smoother.
  float edge = smoothstep(120.0, 500.0, bend) * (1.0 - smoothstep(0.001, 0.003, pixel));

  vec3 albedo = vec3(0.065, 0.065, 0.068) * mix(0.7, 1.1, crease) * (1.0 + 0.25 * worn);
  float metallic = 0.0;
  // The grain hides most of the surface's own sheen: smoother, the dashboard, seen at a low angle, turned
  // nearly as bright as the road whenever a street lamp came toward it.
  float roughness = 0.68;
  float sheen = 0.45;
  vec3 emitted = vec3(0.0);
  if (isLeather) {
    // Dyed through, but never as black as a hole.
    albedo = ((part == ${PART.SECOND} ? uSecond : uLeather) + 0.02) * (uRim > 0.0 ? HANDLED : 1.0) * mix(0.62, 1.12, crease) * (1.0 + 0.2 * worn) * (1.0 - 0.85 * hole);
    roughness = 0.54;
    sheen = 0.75 * (1.0 - hole);
  } else if (isGlove) {
    albedo = vec3(0.085, 0.088, 0.095) * mix(0.75, 1.1, crease) * (1.0 + 0.3 * worn);
    roughness = 0.6;
    sheen = 0.6;
  } else if (part == ${PART.SLEEVE}) {
    // Ribs 3 mm wide run along the arm.
    float ribs = 0.5 + 0.5 * cos(vUv.x * 6.2831853 / 0.003);
    albedo = vec3(0.05, 0.055, 0.066) * mix(0.8, 0.6 + 0.4 * ribs, 1.0 - smoothstep(0.25, 0.6, pixel / 0.003));
    roughness = 0.95;
    sheen = 0.1;
  } else if (part == ${PART.SUEDE}) {
    // The nap lies this way and that in soft patches, and catches light at its tips.
    vec2 patchAt = vUv * 60.0;
    float nap = 0.5 + 0.5 * sin(patchAt.x + 2.0 * sin(patchAt.y * 0.7)) * sin(patchAt.y * 1.3);
    float tips = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    albedo = vec3(0.045, 0.045, 0.047) * (0.8 + 0.25 * nap + 0.3 * finish.a) * (1.0 + 2.0 * tips);
    roughness = 0.95;
    sheen = 0.15;
  } else if (part == ${PART.LINING}) {
    albedo = vec3(0.12, 0.118, 0.115) * (0.85 + 0.3 * finish.a);
    roughness = 0.95;
    sheen = 0.1;
  } else if (part == ${PART.CARBON}) {
    albedo = vec3(0.012);
    roughness = 0.6;
  } else if (part == ${PART.METAL}) {
    // Not all metallic: a mirror of the dark cabin alone would be black.
    albedo = vec3(0.62, 0.63, 0.65) * (0.8 + 0.4 * finish.a);
    metallic = 0.74;
    roughness = 0.36;
    sheen = 1.0;
  } else if (part == ${PART.SIGN}) {
    // Hardly metallic: a mirror of the dark cabin would vanish at night.
    albedo = uSign;
    metallic = SIGN_METALLIC;
    roughness = 0.3;
    sheen = 1.0;
  } else if (part == ${PART.GLOSS}) {
    albedo = vec3(0.007);
    roughness = 0.07;
    sheen = 1.0;
  } else if (part == ${PART.STITCHING}) {
    // Twisted thread, and the hole that each stitch goes down into.
    float along = abs(fract(vUv.y / 0.0052) - 0.5);
    float twist = 0.5 + 0.5 * sin((vUv.y + 0.7 * vUv.x) * 6.2831853 / 0.0011);
    float seen = 1.0 - smoothstep(0.0008, 0.0025, pixel);
    float thread = mix(1.0, 0.75 + 0.35 * twist, 1.0 - smoothstep(0.0003, 0.0008, pixel));
    albedo = uStitching * mix(0.78, thread * mix(0.12, 1.0, smoothstep(0.5, 0.4, along)), seen);
    roughness = 0.8;
    sheen = 0.4;
  } else if (part == ${PART.HOLLOW}) {
    albedo = vec3(0.002);
    sheen = 0.0;
  } else if (part == ${PART.ACCENT}) {
    albedo = uAccent;
    roughness = 0.35;
    sheen = 1.0;
  } else if (part == ${PART.RED}) {
    albedo = vec3(0.24, 0.008, 0.007);
    roughness = 0.3;
    sheen = 1.0;
  } else if (part == ${PART.LIGHT}) {
    albedo = vec3(0.3);
    emitted = LINE_OF_LIGHT;
  } else if (part == ${PART.LED}) {
    albedo = vec3(0.01);
    roughness = 0.2;
    emitted = uLeds > vUv.x + 0.001 ? (uLedsInThirds ? shiftLightAt(vUv.x) : SHIFT_LIGHT) : vec3(0.0);
  } else if (part == ${PART.KEY}) {
    float mark = floor(vUv.x + 0.5);
    float line = symbol(int(mark), vec2(vUv.x - mark, vUv.y), pixel);
    albedo = mix(vec3(0.021), vec3(0.45), line);
    roughness = 0.6;
    emitted = SYMBOL * 0.35 * line * uNight;
  } else if (part == ${PART.GRILLE}) {
    // Holes 1.8 mm wide in staggered rows.
    vec2 row = vUv / vec2(0.0032, 0.0028);
    row.x += 0.5 * mod(floor(row.y), 2.0);
    float hole = 1.0 - smoothstep(0.24, 0.34, length(fract(row) - 0.5));
    albedo *= 1.0 - 0.9 * mix(0.25, hole, 1.0 - smoothstep(0.3, 0.7, pixel / 0.0028));
  } else if (part == ${PART.PICTURE}) {
    vec4 print = texture(uPicture, vUv);
    if (print.a < 0.5) discard;
    albedo = srgbToLinear(print.rgb);
    roughness = 0.6;
    float bright = min(albedo.r, min(albedo.g, albedo.b));
    emitted = albedo * 0.35 * smoothstep(0.3, 0.6, bright) * uNight;
  }

  if (isMark) albedo = uAccent * 0.8;
  albedo *= 1.0 + 0.5 * edge;
  sheen *= 1.0 + 0.5 * edge;
  VehicleSurface surface = plainSurface(albedo, metallic, roughness, n);
  surface.layer = sheen;
  const float COAT_ROUGHNESS = 0.1;
  float coatAlpha = specularAlpha(n, COAT_ROUGHNESS);
  float weave = carbonWeave(vUv, onCloth(v, vCabinNormal), pixel);
  if (part == ${PART.CARBON}) {
    surface.f0 = vec3(0.045) * weave;
    surface.coat = 1.0;
    surface.coatRoughness = COAT_ROUGHNESS;
    surface.coatAlpha = coatAlpha;
  }
  emitted += lightLine(vCabinPos, surface.diffuse, pixel) * mix(0.5, 1.0, uNight);
  gl_FragColor = finalColor(cabinLight(surface, n, clear) + emitted * uBrightness / uExposure, TAG_CAR);
}
`;

const DISPLAY_FRAGMENT_SHADER = /* glsl */ `
${CABIN_GLSL}
uniform sampler2D uFace, uCentre, uReadout, uRear;
// Where the readouts lie on the face, and the rev bar: x, y, width, height.
uniform vec4 uSpeedArea, uGearArea, uBar;
uniform float uRevs, uRedline;
// Each needle: middle x and y, and radius in heights of the face; angles of its ends; the share of the
// radius it starts and ends at; width; how far it has turned, 0..1; whether a band fills up behind it.
uniform vec3 uDial[${NEEDLES}], uNeedleColor[${NEEDLES}];
uniform vec2 uSweep[${NEEDLES}], uNeedleSpan[${NEEDLES}];
uniform float uNeedleWidth[${NEEDLES}], uNeedle[${NEEDLES}], uHasBand[${NEEDLES}];
// The bar of the song on the middle screen, and how far it has got, 0..1.
uniform vec4 uSongBar;
uniform float uSongPlace;
// The map: its place on the middle screen; its width and height in metres of land and its height in units of
// the drawing; and its roads in metres right of and ahead of the car (game/navigation.js).
uniform vec4 uMap;
uniform vec3 uMapSize;
// Where the car is on the land, in metres that start anew every MAP_TILE, and the way it faces.
uniform vec4 uMapAt;
uniform vec2 uRoute[${ROUTE_POINTS}], uBranch[${BRANCH_POINTS}], uStreet[2];
uniform vec3 uAccent;
uniform float uBrightness;
const float FACE_ASPECT = ${(FACE.width / FACE.height).toFixed(5)};
const vec3 WARNING = vec3(1.0, 0.045, 0.03);

// The picture of the instruments, which lies over that of the maker's sign.
vec4 facePicture(vec2 uv) {
  return texture(uFace, vec2(uv.x, 1.0 - (1.0 - uv.y) * ${(FACE.height / SIGN.height).toFixed(6)}), texelBias());
}

// 1 inside the area, and where in it, 0..1 each way.
float within(vec4 area, vec2 uv, out vec2 at) {
  at = (uv - area.xy) / area.zw;
  vec2 inside = step(vec2(0.0), at) * step(at, vec2(1.0));
  return inside.x * inside.y;
}

// The picture of the readouts has two rows, the speed above the gear.
vec3 withReadout(vec3 color, vec4 area, float row, vec2 uv) {
  vec2 at;
  float inside = within(area, uv, at);
  vec4 readout = texture(uReadout, vec2(clamp(at.x, 0.0, 1.0), 0.5 * (row + clamp(at.y, 0.01, 0.99))), texelBias());
  return mix(color, srgbToLinear(readout.rgb), readout.a * inside);
}

vec3 cluster(vec2 uv) {
  vec3 color = srgbToLinear(facePicture(uv).rgb);
  color = withReadout(color, uSpeedArea, 1.0, uv);
  color = withReadout(color, uGearArea, 0.0, uv);
  vec3 lit = uRevs > uRedline ? WARNING : uAccent;
  for (int i = 0; i < ${NEEDLES}; i++) {
    // A radius of 0 stands for no needle.
    if (uDial[i].z <= 0.0) continue;
    vec2 at = (uv - uDial[i].xy) * vec2(FACE_ASPECT, 1.0);
    float r = length(at);
    float blur = fwidth(r);
    float turn = mod(uSweep[i].x - atan(at.y, at.x), 6.2831853) / (uSweep[i].x - uSweep[i].y);
    float band = smoothstep(uDial[i].z * 0.9 - blur, uDial[i].z * 0.9, r) * smoothstep(uDial[i].z + blur, uDial[i].z, r);
    color += lit * 0.55 * band * step(turn, uNeedle[i]) * uHasBand[i];
    float angle = mix(uSweep[i].x, uSweep[i].y, uNeedle[i]);
    vec2 needle = vec2(cos(angle), sin(angle));
    float beside = abs(at.x * needle.y - at.y * needle.x);
    float along = dot(at, needle) / uDial[i].z;
    float shape = smoothstep(0.5 * uNeedleWidth[i] + blur, 0.5 * uNeedleWidth[i] - blur, beside)
      * smoothstep(uNeedleSpan[i].x, uNeedleSpan[i].x + 0.04, along) * smoothstep(uNeedleSpan[i].y, uNeedleSpan[i].y - 0.02, along);
    color = mix(color, uNeedleColor[i], shape);
  }
  if (uBar.z > 0.0) {
    vec2 at;
    float inside = within(uBar, uv, at) * step(at.x, uRevs);
    float segments = smoothstep(0.44, 0.38, abs(fract(at.x * 48.0) - 0.5));
    color = mix(color, (at.x > uRedline ? WARNING : lit) * (0.45 + 0.55 * at.x), inside * segments);
  }
  return color;
}

// Distance to a road from a to b, and in t how far along it the nearest point lies.
float toRoad(vec2 p, vec2 a, vec2 b, out float t) {
  vec2 along = b - a;
  t = clamp(dot(p - a, along) / max(dot(along, along), 1e-3), 0.0, 1.0);
  return length(p - a - along * t);
}

float mapHash(vec2 cell, float cells) {
  vec3 q = fract(vec3(mod(cell, cells).xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// Smooth hills between 0 and 1 that repeat after so many cells.
float mapHills(vec2 at, float cells) {
  vec2 cell = floor(at), f = at - cell;
  f *= f * (3.0 - 2.0 * f);
  return mix(mix(mapHash(cell, cells), mapHash(cell + vec2(1.0, 0.0), cells), f.x),
    mix(mapHash(cell + vec2(0.0, 1.0), cells), mapHash(cell + 1.0, cells), f.x), f.y);
}

// The land from above, by a place on it and the metres that a pixel covers: blocks of houses between streets, parks
// and a bayou. It suits the city without being a survey of it.
vec3 mapLand(vec2 at, float blur) {
  const float BLOCK = ${MAP_BLOCK.toFixed(1)}, BLOCKS = ${(MAP_TILE / MAP_BLOCK).toFixed(1)};
  vec2 cell = floor(at / BLOCK), inside = at - cell * BLOCK;
  float kind = mapHash(cell, BLOCKS);
  float hills = mapHills(at / (BLOCK * 8.0), BLOCKS / 8.0);
  float grain = mapHills(at / (BLOCK / 8.0), BLOCKS * 8.0);
  float fromBayou = abs(hills - 0.5) * 900.0;
  float green = max(step(0.86, kind), smoothstep(110.0, 80.0, fromBayou));
  // Four lots to a block, some built on more densely.
  float lot = mapHash(floor(at / (BLOCK / 4.0)) + 17.0, BLOCKS * 4.0);
  vec3 land = mix(vec3(0.05, 0.056, 0.06), vec3(0.085, 0.084, 0.078), lot);
  land = mix(land, mix(vec3(0.018, 0.05, 0.022), vec3(0.04, 0.095, 0.036), grain), green);
  vec2 edge = min(inside, BLOCK - inside);
  float street = smoothstep(4.0 + blur, 4.0, min(edge.x, edge.y));
  land = mix(land, vec3(0.15, 0.155, 0.16), street * (1.0 - 0.8 * green) * min(8.0 / blur, 1.0));
  return mix(land, vec3(0.012, 0.055, 0.105), smoothstep(34.0 + blur, 34.0, fromBayou));
}

// The roads ahead with the car's nose up, over the land.
vec3 withMap(vec3 color, vec2 uv) {
  const vec3 ROAD = vec3(0.23, 0.24, 0.25);
  const vec3 CASING = vec3(0.012, 0.018, 0.026);
  float blur = fwidth(uv.y) / uMap.w * uMapSize.y;
  vec2 at;
  if (within(uMap, uv, at) < 0.5) return color;
  float unit = uMapSize.y / uMapSize.z;
  // The car stands low in the middle.
  vec2 p = (at - vec2(0.5, 0.24)) * uMapSize.xy;
  float t;
  float street = toRoad(p, uStreet[0], uStreet[1], t);
  color = mapLand(uMapAt.xy + p.y * uMapAt.zw + p.x * vec2(-uMapAt.w, uMapAt.z), blur);
  color = mix(color, ROAD * 0.8, smoothstep(2.2 * unit + blur, 2.2 * unit, street));
  float branch = 1e9;
  for (int i = 1; i < ${BRANCH_POINTS}; i++) branch = min(branch, toRoad(p, uBranch[i - 1], uBranch[i], t));
  color = mix(color, ROAD, smoothstep(2.2 * unit + blur, 2.2 * unit, branch));
  float route = 1e9, station = 0.0;
  for (int i = 1; i < ${ROUTE_POINTS}; i++) {
    float away = toRoad(p, uRoute[i - 1], uRoute[i], t);
    if (away < route) { route = away; station = float(i - 1) + t; }
  }
  color = mix(color, CASING, smoothstep(5.5 * unit + blur, 5.5 * unit, route));
  // Behind the car the way is grey.
  color = mix(color, ROAD, smoothstep(3.4 * unit + blur, 3.4 * unit, route));
  if (station > ${(MAP_BEHIND / ROUTE_STEP).toFixed(2)}) color = mix(color, uAccent, smoothstep(3.4 * unit + blur, 3.4 * unit, route));
  // The car: an arrow head with a notch in its tail.
  vec2 q = vec2(abs(p.x), p.y) / unit;
  float edge = min((13.0 - q.y) * 0.4 - q.x, (q.y + 4.0 + 0.6 * q.x) * 0.85);
  color = mix(color, vec3(0.01), smoothstep(-2.0 - blur / unit, -2.0, edge));
  return mix(color, vec3(0.9), smoothstep(-blur / unit, 0.0, edge));
}

vec3 centre(vec2 uv) {
  vec3 color = withMap(srgbToLinear(texture(uCentre, uv, texelBias()).rgb), uv);
  vec2 at;
  float played = within(uSongBar, uv, at) * step(at.x, uSongPlace);
  return mix(color, vec3(0.8), played);
}

// The mirror shows the road behind through the rear window; around it lies the dark cabin.
vec3 rearView(vec2 uv) {
  vec2 fromMiddle = abs(uv - vec2(0.5, 0.53)) * 2.0;
  vec2 corner = max(fromMiddle - vec2(0.72, 0.4), 0.0) / vec2(0.2, 0.42);
  float window = 1.0 - smoothstep(0.9, 1.02, length(corner));
  return texture(uRear, vec2(1.0 - uv.x, 0.5 + (uv.y - 0.5) * ${REAR_VIEW.insideShare.toFixed(4)})).rgb * mix(0.03, 0.8, window);
}

// The maker's sign: enamel fields between lines of metal, cut out along its own outline.
vec3 makersSign(vec3 n) {
  vec4 picture = texture(uFace, vUv * vec2(${(SIGN.size / FACE.width).toFixed(6)}, ${(SIGN.size / SIGN.height).toFixed(6)}), texelBias());
  if (picture.a < 0.5) discard;
  vec3 color = srgbToLinear(picture.rgb);
  float most = max(color.r, max(color.g, color.b));
  float isGrey = 1.0 - smoothstep(0.08, 0.3, most - min(color.r, min(color.g, color.b)));
  VehicleSurface enamel = plainSurface(color, SIGN_METALLIC * isGrey * smoothstep(0.25, 0.6, most), 0.3, n);
  return cabinLight(enamel, n, 1.0);
}

void main() {
  if (isPassedMirror()) discard;
  int shows = int(vPart + 0.5);
  vec3 n = normalize(vCabinNormal);
  if (shows == ${DISPLAY.BADGE}) {
    gl_FragColor = finalColor(makersSign(n), TAG_CAR);
    return;
  }
  VehicleSurface glass = plainSurface(vec3(0.004), 0.0, 0.07, n);
  if (shows == ${DISPLAY.MIRROR}) {
    gl_FragColor = finalColor(rearView(vUv), TAG_SCREEN);
    return;
  }
  // Coated against reflections.
  glass.layer = 0.5;
  vec3 image = shows == ${DISPLAY.CLUSTER} ? cluster(vUv) : centre(vUv);
  // The screens dim and brighten with the surroundings, so they look alike by day and night.
  gl_FragColor = finalColor(cabinLight(glass, n, 1.0) + image * uBrightness / uExposure, TAG_SCREEN);
}
`;

const DAY_BRIGHTNESS = 0.85;
const NIGHT_BRIGHTNESS = 0.5;
// Light the instruments throw into the cabin for their brightness on screen: mean picture level times area.
const GLOW = 0.0016;
// The middle screen's light is cooler than that of the instruments, which takes after the car's accent.
const SCREEN_TINT = Object.freeze([0.84, 0.94, 1.06]);
// The same for the light under the trim.
const AMBIENT = 0.96;
// Share of the redline at which the first shift light comes on, and the last.
const SHIFT_LIGHTS = Object.freeze([0.74, 0.98]);
/** Metres of land from the lower to the upper edge of the map. */
const MAP_HEIGHT = 620;

/**
 * What the driver sees of the car from the seat. `group` belongs in the car's body frame, whose world
 * matrix is `bodyMatrix` (kept by reference). Hidden, it costs nothing: call update() only while shown.
 */
export function createCockpit({ bodyMatrix, rearTexture = null, loadModel = loadCarModel }) {
  const group = new THREE.Group();
  group.name = 'cockpit';
  group.visible = false;
  const displays = createCockpitDisplays();
  const env = createEnvironmentUniforms();
  const wheels = new Map();
  const cabins = new Map();
  const built = new Map();
  // Until setCar() is called.
  let car = COCKPITS.gt3;
  let panes = [];
  let screenLights = [];
  let dialRpm = 1;
  let song = null;
  let needles = [];
  const ambient = new THREE.Color();
  let mirrorIsPassed = false;

  const shared = {
    ...env,
    uBody: { value: bodyMatrix },
    uEye: { value: new THREE.Vector3() },
    uPanes: { value: Array.from({ length: PANE_COUNT * PLANES_PER_PANE }, () => new THREE.Vector4()) },
    uGlowAt: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uGlowDir: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uGlowTint: { value: [new THREE.Color(), new THREE.Color(...SCREEN_TINT)] },
    uGlowColor: { value: new THREE.Color() },
    uAmbient: { value: new THREE.Color() },
    uAmbientSpan: { value: new THREE.Vector3() },
    uLampFill: { value: new THREE.Color() },
    uLampFrom: { value: new THREE.Vector3() },
    uMirror: { value: new THREE.Vector4() },
    uAccent: { value: new THREE.Color() },
    uBrightness: { value: DAY_BRIGHTNESS },
  };
  const cabinUniforms = {
    ...shared,
    uLeather: { value: new THREE.Color() },
    uSecond: { value: new THREE.Color() },
    uSign: { value: new THREE.Color() },
    uStitching: { value: new THREE.Color() },
    uPicture: { value: null },
    uFinish: { value: createFinishTexture() },
    uRim: { value: 0 },
    uMarked: { value: false },
    uHandAt: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uLeds: { value: 0 },
    uLightLine: { value: new THREE.Vector2() },
    uLightLineColor: { value: new THREE.Color() },
    uLedsInThirds: { value: false },
  };
  const eachNeedle = (value) => Array.from({ length: NEEDLES }, value);
  const displayUniforms = {
    ...shared,
    uFace: { value: displays.textures.face },
    uCentre: { value: displays.textures.centre },
    uReadout: { value: displays.textures.readout },
    uRear: { value: rearTexture },
    uSpeedArea: { value: new THREE.Vector4() },
    uGearArea: { value: new THREE.Vector4() },
    uBar: { value: new THREE.Vector4() },
    uRevs: { value: 0 },
    uRedline: { value: 1 },
    uDial: { value: eachNeedle(() => new THREE.Vector3()) },
    uSweep: { value: eachNeedle(() => new THREE.Vector2()) },
    uNeedleSpan: { value: eachNeedle(() => new THREE.Vector2()) },
    uNeedleWidth: { value: eachNeedle(() => 0) },
    uNeedleColor: { value: eachNeedle(() => new THREE.Color()) },
    uNeedle: { value: eachNeedle(() => 0) },
    uHasBand: { value: eachNeedle(() => 0) },
    uSongBar: { value: new THREE.Vector4() },
    uSongPlace: { value: 0 },
    uMap: { value: new THREE.Vector4() },
    uMapSize: { value: new THREE.Vector3() },
    uMapAt: { value: new THREE.Vector4(0, 0, 0, 1) },
    uRoute: { value: new Float32Array(2 * ROUTE_POINTS) },
    uBranch: { value: new Float32Array(2 * BRANCH_POINTS) },
    uStreet: { value: new Float32Array(4) },
    uTurned: { value: new THREE.Matrix4() },
    uFaceTurns: { value: false },
  };

  function part(name, order, uniforms, fragmentShader, place = 'mat4(1.0)') {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
      name,
      uniforms: withShared({ ...uniforms, uInCar: { value: new THREE.Matrix4() } }),
      vertexShader: vertexShader(place),
      fragmentShader,
    }));
    mesh.name = name;
    mesh.renderOrder = order;
    // Always around the camera.
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  }
  const rim = { value: 0 };
  const marked = { value: false };
  const cabin = part('cockpitCabin', DRAW_ORDER.cabin, cabinUniforms, CABIN_FRAGMENT_SHADER);
  const wheel = part('cockpitWheel', DRAW_ORDER.wheel, { ...cabinUniforms, uRim: rim, uMarked: marked }, CABIN_FRAGMENT_SHADER);
  const screens = part('cockpitDisplays', DRAW_ORDER.displays, displayUniforms, DISPLAY_FRAGMENT_SHADER, `aPart > ${DISPLAY.BADGE}.0 - 0.5 || (uFaceTurns && aPart < ${DISPLAY.CLUSTER}.0 + 0.5) ? uTurned : mat4(1.0)`);
  const hands = createDriverHands({ makeMesh: (name) => part(name, DRAW_ORDER.hands, cabinUniforms, CABIN_FRAGMENT_SHADER), loadModel, holdsAt: cabinUniforms.uHandAt.value });
  const turn = new THREE.Matrix4();
  const atRest = new THREE.Matrix4();
  const fromRest = new THREE.Matrix4();

  const steering = createSteeringWheel();
  function turnWheel(angle) {
    // Clockwise as the driver sees it, for a right turn.
    wheel.matrix.multiplyMatrices(atRest, turn.makeRotationZ(-angle));
    wheel.matrixWorldNeedsUpdate = true;
    wheel.material.uniforms.uInCar.value.copy(wheel.matrix);
    screens.material.uniforms.uTurned.value.multiplyMatrices(wheel.matrix, fromRest);
  }

  /** Where the song's bar and the map lie on the middle screen, for the shader. */
  function fitCentre() {
    const { centre } = car;
    const places = shareOut(centre, Boolean(song));
    const { map } = navigationPlaces(places.navigation);
    const [, , width, height] = map;
    displayUniforms.uMap.value.set(...inShares(centre, map));
    displayUniforms.uMapSize.value.set((MAP_HEIGHT * width) / height, MAP_HEIGHT, height);
    displayUniforms.uSongBar.value.set(...(places.song ? inShares(centre, songPlaces(places.song).bar) : [0, 0, 0, 0]));
  }

  /** Where the moving parts of a car's instruments lie, for the shader. */
  function fitFace({ speed, gear, needle, bar }) {
    needles = [needle ?? []].flat();
    const u = displayUniforms;
    u.uSpeedArea.value.set(...speed.at);
    u.uGearArea.value.set(...gear.at);
    u.uBar.value.set(...(bar ?? [0, 0, 0, 0]));
    for (const dial of u.uDial.value) dial.set(0, 0, 0);
    needles.forEach(({ at, radius, sweep, from, to, width, color, hasBand }, i) => {
      u.uDial.value[i].set(...at, radius);
      u.uSweep.value[i].set(...sweep);
      u.uNeedleSpan.value[i].set(from, to);
      u.uNeedleWidth.value[i] = width;
      u.uNeedleColor.value[i].set(color);
      u.uHasBand.value[i] = hasBand ? 1 : 0;
    });
  }

  return {
    group,
    /** The driver's eye in the car, for chaseCamera.js. */
    eye: () => car.fit.eye,
    /** What the windscreen is fitted to: see createWindscreen().setCar(). */
    glass: () => [car.fit, screenLights],
    /** The light of the screens, current after update(). */
    screenLight: shared.uGlowColor.value,
    /** Loads what the cockpit of a garage car needs before setCar(). */
    async load(name) {
      await hands.load();
      const { wheel: wheelFile, cabin: cabinFile } = COCKPITS[name];
      const [wheelScene, cabinScene] = await Promise.all([[wheelFile, wheels], [cabinFile, cabins]]
        .map(([file, loaded]) => file && !loaded.has(name) && loadModel(cockpitFileUrl(file))));
      if (wheelScene) wheels.set(name, readWheel(wheelScene));
      if (cabinScene) cabins.set(name, readCabin(cabinScene));
    },
    /** Fits the cockpit to a garage car. */
    setCar(name, { label, redline }) {
      car = COCKPITS[name];
      const { fit } = car;
      if (!built.has(name)) built.set(name, buildCockpit(car, wheels.get(name), cabins.get(name)?.cabin));
      const parts = built.get(name);
      cabin.geometry = parts.cabin;
      wheel.geometry = parts.wheel;
      screens.geometry = parts.displays;
      ({ panes } = parts);
      panes.flat().forEach((plane, i) => shared.uPanes.value[i].copy(plane));
      atRest.copy(wheelPlace(fit));
      fromRest.copy(atRest).invert();
      steering.reset();
      turnWheel(0);
      hands.setCar(fit);
      // A yoke and a racing car's wheel have no rim to sew together.
      rim.value = fit.open || fit.wheel.held !== undefined ? 0 : fit.wheel.radius;
      marked.value = Boolean(fit.wheel.marked);

      const { leather, second = leather, stitching, accent, light = '#000000', sign = '#e2e4e6' } = fit.colors;
      cabinUniforms.uLeather.value.set(leather);
      cabinUniforms.uSecond.value.set(second);
      cabinUniforms.uSign.value.set(sign);
      cabinUniforms.uStitching.value.set(stitching);
      cabinUniforms.uPicture.value = cabins.get(name)?.picture ?? wheels.get(name)?.print ?? null;
      cabinUniforms.uLedsInThirds.value = Boolean(fit.open);
      displayUniforms.uFaceTurns.value = Boolean(fit.open);
      shared.uAccent.value.set(accent);
      shared.uGlowTint.value[0].set(0xffffff).lerp(shared.uAccent.value, 0.45);
      ({ screenLights } = parts);
      screenLights.forEach(({ at, toward }, i) => {
        shared.uGlowAt.value[i].copy(at);
        shared.uGlowDir.value[i].copy(toward);
      });
      const { mirrorAt = null } = parts;
      mirrorIsPassed = passesMirror(mirrorAt, cabinSeat(fit.eye));
      if (mirrorAt) shared.uMirror.value.set(...mirrorAt, 0);
      ambient.set(light);
      cabinUniforms.uLightLine.value.set(...(fit.lightLine ?? [0, 0]));
      cabinUniforms.uLightLineColor.value.set(light);
      // A built cabin has its trim at one height; in a modelled one the footwells glow, without an edge.
      const [setsIn, fades] = cabins.has(name) ? [0.16, 0.16] : [0.012, 0.07];
      shared.uAmbientSpan.value.set((fit.dash?.y ?? 0) - 0.15, setsIn, fades);
      dialRpm = car.dialRpm ?? dialRpmFor(redline);
      displayUniforms.uRedline.value = redline / dialRpm;
      fitCentre();
      fitFace(car.face);
      displays.setCar({ face: car.face, centre: car.centre, model: name, signPicture: wheels.get(name)?.picture, label, redline, dialRpm, accent });
    },
    /** The state of the music player (musicPlayer.js): a song shows on the car's middle screen. */
    setMusic(state) {
      song = state.status === 'ready' ? state : null;
      displays.setSong(song);
      fitCentre();
    },
    /**
     * vehicle: the vehicle.js state; eye: the camera's place in car space; night: 0..1; exposure: uExposure;
     * guide: what the navigation knows (game/navigation.js); units: the player's, for its distances; dt: seconds.
     */
    update(vehicle, eye, night, exposure, { road, next, map }, units, dt = 0) {
      shared.uEye.value.copy(eye);
      // The driver, across from that camera, sees the mirror.
      shared.uMirror.value.w = Number(mirrorIsPassed && eye.x * car.fit.eye[0] < 0);
      const wheelAngle = steering.update(vehicle, dt);
      turnWheel(wheelAngle);
      hands.update(vehicle, wheelAngle, dt);
      if (night > 0) lampFill(sharedUniforms.uStreetLamps.value, bodyMatrix, eye, panes, shared.uLampFill.value, shared.uLampFrom.value);
      const reading = instrumentReading(vehicle, dialRpm);
      displays.show(reading);
      displays.showWay({ road, next, distance: next.distance > 0 ? formatDistance(next.distance, units) : 'Now' });
      const { x = 0, z = 0, heading = 0 } = vehicle;
      displayUniforms.uMapAt.value.set(THREE.MathUtils.euclideanModulo(x, MAP_TILE), THREE.MathUtils.euclideanModulo(z, MAP_TILE), Math.sin(heading), Math.cos(heading));
      displayUniforms.uRoute.value = map.route;
      displayUniforms.uBranch.value = map.branch;
      displayUniforms.uStreet.value = map.street;
      displayUniforms.uRevs.value = reading.revs;
      needles.forEach(({ shows, end }, i) => {
        displayUniforms.uNeedle.value[i] = shows === 'mph' ? Math.min(Math.abs(speedInUnits(vehicle.speed, 'mph')) / end, 1) : reading.revs;
      });
      displayUniforms.uSongPlace.value = song?.duration ? songPosition(song, performance.now()) / song.duration : 0;
      const [first, last] = SHIFT_LIGHTS;
      cabinUniforms.uLeds.value = (reading.revs / displayUniforms.uRedline.value - first) / (last - first);
      const brightness = DAY_BRIGHTNESS + (NIGHT_BRIGHTNESS - DAY_BRIGHTNESS) * night;
      shared.uBrightness.value = brightness;
      shared.uGlowColor.value.setScalar((GLOW * brightness) / exposure);
      shared.uAmbient.value.copy(ambient).multiplyScalar((AMBIENT * brightness) / exposure);
    },
    setEnvMap(texture, probe) {
      setEnvironment(env, texture, probe);
    },
  };
}

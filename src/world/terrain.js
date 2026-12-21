import { surfaceTexture } from './surfaceTexture.js';
import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, sharedUniforms, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { WORLD_EXTENT } from './landscape.js';
import { bakeSkyVisibility, bakeSunShadowHeights } from './terrainLight.js';
import { TUNNEL_PROFILE } from './track.js';
import { PORTAL_CUTTING } from './tunnel.js';
import {
  BANK_FULL,
  BANK_START,
  ROADSIDE_REACH,
  buildRoadDistanceField,
  freeGroundHeight,
  roadsideGroundHeight,
  sampleDistanceField,
  sampleHeightGrid,
  smoothstep,
  surfaceGripForDistance,
} from './terrainField.js';

const EXTENT = WORLD_EXTENT;
const SEGMENTS = 360;
/** Half the grid cell, so every grid vertex is also a distance-field node. */
const DISTANCE_CELL = (EXTENT * 2) / SEGMENTS / 2;
/** Beyond this the road no longer shapes the land, so the field is capped to keep stamping cheap. */
const DISTANCE_CAP = 100;
/**
 * Land this much above or below the road surface is not "next to the road" for texturing and
 * scattering, whatever its horizontal distance: the gorge floor under the bridge, the ridge over
 * the tunnel. Each metre of vertical gap beyond it counts as VERTICAL_DISTANCE_SCALE metres.
 */
const VERTICAL_GAP_ALLOWANCE = 2;
const VERTICAL_DISTANCE_SCALE = 6;
/**
 * The tunnel tube's cut-out in the terrain, a little larger than the tube so the hillside never
 * shows inside it. The portal headwalls cover the edge of the hole.
 */
const TUNNEL_HOLE_HALF_WIDTH = TUNNEL_PROFILE.halfWidth + 2.5;
const TUNNEL_HOLE_HEIGHT = TUNNEL_PROFILE.height + 1.5;
const TUNNEL_HOLE_FLOOR = 2;
/** Clearance kept by the bank strip between its columns and the centre of a tight bend. */
const BANK_INSIDE_BEND_FRACTION = 0.85;

/**
 * Distances from the centreline (metres) of the columns of the fine bank strip on each side. Dense
 * where the cut wall rises, sparse where the strip has to meet the coarse grid again.
 */
const BANK_COLUMNS = [7, 8, 9, 10, 11, 12, 13, 14.5, 16.5, 19, 22, 26, 30, 34];
const BANK_INNER = BANK_COLUMNS[0];
const BANK_OUTER = BANK_COLUMNS[BANK_COLUMNS.length - 1];
/** Road samples are 2 m apart; the strip uses every second one. */
const BANK_RING_STRIDE = 2;
/**
 * The strip floats this far above the true surface on the bank so the coarse grid's chords stay
 * underneath it; the lift tapers to zero at both edges so the strip meets the grid without a step.
 */
const BANK_LIFT = 0.18;
/** A strip quad lying entirely this far below the grid can never be seen and is dropped. */
const HIDDEN_BELOW_GRID = 0.03;

function bankLift(roadDistance) {
  return BANK_LIFT * smoothstep(BANK_START, BANK_FULL, roadDistance) * (1 - smoothstep(26, BANK_OUTER - 1, roadDistance));
}

const terrainVertexShader = /* glsl */ `
attribute float aRoadDistance;
attribute float aSkyVisibility;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vRoadDistance;
varying float vSkyVisibility;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vRoadDistance = aRoadDistance;
  vSkyVisibility = aSkyVisibility;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const terrainFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}

uniform float uHalfWidth;
// Tunnel centre-line from portal to portal (x, road height, z) and the hole's size (half width,
// height above the road, depth below it). Zero length means no tunnel.
uniform vec3 uTunnelStart;
uniform vec3 uTunnelEnd;
uniform vec3 uTunnelHole;
// The approach cutting at each portal: x its length out from the portal, y its half width.
uniform vec2 uTunnelCutting;
// Ground kept open where trees were removed (world.js): the start clearing as a disc (x, z,
// radius) and the lake meadow as a ring (x, z, inner, outer). Zero radius means none.
uniform vec3 uMeadowDisc;
uniform vec4 uMeadowRing;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vRoadDistance;
// Baked fraction of the sky the spot sees past the surrounding land (terrainLight.js).
varying float vSkyVisibility;

// The hillside is one continuous height field, so the tunnel tube is cut out of it per fragment;
// only the slopes at the portals ever reach into the hole, the cover in between is far above it.
bool insideTunnelHole(vec3 p) {
  vec2 along = uTunnelEnd.xz - uTunnelStart.xz;
  float lengthSq = dot(along, along);
  if (lengthSq < 1.0) return false;
  vec2 offset = p.xz - uTunnelStart.xz;
  float t = dot(offset, along) / lengthSq;
  float lateral = abs(offset.x * along.y - offset.y * along.x) * inversesqrt(lengthSq);
  float roadY = mix(uTunnelStart.y, uTunnelEnd.y, t);
  if (t <= 0.0 || t >= 1.0) {
    // The open cutting in front of a portal: cleared to the sky between the wing walls.
    float beyond = (t <= 0.0 ? -t : t - 1.0) * sqrt(lengthSq);
    return beyond < uTunnelCutting.x && lateral < uTunnelCutting.y && p.y > roadY - uTunnelHole.z;
  }
  return lateral < uTunnelHole.x && p.y < roadY + uTunnelHole.y && p.y > roadY - uTunnelHole.z;
}

// Ground noise is planar in x/z and smears into streaks down steep faces (cut banks), so small
// scale noise blends three axis projections by the normal. Flat ground pays for one projection.
float fbmTriplanar(vec3 p, vec3 n, float footprint, int octaves) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= w.x + w.y + w.z;
  float value = 0.0;
  if (w.y > 0.01) value += w.y * fbmFiltered(p.xz, footprint, octaves);
  if (w.x > 0.01) value += w.x * fbmFiltered(p.zy, footprint, octaves);
  if (w.z > 0.01) value += w.z * fbmFiltered(p.xy, footprint, octaves);
  return value;
}

uniform sampler2D uForestFloor, uLimestone;

void main() {
  if (insideTunnelHole(vWorldPos)) discard;
  if (uPass == PASS_SHADOW) {
    gl_FragColor = vec4(1.0);
    return;
  }

  vec2 world = vWorldPos.xz;
  float footprint3 = max(length(fwidth(vWorldPos)), 1e-4);
  float footprint = max(length(fwidth(world)), 1e-4);
  vec3 n = normalize(vNormal);
  float slope = 1.0 - n.y;
  float d = vRoadDistance;

  // Noise at four scales: regional climate, glade-sized patches, clumps, and twigs/pebbles.
  float regional = fbmFiltered(world * 0.0035, footprint * 0.0035, 3);
  float patches = fbmFiltered(world * 0.028 + 9.0, footprint * 0.028, 4);
  float clumps = fbmTriplanar(vWorldPos * 0.45 + 21.0, n, footprint3 * 0.45, 3);
  float fine = fbmTriplanar(vWorldPos * 3.5 + 33.0, n, footprint3 * 3.5, 3);

  // A late-summer palette: authored in sRGB, shaded in linear. Saturated meadow greens with
  // sun-dried golden patches; the sky's blue ambient already cools the shadowed parts.
  vec3 litterBrown = srgbToLinear(vec3(0.36, 0.27, 0.17));
  vec3 litterGrey = srgbToLinear(vec3(0.30, 0.26, 0.20));
  vec3 soilDark = srgbToLinear(vec3(0.17, 0.13, 0.09));
  vec3 mossOlive = srgbToLinear(vec3(0.25, 0.31, 0.11));
  vec3 mossDeep = srgbToLinear(vec3(0.13, 0.20, 0.06));
  vec3 grassOlive = srgbToLinear(vec3(0.30, 0.38, 0.13));
  vec3 grassDry = srgbToLinear(vec3(0.50, 0.42, 0.20));
  vec3 grassLush = srgbToLinear(vec3(0.21, 0.36, 0.08));
  // Damp, shaded forest rock: darker than open-mountain stone so cut banks do not glow.
  vec3 rockGrey = srgbToLinear(vec3(0.31, 0.30, 0.27));
  vec3 rockLichen = srgbToLinear(vec3(0.36, 0.37, 0.29));
  vec3 gravelGrey = srgbToLinear(vec3(0.31, 0.3, 0.27));

  // --- Forest floor: leaf litter mottled with bare soil ----------------------------------------
  float litterTone = smoothstep(-0.5, 0.5, clumps + fine * 0.4);
  vec3 ground = mix(litterGrey, litterBrown, litterTone);
  ground = mix(ground, soilDark, smoothstep(0.15, 0.6, patches * 0.5 - clumps * 0.7) * 0.75);

  // Individual fallen leaves near the camera: one jittered fleck per 12 cm cell, in a few tints,
  // faded to the litter average once a cell is smaller than a pixel.
  // Each fleck is a randomly turned and sized ellipse so the scatter shows no lattice.
  float leafFade = (1.0 - smoothstep(0.015, 0.05, footprint)) * (1.0 - smoothstep(0.1, 0.25, slope));
  if (leafFade > 0.0) {
    vec2 leafGrid = world * 8.0;
    vec2 leafCell = floor(leafGrid);
    vec2 leafCentre = 0.5 + (vec2(hash21(leafCell + 3.0), hash21(leafCell + 11.0)) - 0.5) * 0.5;
    float leafAngle = hash21(leafCell + 17.0) * 3.14159;
    vec2 leafOffset = mat2(cos(leafAngle), sin(leafAngle), -sin(leafAngle), cos(leafAngle)) * (fract(leafGrid) - leafCentre);
    float leafSize = 0.14 + 0.2 * hash21(leafCell + 23.0);
    float leafShape = 1.0 - smoothstep(leafSize * 0.7, leafSize, length(leafOffset * vec2(1.0, 1.8)));
    float leafPick = hash21(leafCell + 29.0);
    vec3 leafTint = leafPick < 0.33 ? srgbToLinear(vec3(0.38, 0.28, 0.16))
      : leafPick < 0.66 ? srgbToLinear(vec3(0.22, 0.18, 0.12))
      : srgbToLinear(vec3(0.36, 0.33, 0.21));
    ground = mix(ground, leafTint, leafShape * step(0.45, hash21(leafCell + 47.0)) * leafFade * 0.6);
  }

  // Moss carpets flat damp ground and the foot of banks; it does not hold on steep faces.
  float mossMask = smoothstep(0.0, 0.4, patches * 0.8 + clumps * 0.4 + fine * 0.15) * (1.0 - smoothstep(0.2, 0.45, slope));
  vec3 moss = mix(mossOlive, mossDeep, smoothstep(-0.3, 0.4, clumps)) * (0.85 + 0.25 * fine);
  ground = mix(ground, moss, mossMask * 0.85);

  // Low ground cover (bilberry, young ferns, bramble) in irregular carpets that, unlike moss,
  // also holds on banks and hillsides. Without it slopes read as bare, evenly brown sheets at
  // mid-distance, where the billboard plants are too sparse to break them up.
  float coverMask = smoothstep(-0.05, 0.35, patches * 0.7 + clumps * 0.6 + fine * 0.1) * (1.0 - smoothstep(0.7, 0.85, slope));
  vec3 cover = mix(srgbToLinear(vec3(0.12, 0.17, 0.06)), srgbToLinear(vec3(0.22, 0.28, 0.10)), smoothstep(-0.3, 0.5, clumps + fine * 0.5));
  ground = mix(ground, cover, coverMask * 0.75);

  // Away from the road the forest opens into glades of muted grass on sunny, high ground.
  float sunFacing = clamp(dot(n.xz, normalize(uSunDir.xz)) * 2.0, -1.0, 1.0);
  float openness = smoothstep(0.05, 0.45, regional * 0.9 + patches * 0.45 + vWorldPos.y * 0.004) * smoothstep(25.0, 70.0, d);
  // Where trees were cleared the ground is meadow right up to the verge; left as forest floor
  // it read as a bare brown sheet behind the parked car and along the lake. The edge is
  // roughened so it does not trace a circle.
  float edgeNoise = patches * 6.0 + clumps * 2.0;
  float inDisc = 1.0 - smoothstep(uMeadowDisc.z - 10.0, uMeadowDisc.z, distance(world, uMeadowDisc.xy) + edgeNoise);
  float ringR = distance(world, uMeadowRing.xy) + edgeNoise;
  float inRing = smoothstep(uMeadowRing.z, uMeadowRing.z + 10.0, ringR) * (1.0 - smoothstep(uMeadowRing.w - 10.0, uMeadowRing.w, ringR));
  // The strip of verge the road crews mow gets the same light and run-off as a meadow, so it
  // is grass rather than leaf litter, fading into the forest floor under the trees.
  float verge = 1.0 - smoothstep(uHalfWidth + 6.0, uHalfWidth + 15.0, d + edgeNoise * 0.8);
  float meadow = max(max(inDisc * step(0.5, uMeadowDisc.z), inRing * step(0.5, uMeadowRing.w)), verge * 0.8);
  openness = max(openness, meadow);
  vec3 grass = mix(grassOlive, grassDry, smoothstep(-0.2, 0.7, patches + sunFacing * slope)) * (0.8 + 0.3 * clumps + 0.1 * fine);
  // Meadows by the road are watered by its run-off and kept greener than the high dry glades.
  grass = mix(grass, mix(grassLush, grassOlive, smoothstep(-0.4, 0.6, clumps + fine * 0.5)) * (0.85 + 0.25 * fine), meadow * 0.7);
  // Tufts and dry blades a few centimetres across, only while they resolve: without them a
  // grassy bank close to the camera shaded as one smooth felt sheet.
  float tuftFade = (1.0 - smoothstep(0.02, 0.08, footprint)) * openness;
  if (tuftFade > 0.0) {
    float tufts = fbmTriplanar(vWorldPos * 14.0 + 41.0, n, footprint3 * 14.0, 2);
    float blades = step(0.82, hash21(floor(world * vec2(40.0, 40.0)))) * (1.0 - smoothstep(0.01, 0.03, footprint));
    grass *= mix(1.0, 0.7 + 0.55 * smoothstep(-0.6, 0.6, tufts), tuftFade);
    grass = mix(grass, grassDry * 1.15, blades * tuftFade * 0.5);
  }
  ground = mix(ground, grass, openness * 0.85);

  // --- Rock: cut faces and outcrops on steep ground ------------------------------------------------
  // Blocky rock with near-vertical joints: the noise is squashed in y so its zero lines (the
  // crevices) run mostly down the face, and strata bands follow the height.
  float blocks = fbmTriplanar(vWorldPos * vec3(0.45, 0.7, 0.45) + 5.0, n, footprint3 * 0.7, 4);
  float strata = valueNoise(vec2((vWorldPos.x + vWorldPos.z) * 0.04, vWorldPos.y * 1.1 + blocks * 1.5));
  float crevices = smoothstep(0.22, 0.0, abs(fbmTriplanar(vWorldPos * vec3(0.7, 0.2, 0.7) + 11.0, n, footprint3 * 0.7, 3)));
  vec3 rock = mix(rockGrey, rockLichen, smoothstep(0.0, 0.5, blocks + strata * 0.2) * 0.6);
  rock *= (0.62 + 0.3 * strata + 0.2 * blocks) * (1.0 - 0.5 * crevices);
  // Soil and moss cling to the ledges of the face.
  rock = mix(rock, mix(soilDark, mossDeep, 0.5), smoothstep(0.15, 0.5, blocks - strata * 0.3) * 0.5);
  // In a forest most of a road cut is earth held by roots and moss; bare rock shows in patches.
  // The earth itself is mottled (dark soil, fallen litter, green cover), or it reads as one
  // smooth brown sheet at mid-distance.
  float earthCover = smoothstep(-0.15, 0.25, patches * 0.7 + clumps * 0.5 - strata * 0.2);
  vec3 earth = mix(soilDark, litterBrown, smoothstep(-0.3, 0.3, fine + clumps * 0.6));
  earth = mix(earth, srgbToLinear(vec3(0.2, 0.24, 0.11)), smoothstep(0.0, 0.4, clumps - fine * 0.3) * 0.7);
  rock = mix(rock, earth, earthCover * 0.65);
  float outcrop = smoothstep(0.4, 0.55, patches * 0.6 + clumps * 0.55) * smoothstep(0.06, 0.16, slope);
  // Turf holds a meadow bank that would be bare earth under trees.
  float rockStart = 0.2 + 0.12 * meadow;
  float rockMask = max(smoothstep(rockStart, rockStart + 0.12, slope + clumps * 0.06 + patches * 0.04), outcrop * (1.0 - meadow * 0.6));
  float detail = 1.0 - smoothstep(34.0,170.0,distance(cameraPosition,vWorldPos));
  if (detail > .001) {
    vec3 soilPhoto = texture2D(uForestFloor,world*.52).rgb;
    vec2 wallUv = vec2(dot(world,vec2(n.z,-n.x)),vWorldPos.y);
    vec3 rockPhoto = texture2D(uLimestone,wallUv*.46).rgb;
    ground = mix(ground,soilPhoto * (.65+.25*mossMask),detail*.62*(1.-.8*openness));
    rock = mix(rock,rockPhoto * (.47+.18*strata),detail*.68);
  }
  vec3 albedo = mix(ground, rock, rockMask);

  // --- Far land -------------------------------------------------------------------------------
  // At range the ground noise above has faded to its mean, and every hill shaded as one flat
  // tone. Beyond a few hundred metres the land is painted from its shape instead: meadow on
  // gentle ground (golden where it faces the sun or lies high), dark woodland green on the
  // slopes, scree and grey rock on steep faces and bare crags on the heights, all broken up by
  // noise at kilometre, glade and copse scales.
  float viewDistance = distance(vWorldPos, cameraPosition);
  float farBlend = smoothstep(140.0, 520.0, viewDistance);
  float farMacro = 0.0;
  if (farBlend > 0.0) {
    float macroBroad = fbmFiltered(world * 0.0009 + 3.0, footprint * 0.0009, 3);
    float macroGlade = fbmFiltered(world * 0.0041 + 17.0, footprint * 0.0041, 3);
    float macroCopse = fbmFiltered(world * 0.017 + 29.0, footprint * 0.017, 3);
    farMacro = macroCopse;
    float sunSide = dot(n.xz, normalize(uSunDir.xz));
    vec3 hayWarm = srgbToLinear(vec3(0.5, 0.44, 0.2));
    vec3 meadowGreen = srgbToLinear(vec3(0.3, 0.38, 0.12));
    vec3 woodland = srgbToLinear(vec3(0.12, 0.17, 0.07));
    vec3 woodlandDeep = srgbToLinear(vec3(0.07, 0.11, 0.05));
    vec3 scree = srgbToLinear(vec3(0.43, 0.4, 0.34));
    vec3 cliff = srgbToLinear(vec3(0.34, 0.32, 0.29));
    vec3 cliffDark = srgbToLinear(vec3(0.2, 0.19, 0.18));
    float dry = smoothstep(-0.3, 0.5, macroGlade * 0.8 + macroCopse * 0.35 + sunSide * slope * 3.0 + (vWorldPos.y - 40.0) * 0.003);
    vec3 farMeadow = mix(meadowGreen, hayWarm, dry * 0.8);
    float wood = smoothstep(0.05, 0.13, slope + macroBroad * 0.06 + macroGlade * 0.05);
    wood = max(wood, smoothstep(0.2, 0.45, macroBroad * 0.7 + macroGlade * 0.5)) * (1.0 - smoothstep(0.3, 0.42, slope));
    vec3 farWood = mix(woodland, woodlandDeep, smoothstep(-0.3, 0.4, macroCopse + macroGlade * 0.5));
    vec3 farLand = mix(farMeadow, farWood, wood * 0.85);
    // Rock: cliffs on the steep faces, pale scree on the aprons below them, crags on the heights.
    float high = smoothstep(180.0, 250.0, vWorldPos.y + macroGlade * 35.0);
    float rockFace = max(smoothstep(0.26, 0.4, slope + macroCopse * 0.06), high * smoothstep(0.06, 0.16, slope));
    float strataBands = valueNoise(vec2((vWorldPos.x + vWorldPos.z) * 0.01, vWorldPos.y * 0.25 + macroCopse * 2.0));
    vec3 farRock = mix(cliffDark, cliff, smoothstep(0.2, 0.8, strataBands + macroCopse * 0.3));
    farRock = mix(farRock, scree, (1.0 - smoothstep(0.24, 0.34, slope)) * 0.7);
    farLand = mix(farLand, farRock, rockFace);
    // Short, pale alpine grass on the gentle high ground.
    farLand = mix(farLand, mix(hayWarm, scree, 0.45), high * (1.0 - rockFace) * 0.7);
    farLand *= 0.85 + 0.3 * (0.5 + 0.5 * macroCopse);
    albedo = mix(albedo, farLand, farBlend);
    rockMask = mix(rockMask, rockFace, farBlend);
  }

  // --- Shoulder: damp gravel strewn with leaves behind the curb --------------------------------
  float gravelMask = 1.0 - smoothstep(uHalfWidth + 2.0, uHalfWidth + 3.4, d + clumps * 0.7 + fine * 0.3);
  float pebbles = step(0.8, hash21(floor(world * 14.0))) * (1.0 - smoothstep(0.03, 0.08, footprint));
  vec3 gravel = gravelGrey * (0.62 + 0.25 * fine + 0.25 * pebbles);
  // Rarely swept: litter and moss take over the gravel in patches, so the verge never reads as
  // a clean pale pavement band next to the dark asphalt.
  gravel = mix(gravel, mix(litterBrown, soilDark, 0.4), smoothstep(-0.2, 0.4, clumps) * 0.6);
  gravel = mix(gravel, mossDeep, smoothstep(0.1, 0.5, patches * 0.6 + fine * 0.4) * 0.5);
  albedo = mix(albedo, gravel, gravelMask);

  // Everything near the wet road is damp, which darkens porous ground.
  float damp = 1.0 - smoothstep(uHalfWidth + 3.0, uHalfWidth + 14.0, d);
  albedo *= mix(1.0, 0.72, damp);

  // Close-range bump so the ground does not read as a smooth plastic sheet; rock gets more.
  // Planar bump only where the ground is near level; on faces it would streak like the noise did.
  float bumpFade = (1.0 - smoothstep(0.05, 0.3, footprint)) * (1.0 - smoothstep(0.1, 0.3, slope));
  vec2 bump = valueNoiseGrad(world * 1.7).yz * 1.7 * 0.08 + valueNoiseGrad(world * 6.0 + 4.0).yz * 6.0 * 0.012;
  n = normalize(n - vec3(bump.x, 0.0, bump.y) * bumpFade * (1.0 - gravelMask * 0.5));

  // Steep faces get their relief from the triplanar rock noise instead, via screen-space
  // derivatives (Mikkelsen's surface-gradient bump), which needs no tangent frame and so works on
  // any face orientation. Without it the cut banks shaded as smooth plastic ramps.
  float relief = blocks * 0.45 + strata * 0.25 - crevices * 0.35 + fine * 0.08;
  vec3 dpdx = dFdx(vWorldPos);
  vec3 dpdy = dFdy(vWorldPos);
  vec3 r1 = cross(dpdy, n);
  vec3 r2 = cross(n, dpdx);
  float det = dot(dpdx, r1);
  vec3 surfaceGradient = sign(det) * (dFdx(relief) * r1 + dFdy(relief) * r2);
  float reliefFade = rockMask * (1.0 - smoothstep(0.15, 0.6, footprint3));
  n = normalize(abs(det) * n - surfaceGradient * reliefFade * 1.5);

  // Hummocks and terracing the 10 m grid cannot carry, at range only: the low sun picks them
  // out as a light/shade texture across otherwise smooth far slopes.
  if (farBlend > 0.0) {
    vec2 hummocks = valueNoiseGrad(world * 0.021 + 7.0).yz * 0.021 * 7.0 + valueNoiseGrad(world * 0.06 + 13.0).yz * 0.06 * 2.2;
    n = normalize(n - vec3(hummocks.x, 0.0, hummocks.y) * farBlend);
  }

  // Litter and moss self-shadow, crevices more so; the forest interior gets less sky.
  float occlusion = mix(0.62 + 0.38 * smoothstep(-0.4, 0.4, clumps), 0.75 - 0.3 * crevices, rockMask);
  occlusion *= mix(1.0, 0.75, smoothstep(12.0, 45.0, d) * (1.0 - openness) * (1.0 - farBlend));
  // Valley floors, gullies and the feet of slopes see less of the sky than the crests.
  occlusion *= clamp(vSkyVisibility * 1.35 - 0.35, 0.3, 1.0);

  vec3 color = shadeDiffuse(albedo, n, vWorldPos, occlusion);
  color = applyFog(color, vWorldPos);
  gl_FragColor = finalColor(color, TAG_WORLD);
}
`;

function buildTerrainGeometry(heights, roadDistances, skyVisibility) {
  const row = SEGMENTS + 1;
  const cellSize = (EXTENT * 2) / SEGMENTS;
  const positions = new Float32Array(row * row * 3);
  const normals = new Float32Array(row * row * 3);

  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      const k = j * row + i;
      positions[k * 3] = i * cellSize - EXTENT;
      positions[k * 3 + 1] = heights[k];
      positions[k * 3 + 2] = j * cellSize - EXTENT;

      // Central differences straight from the height grid; smoother than per-face normals.
      const left = heights[j * row + Math.max(i - 1, 0)];
      const right = heights[j * row + Math.min(i + 1, SEGMENTS)];
      const back = heights[Math.max(j - 1, 0) * row + i];
      const front = heights[Math.min(j + 1, SEGMENTS) * row + i];
      const nx = (left - right) / (2 * cellSize);
      const nz = (back - front) / (2 * cellSize);
      const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
      normals[k * 3] = nx * inv;
      normals[k * 3 + 1] = inv;
      normals[k * 3 + 2] = nz * inv;
    }
  }

  // Each quad is split along the (i+1, j) -> (i, j+1) diagonal, matching sampleHeightGrid.
  const indices = new Uint32Array(SEGMENTS * SEGMENTS * 6);
  let n = 0;
  for (let j = 0; j < SEGMENTS; j++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices[n++] = a;
      indices[n++] = c;
      indices[n++] = b;
      indices[n++] = b;
      indices[n++] = c;
      indices[n++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aRoadDistance', new THREE.BufferAttribute(roadDistances, 1));
  geometry.setAttribute('aSkyVisibility', new THREE.BufferAttribute(skyVisibility, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * The land's cast shade as a half-float texture for sunShadow(): per grid node, the height above
 * which the sun is visible (r) and the penumbra half-width (g). Texel centres are the nodes.
 */
function createTerrainShadowTexture(heights) {
  const { shadowHeight, penumbra } = bakeSunShadowHeights(heights, SEGMENTS, EXTENT, sharedUniforms.uSunDir.value);
  const row = SEGMENTS + 1;
  const data = new Uint16Array(row * row * 2);
  for (let k = 0; k < row * row; k++) {
    data[k * 2] = THREE.DataUtils.toHalfFloat(shadowHeight[k]);
    data[k * 2 + 1] = THREE.DataUtils.toHalfFloat(penumbra[k]);
  }
  const texture = new THREE.DataTexture(data, row, row, THREE.RGFormat, THREE.HalfFloatType);
  texture.name = 'terrainShadow';
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Whether the fine bank strip runs at arc length s: not on bridges or through tunnels. */
function stripRunsAt(track, s) {
  const kind = track.sectionAt(s).kind;
  return kind !== 'bridge' && kind !== 'tunnel';
}

/**
 * Fine strip along both sides of the road carrying the cut banks the coarse grid cannot. Columns
 * sit at BANK_COLUMNS from the centreline (pulled in on the inside of tight bends, where they
 * would cross over); vertex heights come from `bankHeightAt`, so heightAt and the drawn surface
 * agree. Quads that sit wholly under the grid (the downhill side) are dropped, and so are the
 * stretches over bridges and through tunnels, where the land does not follow the road.
 */
function buildBankGeometry(track, bankHeightAt, gridHeightAt, roadDistanceAt, skyVisibilityAt) {
  const { samplesXZ, tangentsXZ, curvature, count: sampleCount, spacing } = track;
  const rings = Math.floor(sampleCount / BANK_RING_STRIDE);
  const columnsPerSide = BANK_COLUMNS.length;
  const columns = columnsPerSide * 2;
  const vertexCount = rings * columns;
  const positions = new Float32Array(vertexCount * 3);
  const roadDistances = new Float32Array(vertexCount);
  const skyVisibility = new Float32Array(vertexCount);
  const hidden = new Uint8Array(vertexCount);
  const skipped = new Uint8Array(rings);

  for (let r = 0; r < rings; r++) {
    const s = r * BANK_RING_STRIDE;
    skipped[r] = stripRunsAt(track, s * spacing) ? 0 : 1;
    const tx = tangentsXZ[s * 2];
    const tz = tangentsXZ[s * 2 + 1];
    // Left of travel direction: up x forward (as in the road ribbon).
    const leftX = tz;
    const leftZ = -tx;
    const px = samplesXZ[s * 2];
    const pz = samplesXZ[s * 2 + 1];
    // Positive curvature turns left, so the inside of the bend is the left side.
    const bendRadius = Math.abs(curvature[s]) > 1e-6 ? BANK_INSIDE_BEND_FRACTION / Math.abs(curvature[s]) : Infinity;
    const insideSide = curvature[s] > 0 ? 1 : -1;
    for (let c = 0; c < columns; c++) {
      // Columns run from the far right edge, through the road gap, to the far left edge.
      const side = c < columnsPerSide ? -1 : 1;
      let distance = c < columnsPerSide ? BANK_COLUMNS[columnsPerSide - 1 - c] : BANK_COLUMNS[c - columnsPerSide];
      if (side === insideSide) distance = Math.min(distance, Math.max(bendRadius, BANK_INNER));
      const x = px + leftX * side * distance;
      const z = pz + leftZ * side * distance;
      const k = r * columns + c;
      const y = skipped[r] ? 0 : bankHeightAt(x, z);
      positions[k * 3] = x;
      positions[k * 3 + 1] = y;
      positions[k * 3 + 2] = z;
      roadDistances[k] = skipped[r] ? DISTANCE_CAP : roadDistanceAt(x, z);
      skyVisibility[k] = skyVisibilityAt(x, z);
      hidden[k] = skipped[r] || y < gridHeightAt(x, z) - HIDDEN_BELOW_GRID ? 1 : 0;
    }
  }

  const indices = [];
  for (let r = 0; r < rings; r++) {
    const nextRing = (r + 1) % rings;
    if (skipped[r] || skipped[nextRing]) continue;
    for (let c = 0; c < columns - 1; c++) {
      // The quad between the innermost right and left columns would span the road.
      if (c === columnsPerSide - 1) continue;
      const a = r * columns + c;
      const b = a + 1;
      const d = nextRing * columns + c;
      const e = d + 1;
      if (hidden[a] && hidden[b] && hidden[d] && hidden[e]) continue;
      // Columns run right to left (the road ribbon runs left to right), so this order is the
      // counter-clockwise-from-above winding that makes the default FrontSide face up.
      indices.push(a, d, b, b, d, e);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aRoadDistance', new THREE.BufferAttribute(roadDistances, 1));
  geometry.setAttribute('aSkyVisibility', new THREE.BufferAttribute(skyVisibility, 1));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(indices), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * The land around the circuit (see track.js): the designed landscape, shaped next to the road
 * into cuttings and embankments, held up over the tunnel and dropped into the gorge under the
 * bridge.
 *
 * `road` is createRoad's result, which carries the track. heightAt reports the drivable surface:
 * the road (banked) where there is road, including the bridge deck and the tunnel floor, and
 * the visible ground everywhere else.
 */
export function createTerrain(road) {
  const { track } = road;
  const halfWidth = road.halfWidth;
  const { landscape } = track;

  /** Nearest road point in the form roadsideGroundHeight takes. */
  function roadsideAt(x, z) {
    const p = track.project(x, z);
    const section = track.sectionAt(p.s);
    return {
      ...p,
      kind: section.kind,
      inside: Math.min(p.s - section.start, section.end - p.s),
      bankTan: Math.tan(track.bankAt(p.s)),
    };
  }

  function freeAt(x, z, distance, kind) {
    return freeGroundHeight(landscape.regionalHeight(x, z), landscape.waterBedHeight(x, z), distance, kind);
  }

  function groundAt(x, z, coarse, distanceHint = 0) {
    if (distanceHint >= ROADSIDE_REACH) return freeAt(x, z, distanceHint, null);
    const near = roadsideAt(x, z);
    if (near.distance >= ROADSIDE_REACH) return freeAt(x, z, near.distance, null);
    return roadsideGroundHeight(near, freeAt(x, z, near.distance, near.kind), coarse);
  }

  // Horizontal distance first: it tells which grid vertices need the (slower) roadside shaping.
  const field = buildRoadDistanceField(track.samplesXZ, {
    extent: EXTENT,
    cellSize: DISTANCE_CELL,
    maxDistance: DISTANCE_CAP,
  });

  const row = SEGMENTS + 1;
  const cellSize = (EXTENT * 2) / SEGMENTS;
  const heights = new Float32Array(row * row);
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      const x = i * cellSize - EXTENT;
      const z = j * cellSize - EXTENT;
      // Grid vertex (i, j) is distance-field node (2i, 2j).
      const distance = field.data[j * 2 * field.size + i * 2];
      heights[j * row + i] = groundAt(x, z, true, distance);
    }
  }

  function gridHeightAt(x, z) {
    return sampleHeightGrid(heights, SEGMENTS, EXTENT, x, z);
  }

  /**
   * How far the drivable surface reaches from the centreline at a road point: the asphalt, or on
   * the bridge and in the tunnel everything out to the parapet / wall.
   */
  function surfaceReach(s, kind, lateral) {
    if (kind !== 'bridge' && kind !== 'tunnel') return halfWidth;
    const bounds = track.boundsAt(s);
    return lateral > 0 ? bounds.right : bounds.left;
  }

  // Effective road distance: horizontal distance, grown where the ground is far above or below the
  // road (the gorge under the bridge, the hillside over the tunnel), so neither gets the gravel
  // verge nor stays bare of plants. On the road surface itself it is the plain distance.
  const effective = field.data;
  for (let j = 0; j < field.size; j++) {
    for (let i = 0; i < field.size; i++) {
      const k = j * field.size + i;
      const distance = effective[k];
      if (distance >= DISTANCE_CAP || distance <= halfWidth + 0.5) continue;
      const x = i * DISTANCE_CELL - EXTENT;
      const z = j * DISTANCE_CELL - EXTENT;
      const near = track.project(x, z);
      const gap = Math.abs(gridHeightAt(x, z) - near.height);
      effective[k] = Math.min(DISTANCE_CAP, distance + Math.max(0, gap - VERTICAL_GAP_ALLOWANCE) * VERTICAL_DISTANCE_SCALE);
    }
  }

  function roadDistanceAt(x, z) {
    return sampleDistanceField(field, x, z);
  }

  const vertexRoadDistances = new Float32Array(row * row);
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) vertexRoadDistances[j * row + i] = effective[j * 2 * field.size + i * 2];
  }

  /** Surface of the fine bank strip (before culling), valid between BANK_INNER and BANK_OUTER. */
  function bankHeightAt(x, z, near = roadsideAt(x, z)) {
    if (near.distance >= ROADSIDE_REACH) return freeAt(x, z, near.distance, null);
    return roadsideGroundHeight(near, freeAt(x, z, near.distance, near.kind), false) + bankLift(near.distance);
  }

  const skyVisibility = bakeSkyVisibility(heights, SEGMENTS, EXTENT);
  const skyVisibilityAt = (x, z) => sampleHeightGrid(skyVisibility, SEGMENTS, EXTENT, x, z);
  // Every material's sunShadow() reads this, so trees, canopy and road share the land's shade.
  const terrainShadow = createTerrainShadowTexture(heights);
  sharedUniforms.uTerrainShadowMap.value = terrainShadow;
  sharedUniforms.uTerrainShadowEnabled.value = 1;
  sharedUniforms.uTerrainShadowBounds.value.set(-EXTENT, -EXTENT, EXTENT * 2);

  const tunnel = track.tunnels[0];
  const uniforms = withShared({
    uForestFloor: { value: surfaceTexture('forest-floor.jpg') },
    uLimestone: { value: surfaceTexture('limestone.jpg') },
    uHalfWidth: { value: halfWidth },
    uTunnelStart: { value: tunnel ? new THREE.Vector3(tunnel.from.x, tunnel.from.y, tunnel.from.z) : new THREE.Vector3() },
    uTunnelEnd: { value: tunnel ? new THREE.Vector3(tunnel.to.x, tunnel.to.y, tunnel.to.z) : new THREE.Vector3() },
    uTunnelHole: { value: new THREE.Vector3(TUNNEL_HOLE_HALF_WIDTH, TUNNEL_HOLE_HEIGHT, TUNNEL_HOLE_FLOOR) },
    uTunnelCutting: { value: new THREE.Vector2(tunnel ? PORTAL_CUTTING.length : 0, PORTAL_CUTTING.halfWidth) },
    uMeadowDisc: { value: new THREE.Vector3() },
    uMeadowRing: { value: new THREE.Vector4() },
  });
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: terrainVertexShader,
    fragmentShader: terrainFragmentShader,
  });
  // Same shader and the very same uniform objects (a clone would copy them and stop following the
  // shared lighting), but pulled forward in depth: where the strip meets the grid they coincide.
  const bankMaterial = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: terrainVertexShader,
    fragmentShader: terrainFragmentShader,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const mesh = new THREE.Mesh(buildTerrainGeometry(heights, vertexRoadDistances, skyVisibility), material);
  mesh.name = 'terrain';
  mesh.layers.enable(LAYER.MIRROR);
  mesh.layers.enable(LAYER.PROBE);

  // A child of the terrain so the scene picks it up without the integrator knowing it exists.
  const bank = new THREE.Mesh(buildBankGeometry(track, bankHeightAt, gridHeightAt, roadDistanceAt, skyVisibilityAt), bankMaterial);
  bank.name = 'terrainBanks';
  bank.layers.enable(LAYER.MIRROR);
  bank.layers.enable(LAYER.PROBE);
  mesh.add(bank);

  function heightAt(x, z) {
    const near = roadsideAt(x, z);
    if (near.distance <= surfaceReach(near.s, near.kind, near.lateral)) return near.height;
    const grid = gridHeightAt(x, z);
    if (near.distance < BANK_INNER || near.distance > BANK_OUTER || !stripRunsAt(track, near.s)) return grid;
    // Whichever surface is on top is the one that is drawn.
    return Math.max(grid, bankHeightAt(x, z, near));
  }

  function surfaceGripAt(x, z) {
    const near = track.project(x, z);
    const kind = track.sectionAt(near.s).kind;
    if (near.distance <= surfaceReach(near.s, kind, near.lateral)) return 1;
    // The town is paved out to the curbs.
    if (kind === 'town' && near.distance <= track.boundsAt(near.s).right) return 1;
    return surfaceGripForDistance(near.distance, halfWidth);
  }

  /** Paints open ground as meadow: disc { x, z, radius } and ring { x, z, inner, outer }, either may be null. */
  function setMeadows(disc, ring) {
    uniforms.uMeadowDisc.value.set(disc?.x ?? 0, disc?.z ?? 0, disc?.radius ?? 0);
    uniforms.uMeadowRing.value.set(ring?.x ?? 0, ring?.z ?? 0, ring?.inner ?? 0, ring?.outer ?? 0);
  }

  // The land itself, never the deck or tunnel floor: what lies under the bridge or over the tube.
  // For things that cover the land at a distance and so need neither the bank strip nor the road.
  const landHeightAt = gridHeightAt;

  return { mesh, bank, heightAt, landHeightAt, roadDistanceAt, surfaceGripAt, setMeadows, extent: EXTENT };
}

import * as THREE from 'three';
import { TUNNEL_GLSL, tunnelUniforms } from './tunnelGlsl.js';

/** Which pass is drawing. Materials branch on uPass, e.g. to skip shading in the shadow pass. */
export const PASS = { MAIN: 0, MIRROR: 1, SHADOW: 2, PROBE: 3 };

/** Object layers. Layer 0 is the main view; an object joins the others to appear in those passes. */
export const LAYER = { MAIN: 0, MIRROR: 1, SHADOW_CASTER: 2, PROBE: 3 };

/** Alpha channel tag written by every material. TAA reprojects TAG_CAR pixels with the car's own motion. */
export const TAG = { CAR: 0, WORLD: 1 };

/**
 * Uniforms shared by every material. Materials spread these into their own uniforms object, so the
 * uniform objects are shared by reference and one assignment updates every material at once.
 */
// Morning sun, low enough (about 20 degrees) for long shadows across the road and rim-lit
// leaves, high enough that light through canopy gaps visibly slants down to the ground as beams.
// Placed ahead of the driver on the start straight (heading -90 deg) and through most of the
// forest esses (headings -35 to -110 deg), where beams through the canopy read best into the
// light; the bridge and lakeside then run with the sun behind, lighting what the camera sees.
const SUN_ELEVATION_DEG = 24;
const SUN_AZIMUTH_DEG = -70; // atan2(x, z) of the horizontal sun direction
const sunElevation = (SUN_ELEVATION_DEG * Math.PI) / 180;
const sunAzimuth = (SUN_AZIMUTH_DEG * Math.PI) / 180;

/**
 * Uniforms shared by every material. Materials spread these into their own uniforms object, so the
 * uniform objects are shared by reference and one assignment updates every material at once.
 */
export const sharedUniforms = {
  uPass: { value: PASS.MAIN },
  uTime: { value: 0 },
  uSunDir: {
    value: new THREE.Vector3(
      Math.sin(sunAzimuth) * Math.cos(sunElevation),
      Math.sin(sunElevation),
      Math.cos(sunAzimuth) * Math.cos(sunElevation),
    ),
  },
  // Warm, slightly hazy low sun. Its ratio to the ambient (~6:1) is lower than a clear midday
  // sky's, which keeps shadows soft-looking and readable instead of inky.
  uSunColor: { value: new THREE.Color(2.75, 2.2, 1.55) },
  // Sky light through hazy air: a desaturated grey-blue rather than saturated blue, so shadows
  // read cool without turning the whole forest cyan.
  uSkyAmbient: { value: new THREE.Color(0.38, 0.425, 0.48) },
  // Bounce from leaf litter and moss: dark olive-brown.
  uGroundAmbient: { value: new THREE.Color(0.115, 0.11, 0.08) },
  // Haze colour away from the sun; toward the sun hazeColor() adds a warm forward-scattering glow.
  // A hint warmer than neutral grey: late-afternoon air carries the sun's yellow into the haze.
  uFogColor: { value: new THREE.Color(0.42, 0.43, 0.42) },
  // Fog density at ground level (y = 0); it thins with height, see applyFog().
  uFogDensity: { value: 1 / 900 },
  // Scene-linear multiplier before the filmic curve (main pass only).
  // Slightly above 1: the forest corridor is mostly shaded, and at 1.0 the road read near black.
  uExposure: { value: 1.5 },
  uShadowMap: { value: null },
  uShadowEnabled: { value: 0 },
  // Slot 0 holds the older shadow tile, slot 1 the newer; uShadowFade is the weight of the newer one.
  uShadowMatrix: { value: [new THREE.Matrix4(), new THREE.Matrix4()] },
  uShadowTile: { value: new THREE.Vector2(0, 1) },
  uShadowFade: { value: 1 },
  uShadowTexel: { value: 1 / 1024 },
  uCarMatrixInv: { value: new THREE.Matrix4() },
  // Tunnel tubes block sun and sky analytically (see tunnelGlsl.js); filled by createTunnel().
  ...tunnelUniforms,
};

/**
 * Forward-scattering haze around the sun: a broad warm lobe plus a tighter glow. Shared by the
 * fog, the sky horizon and the painted mountains so all three sit in the same air.
 */
export const HAZE_SUN_LOBES = Object.freeze({ broadScale: 0.07, broadPower: 4, tightScale: 0.24, tightPower: 36 });

/** JS twin of hazeColor() in LIGHTING_GLSL (for colours baked on the CPU). Writes into `target`. */
export function hazeColorToward(dirX, dirY, dirZ, target) {
  const sun = sharedUniforms.uSunDir.value;
  const sunColor = sharedUniforms.uSunColor.value;
  const fog = sharedUniforms.uFogColor.value;
  const cosSun = Math.max(dirX * sun.x + dirY * sun.y + dirZ * sun.z, 0);
  const glow = HAZE_SUN_LOBES.broadScale * cosSun ** HAZE_SUN_LOBES.broadPower +
    HAZE_SUN_LOBES.tightScale * cosSun ** HAZE_SUN_LOBES.tightPower;
  return target.setRGB(fog.r + sunColor.r * glow, fog.g + sunColor.g * glow, fog.b + sunColor.b * glow);
}

/**
 * Filmic tone curve (Lottes' "advanced" curve): x^a / ((x^a)^d * b + c). The contrast power a
 * deepens the shadows a little, the shoulder d rolls highlights off softly, and b, c are solved
 * so scene mid-grey lands slightly above itself and HDR_WHITE reaches display white. Applied per
 * channel, so very bright warm light also desaturates toward white like film does.
 */
const TONE = { contrast: 1.2, shoulder: 0.97, hdrWhite: 10, midIn: 0.18, midOut: 0.2 };
function solveToneCurve({ contrast: a, shoulder: d, hdrWhite, midIn, midOut }) {
  const midA = midIn ** a;
  const whiteA = hdrWhite ** a;
  const denominator = (whiteA ** d - midA ** d) * midOut;
  return {
    b: (-midA + whiteA * midOut) / denominator,
    c: (whiteA ** d * midA - whiteA * midA ** d * midOut) / denominator,
  };
}
const TONE_BC = solveToneCurve(TONE);

/**
 * Horizontal slices through the car's body (car space: origin on the ground between the axles,
 * +z forward), measured from the GT3 RS model at each height: bumpers and sills, the widest body
 * line, the shoulders with the bonnet already below, and the cabin roof. carSunShadow() traces
 * receivers toward the sun through these, so they must cover the 4.57 m x 1.90 m body.
 */
export const CAR_SHADOW_SLICES = Object.freeze([
  { height: 0.35, halfX: 0.94, halfZ: 1.93, centreZ: 0.07 },
  { height: 0.7, halfX: 0.95, halfZ: 2.24, centreZ: -0.04 },
  { height: 1.0, halfX: 0.9, halfZ: 1.55, centreZ: -0.6 },
  { height: 1.25, halfX: 0.66, halfZ: 1.0, centreZ: -0.6 },
]);

/** Ground footprint of the body (the widest slice), for the ambient contact shadow under it. */
export const CAR_FOOTPRINT = Object.freeze({ halfX: 0.95, halfZ: 2.28, centreZ: -0.02 });

function glslVec4(values) {
  return `vec4(${values.map((v) => v.toFixed(3)).join(', ')})`;
}

export function withShared(localUniforms = {}) {
  return { ...sharedUniforms, ...localUniforms };
}

/**
 * The one lighting chunk: a sun, an analytic ambient term, height fog with sun-coloured haze, the
 * amortised shadow atlas, and the car's analytic contact shadow. Inputs are linear. finalColor
 * tone-maps (main pass only) and gamma-encodes, because the scene target is plain 8-bit RGBA with
 * the material tag in alpha: an 8-bit target cannot hold HDR, so the filmic roll-off has to happen
 * before the write, or every highlight would hard-clip at 1.0.
 *
 * The mirror and probe passes stay scene-linear (clipped at 1): materials that sample them treat
 * the texels as radiance and are tone-mapped once, in their own main-pass finalColor.
 */
export const LIGHTING_GLSL = /* glsl */ `
#define PASS_MAIN 0
#define PASS_MIRROR 1
#define PASS_SHADOW 2
#define PASS_PROBE 3
#define TAG_CAR 0.0
#define TAG_WORLD 1.0

uniform int uPass;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyAmbient;
uniform vec3 uGroundAmbient;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uExposure;
uniform sampler2D uShadowMap;
uniform float uShadowEnabled;
uniform mat4 uShadowMatrix[2];
uniform vec2 uShadowTile;
uniform float uShadowFade;
uniform float uShadowTexel;
uniform mat4 uCarMatrixInv;

vec3 srgbToLinear(vec3 c) { return pow(c, vec3(2.2)); }

vec3 ambientLight(vec3 n) {
  return mix(uGroundAmbient, uSkyAmbient, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
}

${TUNNEL_GLSL}

float shadowTile(int slot, vec3 worldPos) {
  vec4 p = uShadowMatrix[slot] * vec4(worldPos, 1.0);
  vec3 c = p.xyz / p.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float tile = slot == 0 ? uShadowTile.x : uShadowTile.y;
  // 3x3 box PCF with bilinear weights over a 4x4 texel footprint. Plain 2x2 PCF leaves a
  // texel-sized staircase that spans tens of pixels near the camera, and the bright wet-road
  // sun glint multiplies it into hard blocky edges.
  vec2 texelPos = c.xy / uShadowTexel - 0.5;
  vec2 texelBase = floor(texelPos);
  vec2 f = texelPos - texelBase;
  vec4 weightX = vec4(1.0 - f.x, 1.0, 1.0, f.x);
  vec4 weightY = vec4(1.0 - f.y, 1.0, 1.0, f.y);
  float lit = 0.0;
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec2 local = (texelBase + vec2(float(x - 1), float(y - 1)) + 0.5) * uShadowTexel;
      vec2 uv = vec2((clamp(local.x, 0.0, 1.0) + tile) * 0.5, local.y);
      lit += weightX[x] * weightY[y] * step(c.z - 0.0012, texture(uShadowMap, uv).r);
    }
  }
  lit /= 9.0;
  // Fade out toward the tile edge so the moving shadow window has no visible border.
  vec2 edge = smoothstep(0.0, 0.08, c.xy) * smoothstep(1.0, 0.92, c.xy);
  return mix(1.0, lit, edge.x * edge.y);
}

float sunShadow(vec3 worldPos) {
  if (uPass == PASS_SHADOW) return 1.0;
  float tunnel = tunnelSunVisibility(worldPos);
  if (uShadowEnabled < 0.5) return tunnel;
  return tunnel * mix(shadowTile(0, worldPos), shadowTile(1, worldPos), uShadowFade);
}

// One unfiltered depth compare, for passes that take many samples per pixel (the volumetric
// light march): their own averaging replaces PCF. Toward the tile border the result fades to
// "outside", the caller's guess for air the atlas does not cover, so the border never shows.
float shadowTileTap(int slot, vec3 worldPos, float outside) {
  vec4 p = uShadowMatrix[slot] * vec4(worldPos, 1.0);
  vec3 c = p.xyz / p.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return outside;
  float tile = slot == 0 ? uShadowTile.x : uShadowTile.y;
  float lit = step(c.z - 0.0015, texture(uShadowMap, vec2((c.x + tile) * 0.5, c.y)).r);
  vec2 edge = smoothstep(0.0, 0.12, c.xy) * smoothstep(1.0, 0.88, c.xy);
  return mix(outside, lit, edge.x * edge.y);
}

float sunShadowTap(vec3 worldPos, float outside) {
  float tunnel = tunnelSunVisibility(worldPos);
  if (uShadowEnabled < 0.5) return outside * tunnel;
  float newer = shadowTileTap(1, worldPos, outside);
  if (uShadowFade >= 0.999) return newer * tunnel;
  return mix(shadowTileTap(0, worldPos, outside), newer, uShadowFade) * tunnel;
}

// The car is not in the shadow atlas (that is only re-rendered as the car travels), so it gets
// two analytic terms instead. This one is ambient occlusion: a soft box under the car that only
// darkens sky light and reflections.
float carContactShadow(vec3 worldPos) {
  vec3 p = (uCarMatrixInv * vec4(worldPos, 1.0)).xyz;
  vec2 q = abs(p.xz - vec2(0.0, ${CAR_FOOTPRINT.centreZ.toFixed(3)})) - vec2(${(CAR_FOOTPRINT.halfX - 0.12).toFixed(3)}, ${(CAR_FOOTPRINT.halfZ - 0.2).toFixed(3)});
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  float nearGround = smoothstep(1.2, 0.0, abs(p.y));
  return 1.0 - 0.8 * smoothstep(0.9, -0.4, d) * nearGround;
}

// Box SDF in the car's ground plane.
float carSlabDistance(vec2 q, vec2 centre, vec2 halfSize) {
  vec2 e = abs(q - centre) - halfSize;
  return length(max(e, 0.0)) + min(max(e.x, e.y), 0.0);
}

// The car's sun shadow: the point is traced toward the sun through four horizontal slices of the
// car (body low and high, cabin, roof). With a low sun the shadow stretches several metres away
// from the car and its penumbra widens with distance, which grounds the car far better than the
// box under it did; using the box for the sun term too drew a hard-cornered dark slab around it.
float carSunShadow(vec3 worldPos) {
  vec3 p = (uCarMatrixInv * vec4(worldPos, 1.0)).xyz;
  if (p.y > 1.3 || p.y < -1.0 || dot(p.xz, p.xz) > 144.0) return 1.0;
  vec3 d = mat3(uCarMatrixInv) * uSunDir;
  if (d.y < 0.02) return 1.0;
  const vec4 SLICE_HEIGHT = ${glslVec4(CAR_SHADOW_SLICES.map((slice) => slice.height))};
  const vec4 SLICE_HALF_X = ${glslVec4(CAR_SHADOW_SLICES.map((slice) => slice.halfX))};
  const vec4 SLICE_HALF_Z = ${glslVec4(CAR_SHADOW_SLICES.map((slice) => slice.halfZ))};
  const vec4 SLICE_CENTRE_Z = ${glslVec4(CAR_SHADOW_SLICES.map((slice) => slice.centreZ))};
  float occluded = 0.0;
  for (int i = 0; i < 4; i++) {
    float travel = (SLICE_HEIGHT[i] - p.y) / d.y;
    if (travel < 0.0) continue;
    vec2 q = p.xz + d.xz * travel;
    float dist = carSlabDistance(q, vec2(0.0, SLICE_CENTRE_Z[i]), vec2(SLICE_HALF_X[i], SLICE_HALF_Z[i]));
    float penumbra = 0.06 + 0.035 * travel;
    occluded = max(occluded, smoothstep(penumbra, -penumbra, dist));
  }
  return 1.0 - 0.9 * occluded;
}

// Colour of the haze seen along a view direction: the base fog colour plus forward scattering
// of the sun. The sky's horizon and the painted mountains use it too, so they share one air.
vec3 hazeColor(vec3 viewDir) {
  float cosSun = max(dot(viewDir, uSunDir), 0.0);
  float glow = ${HAZE_SUN_LOBES.broadScale.toFixed(4)} * pow(cosSun, ${HAZE_SUN_LOBES.broadPower.toFixed(1)}) +
    ${HAZE_SUN_LOBES.tightScale.toFixed(4)} * pow(cosSun, ${HAZE_SUN_LOBES.tightPower.toFixed(1)});
  return uFogColor + uSunColor * glow;
}

// Haze pools in the valleys: density falls off exponentially with height, integrated exactly
// along the ray. A thin height-independent floor keeps distant ridges from turning crisp.
const float FOG_HEIGHT_FALLOFF = 1.0 / 60.0;
const float FOG_UNIFORM_FRACTION = 0.3;

float fogAmount(vec3 fromPos, vec3 toPos) {
  float dist = length(toPos - fromPos);
  // Clamped so the mirrored camera (below the road) and odd geometry cannot blow up exp().
  float y0 = clamp(fromPos.y, -20.0, 400.0) * FOG_HEIGHT_FALLOFF;
  float y1 = clamp(toPos.y, -20.0, 400.0) * FOG_HEIGHT_FALLOFF;
  float dy = y1 - y0;
  float averageDensity = abs(dy) > 1e-3 ? (exp(-y0) - exp(-y1)) / dy : exp(-y0);
  float opticalDepth = uFogDensity * dist * mix(averageDensity, 1.0, FOG_UNIFORM_FRACTION);
  return 1.0 - exp(-opticalDepth);
}

// The first stretch of a ray near the ground runs through air under the canopy, which the open
// sky lights far less than the haze over a valley. Only the sky-lit base colour is dimmed there;
// the sun's forward-scattered glow stays, so the corridor toward a low sun still glows. Without
// this, even thin fog in front of the dark forest interior washed the whole frame grey.
const float SHADED_AIR_DIMMING = 0.35;
const float OPEN_AIR_START = 60.0;
const float OPEN_AIR_FULL = 600.0;

vec3 applyFog(vec3 color, vec3 worldPos) {
  vec3 v = worldPos - cameraPosition;
  float dist = length(v);
  vec3 dir = v / max(dist, 1e-4);
  float shadedAir = 1.0 - smoothstep(OPEN_AIR_START, OPEN_AIR_FULL, dist);
  vec3 air = tunnelAir(hazeColor(dir) - uFogColor * (SHADED_AIR_DIMMING * shadedAir), worldPos);
  return mix(color, air, fogAmount(cameraPosition, worldPos));
}

// Diffuse sun + ambient, with atlas shadow and the car's shadows. sunAccess scales the direct
// sun only, for surfaces that know they sit under foliage the shadow atlas cannot resolve.
vec3 shadeDiffuseSunScaled(vec3 albedo, vec3 n, vec3 worldPos, float occlusion, float sunAccess) {
  float ndl = max(dot(n, uSunDir), 0.0);
  float shadow = ndl > 0.0 ? sunShadow(worldPos) * carSunShadow(worldPos) : 1.0;
  float contact = carContactShadow(worldPos);
  return albedo * (ambientLightAt(n, worldPos) * occlusion * mix(1.0, contact, 0.7) + uSunColor * ndl * shadow * sunAccess);
}

vec3 shadeDiffuse(vec3 albedo, vec3 n, vec3 worldPos, float occlusion) {
  return shadeDiffuseSunScaled(albedo, n, worldPos, occlusion, 1.0);
}

vec3 filmicToneMap(vec3 x) {
  vec3 xa = pow(x, vec3(${TONE.contrast.toFixed(4)}));
  return min(xa / (pow(xa, vec3(${TONE.shoulder.toFixed(4)})) * ${TONE_BC.b.toFixed(6)} + ${TONE_BC.c.toFixed(6)}), vec3(1.0));
}

vec4 finalColor(vec3 linearColor, float tag) {
  vec3 color = max(linearColor, vec3(0.0));
  if (uPass == PASS_MAIN) color = filmicToneMap(color * uExposure);
  return vec4(pow(color, vec3(1.0 / 2.2)), tag);
}
`;

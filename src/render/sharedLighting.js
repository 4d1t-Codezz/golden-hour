import * as THREE from 'three';
import { BRIDGE_LAMP_COUNT, LAMP_COLORS, LAMP_COLOR_GLSL, LAMP_COUNT, STREET_LAMPS } from './nightLights.js';
import { TUNNEL_GLSL, tunnelUniforms } from './tunnelGlsl.js';

/** Which pass is drawing. Materials branch on uPass, e.g. to skip shading in the shadow pass. */
export const PASS = { MAIN: 0, MIRROR: 1, SHADOW: 2, PROBE: 3 };

/** Object layers. Layer 0 is the main view; an object joins the others to appear in those passes. */
// MIRROR: what the road reflects. WET_MIRROR: what it reflects only when wet all over, as the small, blurred
// puddles of a dry road show no sign of it.
export const LAYER = { MAIN: 0, MIRROR: 1, SHADOW_CASTER: 2, PROBE: 3, AIR: 4, WET_MIRROR: 5 };

/**
 * Alpha channel tag written by every material. TAA reprojects TAG_CAR pixels with the car's own motion.
 * Up to 0.25 all is the car; its screens and mirrors stay readable from the seat (seatFocus.js).
 */
export const TAG = { CAR: 0, SCREEN: 0.125, WORLD: 1 };

/**
 * Uniforms shared by every material. Materials spread these into their own uniforms object, so the
 * uniform objects are shared by reference and one assignment updates every material at once.
 */
// Evening sun, low enough (about 20 degrees) for long shadows across the road and rim-lit
// leaves, high enough that light through canopy gaps visibly slants down to the ground as beams.
// Placed ahead of the driver on the start straight (heading -90 deg) and through most of the
// forest esses (headings -35 to -110 deg), where beams through the canopy read best into the
// light; the bridge and lakeside then run with the sun behind, lighting what the camera sees.
const SUN_ELEVATION_DEG = 18;
const SUN_AZIMUTH_DEG = -78; // atan2(x, z) of the horizontal sun direction
const sunElevation = (SUN_ELEVATION_DEG * Math.PI) / 180;
const sunAzimuth = (SUN_AZIMUTH_DEG * Math.PI) / 180;

/** From this value of uNight on only the moon shines: too faint for its shadows to show. */
export const MOONLIT = 0.99;

const lampSlot = () => ({ at: new THREE.Vector4(), color: new THREE.Vector3() });

/**
 * Uniforms shared by every material. Materials spread these into their own uniforms object, so the
 * uniform objects are shared by reference and one assignment updates every material at once.
 */
export const sharedUniforms = {
  uPass: { value: PASS.MAIN },
  uCloudCoverage:{value:.42},
  uNight:{value:0},
  // Share of the photographed dusk sky in the sky dome, and the light it is shown at (see weather.js).
  uDuskPhoto: { value: 0 },
  uDuskTint: { value: new THREE.Color(1, 1, 1) },
  uWetness:{value:0},
  // Water left standing in the hollows of a road that has otherwise dried since the last shower, 0..1.
  uPuddles: { value: 0 },
  // 1 while rain is falling (the road is then fully wet as well).
  uRain:{value:0},
  // Lamps nearest the car, and those under the bridge nearest to it: world position and strength,
  // which fades as lamps swap.
  uStreetLamps: { value: Array.from({ length: LAMP_COUNT }, lampSlot) },
  uBridgeLamps: { value: Array.from({ length: BRIDGE_LAMP_COUNT }, lampSlot) },
  // Drawn pixels per displayed pixel along one axis; TAA rebuilds the displayed picture from them.
  uPixelScale: { value: 1 },
  uTime: { value: 0 },
  uSunDir: {
    value: new THREE.Vector3(
      Math.sin(sunAzimuth) * Math.cos(sunElevation),
      Math.sin(sunElevation),
      Math.cos(sunAzimuth) * Math.cos(sunElevation),
    ),
  },
  // Strong, warm low sun over clear air. Its luminance is about ten times the sky's, so a sunlit
  // face reads 4-5x brighter than the same face in shadow even on flat ground (the sun is only
  // 18 degrees up): the crisp contrast of golden-hour photography rather than an overcast flatness.
  // Tinted toward amber rather than noon white, which is what makes the light read as evening.
  uSunColor: { value: new THREE.Color(3.85, 2.96, 1.89) },
  // Clear-sky light: saturated blue, so shadows read cool against the warm sun.
  uSkyAmbient: { value: new THREE.Color(0.22, 0.265, 0.348) },
  // The clear sky overhead, and lower down where it pales. Softer than a noon sky: evening blue
  // overhead is deep but less saturated, and pales to a slightly lilac grey above the horizon band.
  uZenithColor: { value: new THREE.Color(0.04, 0.1, 0.3) },
  uUpperSkyColor: { value: new THREE.Color(0.14, 0.21, 0.4) },
  // How much of the sunlight that hazy woodland air scatters near the camera is there, 0..1.
  uSunBeams: { value: 1 },
  // Bounce from sunlit ground and foliage: warm olive.
  uGroundAmbient: { value: new THREE.Color(0.15, 0.135, 0.085) },
  // Aerial perspective away from the sun: the pale blue of clear distant air. Toward the sun
  // hazeColor() adds a warm forward-scattering glow, so the haze colour follows the sun direction.
  // Slightly warm-greyed: evening air carries dust that the low sun lights from the side.
  uFogColor: { value: new THREE.Color(0.41, 0.47, 0.58) },
  // Fog density at ground level (y = 0); it thins with height, see applyFog(). Light: only
  // distant ridges and the far end of long straights pick up a veil of air.
  uFogDensity: { value: 1 / 1950 },
  // Scene-linear multiplier before the tone curve (main pass only). Includes the ACES fit's
  // customary 1/0.6 pre-scale, which places scene mid-grey near display mid-grey.
  uExposure: { value: 1.85 },
  uShadowMap: { value: null },
  uShadowEnabled: { value: 0 },
  // Slot 0 holds the older shadow tile, slot 1 the newer; uShadowFade is the weight of the newer one.
  uShadowMatrix: { value: [new THREE.Matrix4(), new THREE.Matrix4()] },
  uShadowTile: { value: new THREE.Vector2(0, 1) },
  uShadowFade: { value: 1 },
  uShadowTexel: { value: 1 / 2048 },
  uCarMatrixInv: { value: new THREE.Matrix4() },
  // How much of the player's left and right headlamp still shines, 0..1.
  uHeadlamps: { value: new THREE.Vector2(1, 1) },
  // Shade the land casts on itself and everything on it, beyond the reach of the shadow atlas:
  // per terrain grid node, the height above which the sun is visible and the penumbra width
  // (see terrainLight.js). Bounds: world x and z of the first node and the grid's span. Filled by
  // createTerrain().
  uTerrainShadowMap: { value: null },
  uTerrainShadowEnabled: { value: 0 },
  uTerrainShadowBounds: { value: new THREE.Vector3(0, 0, 1) },
  // Tunnel tubes block sun and sky analytically (see tunnelGlsl.js); filled by createTunnel().
  ...tunnelUniforms,
};

/**
 * Forward-scattering haze around the sun: a broad warm lobe plus a tighter glow. Shared by the
 * fog, the sky horizon and the painted mountains so all three sit in the same air.
 */
export const HAZE_SUN_LOBES = Object.freeze({ broadScale: 0.05, broadPower: 4, tightScale: 0.2, tightPower: 36 });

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
 * Tone curve, hue-preserving. The curve is the grey response of Stephen Hill's ACES fit (its gentle
 * toe deepens shadows, its long shoulder separates highlights), but it is applied to the brightest
 * channel only and the colour's channel ratios are kept. A per-channel curve compresses the
 * dominant channel first while the weaker ones keep climbing, so sunlit orange paint drifted to
 * yellow and saturated sky to cyan. Real film still burns extreme highlights to white: the colour
 * is mixed toward white as the scene value drives deep into the shoulder (a sun glint, the disk).
 * The mix happens on ratio^0.7: mixing linear ratios drifts orange toward red as it whitens, mixing
 * display-encoded ones drifts it toward yellow; in between the perceived hue holds.
 */
export const TONE_CURVE = Object.freeze({
  // Scene value (after exposure) of the brightest channel at which highlights are half white.
  // Sunlit paint sits around 3-6 and keeps its colour; glints and the sun disk sit at 20+.
  whitePoint: 14,
  // Below this scene value no colour is lost at all.
  desaturationStart: 1.5,
  mixPower: 0.7,
});

// y = x (x + a) / (c x^2 + d x + e), after the usual rational fit of the ACES grey response. The
// fit's own toe (a = 0.025, and a small black offset, dropped here) is made for a dark cinema: it
// buried dark paint, tyres and asphalt in black on a desktop screen: a larger `a` lifts them. Its
// shoulder left silver and white paint in the sun a few levels apart: a larger `d` (0.43 in the fit)
// spreads the highlights out.
const CURVE = Object.freeze({ a: 0.08, c: 0.983729, d: 0.6, e: 0.238081 });

/** The scalar tone curve: scene value (after exposure) to display-linear, in [0, 1]. */
export function toneCurve(x) {
  const { a, c, d, e } = CURVE;
  return Math.min(Math.max((x * (x + a)) / (x * (c * x + d) + e), 0), 1);
}

/**
 * Scene value that toneCurve() maps to display-linear `y`: the positive root of the quadratic.
 * Display values at the very top of the range are clamped first, as 8-bit white could stand
 * for any scene value above it.
 */
export function inverseToneCurve(y) {
  const { a, c, d, e } = CURVE;
  const display = Math.min(Math.max(y, 0), 0.985);
  if (display <= toneCurve(0)) return 0;
  const qa = c * display - 1;
  const qb = d * display - a;
  const qc = e * display;
  return (-qb - Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa);
}

/** JS twin of toneMap() in LIGHTING_GLSL: scene-linear (already exposed) rgb to display-linear. */
export function toneMap([r, g, b]) {
  const colour = [Math.max(r, 0), Math.max(g, 0), Math.max(b, 0)];
  const peak = Math.max(...colour);
  if (peak <= 1e-6) return [0, 0, 0];
  const mappedPeak = toneCurve(peak);
  const over = Math.max(peak - TONE_CURVE.desaturationStart, 0);
  const whiteness = (over * over) / (over * over + TONE_CURVE.whitePoint ** 2);
  const power = TONE_CURVE.mixPower;
  return colour.map((value) => {
    const shaped = Math.pow(value / peak, power);
    return Math.pow(shaped + (1 - shaped) * whiteness, 1 / power) * mappedPeak;
  });
}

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
#define TAG_SCREEN 0.125
#define TAG_WORLD 1.0

uniform int uPass;
uniform float uTime;
uniform float uNight;
// Multiply texture gradients by it, or pass texelBias() to a lookup: detail then suits the displayed
// pixels, not the larger drawn ones, which would come out soft after TAA has rebuilt the picture.
uniform float uPixelScale;
float texelBias() { return log2(uPixelScale); }
// World position and strength of a lamp, and its colour.
struct StreetLamp { vec4 at; vec3 color; };
uniform StreetLamp uStreetLamps[${LAMP_COUNT}];
uniform StreetLamp uBridgeLamps[${BRIDGE_LAMP_COUNT}];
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
uniform vec2 uHeadlamps;
uniform sampler2D uTerrainShadowMap;
uniform float uTerrainShadowEnabled;
uniform vec3 uTerrainShadowBounds;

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
  // On a slope the filter's outer texels lie deeper or higher, by more the larger a texel is.
  float bias = 1.23 * uShadowTexel;
  float lit = 0.0;
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec2 local = (texelBase + vec2(float(x - 1), float(y - 1)) + 0.5) * uShadowTexel;
      vec2 uv = vec2((clamp(local.x, 0.0, 1.0) + tile) * 0.5, local.y);
      lit += weightX[x] * weightY[y] * step(c.z - bias, texture(uShadowMap, uv).r);
    }
  }
  lit /= 9.0;
  // Fade out toward the tile edge so the moving shadow window has no visible border.
  vec2 edge = smoothstep(0.0, 0.08, c.xy) * smoothstep(1.0, 0.92, c.xy);
  return mix(1.0, lit, edge.x * edge.y);
}

// Sun visibility under the terrain's own cast shade: one filtered fetch of the baked shadow
// height (r) and penumbra half-width (g) at this spot, compared with the point's height.
// It fades in with distance from the camera: it exists to give far ridges and valleys their
// shade, while the drive itself stays lit and shaded by the atlas alone. At full strength the
// massif would put about 1.5 km of the mountain road in shade.
float terrainSunVisibility(vec3 worldPos, vec3 viewer) {
  if (uTerrainShadowEnabled < 0.5) return 1.0;
  float strength = smoothstep(120.0, 360.0, distance(worldPos, viewer));
  if (strength <= 0.0) return 1.0;
  vec2 size = vec2(textureSize(uTerrainShadowMap, 0));
  vec2 grid = (worldPos.xz - uTerrainShadowBounds.xy) / uTerrainShadowBounds.z;
  if (any(lessThan(grid, vec2(0.0))) || any(greaterThan(grid, vec2(1.0)))) return 1.0;
  // Texel centres sit on the grid nodes.
  vec2 shade = texture(uTerrainShadowMap, (grid * (size - 1.0) + 0.5) / size).rg;
  return mix(1.0, smoothstep(shade.x - shade.y, shade.x + shade.y, worldPos.y), strength);
}

float sunShadow(vec3 worldPos) {
  // By moonlight nothing would show, and the filter is one of the costliest lookups.
  if (uPass == PASS_SHADOW || uNight > ${MOONLIT.toFixed(2)}) return 1.0;
  float analytic = tunnelSunVisibility(worldPos) * terrainSunVisibility(worldPos, cameraPosition);
  // Deep in a tunnel or behind a hill the filter has nothing to add.
  if (uShadowEnabled < 0.5 || analytic <= 0.0) return analytic;
  float newer = shadowTile(1, worldPos);
  // The older tile only counts while the newer one fades in.
  if (uShadowFade >= 0.999) return analytic * newer;
  return analytic * mix(shadowTile(0, worldPos), newer, uShadowFade);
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

// viewer: the eye the march starts from (full-screen passes draw with a stand-in camera).
float sunShadowTap(vec3 worldPos, float outside, vec3 viewer) {
  float analytic = tunnelSunVisibility(worldPos) * terrainSunVisibility(worldPos, viewer);
  if (uShadowEnabled < 0.5) return outside * analytic;
  float newer = shadowTileTap(1, worldPos, outside);
  if (uShadowFade >= 0.999) return newer * analytic;
  return mix(shadowTileTap(0, worldPos, outside), newer, uShadowFade) * analytic;
}

// Box SDF in the car's ground plane.
float carSlabDistance(vec2 q, vec2 centre, vec2 halfSize) {
  vec2 e = abs(q - centre) - halfSize;
  return length(max(e, 0.0)) + min(max(e.x, e.y), 0.0);
}

// The car is not in the shadow atlas (that is only re-rendered as the car travels), so it gets
// two analytic terms instead. This one is for light that comes from all over: the sky and the rows of
// lamps overhead. Beside the car its side hides part of that, as a long wall would; under it only what
// slips in below the sill is left.
float carContactShadow(vec3 worldPos) {
  vec3 p = (uCarMatrixInv * vec4(worldPos, 1.0)).xyz;
  float nearGround = smoothstep(1.2, 0.0, abs(p.y));
  if (nearGround <= 0.0 || dot(p.xz, p.xz) > 64.0) return 1.0;
  const float SIDE_HEIGHT = 0.9, SILL_HEIGHT = 0.22;
  float d = carSlabDistance(p.xz, vec2(0.0, ${CAR_FOOTPRINT.centreZ.toFixed(3)}), vec2(${CAR_FOOTPRINT.halfX.toFixed(3)}, ${CAR_FOOTPRINT.halfZ.toFixed(3)}));
  float open = d > 0.0 ? 0.5 + 0.5 * d / length(vec2(d, SIDE_HEIGHT)) : 0.5 + 0.5 * d / length(vec2(d, SILL_HEIGHT));
  return mix(1.0, open, nearGround);
}

// How much of a ray from p, in the car's space, gets past the car: it is traced through four horizontal
// slices of the body (low and high, cabin, roof). The edge of the shadow widens with distance, by
// softness metres per metre.
float pastCar(vec3 p, vec3 d, float softness) {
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
    float penumbra = 0.06 + softness * travel;
    occluded = max(occluded, smoothstep(penumbra, -penumbra, dist));
  }
  return 1.0 - occluded;
}

// The car's sun shadow. With a low sun it stretches several metres away from the car, which grounds the
// car far better than a box under it did.
float carSunShadow(vec3 worldPos) {
  if (uNight > ${MOONLIT.toFixed(2)}) return 1.0;
  vec3 p = (uCarMatrixInv * vec4(worldPos, 1.0)).xyz;
  if (p.y > 1.3 || p.y < -1.0 || dot(p.xz, p.xz) > 144.0) return 1.0;
  return 0.1 + 0.9 * pastCar(p, mat3(uCarMatrixInv) * uSunDir, 0.035);
}

// What the road mirrors of the lamps ahead is hidden where the car stands in the way.
float reflectionPastCar(vec3 worldPos, vec3 reflected) {
  vec3 p = (uCarMatrixInv * vec4(worldPos, 1.0)).xyz;
  vec3 d = mat3(uCarMatrixInv) * reflected;
  float away = dot(p.xz, p.xz);
  // Too far off, or clear of the body and leading away from it: most of the road ahead.
  if (away > 144.0 || (away > 9.0 && dot(p.xz, d.xz) > 0.0)) return 1.0;
  return pastCar(p, d, 0.1);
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
// along the ray. A thin height-independent floor gives far ridges their aerial perspective.
const float FOG_HEIGHT_FALLOFF = 1.0 / 70.0;
const float FOG_UNIFORM_FRACTION = 0.15;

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

// What a pair of dipped beams throws on the road at their brightest, as irradiance over pi.
const vec3 DIPPED_BEAM = vec3(1.3, 1.4, 1.51);

// Any car's dipped beams, 0..1, at a point in the car's own frame: on its own lane, spilling onto the ones
// beside it, up to the cut-off 70 m ahead. Brightest a few metres ahead, from where it falls off with
// distance; right in front of the bumper it stays dim, so that the pavement there does not wash out.
float dippedBeam(vec3 local) {
  if (local.z < 1.0 || local.z > 70.0) return 0.0;
  float reach = smoothstep(1.0, 7.0, local.z) * (1.0 - smoothstep(24.0, 70.0, local.z));
  float spread = (abs(local.x) - 0.72) / (0.9 + 0.055 * local.z);
  return exp(-spread * spread) * reach / (1.0 + 0.005 * local.z * local.z);
}

// The beams of the player's car, whose lamps a crash can break: each fills mostly its own side.
float headlightBeam(vec3 local) {
  return dippedBeam(local) * mix(uHeadlamps.y, uHeadlamps.x, smoothstep(-1.5, 1.5, local.x));
}

${LAMP_COLOR_GLSL}
// The lamps of the town beside the freeway.
const vec3 STREET_LAMP_COLOR = vec3(${LAMP_COLORS.town.map((v) => v.toFixed(3)).join(', ')});

// Light of one street lamp, as irradiance over pi on a surface facing it; l is the direction to it.
// Road lanterns fade out between 60 and 85 degrees from straight down. The far throw is what
// lights the sides of cars between two lamps, much more weakly than the roofs below one.
float streetLampIrradiance(vec3 toLamp, out vec3 l) {
  float distanceSquared = dot(toLamp, toLamp);
  l = toLamp * inversesqrt(distanceSquared);
  return ${STREET_LAMPS.intensity.toFixed(1)} / (distanceSquared + ${STREET_LAMPS.softening.toFixed(1)}) * smoothstep(0.08, 0.5, l.y);
}

// Headlights on anything standing in the beams: traffic, barriers, signs, trees.
vec3 headlightDiffuse(vec3 n, vec3 worldPos) {
  if (uNight <= 0.0) return vec3(0.0);
  vec3 local = (uCarMatrixInv * vec4(worldPos, 1.0)).xyz;
  float beam = headlightBeam(local);
  if (beam <= 0.0) return vec3(0.0);
  float facing = max(dot(mat3(uCarMatrixInv) * n, normalize(vec3(0.0, 0.65, 2.0) - local)), 0.0);
  // The dipped cut-off: little light above bumper height, or the back of a truck glows like a screen.
  float cutoff = mix(0.06, 1.0, 1.0 - smoothstep(0.65, 1.15, local.y));
  return vec3(1.45, 1.6, 1.8) * beam * facing * cutoff * uNight;
}

// Diffuse sun + ambient, with atlas shadow and the car's shadows. sunAccess scales the direct
// sun only, for surfaces that know they sit under foliage the shadow atlas cannot resolve.
vec3 shadeDiffuseSunScaled(vec3 albedo, vec3 n, vec3 worldPos, float occlusion, float sunAccess) {
  float ndl = max(dot(n, uSunDir), 0.0);
  float shadow = ndl > 0.0 ? sunShadow(worldPos) * carSunShadow(worldPos) : 1.0;
  float contact = carContactShadow(worldPos);
  return albedo * (ambientLightAt(n, worldPos) * occlusion * contact + uSunColor * ndl * shadow * sunAccess
    + headlightDiffuse(n, worldPos));
}

vec3 shadeDiffuse(vec3 albedo, vec3 n, vec3 worldPos, float occlusion) {
  return shadeDiffuseSunScaled(albedo, n, worldPos, occlusion, 1.0);
}

vec3 toneMap(vec3 x) {
  float peak = max(x.r, max(x.g, x.b));
  if (peak <= 1e-6) return vec3(0.0);
  float mappedPeak = clamp((peak * (peak + ${CURVE.a})) / (peak * (${CURVE.c} * peak + ${CURVE.d}) + ${CURVE.e}), 0.0, 1.0);
  float over = max(peak - ${TONE_CURVE.desaturationStart.toFixed(3)}, 0.0);
  float whiteness = over * over / (over * over + ${(TONE_CURVE.whitePoint ** 2).toFixed(3)});
  vec3 ratio = x / peak;
  if (whiteness > 0.0) {
    ratio = pow(mix(pow(ratio, vec3(${TONE_CURVE.mixPower.toFixed(3)})), vec3(1.0), whiteness), vec3(${(1 / TONE_CURVE.mixPower).toFixed(5)}));
  }
  return ratio * mappedPeak;
}

vec4 finalColor(vec3 linearColor, float tag) {
  vec3 color = max(linearColor, vec3(0.0));
  // The probe averages what it stores into blurred levels, so it needs light, not encoded colour:
  // the mean of encoded values loses nearly all of a small lamp in a dark tunnel. The cap is for
  // the sun disk, which materials light with directly; the probe only holds the glow around it.
  if (uPass == PASS_PROBE) return vec4(min(color, vec3(6.0)), tag);
  if (uPass == PASS_MAIN) color = toneMap(color * uExposure);
  return vec4(pow(color, vec3(1.0 / 2.2)), tag);
}
`;

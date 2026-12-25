import * as THREE from 'three';

/**
 * How vehicles take light, shared by the player's car (world/car.js) and the traffic
 * (world/fleet.js) so the same paint looks the same on both. Goes after LIGHTING_GLSL.
 *
 * A surface is a pigment (diffuse) under a specular layer (plastic, metal or metallic flakes) under
 * an optional clear coat. Light comes from three places:
 *   - the surroundings: the shared ambient light and the prefiltered probe (probe.js),
 *   - the sun,
 *   - the street lamps, one highlight each, which is what shows a car's colour and shape at night.
 *
 * Colours of lights are irradiance over pi, as everywhere in LIGHTING_GLSL: a white diffuse surface
 * facing the sun has radiance uSunColor. The specular lobes multiply the pi back in.
 */

/** Uniforms of the probe the vehicles reflect; one set may be shared by any number of materials. */
export function createEnvironmentUniforms() {
  return {
    uEnvMap: { value: null },
    uEnvEnabled: { value: 0 },
    uEnvMaxLod: { value: 5 },
    uEnvCenter: { value: new THREE.Vector3() },
  };
}

/**
 * texture: prefiltered linear radiance (probe.js), level = roughness * maxLod. center: a Vector3 the
 * probe keeps at its capture point; it is shared by reference, so it stays current.
 */
export function setEnvironment(uniforms, texture, { maxLod = 5, center = null } = {}) {
  uniforms.uEnvMap.value = texture || null;
  uniforms.uEnvEnabled.value = texture ? 1 : 0;
  uniforms.uEnvMaxLod.value = maxLod;
  if (center) uniforms.uEnvCenter.value = center;
}

export const VEHICLE_GLSL = /* glsl */ `
uniform samplerCube uEnvMap;
uniform float uEnvEnabled;
uniform float uEnvMaxLod;
// Where the probe's faces were rendered from (world space), for the ground parallax below.
uniform vec3 uEnvCenter;

#define VEHICLE_PI 3.14159265
// The sun disk is about half a degree across: no highlight is sharper than that, and a tighter
// lobe would only flicker between TAA samples.
#define SUN_MIN_ALPHA 0.008
// A lamp head is an area light a metre long, so even a mirror-smooth coat shows it as a soft spot.
#define LAMP_MIN_ALPHA 0.045
// Peak of D * V * cos, so a mirror-smooth coat gives a hot pin-point that blooms instead of an
// unbounded value that TAA's history clamp turns into sparkles.
#define SPECULAR_PEAK 120.0
#define COAT_F0 vec3(0.04)
// The clear coat over paint. Lacquer alone gives back 0.04 head-on, but the probe is too coarse to hold the
// bright edges and gaps that make a real one look wet, so it counts for more here.
#define PAINT_COAT_F0 vec3(0.07)

struct VehicleSurface {
  vec3 diffuse;
  // Specular layer over the pigment: reflectance head-on, roughness, and how much of it there is.
  vec3 f0;
  float roughness;
  float layer;
  // Clear coat: 0 where there is none.
  float coat;
  float coatRoughness;
  // GGX alphas of both layers, widened by specularAlpha().
  float alpha;
  float coatAlpha;
};

vec3 safeNormalize(vec3 v) {
  float len = length(v);
  return len > 1e-6 ? v / len : vec3(0.0, 1.0, 0.0);
}

// Before the probe exists an analytic sky/ground split keeps the paint from rendering black.
vec3 analyticEnvironment(vec3 dir) {
  vec3 sky = mix(uFogColor, uSkyAmbient * 1.6, smoothstep(0.0, 0.7, dir.y));
  return mix(uGroundAmbient * 0.7, sky, smoothstep(-0.06, 0.04, dir.y));
}

// The probe is a cube rendered from one point, so it treats everything as infinitely far away.
// That is right for the sky and the treeline but not for the road a metre below: a sill would
// reflect the asphalt beside the probe instead of the dark patch under itself. Downward rays are
// therefore followed to the road, height metres below, and the probe is looked up toward that
// point instead.
vec3 probeDirection(vec3 dir, vec3 worldPos, float height) {
  if (dir.y > -1e-3) return dir;
  float travel = min(max(height, 0.02) / -dir.y, 400.0);
  return normalize(worldPos + dir * travel - uEnvCenter);
}

vec3 envRadiance(vec3 dir, float roughness, vec3 worldPos, float height) {
  if (uEnvEnabled < 0.5) return analyticEnvironment(dir);
  return textureLod(uEnvMap, probeDirection(dir, worldPos, height), roughness * uEnvMaxLod).rgb;
}

// Lagarde & de Rousiers' specular occlusion from an ambient occlusion term: cavities lose their
// grazing reflections first, so the lower body stops glowing with reflected sky.
float specularOcclusion(float ndv, float ao, float roughness) {
  return clamp(pow(ndv + ao, exp2(-16.0 * roughness - 1.0)) - 1.0 + ao, 0.0, 1.0);
}

// Prefiltered reflection for a roughness, along the lobe's dominant direction (rough lobes lean
// toward the normal), faded where it would point into the surface.
vec3 envSpecular(vec3 n, vec3 v, float roughness, vec3 worldPos, float height) {
  vec3 r = reflect(-v, n);
  float smoothness = 1.0 - roughness;
  vec3 dir = normalize(mix(n, r, smoothness * (sqrt(smoothness) + roughness)));
  float horizon = clamp(1.0 + 1.3 * dot(r, n), 0.0, 1.0);
  return envRadiance(dir, roughness, worldPos, height) * horizon * horizon;
}

// Diffuse light from the environment: the roughest prefiltered level is close to the cosine-
// weighted average radiance, so green verges, dark asphalt and blue sky tint the body the way
// they would in reality instead of one grey ambient colour. Half of it stays the world's shared
// ambient: the rest of the scene is lit by that, and a car lit by the probe alone (which sees the
// dark canopy and road) sits visibly darker and duller than everything around it. The lamps of a
// tunnel shine on the body directly, so they come on top in full, as on the road and the walls.
vec3 envIrradiance(vec3 n, vec3 worldPos, float height) {
  if (uEnvEnabled < 0.5) return ambientLightAt(n, worldPos);
  vec3 ambient = ambientLight(n) * tunnelSkyVisibility(worldPos);
  vec3 around = textureLod(uEnvMap, probeDirection(n, worldPos, height), uEnvMaxLod).rgb;
  return mix(ambient, around, 0.5) + tunnelLampLight(worldPos, n);
}

float fresnelSchlick(float f0, float cosTheta) {
  return f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);
}

// Karis' analytic fit of the split-sum environment BRDF: the share of the prefiltered environment
// a surface reflects for its F0, roughness and view angle. Rough surfaces lose the grazing boost.
vec3 envBRDF(vec3 f0, float roughness, float ndv) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}

// Geometric specular anti-aliasing (Kaplanyan & Hoffman / Tokuyoshi): where the normal turns a
// lot within one pixel, widen the lobe by that variance, so highlights on tight curves and panel
// edges stay solid under TAA instead of crawling. Call in uniform control flow (derivatives).
float specularAlpha(vec3 n, float roughness) {
  vec3 dx = dFdx(n);
  vec3 dy = dFdy(n);
  float variance = 0.25 * (dot(dx, dx) + dot(dy, dy));
  float alpha = roughness * roughness;
  return sqrt(clamp(alpha * alpha + min(2.0 * variance, 0.18), 0.0, 1.0));
}

// GGX highlight of a small light along l whose irradiance over pi is 1, with height-correlated
// Smith visibility and Schlick Fresnel.
vec3 specularLobe(vec3 n, vec3 v, vec3 l, float alpha, vec3 f0) {
  float ndl = max(dot(n, l), 0.0);
  float ndv = max(dot(n, v), 1e-3);
  float a2 = alpha * alpha;
  vec3 h = normalize(v + l);
  float ndh = max(dot(n, h), 0.0);
  float d = (ndh * a2 - ndh) * ndh + 1.0;
  float distribution = a2 / (VEHICLE_PI * d * d);
  float lambdaV = ndl * sqrt(ndv * ndv * (1.0 - a2) + a2);
  float lambdaL = ndv * sqrt(ndl * ndl * (1.0 - a2) + a2);
  float visibility = 0.5 / max(lambdaV + lambdaL, 1e-5);
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return fresnel * (VEHICLE_PI * min(distribution * visibility * ndl, SPECULAR_PEAK));
}

// Everything a small light along l gives back toward the eye, per unit of its colour.
vec3 directLight(VehicleSurface s, vec3 n, vec3 v, vec3 l, float minAlpha) {
  float ndl = dot(n, l);
  if (ndl <= 0.0) return vec3(0.0);
  vec3 base = s.diffuse * ndl + specularLobe(n, v, l, max(s.alpha, minAlpha), s.f0) * s.layer;
  if (s.coat <= 0.0) return base;
  // What the coat reflects is taken from the light that reaches the layers below.
  vec3 coat = specularLobe(n, v, l, max(s.coatAlpha, minAlpha), PAINT_COAT_F0) * s.coat;
  return base * (1.0 - fresnelSchlick(PAINT_COAT_F0.x, ndl) * s.coat) + coat;
}

vec3 sunLight(VehicleSurface s, vec3 n, vec3 v, float shadow) {
  if (shadow <= 0.0) return vec3(0.0);
  return directLight(s, n, v, uSunDir, SUN_MIN_ALPHA) * uSunColor * shadow;
}

// One street lamp: light whose highlight slides along the panels as the car passes under it.
vec3 lampLight(VehicleSurface s, vec3 n, vec3 v, vec3 toLamp, vec3 lampColor, float weight) {
  vec3 l;
  float irradiance = streetLampIrradiance(toLamp, l) * weight;
  if (irradiance <= 1e-3) return vec3(0.0);
  return directLight(s, n, v, l, LAMP_MIN_ALPHA) * lampColor * irradiance;
}

vec3 environmentLight(VehicleSurface s, vec3 n, vec3 v, float occlusion, vec3 worldPos, float height) {
  float ndv = max(dot(n, v), 1e-3);
  vec3 base = s.diffuse * envIrradiance(n, worldPos, height) * occlusion;
  base += envSpecular(n, v, s.roughness, worldPos, height) * envBRDF(s.f0, s.roughness, ndv)
    * (specularOcclusion(ndv, occlusion, s.roughness) * s.layer);
  if (s.coat <= 0.0) return base;
  float fresnel = envBRDF(PAINT_COAT_F0, s.coatRoughness, ndv).x * s.coat;
  vec3 reflected = envSpecular(n, v, s.coatRoughness, worldPos, height) * specularOcclusion(ndv, occlusion, s.coatRoughness);
  return base * (1.0 - fresnel) + reflected * fresnel;
}

// The lower body sees mostly dark road rather than sky.
float groundOcclusion(float height) {
  return mix(0.45, 1.0, smoothstep(0.12, 0.7, height));
}

// A plain dielectric or metal, without a coat. Derivatives: call in uniform control flow.
VehicleSurface plainSurface(vec3 albedo, float metallic, float roughness, vec3 n) {
  return VehicleSurface(albedo * (1.0 - metallic), mix(COAT_F0, albedo, metallic), roughness, 1.0,
    0.0, 0.03, specularAlpha(n, roughness), 0.0);
}

// Black bumper plastic. Its grain hides more than half of its own surface sheen; as a smooth
// surface it turned brown-grey under the street lamps.
const vec3 TRIM_ALBEDO = vec3(0.012);
const float TRIM_ROUGHNESS = 0.5;
const float TRIM_SHEEN = 0.45;

// Car paint: pigment, partly covered by aluminium flakes tinted with its colour, under a clear
// coat. The flakes hide the pigment and mirror more than it scatters, so the colour flops from bright
// where the paint mirrors sky or sun to deep where it mirrors the road. Silver is hardly more than
// that: with much pigment left it is grey plastic. In dark paints the flakes stand out the most, which
// tells navy from black under a lamp; in light ones they end at what aluminium reflects.
VehicleSurface paintSurface(vec3 color, float flake, float coat, float coatRoughness, vec3 n) {
  const float FLAKE_ROUGHNESS = 0.38;
  const float FLAKE_REFLECTANCE = 0.85;
  float coatRough = max(coatRoughness, 0.03);
  float brightest = max(max(color.r, max(color.g, color.b)), 1e-3);
  vec3 flakeColor = color * min(clamp(0.14 / brightest, 1.5, 3.5), max(FLAKE_REFLECTANCE / brightest, 1.0));
  return VehicleSurface(color * (1.0 - 0.85 * flake), flakeColor, FLAKE_ROUGHNESS, flake,
    coat, coatRough, specularAlpha(n, FLAKE_ROUGHNESS), specularAlpha(n, coatRough));
}

// Tinted window: both faces of the pane and the film between them. With only one face's 0.04 the
// windows of the traffic were black holes instead of glass with the sky in it.
const vec3 TINTED_GLASS_F0 = vec3(0.085);

// Glass and clear lamp covers are blended over what is behind them in a target that already holds
// tone-mapped, gamma-encoded colour. Adding an encoded reflection to that brightens far too much
// (a 1 % reflection of the sky became a milky blue veil), so this returns what the reflection adds
// on screen to a background of about the given brightness.
vec3 overlay(vec3 reflection, float behind) {
  return finalColor(reflection + behind, TAG_CAR).rgb - finalColor(vec3(behind), TAG_CAR).rgb;
}

// Lamp lenses. Emission is scene light: at night the exposure drives brake lamps well into the
// shoulder, so they burn toward white in the middle and bloom red, as on film.
const vec3 TAIL_LAMP = vec3(1.25, 0.022, 0.01);
const vec3 BRAKE_LAMP = vec3(3.6, 0.1, 0.045);
`;

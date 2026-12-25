import { surfaceTexture } from './surfaceTexture.js';
import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared, sharedUniforms } from '../render/sharedLighting.js';

/**
 * Sky: an analytic gradient with sun disk and glow, over a cloud panorama that is ray-marched
 * ONCE at load time into an 8-bit texture. Per frame the sky costs one texture fetch, so it can
 * be drawn in the main view, the planar mirror and every reflection-probe face.
 *
 * Panorama layout (shared by the bake and the per-frame shader, keep them in sync):
 *   u = azimuth, atan(dir.x, dir.z) / 2pi + 0.5 (wraps, RepeatWrapping)
 *   v = sqrt(elevation / (pi/2)) over the UPPER hemisphere only. The square-root warp spends
 *       texels near the horizon, where perspective squeezes distant clouds into thin bands.
 *   rgb = in-scattered cloud light, premultiplied by coverage, divided by CLOUD_RANGE and
 *         gamma-encoded (8-bit precision goes to the darker cloud bases)
 *   a   = cloud coverage (1 - transmittance)
 */

// A screen shows about 54 degrees of the full circle, so even this is a few pixels to a texel.
const PANORAMA_WIDTH = 4096;
const PANORAMA_HEIGHT = 1024;
// Reflections are a fraction of the screen's sharpness. At full detail their few pixels would each
// catch a stray texel and shimmer.
export const MIRRORED_CLOUD_LOD = 1.5;
// Brightest storable cloud radiance (linear). High enough that the forward-scattering silver
// lining next to the low sun is not clipped flat; 8-bit gamma encoding keeps the darker bases
// precise anyway.
const CLOUD_RANGE = 4.0;
// The bake is split into tiles, each flushed on its own, so a slow GPU never sees one huge
// draw that could trip the driver's watchdog.
const BAKE_TILE = 256;
// One full revolution of the cloud dome in this many seconds: slow enough to read as wind.
const CLOUD_DRIFT_PERIOD_SECONDS = 2400;
// Sky geometry is a unit cube scaled around the camera; depth is forced to the far plane, so
// the scale only has to keep the cube in front of the near plane.
const SKY_SCALE = 100;

const fullscreenVertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// How far a cloud coverage has closed into one unbroken deck, 0..1.
const OVERCAST_GLSL = /* glsl */ `
float overcast(float coverage) { return smoothstep(0.6, 0.9, coverage); }
`;

const cloudBakeFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${OVERCAST_GLSL}
varying vec2 vUv;
uniform float uCoverage;
uniform float uCloudRange;

const float PI = 3.14159265359;
const float EARTH_RADIUS = 6360000.0;
const float CLOUD_BOTTOM = 1500.0;
const float CLOUD_TOP = 3000.0;
const float CIRRUS_ALTITUDE = 8500.0;
// Longest stretch of the cumulus slab marched along one ray; near the horizon the slab is
// tens of kilometres long and aerial perspective has faded it anyway.
const float MAX_MARCH_LENGTH = 24000.0;
const int MARCH_STEPS = 192;
// Fine enough for the smallest billows; overhead, where the slab is thin, more steps show nothing.
const float MIN_STEP = 26.0;
const int LIGHT_STEPS = 4;
const float EXTINCTION = 0.032;   // per metre at density 1
const float SUN_SCALE = 0.27;     // keeps a sunlit cloud near white against the engine's sun
const float AMBIENT_SCALE = 0.6;
const float AERIAL_FADE_DISTANCE = 40000.0;

vec3 directionFromPanoramaUv(vec2 uv) {
  float azimuth = (uv.x - 0.5) * 2.0 * PI;
  float elevation = uv.y * uv.y * 0.5 * PI;
  return vec3(sin(azimuth) * cos(elevation), sin(elevation), cos(azimuth) * cos(elevation));
}

// Distance along dir (from a camera at ground level) to where it leaves the shell at the given
// altitude above a curved planet; the curvature keeps horizon distances finite. Both terms are
// arranged to avoid float32 cancellation: c is -(2Rh + h^2) rather than R^2 - (R+h)^2, and the
// root uses the product form -c / (b + sqrt(D)) instead of -b + sqrt(D).
float shellExitDistance(vec3 dir, float altitude) {
  float b = EARTH_RADIUS * dir.y;
  float c = -(2.0 * EARTH_RADIUS * altitude + altitude * altitude);
  return -c / (b + sqrt(max(b * b - c, 0.0)));
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float valueNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z);
}

// Every octave is turned against the last one and against the world axes: aligned noise cells gave
// the clouds straight edges and square corners.
const mat3 OCTAVE_TURN = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);

float fbm(vec3 p, int octaves) {
  p = OCTAVE_TURN * p;
  float sum = 0.0;
  float amplitude = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 5; i++) {
    if (i >= octaves) break;
    sum += amplitude * valueNoise(p);
    norm += amplitude;
    p = OCTAVE_TURN * p * 2.03 + vec3(17.1, 3.7, 9.2);
    amplitude *= 0.5;
  }
  return sum / norm;
}

// Round heads packed together: positive on a head, negative in the creases between heads, about 0
// on average. Heads stay near the middle of their cell, so the eight cells around p are enough.
float billows(vec3 p) {
  p = OCTAVE_TURN * p;
  vec3 corner = floor(p - 0.5);
  float nearest = 1.0;
  for (int i = 0; i < 8; i++) {
    vec3 cell = corner + vec3(float(i & 1), float((i >> 1) & 1), float(i >> 2));
    vec3 toHead = cell + 0.2 + 0.6 * vec3(hash13(cell), hash13(cell + 19.7), hash13(cell + 47.3)) - p;
    nearest = min(nearest, dot(toHead, toHead));
  }
  return 0.33 - nearest;
}

float heightFraction(vec3 p) {
  // Small-angle form of length(p + planetCentre) - R: exact enough here and free of the
  // float32 precision loss of subtracting two ~6e6 m values.
  float altitude = p.y + dot(p.xz, p.xz) / (2.0 * EARTH_RADIUS);
  return (altitude - CLOUD_BOTTOM) / (CLOUD_TOP - CLOUD_BOTTOM);
}

// Where clouds stand on the map: positive under one, and the more so the taller it grows there.
float cumulusFootprint(vec2 ground, int octaves) {
  return fbm(vec3(ground / 7000.0, 0.37), octaves) - mix(0.79, 0.26, uCoverage);
}

// Cumulus density. A cloud is a flat-based dome: its footprint says how tall it grows at each point,
// round heads push its surface in and out, and a fine noise frays it (view ray only).
float cumulusDensity(vec3 p, float footprint, bool withDetail) {
  float h = heightFraction(p);
  if (h <= 0.0 || h >= 1.0 || footprint <= -0.03) return 0.0;
  float heads = billows(p / 800.0);
  if (withDetail) heads += 0.5 * billows(p / 290.0) + 0.3 * billows(p / 115.0) + 0.3 * (fbm(p / 70.0, 3) - 0.5);
  footprint += 0.045 * heads;
  if (footprint <= 0.0) return 0.0;
  float top = sqrt(min(footprint / 0.2, 1.0)) * 0.75;
  // The heads shrink with the cloud, so it thins out at the rim instead of ending in a wall.
  float surface = top - h + 0.4 * heads * min(top * 1.5, 1.0);
  // The base is level but not a ceiling: it sags under the heads, and lifts and frays between them.
  float base = 0.05 - 0.09 * heads;
  // Small clouds and rims are thin mist, not crumbs of solid white.
  float thickness = mix(0.12, 1.0, smoothstep(0.0, 0.14, footprint));
  return thickness * smoothstep(0.0, 0.09, surface) * smoothstep(base, base + 0.06, h);
}

// Henyey-Greenstein scaled so an isotropic medium gives 1.
float phaseHG(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * cosTheta, 1.5);
}

float cloudPhase(float cosTheta) {
  return 0.72 * phaseHG(cosTheta, 0.5) + 0.28 * phaseHG(cosTheta, -0.25);
}

float sunOpticalDepth(vec3 p) {
  float depth = 0.0;
  float t = 0.0;
  float stepLength = 80.0;
  for (int i = 0; i < LIGHT_STEPS; i++) {
    float mid = t + stepLength * 0.5;
    vec3 q = p + uSunDir * mid;
    depth += cumulusDensity(q, cumulusFootprint(q.xz, 3), false) * stepLength;
    t += stepLength;
    stepLength *= 2.2;
  }
  return depth * EXTINCTION;
}

// Thin high streaks: a 2D layer, lit simply, composited behind the cumulus.
vec4 cirrus(vec3 dir, float cosTheta) {
  float t = shellExitDistance(dir, CIRRUS_ALTITUDE);
  vec2 q = (dir * t).xz / 9000.0;
  q = mat2(0.82, -0.57, 0.57, 0.82) * q;
  q *= vec2(0.35, 1.7);
  float streaks = fbm(vec3(q, 4.1), 4);
  float alpha = smoothstep(0.56, 0.86, streaks) * 0.35 * exp(-t / (AERIAL_FADE_DISTANCE * 1.6));
  vec3 color = uSunColor * SUN_SCALE * (0.55 + 0.45 * phaseHG(cosTheta, 0.35)) + uSkyAmbient * 0.75;
  return vec4(color * alpha, alpha);
}

void main() {
  vec3 dir = directionFromPanoramaUv(vUv);
  float cosTheta = dot(dir, uSunDir);
  float phase = cloudPhase(cosTheta);

  float tStart = shellExitDistance(dir, CLOUD_BOTTOM);
  float tEnd = min(shellExitDistance(dir, CLOUD_TOP), tStart + MAX_MARCH_LENGTH);
  float stepLength = max((tEnd - tStart) / float(MARCH_STEPS), MIN_STEP);
  // Interleaved-gradient jitter hides slicing without the blotchy look of white noise.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));

  // An unbroken deck is thicker in some places than in others, which shows as broad grey mottling.
  float closed = overcast(uCoverage);
  float glowThrough = mix(1.0, 0.45 + 1.1 * fbm(vec3((dir * tStart).xz / 2400.0, 5.3), 4), closed);

  vec3 scattered = vec3(0.0);
  float coverage = 0.0;
  float transmittance = 1.0;
  float t = tStart + jitter * stepLength;
  for (int i = 0; i < MARCH_STEPS && t < tEnd; i++) {
    vec3 p = dir * t;
    float footprint = cumulusFootprint(p.xz, 4);
    float density = cumulusDensity(p, footprint, true);
    if (density > 0.002) {
      float sigma = density * EXTINCTION;
      float lightDepth = sunOpticalDepth(p);
      // Three-octave multiple-scattering approximation: each octave is weaker, less forward and
      // far less attenuated. Real cumulus has a single-scattering albedo near 1, so light
      // diffuses deep into the body; without the deep octaves a cloud between the viewer and
      // the low sun renders as a flat dark-grey blot instead of a glowing, translucent mass.
      vec3 sunLight = uSunColor * SUN_SCALE * (
        exp(-lightDepth) * phase +
        0.4 * exp(-lightDepth * 0.3) * cloudPhase(cosTheta * 0.6) +
        0.14 * exp(-lightDepth * 0.08) * cloudPhase(cosTheta * 0.3));
      // Dark edges facing the viewer when looking away from the sun ("powder" effect).
      float powder = mix(1.0, 1.0 - exp(-sigma * 400.0), 0.5 - 0.5 * cosTheta);
      float h = clamp(heightFraction(p), 0.0, 1.0);
      // Skylight on the cloud. In hazy air the sky around the low sun is itself bright and warm,
      // so the sun-facing half of the dome adds a share of sun colour.
      vec3 skylight = uSkyAmbient * 1.5 + uSunColor * 0.06 * (0.6 + 0.4 * cosTheta);
      // Broken cloud has dark bases, lit only by the ground. An unbroken deck glows through: it is the
      // sky that lights everything below, so it cannot be darker than what it lights.
      vec3 fromBelow = mix(uGroundAmbient * 1.6, skylight, closed);
      vec3 ambient = mix(fromBelow, skylight, h) * AMBIENT_SCALE * glowThrough;
      float segmentTransmittance = exp(-sigma * stepLength);
      float aerial = exp(-t / AERIAL_FADE_DISTANCE);
      float absorbed = transmittance * (1.0 - segmentTransmittance) * aerial;
      scattered += (sunLight * powder + ambient) * absorbed;
      coverage += absorbed;
      transmittance *= segmentTransmittance;
      if (transmittance < 0.01) break;
    }
    // In open sky the footprint also tells how far off the nearest cloud is at least.
    t += max(stepLength, -(footprint + 0.03) * 2500.0);
  }

  vec4 high = cirrus(dir, cosTheta);
  scattered += transmittance * high.rgb;
  coverage += transmittance * high.a;

  vec3 encoded = pow(clamp(scattered / uCloudRange, 0.0, 1.0), vec3(1.0 / 2.2));
  gl_FragColor = vec4(encoded, clamp(coverage, 0.0, 1.0));
}
`;

const skyVertexShader = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = position;
  vec3 worldPosition = cameraPosition + position * ${SKY_SCALE.toFixed(1)};
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPosition, 1.0);
  // Far plane: everything else draws over the sky, which writes no depth.
  gl_Position.z = gl_Position.w;
}
`;

const skyFragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${OVERCAST_GLSL}
uniform float uCloudCoverage;
uniform vec3 uZenithColor, uUpperSkyColor;
varying vec3 vDirection;
uniform sampler2D uSunset;
uniform float uPhotoReady, uDuskPhoto;
uniform vec3 uDuskTint;
uniform sampler2D uCloudMap;
uniform float uCloudRange;
uniform float uCloudDriftPeriod;

const float PI = 3.14159265359;
const vec3 LUMINANCE = vec3(0.2126, 0.7152, 0.0722);
const float MIRRORED_SATURATION = 0.55;

vec4 sampleClouds(vec3 dir) {
  float azimuth = atan(dir.x, dir.z);
  float u = azimuth / (2.0 * PI) + 0.5 + uTime / uCloudDriftPeriod;
  float v = sqrt(asin(clamp(dir.y, 0.0, 1.0)) / (0.5 * PI));
  // An explicit level: the atan seam would otherwise produce a derivative spike.
  vec4 baked = textureLod(uCloudMap, vec2(u, v), uPass == PASS_PROBE ? ${MIRRORED_CLOUD_LOD.toFixed(1)} : 0.0);
  return vec4(pow(baked.rgb, vec3(2.2)) * uCloudRange, baked.a);
}

// Middle of downtown's towers on the map, and metres from it at which half of its glow is left.
const vec2 DOWNTOWN = vec2(3390.0, -420.0);
const float DOME_RANGE = 5000.0;
// Radiance of the lit haze at the horizon, and of the thin haze higher up, which scatters more blue.
const vec3 LOW_CITY_GLOW = vec3(0.05, 0.034, 0.022);
const vec3 HIGH_CITY_GLOW = vec3(0.0019, 0.0019, 0.0025);

const float PHOTO_MEAN = 0.32;
const float PHOTO_CONTRAST = 1.5;

void main() {
  vec3 dir = normalize(vDirection);
  float elevation = clamp(dir.y, 0.0, 1.0);
  float cosSun = dot(dir, uSunDir);
  float towardSun = max(cosSun, 0.0);

  // Clear sky: blue overhead that pales toward a bright horizon band, warmed around the sun's
  // azimuth by forward scattering in the low air.
  vec3 zenith = uZenithColor;
  vec3 upperSky = uUpperSkyColor;
  // The sky is drawn as deep a blue as photographs show it. What surfaces mirror is the colour a
  // clear sky really has overhead, about 20 000 K: the deeper one made black paint and glass navy.
  if (uPass == PASS_PROBE) {
    zenith = mix(vec3(dot(zenith, LUMINANCE)), zenith, MIRRORED_SATURATION);
    upperSky = mix(vec3(dot(upperSky, LUMINANCE)), upperSky, MIRRORED_SATURATION);
  }
  // applyFog's colour at infinite distance, so fogged terrain melts into the horizon seamlessly.
  vec3 haze = hazeColor(dir);
  vec3 skyBody = mix(upperSky, zenith, smoothstep(0.0, 0.7, elevation));
  // No blue shows through the thin spots of an unbroken deck.
  skyBody = mix(skyBody, uSkyAmbient, overcast(uCloudCoverage));
  // The horizon band is thin in clear air: optical depth falls off quickly with elevation.
  float clearAir = 1.0 - exp(-elevation * 9.0);
  vec3 sky = mix(haze, skyBody * mix(vec3(1.),vec3(.012,.014,.022),uNight), clearAir);
  // Warm low-sun scattering that also lingers above the horizon around the sun's azimuth.
  sky += uSunColor * 0.05 * pow(towardSun, 3.0) * (1.0 - 0.6 * clearAir);

  // Aureole: a wide soft lobe (dense haze), a medium one and the tight bright core round the disk.
  vec3 glow = uSunColor * (0.09 * pow(towardSun, 10.0) + 0.3 * pow(towardSun, 90.0) + 1.1 * pow(towardSun, 1200.0));
  float diskEdgeInner = cos(radians(0.42));
  float diskEdgeOuter = cos(radians(0.55));
  vec3 disk = uSunColor * 8.0 * smoothstep(diskEdgeOuter, diskEdgeInner, cosSun);

  vec4 clouds = vec4(0.0);
  if (dir.y > 0.0) {
    clouds = sampleClouds(dir);
    // Very distant clouds dissolve into the horizon haze rather than ending at a hard line.
    float horizonFade = smoothstep(0.0, 0.07, dir.y);
    clouds *= horizonFade;
    clouds.rgb = mix(clouds.rgb, haze * clouds.a, 0.35 * (1.0 - clearAir));
    // Night clouds are only lit from below by the city, so they stay near black like the sky.
    clouds.rgb *= 1.0 - 0.7 * uNight;
  }

  // Most of the aureole is scattered by the haze BELOW the cloud deck, i.e. in front of the
  // clouds, so it stays on top of them: backlit clouds near the sun sit in a bright glare and
  // read as luminous rather than as grey cut-outs. Only the disk is fully hidden.
  const float GLOW_IN_FRONT = 0.65;
  vec3 color = (sky + glow * (1.0 - GLOW_IN_FRONT) + disk) * (1.0 - clouds.a) + clouds.rgb;
  color += glow * GLOW_IN_FRONT;

  // The photographed cloud layers stand in around twilight and, very dim, at night; the analytic
  // atmosphere stays at noon, in mist and below the horizon. weather.js sets their share and tint,
  // and derives the world's skylight from the same numbers.
  float dusk = uDuskPhoto * uPhotoReady;
  float night = smoothstep(.8,1.,uNight);
  vec2 photoUV = vec2(.63-atan(dir.x,dir.z)/(2.*PI), .5+asin(elevation)/PI);
  // The photo was exposed for its shadows. Steeper about its mean, its clouds have bodies again.
  vec3 sunset = pow(textureLod(uSunset,photoUV,0.).rgb / PHOTO_MEAN, vec3(PHOTO_CONTRAST)) * PHOTO_MEAN * uDuskTint;
  sunset += uSunColor * pow(towardSun, 64.) * .29 * (1.-night);
  sunset += disk * .54 * (1.-night);
  color = mix(color,sunset,dusk*smoothstep(-.05,.09,dir.y));

  // Light dome: haze lit by the city's lamps, brightest low over downtown and fading upwards and away
  // from it. There is less of it the farther off downtown is, but some city lies in every direction.
  vec2 toDowntown = DOWNTOWN - cameraPosition.xz;
  float distanceSquared = dot(toDowntown, toDowntown);
  float cityAhead = dot(dir.xz, toDowntown) * inversesqrt(max(dot(dir.xz, dir.xz) * distanceSquared, 1.0));
  float dome = exp(3.0 * (cityAhead - 1.0)) / (1.0 + distanceSquared / (DOME_RANGE * DOME_RANGE));
  color += (LOW_CITY_GLOW * exp(-elevation * 11.0) * (0.3 + dome) + HIGH_CITY_GLOW * exp(-elevation * 2.5) * (0.6 + dome)) * night;
  gl_FragColor = finalColor(color, TAG_WORLD);
  // Sub-LSB dither (varies per frame so TAA averages it away) prevents 8-bit gradient banding.
  float frame = floor(mod(uTime * 60.0, 64.0));
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy + frame * 5.588238, vec2(0.06711056, 0.00583715))));
  gl_FragColor.rgb += (dither - 0.5) / 255.0;
}
`;

function createFullscreenTriangle() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return geometry;
}

function createPanoramaTarget() {
  const target = new THREE.WebGLRenderTarget(PANORAMA_WIDTH, PANORAMA_HEIGHT, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  target.texture.name = 'skyCloudPanorama';
  return target;
}

/** Ray-marches the cloud layer into the panorama target, leaving renderer state as it was. */
function bakeCloudPanorama(renderer, target) {
  const material = new THREE.ShaderMaterial({
    name: 'skyCloudBake',
    uniforms: withShared({
      uCoverage: sharedUniforms.uCloudCoverage,
      uCloudRange: { value: CLOUD_RANGE },
    }),
    vertexShader: fullscreenVertexShader,
    fragmentShader: cloudBakeFragmentShader,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
  const geometry = createFullscreenTriangle();
  const quad = new THREE.Mesh(geometry, material);
  quad.frustumCulled = false;
  const bakeScene = new THREE.Scene();
  bakeScene.add(quad);
  const bakeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const previousTarget = renderer.getRenderTarget();
  const previousCubeFace = renderer.getActiveCubeFace();
  const previousMipLevel = renderer.getActiveMipmapLevel();
  const previousAutoClear = renderer.autoClear;
  const gl = renderer.getContext();

  try {
    renderer.autoClear = false;
    target.scissorTest = true;
    for (let y = 0; y < PANORAMA_HEIGHT; y += BAKE_TILE) {
      for (let x = 0; x < PANORAMA_WIDTH; x += BAKE_TILE) {
        // Smaller levels are made once, from the finished picture.
        target.texture.generateMipmaps = x + BAKE_TILE >= PANORAMA_WIDTH && y + BAKE_TILE >= PANORAMA_HEIGHT;
        target.scissor.set(x, y, BAKE_TILE, BAKE_TILE);
        // setRenderTarget re-reads the target's scissor rectangle.
        renderer.setRenderTarget(target);
        renderer.render(bakeScene, bakeCamera);
        gl.flush();
      }
    }
  } finally {
    target.texture.generateMipmaps = true;
    target.scissorTest = false;
    target.scissor.set(0, 0, PANORAMA_WIDTH, PANORAMA_HEIGHT);
    renderer.autoClear = previousAutoClear;
    renderer.setRenderTarget(previousTarget, previousCubeFace, previousMipLevel);
    geometry.dispose();
    material.dispose();
  }
}

export function createSky(renderer) {
  const panoramaTarget = createPanoramaTarget();
  bakeCloudPanorama(renderer, panoramaTarget);
  const cloudTexture = panoramaTarget.texture;

  const material = new THREE.ShaderMaterial({
    name: 'sky',
    uniforms: withShared({
      uSunset: { value: surfaceTexture('belfast-sunset.jpg') },
      uPhotoReady: { value: 0 },
      uCloudMap: { value: cloudTexture },
      uCloudRange: { value: CLOUD_RANGE },
      uCloudDriftPeriod: { value: CLOUD_DRIFT_PERIOD_SECONDS },
    }),
    vertexShader: skyVertexShader,
    fragmentShader: skyFragmentShader,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: true,
    depthFunc: THREE.LessEqualDepth,
  });

  // A cube is enough: the direction is renormalised per fragment, and linear interpolation
  // across a flat face is exact, so no tessellation is needed.
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  mesh.name = 'sky';
  mesh.onBeforeRender = () => {
    material.uniforms.uPhotoReady.value = Number(Boolean(material.uniforms.uSunset.value.image));
  };
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = false;
  mesh.layers.enable(LAYER.MIRROR);
  mesh.layers.enable(LAYER.PROBE);

  return { mesh, cloudTexture, rebake:()=>bakeCloudPanorama(renderer,panoramaTarget) };
}

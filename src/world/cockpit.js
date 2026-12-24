import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { VEHICLE_GLSL, createEnvironmentUniforms, setEnvironment } from '../render/vehicleGlsl.js';
import { dialRpmFor, instrumentReading, steeringWheelAngle } from '../game/driverView.js';
import { WEAVE_GLSL } from './car.js';
import { CLUSTER_LAYOUT, createCockpitDisplays } from './cockpitDisplays.js';
import { COCKPIT_FITS } from './cockpitFits.js';
import { CENTRE_SCREENS, COCKPIT_PART as PART, DISPLAY, buildCockpit, wheelPlace } from './cockpitGeometry.js';

const PANE_COUNT = 3;
const PLANES_PER_PANE = 5;

const VERTEX_SHADER = /* glsl */ `
attribute float aPart;
attribute vec4 aOpen;
// From the mesh's own frame to the car body's.
uniform mat4 uInCar;
varying float vPart;
varying vec2 vUv;
varying vec3 vCabinPos;
varying vec3 vCabinNormal;
varying vec4 vOpen;

void main() {
  vPart = aPart;
  vUv = uv;
  vOpen = aOpen;
  vec4 inCar = uInCar * vec4(position, 1.0);
  vCabinPos = inCar.xyz;
  vCabinNormal = mat3(uInCar) * normal;
  // By way of the world, as the car's shell goes, 32-bit numbers would round to a millimetre some
  // kilometres from the origin, and at arm's length that shows: the dashboard would tremble.
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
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
// Middle of the instruments and the way they face, and the light they throw into the cabin.
uniform vec3 uGlowAt, uGlowDir, uGlowColor;
varying float vPart;
varying vec2 vUv;
varying vec3 vCabinPos;
varying vec3 vCabinNormal;
// Direction in which this point mostly sees out of the car, and the share of the outside light that arrives.
varying vec4 vOpen;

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

// Light bounced about inside, as a share of what falls on the roof.
const float BOUNCE = 0.08;

vec3 cabinLight(VehicleSurface s, vec3 n) {
  mat3 toWorld = mat3(uBody);
  vec3 worldPos = (uBody * vec4(vCabinPos, 1.0)).xyz;
  vec3 v = normalize(uEye - vCabinPos);
  float ndv = max(dot(n, v), 1e-3);
  float open = vOpen.w;
  // A point that sees little of the outside sees no lamp or reflection of it either.
  float access = smoothstep(0.0, 0.12, open);
  vec3 bounce = envIrradiance(vec3(0.0, 1.0, 0.0), worldPos, vCabinPos.y) * BOUNCE;

  vec3 color = s.diffuse * (envIrradiance(toWorld * normalize(vOpen.xyz), worldPos, vCabinPos.y) * open + bounce);
  vec3 r = reflect(-v, n);
  float through = opening(vCabinPos, r, 0.04 + 0.7 * s.roughness * s.roughness) * access;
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
    float weight = uNight * access * tunnelSkyVisibility(worldPos);
    for (int i = 0; i < uStreetLamps.length(); i++) {
      vec3 toLamp = uStreetLamps[i].at.xyz - worldPos;
      vec3 along = normalize(toLamp) * toWorld;
      if (dot(n, along) <= 0.0) continue;
      color += lampLight(s, worldNormal, worldView, toLamp, uStreetLamps[i].color, uStreetLamps[i].at.w * weight * opening(vCabinPos, along, 0.03));
    }
  }
  // The instruments are an area light a hand wide.
  vec3 toGlow = uGlowAt - vCabinPos;
  float away = length(toGlow);
  toGlow /= away;
  float glow = max(dot(uGlowDir, -toGlow), 0.0) / (away * away + 0.02);
  color += directLight(s, n, v, toGlow, 0.2) * uGlowColor * glow;
  return color;
}
`;

const CABIN_FRAGMENT_SHADER = /* glsl */ `
${CABIN_GLSL}
${WEAVE_GLSL}
uniform vec3 uLeather, uStitching, uAccent;

vec2 hash22(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}

// Grain of leather and moulded plastic: round pebbles, 1 on top and 0 in the creases between them.
float pebbles(vec2 at) {
  vec2 cell = floor(at);
  float nearest = 8.0, second = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 other = cell + vec2(float(x), float(y));
      vec2 away = other + 0.15 + 0.7 * hash22(other) - at;
      float d = dot(away, away);
      if (d < nearest) { second = nearest; nearest = d; }
      else second = min(second, d);
    }
  }
  return smoothstep(0.0, 0.45, sqrt(second) - sqrt(nearest));
}

// The normal of a surface raised by height metres (Mikkelsen's bump mapping from screen derivatives).
vec3 raised(vec3 n, float height) {
  vec3 dx = dFdx(vCabinPos);
  vec3 dy = dFdy(vCabinPos);
  vec3 acrossX = cross(dy, n);
  vec3 acrossY = cross(n, dx);
  float area = dot(dx, acrossX);
  vec3 slope = sign(area) * (dFdx(height) * acrossX + dFdy(height) * acrossY);
  return normalize(max(abs(area), 1e-12) * n - slope);
}

void main() {
  int part = int(vPart + 0.5);
  vec3 n = normalize(vCabinNormal);
  vec3 v = normalize(uEye - vCabinPos);
  // Metres of the cabin that a pixel covers.
  float pixel = length(fwidth(vCabinPos));

  // Grain, metres across and deep. Computed for every material, as derivatives need.
  float size = part == ${PART.LEATHER} ? 0.0024 : 0.0013;
  float depth = part == ${PART.LEATHER} ? 0.00016 : part == ${PART.SOFT} ? 0.00007 : 0.0;
  float grainSeen = 1.0 - smoothstep(0.2, 0.55, pixel / size);
  float grain = depth > 0.0 && grainSeen > 0.0 ? pebbles(vUv / size) : 1.0;
  n = raised(n, grain * depth * grainSeen);
  float crease = mix(0.8, grain, grainSeen);

  vec3 albedo = vec3(0.021, 0.021, 0.022) * mix(0.75, 1.0, crease);
  float metallic = 0.0;
  // The grain hides most of the surface's own sheen: smoother, the dashboard, seen at a low angle, turned
  // nearly as bright as the road whenever a street lamp came toward it.
  float roughness = 0.8;
  float sheen = 0.3;
  if (part == ${PART.LEATHER}) {
    albedo = uLeather * mix(0.6, 1.0, crease);
    roughness = 0.5;
    sheen = 0.8;
  } else if (part == ${PART.SUEDE}) {
    // The nap lies this way and that in soft patches, and catches light at its tips.
    vec2 patchAt = vUv * 60.0;
    float nap = 0.5 + 0.5 * sin(patchAt.x + 2.0 * sin(patchAt.y * 0.7)) * sin(patchAt.y * 1.3);
    float tips = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    albedo = vec3(0.03, 0.03, 0.032) * (0.85 + 0.3 * nap) * (1.0 + 2.0 * tips);
    roughness = 0.95;
    sheen = 0.15;
  } else if (part == ${PART.LINING}) {
    albedo = vec3(0.2, 0.196, 0.19);
    roughness = 0.95;
    sheen = 0.1;
  } else if (part == ${PART.CARBON}) {
    albedo = vec3(0.012);
    roughness = 0.6;
  } else if (part == ${PART.METAL}) {
    albedo = vec3(0.52, 0.53, 0.55);
    metallic = 1.0;
    roughness = 0.34;
    sheen = 1.0;
  } else if (part == ${PART.GLOSS}) {
    albedo = vec3(0.006);
    roughness = 0.16;
    sheen = 1.0;
  } else if (part == ${PART.STITCHING}) {
    // Separate stitches with the leather between them.
    float along = abs(fract(vUv.y / 0.0062) - 0.5);
    albedo = uStitching * mix(smoothstep(0.5, 0.36, along), 0.75, smoothstep(0.0008, 0.0025, pixel));
    roughness = 0.8;
    sheen = 0.4;
  } else if (part == ${PART.HOLLOW}) {
    albedo = vec3(0.002);
    sheen = 0.0;
  } else if (part == ${PART.ACCENT}) {
    albedo = uAccent;
    roughness = 0.35;
    sheen = 1.0;
  }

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
  gl_FragColor = finalColor(cabinLight(surface, n), TAG_CAR);
}
`;

const DISPLAY_FRAGMENT_SHADER = /* glsl */ `
${CABIN_GLSL}
uniform sampler2D uFace, uCentre, uReadout, uRear;
// Where the readout lies on the face: x, y, width, height.
uniform vec4 uReadoutArea;
uniform float uRevs, uRedline, uIsDial;
// Dial: middle x and y, radius, all in heights of the face. Bar: x, y, width, height.
uniform vec3 uDial;
uniform vec2 uSweep;
uniform vec4 uBar;
uniform vec3 uAccent;
uniform float uBrightness;
const float FACE_ASPECT = 1024.0 / 416.0;
const vec3 WARNING = vec3(1.0, 0.045, 0.03);

vec3 cluster(vec2 uv) {
  vec3 color = srgbToLinear(texture(uFace, uv, texelBias()).rgb);
  vec2 inReadout = (uv - uReadoutArea.xy) / uReadoutArea.zw;
  vec4 readout = texture(uReadout, clamp(inReadout, 0.0, 1.0), texelBias());
  if (all(greaterThan(inReadout, vec2(0.0))) && all(lessThan(inReadout, vec2(1.0)))) color = mix(color, srgbToLinear(readout.rgb), readout.a);
  vec3 lit = uRevs > uRedline ? WARNING : uAccent;
  if (uIsDial > 0.5) {
    vec2 at = (uv - uDial.xy) * vec2(FACE_ASPECT, 1.0);
    float r = length(at);
    float blur = fwidth(r);
    float turn = uSweep.x - atan(at.y, at.x);
    turn = mod(turn, 6.2831853) / (uSweep.x - uSweep.y);
    // A band that fills up to the needle, and the needle itself, clear of the figures in the middle.
    float band = smoothstep(uDial.z * 0.9 - blur, uDial.z * 0.9, r) * smoothstep(uDial.z + blur, uDial.z, r);
    color += lit * 0.55 * band * step(turn, uRevs);
    float angle = mix(uSweep.x, uSweep.y, uRevs);
    vec2 needle = vec2(cos(angle), sin(angle));
    float beside = abs(at.x * needle.y - at.y * needle.x);
    float along = dot(at, needle);
    float shape = smoothstep(0.009 + blur, 0.009 - blur, beside) * smoothstep(uDial.z * 0.62, uDial.z * 0.66, along) * smoothstep(uDial.z, uDial.z * 0.98, along);
    color = mix(color, vec3(1.0, 0.09, 0.04), shape);
  } else {
    vec2 at = (uv - uBar.xy) / uBar.zw;
    float inside = step(0.0, at.x) * step(at.x, uRevs) * step(0.0, at.y) * step(at.y, 1.0);
    float segments = smoothstep(0.44, 0.38, abs(fract(at.x * 48.0) - 0.5));
    color = mix(color, (at.x > uRedline ? WARNING : lit) * (0.45 + 0.55 * at.x), inside * segments);
  }
  return color;
}

// The mirror shows the road behind through the rear window; around it lies the dark cabin.
vec3 rearView(vec2 uv) {
  vec2 fromMiddle = abs(uv - vec2(0.5, 0.53)) * 2.0;
  vec2 corner = max(fromMiddle - vec2(0.72, 0.4), 0.0) / vec2(0.2, 0.42);
  float window = 1.0 - smoothstep(0.9, 1.02, length(corner));
  return texture(uRear, vec2(1.0 - uv.x, uv.y)).rgb * mix(0.03, 0.8, window);
}

void main() {
  int shows = int(vPart + 0.5);
  vec3 n = normalize(vCabinNormal);
  VehicleSurface glass = plainSurface(vec3(0.004), 0.0, 0.12, n);
  if (shows == ${DISPLAY.MIRROR}) {
    gl_FragColor = finalColor(rearView(vUv), TAG_CAR);
    return;
  }
  // Coated against reflections.
  glass.layer = 0.35;
  vec3 image = shows == ${DISPLAY.CLUSTER} ? cluster(vUv) : srgbToLinear(texture(uCentre, vUv, texelBias()).rgb);
  // The screens dim and brighten with the surroundings, so they look alike by day and night.
  gl_FragColor = finalColor(cabinLight(glass, n) + image * uBrightness / uExposure, TAG_CAR);
}
`;

const DAY_BRIGHTNESS = 0.85;
const NIGHT_BRIGHTNESS = 0.5;
// Light the instruments throw into the cabin for their brightness on screen: mean picture level times area.
const GLOW = 0.0016;

/**
 * What the driver sees of the car from the seat. `group` belongs in the car's body frame, whose world
 * matrix is `bodyMatrix` (kept by reference). Hidden, it costs nothing: call update() only while shown.
 */
export function createCockpit({ bodyMatrix, rearTexture = null }) {
  const group = new THREE.Group();
  group.name = 'cockpit';
  group.visible = false;
  const displays = createCockpitDisplays();
  const env = createEnvironmentUniforms();
  const built = new Map();
  // Until setCar() is called.
  let fit = COCKPIT_FITS.gt3;
  let dialRpm = 1;

  const shared = {
    ...env,
    uBody: { value: bodyMatrix },
    uEye: { value: new THREE.Vector3() },
    uPanes: { value: Array.from({ length: PANE_COUNT * PLANES_PER_PANE }, () => new THREE.Vector4()) },
    uGlowAt: { value: new THREE.Vector3() },
    uGlowDir: { value: new THREE.Vector3(0, 0, -1) },
    uGlowColor: { value: new THREE.Color() },
    uAccent: { value: new THREE.Color() },
  };
  const cabinUniforms = { ...shared, uLeather: { value: new THREE.Color() }, uStitching: { value: new THREE.Color() } };
  const displayUniforms = {
    ...shared,
    uFace: { value: displays.textures.face },
    uCentre: { value: displays.textures.centre },
    uReadout: { value: displays.textures.readout },
    uRear: { value: rearTexture },
    uReadoutArea: { value: new THREE.Vector4() },
    uRevs: { value: 0 },
    uRedline: { value: 1 },
    uIsDial: { value: 1 },
    uDial: { value: new THREE.Vector3(...CLUSTER_LAYOUT.dial.dial) },
    uSweep: { value: new THREE.Vector2(...CLUSTER_LAYOUT.dial.sweep) },
    uBar: { value: new THREE.Vector4(...CLUSTER_LAYOUT.bar.bar) },
    uBrightness: { value: DAY_BRIGHTNESS },
  };

  function part(name, uniforms, fragmentShader) {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
      name,
      uniforms: withShared({ ...uniforms, uInCar: { value: new THREE.Matrix4() } }),
      vertexShader: VERTEX_SHADER,
      fragmentShader,
    }));
    mesh.name = name;
    // Always around the camera.
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  }
  const cabin = part('cockpitCabin', cabinUniforms, CABIN_FRAGMENT_SHADER);
  const wheel = part('cockpitWheel', cabinUniforms, CABIN_FRAGMENT_SHADER);
  const screens = part('cockpitDisplays', displayUniforms, DISPLAY_FRAGMENT_SHADER);
  const turn = new THREE.Matrix4();
  const atRest = new THREE.Matrix4();

  function turnWheel(angle) {
    // Clockwise as the driver sees it, for a right turn.
    wheel.matrix.multiplyMatrices(atRest, turn.makeRotationZ(-angle));
    wheel.matrixWorldNeedsUpdate = true;
    wheel.material.uniforms.uInCar.value.copy(wheel.matrix);
  }

  return {
    group,
    /** The driver's eye in the car, for chaseCamera.js. */
    eye: () => fit.eye,
    /** Fits the cockpit to a garage car. */
    setCar(name, { label, redline }) {
      fit = COCKPIT_FITS[name];
      if (!built.has(name)) built.set(name, buildCockpit(fit));
      const parts = built.get(name);
      cabin.geometry = parts.cabin;
      wheel.geometry = parts.wheel;
      screens.geometry = parts.displays;
      parts.panes.flat().forEach((plane, i) => shared.uPanes.value[i].copy(plane));
      atRest.copy(wheelPlace(fit));
      turnWheel(0);

      const { leather, stitching, accent } = fit.colors;
      cabinUniforms.uLeather.value.set(leather);
      cabinUniforms.uStitching.value.set(stitching);
      shared.uAccent.value.set(accent);
      shared.uGlowAt.value.set(fit.eye[0], fit.dash.y - 0.085, fit.dash.z + 0.07);
      dialRpm = dialRpmFor(redline);
      displayUniforms.uIsDial.value = fit.cluster === 'dial' ? 1 : 0;
      displayUniforms.uReadoutArea.value.set(...CLUSTER_LAYOUT[fit.cluster].readout);
      displayUniforms.uRedline.value = redline / dialRpm;
      displays.setCar({ label, redline, dialRpm, cluster: fit.cluster, accent, centre: CENTRE_SCREENS[fit.screen2] });
    },
    /** vehicle: the vehicle.js state; eye: the camera's place in car space; night: 0..1; exposure: uExposure. */
    update(vehicle, eye, night, exposure) {
      shared.uEye.value.copy(eye);
      turnWheel(steeringWheelAngle(vehicle.steerAngle));
      const reading = instrumentReading(vehicle, dialRpm);
      displays.show(reading);
      displayUniforms.uRevs.value = reading.revs;
      const brightness = DAY_BRIGHTNESS + (NIGHT_BRIGHTNESS - DAY_BRIGHTNESS) * night;
      displayUniforms.uBrightness.value = brightness;
      shared.uGlowColor.value.set(0xffffff).lerp(shared.uAccent.value, 0.4).multiplyScalar((GLOW * brightness) / exposure);
    },
    setEnvMap(texture, probe) {
      setEnvironment(env, texture, probe);
    },
  };
}

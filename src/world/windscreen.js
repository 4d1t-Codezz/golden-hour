import * as THREE from 'three';
import { createFullscreenMaterial } from '../render/fullscreen.js';
import { LIGHTING_GLSL, sharedUniforms, withShared } from '../render/sharedLighting.js';
import { VEHICLE_GLSL, createEnvironmentUniforms } from '../render/vehicleGlsl.js';
import { createRaindrops } from '../game/raindrops.js';
import { armAngle, createWipers, wiperLayout } from '../game/wipers.js';
import { windscreenShape } from './windscreenShape.js';

// The windscreen as the driver looks through it: rain on it, the wipers, and what makes glass show at
// night, a thin film that lights smear in. Drawn over the finished, anti-aliased picture, because a drop
// is a lens for what lies behind it; only the wipers are part of the scene.

const MOST_DROPS = 2600;
// Fewer drops on the low tier: every one is blended over the picture.
const MOST_DROPS_LOW = 1100;
// Seconds of rain that the glass has already seen when the driver sits down.
const HEAD_START = 1.6;
const ARMS = 2;
const FILM_COLUMNS = 24;
const FILM_ROWS = 10;
const NUMBERS_PER_DROP = 8;
// How bright the light of the screens is where the glass throws it back at the driver.
const REFLECTED = 22;

const BLOOM_GLSL = /* glsl */ `
uniform sampler2D tColor, tDepth, tSoft, tBloom, tGlow;
uniform vec2 uNearFar;
uniform vec2 uTexel;
uniform float uNight;
uniform float uAspect;
vec3 lightAt(vec2 uv) { vec3 stored = texture(tBloom, uv).rgb; return stored * stored; }
vec3 glowAt(vec2 uv) { vec3 stored = texture(tGlow, uv).rgb; return stored * stored; }
vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
vec3 toDisplay(vec3 c) { return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }
// Whether something inside the car stands before the glass, which is \`away\` metres ahead.
bool isHidden(vec2 uv, float away) {
  float depth = texture(tDepth, uv).r;
  return uNearFar.x * uNearFar.y / (uNearFar.y - depth * (uNearFar.y - uNearFar.x)) < away - 0.015;
}
`;

const COPY_GLSL = /* glsl */ `
uniform sampler2D tColor;
varying vec2 vUv;
void main() { gl_FragColor = texture(tColor, vUv); }
`;

// A quarter of the size, each pixel the mean of the sixteen it covers.
const SOFTEN_GLSL = /* glsl */ `
uniform sampler2D tColor;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  gl_FragColor = 0.25 * (texture(tColor, vUv + uTexel) + texture(tColor, vUv - uTexel)
    + texture(tColor, vUv + vec2(uTexel.x, -uTexel.y)) + texture(tColor, vUv + vec2(-uTexel.x, uTexel.y)));
}
`;

const FILM_VERTEX_GLSL = /* glsl */ `
attribute vec2 aGlass;
uniform mat4 uToClip;
varying vec2 vGlass;
varying vec3 vCarPos;
varying float vAway;
void main() {
  vGlass = aGlass;
  vCarPos = position;
  gl_Position = uToClip * vec4(position, 1.0);
  vAway = gl_Position.w;
}
`;

const FILM_GLSL = /* glsl */ `
${BLOOM_GLSL}
varying vec2 vGlass;
varying vec3 vCarPos;
varying float vAway;
uniform vec3 uEye;
uniform vec3 uOutward;
// Of each wiper: its pivot, and where its blade starts and ends (metres); its angle, its pace (+ on the way
// up), and the angles it swings between.
uniform vec4 uArm[${ARMS}], uSwing[${ARMS}];
uniform float uWet;
uniform bool uSimple;
// The screens of the dashboard: where they are, and their light on the glass.
uniform vec3 uScreenAt[2];
uniform vec3 uScreenLight;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 cell = floor(p), f = fract(p);
  f *= f * (3.0 - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), f.x), mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), f.x), f.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy * uTexel;
  if (isHidden(uv, vAway)) discard;

  // Dust and grease wiped about: arcs around the wipers' pivots, and clouds where they do not reach.
  float clouds = noise(vGlass * vec2(9.0, 13.0)) * 0.6 + noise(vGlass * vec2(31.0, 47.0)) * 0.4;
  float smear = 0.0;
  float film = 0.0;
  vec2 across = normalize(vGlass + vec2(0.0, 0.2));
  for (int i = 0; i < ${ARMS}; i++) {
    vec2 at = vec2(uArm[i].x - vGlass.x, vGlass.y - uArm[i].y);
    float away = length(at);
    float angle = atan(at.y, at.x);
    float swept = smoothstep(uArm[i].z - 0.004, uArm[i].z, away) * smoothstep(uArm[i].w, uArm[i].w - 0.004, away)
      * smoothstep(uSwing[i].z, uSwing[i].z + 0.02, angle) * smoothstep(uSwing[i].w, uSwing[i].w - 0.02, angle);
    if (swept <= 0.0) continue;
    float arcs = noise(vec2(away * 420.0, angle * 3.0)) * noise(vec2(away * 95.0, angle * 1.2 + 7.0));
    smear = max(smear, swept * arcs);
    across = vec2(-at.x, at.y) / away;
    // The water a blade leaves behind it closes to a smooth film and is gone a moment later.
    float behind = (uSwing[i].x - angle) * sign(uSwing[i].y);
    film = max(film, swept * step(0.0, behind) * exp(-behind / 0.3) * abs(uSwing[i].y) * (0.35 + 0.65 * noise(vec2(away * 260.0, angle * 5.0))));
  }
  film *= uWet;

  // The way across the arcs, on the screen.
  mat2 glassPerPixel = mat2(dFdx(vGlass), dFdy(vGlass));
  vec2 onScreen = inverse(glassPerPixel) * across;
  onScreen = normalize(onScreen) * vec2(1.0 / uAspect, 1.0);

  // Only as much as shimmers: the road stays readable through it.
  vec3 color = toLinear(texture(tColor, uv + onScreen * film * 0.004 * (noise(vGlass * 160.0) - 0.5)).rgb);

  // Lamps light up the film before them, and each draws a faint streak across the arcs left by the
  // blades, which turns as the lamp goes by.
  vec3 light = glowAt(uv) * (0.05 + 0.13 * clouds + 0.5 * smear + 0.5 * film);
  if (!uSimple) {
    vec3 streak = vec3(0.0);
    float jitter = hash(gl_FragCoord.xy) - 0.5;
    for (int i = 1; i <= 5; i++) {
      vec2 reach = onScreen * (0.013 * (float(i) + jitter));
      streak += exp(-0.5 * float(i)) * (lightAt(uv + reach) + lightAt(uv - reach));
    }
    light += streak * (0.05 + 0.4 * smear + 0.3 * film) * uNight;
  }

  // The dashboard's own light, seen in the glass where a look bounces off it down to the screens.
  vec3 ray = reflect(normalize(vCarPos - uEye), -uOutward);
  for (int i = 0; i < 2; i++) {
    vec3 to = uScreenAt[i] - vCarPos;
    float along = max(dot(to, ray), 0.0);
    vec3 beside = (to - ray * along) / vec3(0.16, 0.12, 0.12);
    light += uScreenLight * exp(-dot(beside, beside));
  }
  gl_FragColor = vec4(toDisplay(color + light * (1.0 - color)), texture(tColor, uv).a);
}
`;

const DROP_VERTEX_GLSL = /* glsl */ `
// Car space; radius (m); velocity over the glass (m/s, left and up); how much is left of it; seed.
attribute vec4 aDrop;
attribute vec4 aState;
uniform mat4 uToClip;
uniform vec3 uUpGlass;
uniform float uAspect;
varying vec2 vAt;
varying float vStretch, vFade, vSeed, vAway;
varying vec2 vMiddle, vRight, vUpward;
void main() {
  float pace = length(aState.xy);
  vec2 ahead = pace > 0.01 ? aState.xy / pace : vec2(0.0, 1.0);
  float stretch = 1.0 + min(pace * 2.6, 2.2);
  // A little room around it for its soft edge; a running drop drags its tail behind.
  vAt = position.xy * 1.25;
  vec2 across = vec2(ahead.y, -ahead.x);
  vec2 local = across * vAt.x + ahead * (vAt.y > 0.0 ? vAt.y : vAt.y * stretch);
  vec3 left = vec3(1.0, 0.0, 0.0);
  vec4 middle = uToClip * vec4(aDrop.xyz, 1.0);
  gl_Position = uToClip * vec4(aDrop.xyz + (left * local.x + uUpGlass * local.y) * aDrop.w, 1.0);
  if (aDrop.w <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vMiddle = middle.xy / middle.w * 0.5 + 0.5;
  // Where across and ahead point on the screen, in shares of its height.
  vec4 a = uToClip * vec4(aDrop.xyz + (left * across.x + uUpGlass * across.y) * 0.01, 1.0);
  vec4 b = uToClip * vec4(aDrop.xyz + (left * ahead.x + uUpGlass * ahead.y) * 0.01, 1.0);
  vec2 wide = vec2(uAspect, 1.0);
  vRight = normalize((a.xy / a.w - middle.xy / middle.w) * wide) / wide;
  vUpward = normalize((b.xy / b.w - middle.xy / middle.w) * wide) / wide;
  vStretch = stretch;
  vFade = aState.z;
  vSeed = aState.w;
  vAway = gl_Position.w;
}
`;

const DROP_GLSL = /* glsl */ `
${BLOOM_GLSL}
varying vec2 vAt;
varying float vStretch, vFade, vSeed, vAway;
varying vec2 vMiddle, vRight, vUpward;
// How far off its middle a drop shows the picture, in heights of the screen: a fish-eye lens, upside down.
const float LENS = 0.22;
void main() {
  vec2 uv = gl_FragCoord.xy * uTexel;
  if (isHidden(uv, vAway)) discard;
  // No drop on glass is round. Its tail narrows.
  float angle = atan(vAt.y, vAt.x);
  float outline = 1.0 + 0.1 * sin(2.0 * angle + vSeed * 40.0) + 0.06 * sin(3.0 * angle + vSeed * 90.0);
  float narrow = vAt.y < 0.0 ? 1.0 - 0.55 * min(1.0, -vAt.y) * clamp(vStretch - 1.0, 0.0, 1.0) : 1.0;
  vec2 p = vec2(vAt.x / narrow, vAt.y) / outline;
  float r = length(p);
  // The driver's eyes rest on the road, so the glass is a little out of focus.
  float cover = smoothstep(1.12, 0.72, r) * vFade;
  if (cover <= 0.003) discard;
  vec2 bent = p * (0.35 + 0.65 * r * r);
  vec2 seen = clamp(vMiddle - (vRight * bent.x + vUpward * bent.y) * LENS, vec2(0.002), vec2(0.998));
  // Outside it lies the road, not the dark cabin that the picture has in its place.
  vec4 behind = textureLod(tSoft, seen, 1.5);
  vec4 straight = textureLod(tSoft, vMiddle, 2.5);
  vec3 color = toLinear(mix(straight.rgb, behind.rgb, smoothstep(0.5, 1.0, behind.a)));
  // It gathers light from all around: some comes out at its lower edge, the sky's and the lamps' overhead.
  vec3 around = toLinear(textureLod(tSoft, vec2(vMiddle.x, max(vMiddle.y, 0.62)), 5.0).rgb);
  // The rim turns so far that less light comes through it.
  color *= mix(1.25, 0.55, smoothstep(0.5, 1.0, r));
  color += (around + 0.02) * 2.6 * smoothstep(0.55, 0.0, length((p - vec2(0.0, -0.5)) * vec2(0.75, 1.3)));
  // Each lamp behind shows as a small bright point in it, and one straight behind makes all of it shine.
  color += lightAt(seen) * 2.0 + glowAt(vMiddle) * 0.8 * (1.0 - 0.5 * r);
  gl_FragColor = vec4(toDisplay(color), cover * 0.92);
}
`;

const WIPER_VERTEX_GLSL = /* glsl */ `
uniform mat4 uBody;
varying vec3 vCarPos;
varying vec3 vCarNormal;
void main() {
  vCarPos = position;
  vCarNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const WIPER_GLSL = /* glsl */ `
${LIGHTING_GLSL}
${VEHICLE_GLSL}
uniform mat4 uBody;
varying vec3 vCarPos;
varying vec3 vCarNormal;
void main() {
  vec3 worldPos = (uBody * vec4(vCarPos, 1.0)).xyz;
  vec3 n = normalize(mat3(uBody) * vCarNormal);
  vec3 v = normalize(cameraPosition - worldPos);
  if (dot(n, v) < 0.0) n = -n;
  VehicleSurface rubber = plainSurface(TRIM_ALBEDO, 0.0, TRIM_ROUGHNESS, n);
  rubber.layer = TRIM_SHEEN;
  vec3 color = environmentLight(rubber, n, v, 1.0, worldPos, vCarPos.y) + sunLight(rubber, n, v, sunShadow(worldPos));
  if (uNight > 0.0) {
    float weight = uNight * tunnelSkyVisibility(worldPos);
    for (int i = 0; i < uStreetLamps.length(); i++) color += lampLight(rubber, n, v, uStreetLamps[i].at.xyz - worldPos, uStreetLamps[i].color, uStreetLamps[i].at.w * weight);
  }
  gl_FragColor = finalColor(color, TAG_CAR);
}
`;

// ---------------------------------------------------------------------------------------------
// The wipers' shape: two strips with a ridge, each a list of [distance along the arm as a share, half its
// width, height over the glass], metres. The blade lies on the glass; the arm that carries it stands over it.

const BLADE = Object.freeze({ steps: 16, width: (t) => 0.0065 * Math.min(1, 12 * Math.min(t, 1 - t) + 0.25), height: 0.009, lift: 0.001 });
const ARM = Object.freeze({ steps: 8, width: (t) => (0.008 - 0.0045 * t) * Math.min(1, 8 * (1 - t) + 0.2), height: 0.007, lift: 0.011 });
const POINTS_ACROSS = 3;

function stripIndex(steps, first, index) {
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j + 1 < POINTS_ACROSS; j++) {
      const a = first + i * POINTS_ACROSS + j;
      index.push(a, a + 1, a + POINTS_ACROSS, a + 1, a + POINTS_ACROSS + 1, a + POINTS_ACROSS);
    }
  }
}

/** The wipers of a car as one geometry; pose(travel) bends them onto the glass where they stand. */
export function wiperGeometry(shape, arms) {
  const index = [];
  const strips = arms.flatMap((arm) => [
    { arm, ...BLADE, from: arm.from, to: arm.to },
    { arm, ...ARM, from: 0, to: arm.from + 0.55 * (arm.to - arm.from) },
  ]);
  let count = 0;
  for (const { steps } of strips) {
    stripIndex(steps, count, index);
    count += (steps + 1) * POINTS_ACROSS;
  }
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const normal = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position).setAttribute('normal', normal).setIndex(index);
  const at = [];
  function pose(travel) {
    let vertex = 0;
    for (const { arm, steps, width, height, lift, from, to } of strips) {
      const angle = armAngle(arm, travel);
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const out = shape.normal(arm.pivot[0] - cos * 0.5 * to, arm.pivot[1] + sin * 0.5 * to);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const reach = from + (to - from) * t;
        for (let j = 0; j < POINTS_ACROSS; j++, vertex++) {
          const side = (j - 1) * width(t);
          const over = lift + (j === 1 ? height : 0);
          shape.place(arm.pivot[0] - cos * reach + sin * side, arm.pivot[1] + sin * reach + cos * side, at);
          position.setXYZ(vertex, at[0] + out[0] * over, at[1] + out[1] * over, at[2] + out[2] * over);
        }
      }
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  return { geometry, pose };
}

/** The glass itself as a grid, with each corner's place on it in aGlass. */
function filmGeometry(shape) {
  const position = [];
  const glass = [];
  const index = [];
  for (let row = 0; row <= FILM_ROWS; row++) {
    const y = (shape.height * row) / FILM_ROWS;
    for (let column = 0; column <= FILM_COLUMNS; column++) {
      const x = shape.half(y) * (1 - (2 * column) / FILM_COLUMNS);
      position.push(...shape.place(x, y));
      glass.push(x, y);
      if (row === FILM_ROWS || column === FILM_COLUMNS) continue;
      const a = row * (FILM_COLUMNS + 1) + column;
      index.push(a, a + 1, a + FILM_COLUMNS + 1, a + 1, a + FILM_COLUMNS + 2, a + FILM_COLUMNS + 1);
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    .setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 2))
    .setIndex(index);
}

/**
 * `wipers` is a mesh for the car's body frame, whose world matrix is `bodyMatrix` (kept by reference). Used
 * only from the driver's seat: setCar() for each car, update() while time passes, then render() each frame.
 */
export function createWindscreen(renderer, fullscreen, { bodyMatrix }) {
  let shape = null;
  let arms = [];
  let rain = null;
  let pose = () => {};
  let most = 0;
  let isStale = true;
  const motion = createWipers();
  const point = [];

  const target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const soft = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  for (const { texture } of [target, soft]) texture.colorSpace = THREE.NoColorSpace;

  const picture = {
    tColor: { value: null },
    tDepth: { value: null },
    tSoft: { value: soft.texture },
    tBloom: { value: null },
    tGlow: { value: null },
    uNearFar: { value: new THREE.Vector2() },
    uTexel: { value: new THREE.Vector2() },
    uAspect: { value: 1 },
    uToClip: { value: new THREE.Matrix4() },
  };
  const vectors = (Type, count) => Array.from({ length: count }, () => new Type());
  const filmUniforms = {
    ...picture,
    uEye: { value: new THREE.Vector3() },
    uOutward: { value: new THREE.Vector3() },
    uArm: { value: vectors(THREE.Vector4, ARMS) },
    uSwing: { value: vectors(THREE.Vector4, ARMS) },
    uWet: { value: 0 },
    uSimple: { value: false },
    uScreenAt: { value: vectors(THREE.Vector3, 2) },
    uScreenLight: { value: new THREE.Color() },
  };
  const copyMaterial = createFullscreenMaterial({ fragmentShader: COPY_GLSL, uniforms: { tColor: picture.tColor } });
  const softMaterial = createFullscreenMaterial({ fragmentShader: SOFTEN_GLSL, uniforms: { tColor: picture.tColor, uTexel: picture.uTexel } });

  const overPicture = { depthTest: false, depthWrite: false, side: THREE.DoubleSide };
  const film = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    name: 'windscreenFilm', uniforms: withShared(filmUniforms), vertexShader: FILM_VERTEX_GLSL, fragmentShader: FILM_GLSL, ...overPicture,
  }));
  const beads = new THREE.InstancedBufferGeometry();
  beads.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)).setIndex([0, 1, 2, 0, 2, 3]);
  const drops = new THREE.Mesh(beads, new THREE.ShaderMaterial({
    name: 'windscreenDrops',
    uniforms: withShared({ ...picture, uUpGlass: { value: new THREE.Vector3() } }),
    vertexShader: DROP_VERTEX_GLSL,
    fragmentShader: DROP_GLSL,
    ...overPicture,
    transparent: true,
    // The tag in alpha goes toward the car's 0 where a drop is, so that motion blur leaves it alone.
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  }));
  film.frustumCulled = drops.frustumCulled = false;
  drops.renderOrder = 1;
  const scene = new THREE.Scene().add(film, drops);
  // The shaders place everything themselves.
  const camera = new THREE.Camera();

  const wipers = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    name: 'wipers', uniforms: withShared({ ...createEnvironmentUniforms(), uBody: { value: bodyMatrix } }), vertexShader: WIPER_VERTEX_GLSL, fragmentShader: WIPER_GLSL, side: THREE.DoubleSide,
  }));
  wipers.name = 'wipers';
  wipers.visible = false;
  wipers.frustumCulled = false;

  let numbers = null;
  function makeRoom(count) {
    if (!shape || (rain && count === most)) return;
    most = count;
    rain = createRaindrops(shape, most);
    numbers = new THREE.InstancedInterleavedBuffer(new Float32Array(most * NUMBERS_PER_DROP), NUMBERS_PER_DROP, 1).setUsage(THREE.DynamicDrawUsage);
    beads.setAttribute('aDrop', new THREE.InterleavedBufferAttribute(numbers, 4, 0));
    beads.setAttribute('aState', new THREE.InterleavedBufferAttribute(numbers, 4, 4));
    beads.instanceCount = 0;
  }

  function writeDrops() {
    const { x, y, radius, fade, vx, vy, seed, moved } = rain.drops;
    const { array } = numbers;
    let last = 0;
    for (let i = 0; i < most; i++) {
      const at = i * NUMBERS_PER_DROP;
      array[at + 3] = radius[i];
      if (radius[i] <= 0) continue;
      last = i + 1;
      if (moved[i]) {
        shape.place(x[i], y[i], point);
        array.set(point, at);
        array[at + 7] = seed[i];
      }
      array[at + 4] = vx[i];
      array[at + 5] = vy[i];
      array[at + 6] = fade[i];
    }
    beads.instanceCount = last;
    numbers.clearUpdateRanges();
    numbers.addUpdateRange(0, last * NUMBERS_PER_DROP);
    numbers.needsUpdate = true;
  }

  function step(dt, { rain: amount, speed }) {
    const { travel, previous } = motion.update(dt, amount);
    rain.update(dt, { rain: amount, speed, arms, travel, previous });
  }

  return {
    wipers,
    /** Fits the glass to a garage car: its cockpit's fit, and where its screens are (cockpitGeometry.js). */
    setCar(fit, screenLights) {
      shape = null;
      wipers.visible = false;
      if (fit.open) return;
      shape = windscreenShape(fit);
      arms = wiperLayout(shape, fit.wipers);
      rain = null;
      isStale = true;
      motion.reset();
      film.geometry.dispose();
      film.geometry = filmGeometry(shape);
      wipers.geometry.dispose();
      ({ geometry: wipers.geometry, pose } = wiperGeometry(shape, arms));
      pose(0);
      filmUniforms.uOutward.value.fromArray(shape.normal(fit.eye[0], shape.height / 2));
      const [low, high] = [shape.place(0, 0), shape.place(0, shape.height)];
      drops.material.uniforms.uUpGlass.value.set(0, high[1] - low[1], high[2] - low[2]).normalize();
      screenLights.forEach(({ at }, i) => filmUniforms.uScreenAt.value[i].copy(at));
      filmUniforms.uArm.value.forEach((arm, i) => {
        const { pivot, from, to } = arms[i] ?? { pivot: [0, 0], from: 0, to: 0 };
        arm.set(...pivot, from, to);
      });
    },
    /** Whether the car has a windscreen at all. */
    isThere: () => shape !== null,
    /** Without this the rain and the wipers would go on where they were when the driver last sat here. */
    leave() {
      isStale = true;
      wipers.visible = false;
    },
    /** rain: 0..1 as it falls on the car; speed: m/s; low: on the low quality tier. */
    update(dt, weather, low = false) {
      makeRoom(low ? MOST_DROPS_LOW : MOST_DROPS);
      wipers.visible = true;
      if (isStale) {
        isStale = false;
        rain.clear();
        motion.reset();
        if (weather.rain > 0) for (let t = 0; t < HEAD_START; t += 1 / 30) step(1 / 30, weather);
      }
      const { travel } = motion.state;
      step(dt, weather);
      if (motion.state.travel !== travel) pose(motion.state.travel);
      writeDrops();
      filmUniforms.uWet.value = weather.rain;
      filmUniforms.uSwing.value.forEach((swing, i) => {
        if (arms[i]) swing.set(armAngle(arms[i], motion.state.travel), motion.state.pace, arms[i].park, arms[i].end);
      });
    },
    /** How far the wipers are and how fast they go, for their sound. */
    motion: motion.state,
    /**
     * Returns the picture with the glass over it. color and depth: the finished frame; bloom and glow: its
     * lamps, blurred, as post.js stores them; viewProj: the camera's, without jitter; eye: its place in car
     * space; screenLight: the light of the dashboard's screens (THREE.Color).
     */
    render({ color, depth, bloom, glow, viewProj, near, far, eye, screenLight, width, height, low }) {
      target.setSize(width, height);
      soft.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
      picture.tColor.value = color;
      picture.tDepth.value = depth;
      picture.tBloom.value = bloom;
      picture.tGlow.value = glow;
      picture.uNearFar.value.set(near, far);
      picture.uTexel.value.set(1 / width, 1 / height);
      picture.uAspect.value = width / height;
      // Multiplied out here in 64 bits: see cockpit.js.
      picture.uToClip.value.multiplyMatrices(viewProj, bodyMatrix);
      filmUniforms.uEye.value.copy(eye);
      filmUniforms.uScreenLight.value.copy(screenLight).multiplyScalar(REFLECTED * sharedUniforms.uExposure.value);
      filmUniforms.uSimple.value = low;
      drops.visible = Boolean(rain) && beads.instanceCount > 0;
      if (drops.visible) fullscreen.render(renderer, softMaterial, soft);
      fullscreen.render(renderer, copyMaterial, target);
      const { autoClear } = renderer;
      renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = autoClear;
      return target.texture;
    },
  };
}

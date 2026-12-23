import * as THREE from 'three';
import { TRAFFIC_TYPES } from '../game/trafficTypes.js';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { VEHICLE_GLSL, createEnvironmentUniforms, setEnvironment } from '../render/vehicleGlsl.js';
import { coarsen } from './vehicleDetail.js';

/**
 * The cars in the car parks beside the freeway: the traffic's own models, standing still with their
 * lamps off. The city's plan says where they stand (cityLots.js); this file chooses which cars they are
 * and draws the ones in view.
 */

/** How common each model is, and each paint: mostly white, silver, grey and black, a few red and blue. */
const MODELS = { suv: 38, electric: 30, pickup: 18, 'm4-coupe': 6, van: 8 };
const PAINTS = [
  ['#dfe1e0', 24], ['#a9aeb2', 15], ['#767c82', 12], ['#3b4046', 14], ['#0c0e11', 20],
  ['#7b1518', 6], ['#1d3559', 6], ['#a99b80', 2], ['#21392e', 1],
];
const VAN_PAINTS = [['#dadcdb', 9], ['#8d949b', 2], ['#1b3a63', 1]];

/** Nearer than FAR a car is drawn; it dissolves over the last metres, where it is some five pixels tall. */
const FAR = 460;
const FADE = 80;
/** Metres from the eye at which each copy takes over, and the size of the details it leaves out. */
const LEVELS = [{ from: 0 }, { from: 105, cell: 0.13 }, { from: 230, cell: 0.3 }];
/** Models with fewer triangles than this are drawn the same at any distance. */
const LIGHT = 2500;
/** The most cars of one model and level that may be in view. */
export const CAPACITY = 128;
/** Radius of a sphere round the longest of them. */
const RADIUS = 3.2;

/** Height of a car park's lamps; cityLots.js raises them, and the ground's pools of light belong to them. */
export const LOT_LAMP_HEIGHT = 8.6;

function weighted(list, share) {
  let left = share * list.reduce((sum, [, weight]) => sum + weight, 0);
  return (list.find(([, weight]) => (left -= weight) < 0) ?? list.at(-1))[0];
}

const fraction = (value) => value - Math.floor(value);

/**
 * A car for one bay. `x`, `z` is the middle of the bay, `heading` the way its nose points, and
 * `lamp` [x, z] the nearest lamp. The two `draws` (0 to 1) decide everything else about it.
 */
export function parkCar({ x, y, z, heading, lamp }, [first, second]) {
  const model = weighted(Object.entries(MODELS), first);
  const paint = weighted(model === 'van' ? VAN_PAINTS : PAINTS, second);
  // Nobody parks quite straight or quite in the middle.
  const [askew, forth, aside] = [first * 977, second * 991, first * 1709].map((value) => fraction(value) - 0.5);
  const [ahead, right] = [forth * 0.6, aside * 0.24];
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  return { model, paint, x: x + sin * ahead - cos * right, y, z: z + cos * ahead + sin * right, heading: heading + askew * 0.09, lamp };
}

const vertexShader = /* glsl */ `
attribute float role;
attribute vec3 paint;
attribute vec2 lamp;
varying float vPart, vFade;
varying vec3 vPaint, vWorld, vNormal, vToLamp;
varying float vHeight;
void main() {
  vHeight = position.y;
  vWorld = (instanceMatrix * vec4(position, 1.0)).xyz;
  vNormal = mat3(instanceMatrix) * normal;
  vPart = role;
  vPaint = paint;
  vec3 middle = instanceMatrix[3].xyz;
  vToLamp = vec3(lamp.x, middle.y + ${LOT_LAMP_HEIGHT.toFixed(1)}, lamp.y) - vWorld;
  vFade = (${FAR.toFixed(1)} - distance(middle, cameraPosition)) / ${FADE.toFixed(1)};
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${VEHICLE_GLSL}
varying float vPart, vFade;
varying vec3 vPaint, vWorld, vNormal, vToLamp;
varying float vHeight;
void main() {
  if (vFade < fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
  vec3 N = normalize(vNormal), V = normalize(cameraPosition - vWorld);
  // The roles of the traffic's parts (fleet.js), with every lamp switched off. The rest is trim.
  int part = int(vPart + 0.5);
  vec3 base = TRIM_ALBEDO;
  float metallic = 0.0, rough = TRIM_ROUGHNESS;
  if (part == 1) { base = vec3(0.005, 0.006, 0.007); rough = 0.03; }
  if (part == 3) { base = vec3(0.034); rough = 0.8; }
  if (part == 4) { base = vec3(0.42, 0.44, 0.46); metallic = 1.0; rough = 0.36; }
  if (part == 5) { base = vec3(0.2, 0.008, 0.008); rough = 0.12; }
  if (part == 6) { base = vec3(0.42, 0.43, 0.44); rough = 0.1; }
  if (part == 7) { base = vec3(0.4, 0.14, 0.02); rough = 0.2; }
  if (part == 8) { base = vec3(0.039, 0.036, 0.031); rough = 0.8; }
  if (part == 10) base = vec3(0.61, 0.65, 0.68);
  if (part == 12) { base = vec3(0.75, 0.78, 0.78); metallic = 1.0; rough = 0.04; }
  if (part == 13) { base = vec3(0.6, 0.6, 0.62); metallic = 1.0; rough = 0.14; }
  VehicleSurface painted = paintSurface(vPaint, 0.35, 1.0, 0.05, N);
  VehicleSurface surface = plainSurface(base, metallic, rough, N);
  if (part == 1) surface.f0 = TINTED_GLASS_F0;
  if (part == 2) surface.layer = TRIM_SHEEN;
  if (part == 0) surface = painted;

  float shadow = dot(N, uSunDir) > 0.0 ? sunShadow(vWorld) : 1.0;
  vec3 color = environmentLight(surface, N, V, groundOcclusion(vHeight), vWorld, vHeight) + sunLight(surface, N, V, shadow);
  if (uNight > 0.0) {
    // As bright as the pool that the ground shows below the lamp (facadeMaterial.js).
    float distanceSquared = dot(vToLamp, vToLamp);
    vec3 toLamp = vToLamp * inversesqrt(distanceSquared);
    color += directLight(surface, N, V, toLamp, LAMP_MIN_ALPHA) * vec3(1.0, 0.8, 0.56) * uNight * 2.0 * ${(LOT_LAMP_HEIGHT ** 2).toFixed(1)} / distanceSquared;
  }
  gl_FragColor = finalColor(applyFog(color, vWorld), TAG_WORLD);
}`;

/** Darkens the ground below a car, where neither the sky nor a lamp reaches. */
function contactShadows(capacity) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    vertexShader: /* glsl */ `
      varying vec2 vPlace;
      void main() {
        vPlace = position.xz;
        gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vPlace;
      void main() {
        // 1 is the car's outline; the quad reaches a little farther.
        vec2 inside = 1.0 - smoothstep(vec2(0.72, 0.86), vec2(1.3, 1.12), abs(vPlace));
        gl_FragColor = vec4(vec3(0.0), 0.72 * inside.x * inside.y);
      }`,
  });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2), material, capacity);
  mesh.name = 'Parked cars, shade';
  mesh.frustumCulled = false;
  mesh.count = 0;
  return mesh;
}

/**
 * `cars` come from parkCar(); `shapes` maps the name of a model to its geometry, and cars of a model
 * it does not have are left out. `probe` is what the paint and the glass reflect. Drawn only for the
 * eye: the cars stand behind the barriers, out of sight of the wet road and too far off to show in the
 * player's paint.
 */
export function createParkedCars(cars, shapes, probe) {
  const group = new THREE.Group();
  group.name = 'Parked cars';
  const environment = createEnvironmentUniforms();
  setEnvironment(environment, probe.texture, probe);
  const material = new THREE.ShaderMaterial({ uniforms: withShared(environment), vertexShader, fragmentShader });

  const levelsOf = new Map();
  for (const model of Object.keys(MODELS)) {
    if (!shapes.has(model)) continue;
    const forms = [shapes.get(model)];
    for (const { cell } of LEVELS.slice(1)) {
      const finer = forms.at(-1);
      if ((finer.index ?? finer.attributes.position).count / 3 < LIGHT) break;
      forms.push(coarsen(finer, cell));
    }
    levelsOf.set(model, forms.map((form) => partMesh(form, model)));
  }
  const meshes = [...levelsOf.values()].flat();
  const shade = contactShadows(CAPACITY * 3);
  group.add(shade, ...meshes);

  /** One instanced mesh of a shape, whose vertices it shares. */
  function partMesh(shape, model) {
    const geometry = new THREE.BufferGeometry().setIndex(shape.index);
    for (const name of ['position', 'normal', 'role']) geometry.setAttribute(name, shape.attributes[name]);
    for (const [name, size] of [['paint', 3], ['lamp', 2]]) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    mesh.name = 'Parked ' + model;
    mesh.frustumCulled = false;
    mesh.count = 0;
    return mesh;
  }

  const dummy = new THREE.Object3D();
  function matrixAt([x, y, z], heading, [wide, long]) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, heading, 0);
    dummy.scale.set(wide, 1, long);
    dummy.updateMatrix();
    return dummy.matrix.clone();
  }
  const standing = cars.filter(({ model }) => shapes.has(model)).map(({ model, paint, x, y, z, heading, lamp }) => {
    const { halfX, halfZ } = TRAFFIC_TYPES[model];
    return {
      levels: levelsOf.get(model),
      bounds: new THREE.Sphere(new THREE.Vector3(x, y + 0.8, z), RADIUS),
      matrix: matrixAt([x, y, z], heading, [1, 1]),
      shadeMatrix: matrixAt([x, y + 0.03, z], heading, [halfX, halfZ]),
      paint: new THREE.Color(paint),
      lamp,
    };
  });

  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const lastView = new THREE.Matrix4();
  /** Picks the cars that `camera` sees. Once per frame, after it has moved. */
  function update(camera) {
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (view.equals(lastView)) return; // Paused or parked: the same cars as before.
    lastView.copy(view);
    frustum.setFromProjectionMatrix(view);
    for (const mesh of [shade, ...meshes]) mesh.count = 0;
    for (const { levels, bounds, matrix, shadeMatrix, paint, lamp } of standing) {
      const away = bounds.center.distanceToSquared(camera.position);
      if (away > FAR * FAR || !frustum.intersectsSphere(bounds)) continue;
      const wanted = LEVELS.findLastIndex(({ from }) => away >= from * from);
      const mesh = levels[Math.min(wanted, levels.length - 1)];
      if (mesh.count === CAPACITY) continue;
      const i = mesh.count++;
      mesh.setMatrixAt(i, matrix);
      paint.toArray(mesh.geometry.attributes.paint.array, i * 3);
      mesh.geometry.attributes.lamp.setXY(i, ...lamp);
      // Farther off the ground between the cars is hidden behind them.
      if (wanted < LEVELS.length - 1 && shade.count < shade.instanceMatrix.count) shade.setMatrixAt(shade.count++, shadeMatrix);
    }
    for (const mesh of meshes) {
      const { paint, lamp } = mesh.geometry.attributes;
      for (const attribute of [mesh.instanceMatrix, paint, lamp]) if (mesh.count) attribute.needsUpdate = true;
    }
    if (shade.count) shade.instanceMatrix.needsUpdate = true;
  }

  return {
    group,
    update,
    setEnvMap(texture, next) {
      setEnvironment(environment, texture, next);
    },
  };
}

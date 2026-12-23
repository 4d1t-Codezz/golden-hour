import * as THREE from 'three';
import { LAMP_ROW } from '../render/nightLights.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { pavementUniforms } from './pavement.js';
import { LAMP_POSTS } from './lampPosts.js';
import { BARRIER_LENGTH, FINISH, PARTS as PLAIN_PARTS } from './roadsideParts.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';

const PARTS = Object.freeze({ ...PLAIN_PARTS, ...LAMP_POSTS });

/** Side of the square cells that instances are gathered in, small enough to cull and fade well. */
const CELL = 310;
/** Parts drawn at any distance are few and simple: larger cells save draw calls. */
const WIDE_CELL = 4 * CELL;
const UP = new THREE.Vector3(0, 1, 0);

const vertexShader = /* glsl */ `
attribute float finish;
uniform int uPass;
// Close enough to every window and render scale for judging what is thinner than a pixel.
const float SCREEN_HEIGHT = 1100.0;
// Where the part stands among the street lamps: metres along the freeway (negative for the bridges
// that cross it), which way it points along it (1, -1, or 0 if across), and metres right of the
// centre line, counted as if no ramp pushed the lamps outward.
// Station, or for anything not beside the road -1 minus its station; which way it faces; lateral.
attribute vec3 station;
// Radius of a pipe in the part's own units.
attribute float thickness;
varying vec3 vWorld, vNormal, vTint;
// The part's own frame, unturned: metres across it, above its foot and along it.
varying vec3 vLocal, vLocalNormal;
varying float vFinish, vStation;
// Position and normal in the road's frame; see streetLightGlsl.js.
varying vec3 vRoad, vRoadNormal;
// How much of its drawn width a thin pipe really fills.
varying float vCover;
void main() {
  mat4 placed = modelMatrix * instanceMatrix;
  vec3 scale = vec3(length(placed[0].xyz), length(placed[1].xyz), length(placed[2].xyz));
  vec4 world = placed * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(placed) * (normal / (scale * scale)));
  vCover = 1.0;
  if (finish == ${FINISH.PIPE.toFixed(1)} && uPass != 2) {
    // A pipe thinner than a pixel breaks into flickering dashes. It is drawn one pixel wide instead
    // and blended with what may lie behind it by as much as it was widened.
    float radius = thickness * scale.x;
    float pixel = 2.0 * distance(world.xyz, cameraPosition) / (projectionMatrix[1][1] * SCREEN_HEIGHT);
    float widened = max(radius, 0.6 * pixel);
    world.xyz += vNormal * (widened - radius);
    vWorld = world.xyz;
    vCover = radius / widened;
  }
  vTint = instanceColor;
  vLocal = position * scale;
  if (station.y < 0.0) vLocal.z = -vLocal.z;
  vLocalNormal = normal / scale;
  vFinish = finish;
  vStation = station.x;
  // A part's own x axis points left.
  vRoad = vec3(station.z - position.x * scale.x * station.y, vLocal.y, station.x + vLocal.z * abs(station.y));
  vRoadNormal = station.y == 0.0 ? vec3(0.0, 0.5 + 0.5 * vNormal.y, 0.0) : vec3(-normal.x * station.y, normal.y, normal.z * station.y);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}
${STREET_LIGHT_GLSL}
uniform sampler2D uConcreteDetail, uRoadWear;
varying vec3 vWorld, vNormal, vTint, vLocal, vLocalNormal;
varying vec3 vRoad, vRoadNormal;
varying float vFinish, vStation, vCover;

// Share of a pixel covered by a dark joint repeating every period metres.
float seams(float x, float period, float halfWidth, float pixel) {
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  float p = max(pixel, 1e-4);
  return (clamp(d + halfWidth, -0.5 * p, 0.5 * p) - clamp(d - halfWidth, -0.5 * p, 0.5 * p)) / p;
}

// Lens at this point of a part, or drop glass: what it looks like unlit, and the light it sends to the eye.
void lampGlass(bool bowl, vec3 n, vec3 view, float pixel, out vec3 color, out vec3 light) {
  // A median post carries two lamps; the one of the oncoming lanes is on its left.
  int row = vRoad.x > 0.0 ? ${LAMP_ROW.RIGHT} : vRoad.x > MEDIAN_POSTS ? ${LAMP_ROW.LEFT} : ${LAMP_ROW.ONCOMING};
  light = (vStation < 0.0 ? streetLampColor(-1.0 - vStation) : streetLamp(vStation, row)) * uNight;
  float down = -view.y;
  vec3 sheen = vec3(0.0);
  if (bowl) {
    // Prisms in the glass spread the light of the arc tube, brightest where the eye looks straight in.
    float prisms = mix(0.5 + 0.5 * cos(70.0 * atan(vLocalNormal.z, vLocalNormal.x)), 0.5, smoothstep(0.004, 0.012, pixel));
    color = vec3(0.4, 0.4, 0.38) * (0.75 + 0.5 * prisms);
    // By day the sky shines through the glass and in its rim.
    sheen = uSkyAmbient * (0.16 + 0.22 * prisms + 0.8 * pow(1.0 - max(dot(n, view), 0.0), 3.0));
    light *= 0.7 + 4.5 * pow(max(dot(n, view), 0.0), 4.0) * smoothstep(-0.3, 0.1, down);
  } else {
    // A grid of small lenses over dark board; far away only its mean is left.
    vec2 toLens = (fract(vLocal.xz / 0.07) - 0.5) * 0.07;
    float lens = mix(1.0 - smoothstep(0.017, 0.022, length(toLens)), 0.23, smoothstep(0.012, 0.035, pixel));
    color = mix(vec3(0.05), vec3(0.3), lens);
    light *= (0.02 + 4.2 * lens) * min(1.6 * (lanternBeam(down) + 0.6 * max(down, 0.0)) / (max(down, 0.0) + 0.08), 5.0);
  }
  light += sheen;
}

void main() {
  if (uPass == PASS_SHADOW) { gl_FragColor = vec4(1.0); return; }
  int finish = int(vFinish + 0.5);
  vec3 n = normalize(vNormal);
  vec3 view = normalize(cameraPosition - vWorld);
  // Pictures lie flat on whichever side of the part this is, running on from one part to the next.
  vec3 side = abs(vLocalNormal);
  vec3 at = vec3(vLocal.xy, vLocal.z + max(vStation, 0.0));
  bool level = side.y > max(side.x, side.z);
  vec2 face = level ? at.xz : side.x > side.z ? at.zy : at.xy;
  float upright = level ? 0.0 : 1.0;
  float pixel = length(fwidth(vWorld));
  vec3 color = vTint, extra = vec3(0.0);
  float occlusion = 0.9;

  if (finish == ${FINISH.LENS} || finish == ${FINISH.BOWL}) {
    lampGlass(finish == ${FINISH.BOWL}, n, view, pixel, color, extra);
  } else if (finish == ${FINISH.REFLECTOR}) {
    vec3 local = (uCarMatrixInv * vec4(vWorld, 1.0)).xyz;
    extra = vTint * (0.1 + 3.4 * uNight * headlightBeam(local));
    color *= 0.6;
  } else if (finish == ${FINISH.STEEL} || finish == ${FINISH.PIPE}) {
    float spangle = texture2D(uRoadWear, face / vec2(1.3, 1.9)).b - 0.5;
    // Rain leaves pale streaks down the zinc, and splash dulls its foot.
    float streaks = texture2D(uRoadWear, vec2(face.x / 0.61, vLocal.y / 9.0)).g - 0.5;
    color *= (1.0 + 0.35 * spangle + 0.5 * streaks) * mix(0.7, 1.0, smoothstep(0.9, 2.6, vLocal.y));
    vec3 reflected = reflect(-view, n);
    vec3 sky = mix(uGroundAmbient, mix(hazeColor(reflected), uSkyAmbient, smoothstep(0.0, 0.5, reflected.y)), smoothstep(-0.12, 0.12, reflected.y));
    extra = sky * (0.16 + 0.5 * pow(1.0 - max(dot(n, view), 0.0), 5.0));
    extra += uSunColor * 0.16 * pow(max(dot(reflected, uSunDir), 0.0), 24.0);
  } else {
    float detail = texture2D(uConcreteDetail, face * 0.47, texelBias()).r - 0.5;
    // Rain draws dirt down upright faces; the same streaks lie flat on top surfaces.
    float runoff = texture2D(uRoadWear, face / vec2(5.3, 23.0)).g - 0.5;
    float cloud = texture2D(uRoadWear, face / vec2(13.0, 9.0)).b - 0.5;
    color *= (1.0 + 0.55 * detail) * (1.0 + 0.55 * runoff * upright + 0.3 * cloud);
    if (finish == ${FINISH.CONCRETE}) {
      // Undersides stay dry and collect soot.
      color *= mix(1.0, 0.72, smoothstep(0.3, 0.9, -n.y));
    } else if (finish == ${FINISH.BARRIER}) {
      // Rubber and scrapes at bumper height, and road splash along the foot.
      float height = vLocal.y;
      float scuff = texture2D(uRoadWear, vec2(height / 1.9 + 0.13, at.z / 71.0)).g - 0.5;
      float scuffed = smoothstep(-0.05, 0.4, scuff + 0.6 * cloud) * smoothstep(0.1, 0.35, height) * (1.0 - smoothstep(0.45, 0.8, height));
      color *= 1.0 - 0.42 * scuffed;
      // Black lines where a tyre rode along the wall.
      float rub = texture2D(uRoadWear, vec2(height / 0.67 + 0.4, at.z / 29.0)).g - 0.5;
      color *= 1.0 - 0.6 * smoothstep(0.13, 0.27, rub + 0.25 * cloud) * smoothstep(0.12, 0.3, height) * (1.0 - smoothstep(0.5, 0.75, height)) * upright;
      color *= mix(0.72, 1.0, smoothstep(-0.05, 0.3 + 0.2 * runoff, height));
      // Water seeps from the open joints and stands on top, where mildew turns the concrete black.
      float toJoint = ${(BARRIER_LENGTH / 2).toFixed(1)} - abs(vLocal.z);
      color *= 1.0 - (0.34 + 0.8 * runoff) * exp(-toJoint * toJoint / 0.02);
      float mildew = smoothstep(-0.25, 0.35, cloud + 0.8 * runoff);
      color *= 1.0 - mix(0.4 * mildew * smoothstep(0.5, 1.0, height), 0.25 + 0.4 * mildew, 1.0 - upright);
    } else if (finish == ${FINISH.PANELS}) {
      // Retaining wall: cross-shaped precast panels with open joints and a rough cast face.
      float row = floor(face.y / 1.5);
      vec2 panel = vec2(face.x + 0.75 * mod(row, 2.0), face.y);
      float joint = max(seams(panel.y, 1.5, 0.011, pixel), seams(panel.x, 1.5, 0.011, pixel));
      float tone = hash21(vec2(floor(panel.x / 1.5 + 0.5), row)) - 0.5;
      color *= (1.0 + 0.12 * tone + 0.5 * detail) * (1.0 - 0.7 * joint);
    } else {
      // Sound wall: split-face block between smooth pilasters.
      float pilaster = 1.0 - smoothstep(0.19, 0.23, abs(fract(face.x / 5.0) - 0.5) * 5.0);
      vec2 block = vec2(face.x + 0.4 * mod(floor(face.y / 0.4), 2.0), face.y);
      float course = max(seams(block.y, 0.4, 0.009, pixel), seams(block.x, 0.8, 0.007, pixel));
      float tone = (hash21(floor(block / vec2(0.8, 0.4))) - 0.5) * (1.0 - smoothstep(0.1, 0.35, pixel));
      color *= mix((1.0 - 0.42 * course) * (1.0 + 0.16 * tone + 0.5 * detail), 1.12, pilaster);
    }
  }

  vec3 lit = shadeDiffuse(color, n, vWorld, occlusion) + extra;
  if (finish != ${FINISH.LENS} && finish != ${FINISH.BOWL}) {
    // Bridges hang above the lamps' beams; what reaches them comes off the road and their own lights.
    if (vStation < 0.0) {
      lit += color * streetLampColor(-1.0 - vStation) * 0.16 * uNight;
    } else if (vRoad.y > LAMP_HEIGHT - 0.5) {
      // Above the beams only what the bright road below throws back up arrives.
      lit += color * 0.12 * (0.5 - 0.5 * n.y) * streetLight(vec3(vRoad.x, 0.0, vRoad.z), vec3(0.0, 1.0, 0.0), 0.0);
    } else {
      // Lanterns throw their light over the road and keep it off their own poles.
      lit += color * (finish == ${FINISH.PIPE} ? 0.35 : 1.0) * streetLight(vRoad, normalize(vRoadNormal), 0.0);
    }
  }
  // Behind a pipe is either the sky or something darker; far away it must be lost against the sky.
  vec3 behind = hazeColor(-view) * mix(1.0, 0.5, smoothstep(0.08, 0.4, vCover));
  gl_FragColor = finalColor(mix(behind, applyFog(lit, vWorld), max(vCover, 0.25)), TAG_WORLD);
}`;

/**
 * Collects standard roadside parts (roadsideParts.js) and draws each kind with instancing, one draw
 * call per part and neighbourhood. `stationAt` finds the station of a place, for the lamps' colour.
 */
export function createRoadsideKit(stationAt = () => 0) {
  const cells = new Map();
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const size = new THREE.Vector3();

  function push(part, [station, facing, lateral], color) {
    const along = station < 0 ? -1 - stationAt(position.x, position.z) : station;
    const cell = PARTS[part].reach ? CELL : WIDE_CELL;
    const key = [part, Math.floor(position.x / cell), Math.floor(position.z / cell)].join('/');
    if (!cells.has(key)) cells.set(key, { part, items: [] });
    cells.get(key).items.push({ matrix: matrix.compose(position, quaternion, size).clone(), station: [along, facing, lateral], color: new THREE.Color(color) });
  }

  /** Stands `part` at a pose from the track, turned by `yaw` and stretched by `scale`. */
  function place(part, { x, y, z, heading }, { station = -1, lateral = 0, yaw = 0, pitch = 0, scale = [1, 1, 1], color = 0x8f8b82 } = {}) {
    position.set(x, y, z);
    quaternion.setFromEuler(euler.set(pitch, heading + yaw, 0, 'YXZ'));
    size.set(...scale);
    push(part, [station, station < 0 ? 0 : Math.round(Math.cos(yaw)), lateral], color);
  }

  /** A round bar from one point to another. */
  function bar(from, to, radius, { part = 'tube', station = -1, color = 0x8d9194 } = {}) {
    const direction = new THREE.Vector3().subVectors(to, from);
    const length = direction.length();
    position.addVectors(from, to).multiplyScalar(0.5);
    matrix.lookAt(direction, new THREE.Vector3(), Math.abs(direction.y) > length * 0.99 ? new THREE.Vector3(1, 0, 0) : UP);
    quaternion.setFromRotationMatrix(matrix);
    size.set(radius, radius, length);
    push(part, [station, 0, 0], color);
  }

  function finish() {
    const group = new THREE.Group();
    group.name = 'roadside';
    const material = new THREE.ShaderMaterial({ uniforms: withShared(pavementUniforms()), vertexShader, fragmentShader });
    const geometries = new Map();
    for (const { part, items } of cells.values()) {
      const { create, reach, small } = PARTS[part];
      if (!geometries.has(part)) geometries.set(part, create());
      const centre = new THREE.Vector3();
      for (const item of items) centre.add(position.setFromMatrixPosition(item.matrix));
      centre.divideScalar(items.length);
      const toCell = new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z);
      // The station is per instance, so each cell needs its own set of attributes over shared ones.
      const geometry = new THREE.BufferGeometry();
      const source = geometries.get(part);
      for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
      geometry.setAttribute('station', new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap((item) => item.station)), 3));
      const mesh = new THREE.InstancedMesh(geometry, material, items.length);
      mesh.name = part;
      items.forEach((item, i) => {
        mesh.setMatrixAt(i, matrix.multiplyMatrices(toCell, item.matrix));
        mesh.setColorAt(i, item.color);
      });
      if (!small) for (const layer of [LAYER.MIRROR, LAYER.PROBE, LAYER.SHADOW_CASTER]) mesh.layers.enable(layer);
      mesh.position.copy(centre);
      mesh.userData.reach = reach ?? Infinity;
      group.add(mesh);
    }
    return group;
  }
  return { place, bar, finish };
}

/**
 * Hides the cells of `roadside` (from finish()) whose parts are too small to see from `eye`. Once per
 * frame for every view of the scene: THREE.LOD would decide it again for each shadow and reflection.
 */
export function showNearCells(roadside, eye) {
  for (const cell of roadside.children) cell.visible = cell.position.distanceToSquared(eye) < cell.userData.reach ** 2;
}

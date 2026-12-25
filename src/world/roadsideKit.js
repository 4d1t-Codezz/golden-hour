import * as THREE from 'three';
import { LAMP_ROW } from '../render/nightLights.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { dataTexture, pavementUniforms } from './pavement.js';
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
// Radius of a pipe or height of a barrier, in the part's own units.
attribute float size;
varying vec3 vWorld, vNormal, vTint;
// The part's own frame, unturned: metres across it, above its foot and along it.
varying vec3 vLocal, vLocalNormal;
varying float vFinish, vStation, vSize;
// A whole number of the part's own, to draw its looks from.
varying float vPart;
// Metres below the head of a part that is one unit tall.
varying float vBelowHead;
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
    float radius = size * scale.x;
    float pixel = 2.0 * distance(world.xyz, cameraPosition) / (projectionMatrix[1][1] * SCREEN_HEIGHT);
    float widened = max(radius, 0.6 * pixel);
    world.xyz += vNormal * (widened - radius);
    vWorld = world.xyz;
    vCover = radius / widened;
  }
  vTint = instanceColor;
  vLocal = position * scale;
  vBelowHead = (1.0 - position.y) * scale.y;
  if (station.y < 0.0) vLocal.z = -vLocal.z;
  vLocalNormal = normal / scale;
  vFinish = finish;
  vSize = size;
  vStation = station.x;
  vPart = mod(floor(station.x) + 131.0 * floor(station.z), 1021.0);
  // A part's own x axis points left.
  vRoad = vec3(station.z - position.x * scale.x * station.y, vLocal.y, station.x + vLocal.z * abs(station.y));
  vRoadNormal = station.y == 0.0 ? vec3(0.0, 0.5 + 0.5 * vNormal.y, 0.0) : vec3(-normal.x * station.y, normal.y, normal.z * station.y);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}
${STREET_LIGHT_GLSL}
uniform sampler2D uConcreteDetail, uRoadWear, uBarrierFaces;
varying vec3 vWorld, vNormal, vTint, vLocal, vLocalNormal;
varying vec3 vRoad, vRoadNormal;
varying float vFinish, vStation, vSize, vPart, vCover, vBelowHead;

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
    light *= (0.02 + 4.2 * lens) * min(1.6 * (lanternBeam(down) + 1.2 * max(down, 0.0)) / (max(down, 0.0) + 0.08), 5.0);
  }
  light += sheen;
}

// Height of the break in the barriers' slope, and of the wall that bake-barrier.py drew, in metres.
const float SLOPE_BREAK = 0.255, DRAWN_HEIGHT = 1.06;
// Share of a casting's picture that shows its face; the rest is its top.
const float FACE_SHARE = 0.906;
const float CASTINGS = 8.0;

// Looks up the picture of a casting (see bake-barrier.py for its channels). along counts castings from
// one end of the wall to the other; height is in metres and wall the height of the whole.
vec4 castConcrete(float along, float height, float wall, bool level, float acrossTop) {
  float draw = hash21(vec2(vPart + 0.5, floor(along) + 3.0));
  float row = floor(draw * CASTINGS);
  float turned = fract(draw * 61.0);
  float drawn = height < SLOPE_BREAK ? height / DRAWN_HEIGHT
    : mix(SLOPE_BREAK / DRAWN_HEIGHT, 1.0, (height - SLOPE_BREAK) / (wall - SLOPE_BREAK));
  float up = level ? mix(FACE_SHARE + 0.012, 0.99, acrossTop) : clamp(drawn, 0.01, 0.995) * FACE_SHARE;
  // Every other casting is drawn standing on its head.
  if (mod(row, 2.0) > 0.5) up = 1.0 - up;
  vec2 uv = vec2(turned < 0.5 ? along : -along, (row + up) / CASTINGS);
  return vec4(texture2D(uBarrierFaces, uv, texelBias()).rgb, fract(draw * 397.0));
}

// Turns clean zinc into a guardrail: panels bolted over each other, rust that bleeds from their edges and
// bolts, and what tyres and bumpers left on them. Returns how much of its shine is left.
float weatherRail(inout vec3 color, float along, float height, float spangle, float pixel) {
  const float PANEL = 4.0, FOOT = 0.44, TALL = 0.31;
  float panel = floor(along / PANEL), at = along - panel * PANEL;
  float age = hash21(vec2(panel, 17.0));
  float up = (height - FOOT) / TALL;
  // The marks of a barrier's lower half, squeezed onto the rail.
  vec3 marks = castConcrete(along / ${BARRIER_LENGTH.toFixed(1)}, 0.12 + 0.45 * up, 1.06, false, 0.0).rgb;
  float runs = texture2D(uRoadWear, vec2(along / 5.3, height / 9.0)).g - 0.5;
  // The end of the panel in front, its shadow, and two columns of bolts beside it.
  float lap = seams(at - 0.16, PANEL, 0.012, pixel);
  vec2 bolt = vec2(abs(at - 0.08) - 0.045, (abs(abs(up - 0.5) - 0.27) - 0.1) * TALL);
  float bolts = 1.0 - smoothstep(0.012, 0.012 + max(pixel, 0.006), length(bolt));
  float toLap = at < 2.0 ? at : PANEL - at;
  float edge = max(smoothstep(0.16, 0.0, up), smoothstep(0.9, 1.0, up));
  float rust = age * smoothstep(0.25, 0.85, 0.6 * edge + 0.65 * exp(-toLap / 0.22) + 0.6 * runs + 0.4 * spangle);
  // Dust lies on what faces up, and the fold between the two waves stays dark.
  float toFold = (up - 0.5) / 0.09;
  float fold = exp(-toFold * toFold);
  color *= (0.6 + 0.3 * hash21(vec2(panel, 5.0))) * (1.0 - 0.35 * fold) * (1.0 + 0.3 * runs + 0.12 * spangle);
  color *= min(2.0 * marks.g, 1.3);
  color = mix(color, vec3(0.17, 0.075, 0.034) * (1.0 + 1.4 * spangle), 0.85 * rust);
  color *= (1.0 - 0.75 * lap) * (1.0 - 0.45 * bolts);
  // Old zinc is dull.
  return (1.0 - rust) * 0.6 * min(2.0 * marks.g, 1.0);
}

// Round piers are cast in steel forms: two half shells, bolted together and stacked. Water that gets
// past the joints of the deck runs down them, and traffic splashes and smokes the foot.
float roundPier() {
  float radius = length(vLocal.xz);
  float around = atan(vLocal.x, vLocal.z) * radius;
  float height = vLocal.y;
  float pixel = length(vec2(fwidth(vLocal.y), length(fwidth(vLocal.xz))));
  float pour = hash21(vec2(floor(height / 2.44), floor(vStation)));
  float seam = max(seams(height, 2.44, 0.014, pixel), seams(around, 3.1416 * radius, 0.01, pixel));
  float which = floor(vStation) + sign(vRoad.x) * 3.0;
  float runs = valueNoise(vec2(around * 2.6 + which, height * 0.13)) * 0.65 + valueNoise(vec2(around * 7.0, height * 0.3 + which)) * 0.35;
  float stain = smoothstep(0.36, 0.72, runs) * (0.25 + 0.75 * exp(-vBelowHead * 0.42));
  // Lime leaves a pale edge beside the darkest runs.
  float lime = smoothstep(0.3, 0.36, runs) * (1.0 - smoothstep(0.36, 0.44, runs)) * exp(-vBelowHead * 0.6);
  float foot = 1.0 - smoothstep(0.2, 1.1 + 1.3 * valueNoise(vec2(around * 1.7, which)), height);
  return (0.93 + 0.14 * pour) * (1.0 - 0.5 * seam) * (1.0 - 0.45 * stain) * (1.0 + 0.3 * lime) * (1.0 - 0.38 * foot);
}

// The beam across the piers is cast between plywood sheets, held by ties that leave holes, and
// streaked from the bearings of the girders on it.
float pierCap(vec2 face, float upright) {
  vec2 pixel = max(fwidth(face), vec2(1e-4));
  float sheet = seams(face.x, 2.44, 0.01, pixel.x);
  float tone = hash21(vec2(floor(face.x / 2.44 + 0.5), floor(vStation)));
  vec2 tie = vec2(abs(fract(face.x / 1.22) - 0.5) * 1.22, abs(vBelowHead - 0.42));
  float soft = max(pixel.x, pixel.y);
  float hole = (1.0 - smoothstep(0.03, 0.03 + 1.5 * soft, length(tie))) * min(1.0, 0.0009 / (soft * soft));
  float runs = valueNoise(vec2(face.x * 2.1 + floor(vStation), vBelowHead * 0.5)) * 0.6 + valueNoise(vec2(face.x * 8.0, vBelowHead)) * 0.4;
  float stain = smoothstep(0.42, 0.75, runs) * exp(-vBelowHead * 0.5);
  return mix(1.0, (0.92 + 0.16 * tone) * (1.0 - 0.45 * sheet) * (1.0 - 0.6 * hole) * (1.0 - 0.5 * stain), upright);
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
  // Zero under a tunnel's roof, where neither rain nor the light of the street lamps falls.
  float openSky = tunnelSkyVisibility(vWorld);

  if (finish == ${FINISH.LENS} || finish == ${FINISH.BOWL}) {
    lampGlass(finish == ${FINISH.BOWL}, n, view, pixel, color, extra);
  } else if (finish == ${FINISH.REFLECTOR}) {
    vec3 local = (uCarMatrixInv * vec4(vWorld, 1.0)).xyz;
    extra = vTint * (0.1 + 3.4 * uNight * headlightBeam(local));
    color *= 0.6;
  } else if (finish == ${FINISH.STEEL} || finish == ${FINISH.PIPE} || finish == ${FINISH.RAIL}) {
    float spangle = texture2D(uRoadWear, face / vec2(1.3, 1.9)).b - 0.5;
    float polish = 1.0;
    if (finish == ${FINISH.RAIL}) {
      polish = weatherRail(color, at.z, vLocal.y, spangle, pixel);
    } else {
      // Rain leaves pale streaks down the zinc, and splash dulls its foot.
      float streaks = texture2D(uRoadWear, vec2(face.x / 0.61, vLocal.y / 9.0)).g - 0.5;
      color *= 1.0 + 0.35 * spangle + 0.5 * streaks;
      if (finish == ${FINISH.PIPE}) color *= mix(0.7, 1.0, smoothstep(0.9, 2.6, vLocal.y));
    }
    vec3 reflected = reflect(-view, n);
    vec3 sky = mix(uGroundAmbient, mix(hazeColor(reflected), uSkyAmbient, smoothstep(0.0, 0.5, reflected.y)), smoothstep(-0.12, 0.12, reflected.y));
    extra = sky * (0.16 + 0.5 * pow(1.0 - max(dot(n, view), 0.0), 5.0));
    extra += uSunColor * 0.16 * pow(max(dot(reflected, uSunDir), 0.0), 24.0);
    extra *= polish;
  } else if (finish == ${FINISH.BARRIER} || finish == ${FINISH.PARAPET}) {
    // Barriers are one casting each; the parapets of a bridge run on for several.
    float along = finish == ${FINISH.BARRIER} ? vLocal.z / ${BARRIER_LENGTH.toFixed(1)} + 0.5 : at.z / ${BARRIER_LENGTH.toFixed(1)};
    vec4 casting = castConcrete(along, vLocal.y, vSize, level, clamp(vLocal.x * 5.0 + 0.5, 0.0, 1.0));
    float detail = texture2D(uConcreteDetail, face * 0.47, texelBias()).r - 0.5;
    color *= 2.0 * casting.r * (1.0 + 0.4 * detail) * (0.9 + 0.2 * casting.a);
    if (finish == ${FINISH.BARRIER}) {
      color *= 2.0 * casting.g;
      // No rain ever washes the soot off inside a tunnel.
      color *= mix(vec3(0.7, 0.67, 0.63), vec3(1.0), openSky);
    }
    color *= mix(vec3(1.0), vec3(1.07, 0.98, 0.82), casting.b);
  } else {
    float detail = texture2D(uConcreteDetail, face * 0.47, texelBias()).r - 0.5;
    // Rain draws dirt down upright faces; the same streaks lie flat on top surfaces.
    float runoff = texture2D(uRoadWear, face / vec2(5.3, 23.0)).g - 0.5;
    float cloud = texture2D(uRoadWear, face / vec2(13.0, 9.0)).b - 0.5;
    color *= (1.0 + 0.55 * detail) * (1.0 + 0.55 * runoff * upright + 0.3 * cloud);
    if (finish == ${FINISH.CONCRETE} || finish == ${FINISH.CAP} || finish == ${FINISH.COLUMN}) {
      // Undersides stay dry and collect soot.
      color *= mix(1.0, 0.72, smoothstep(0.3, 0.9, -n.y));
      if (finish == ${FINISH.COLUMN}) color *= roundPier();
      else if (finish == ${FINISH.CAP}) color *= pierCap(face, upright);
    } else if (finish == ${FINISH.TIMBER}) {
      // Pine posts, greyed by the sun and split along the grain. They share a colour with their steel rail.
      color = vec3(0.17, 0.142, 0.112) * (1.0 + 0.5 * detail) * (1.0 + 1.5 * runoff * upright) * mix(0.6, 1.0, smoothstep(-0.05, 0.3, vLocal.y));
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
      lit += color * streetLampColor(-1.0 - vStation) * 0.06 * uNight;
    } else if (vRoad.y > LAMP_HEIGHT - 0.5) {
      // Above the beams only what the bright road below throws back up arrives.
      lit += color * 0.12 * (0.5 - 0.5 * n.y) * streetLight(vec3(vRoad.x, 0.0, vRoad.z), vec3(0.0, 1.0, 0.0), 0.0) * openSky;
    } else {
      // Lanterns throw their light over the road and keep it off their own poles.
      lit += color * (finish == ${FINISH.PIPE} ? 0.35 : 1.0) * streetLight(vRoad, normalize(vRoadNormal), 0.0) * openSky;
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
    const material = new THREE.ShaderMaterial({ uniforms: withShared({ ...pavementUniforms(), uBarrierFaces: { value: dataTexture('road-barrier.jpg') } }), vertexShader, fragmentShader });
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
      if (!small) for (const layer of [LAYER.WET_MIRROR, LAYER.PROBE, LAYER.SHADOW_CASTER]) mesh.layers.enable(layer);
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

import * as THREE from 'three';
import { oncomingHeightAt } from '../game/traffic.js';
import { LAMP_ROW } from '../render/nightLights.js';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { EXIT_LENGTH, HOUSTON_EXITS, exitWidthAt } from './houstonExits.js';
import { PAVEMENT_GLSL, isConcreteAt, pavementUniforms } from './pavement.js';
import { LAMP_STREAKS_GLSL, NO_LAMPS, roadBend } from './lampStreaksGlsl.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';

/** Lateral edges (metres from the centre line) of the oncoming carriageway. */
export const ONCOMING = Object.freeze([-30, -16]);
/** Lateral edges of the frontage road, which swings gently toward and away from the freeway. */
export function frontageAt(s) {
  const left = 26 + 4 * Math.sin(s / 260);
  return [left, left + 8.8];
}

/** Which markings a strip carries. */
const KIND = { RAMP: 0, ONCOMING: 1, FRONTAGE: 2 };
const CHUNK_LENGTH = 600;

const vertexShader = /* glsl */ `
attribute vec2 travel;
// Width of the strip here, its KIND, and 1 where it is concrete.
attribute vec3 build;
// Metres from the freeway's centre line, and the width of its ramp at this station.
attribute vec2 beside;
attribute vec2 bend;
varying vec2 vBend;
varying vec2 vBeside;
varying vec3 vWorldPos;
varying vec2 vRoad;
varying vec2 vTravel;
varying vec3 vBuild;
void main() {
  vWorldPos = position;
  vRoad = uv;
  vTravel = travel;
  vBuild = build;
  vBeside = beside;
  vBend = bend;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}
${PAVEMENT_GLSL}
${STREET_LIGHT_GLSL}
${LAMP_STREAKS_GLSL}
uniform float uWetness;
uniform float uRain;
varying vec2 vBend;
varying vec2 vBeside;
varying vec3 vWorldPos;
varying vec2 vRoad;
varying vec2 vTravel;
varying vec3 vBuild;

vec2 dashes(float along, float footprint) {
  return markStripe(fract(along / 12.19) * 12.19, 1.53, 1.53, footprint);
}

void main() {
  vec2 world = vWorldPos.xz;
  float across = vRoad.x, along = vRoad.y, width = vBuild.x;
  vec2 pixel = max(vec2(fwidth(across), abs(dot(dFdx(world), vTravel)) + abs(dot(dFdy(world), vTravel))), vec2(1e-4));
  int kind = int(vBuild.y + 0.5);
  bool concrete = vBuild.z > 0.5;
  vec2 white, yellow = vec2(0.0);
  // Distance from the middle of the lane nearest the reference edge, for the wear under traffic.
  float fromFirstLane;
  if (kind == ${KIND.RAMP}) {
    float fromRight = width - across;
    fromFirstLane = fromRight - 2.1;
    white = markStripe(fromRight, 0.25, 0.07, pixel.x);
    if (width > 5.0) white = joinMarks(white, crossMarks(markStripe(fromRight, 3.95, 0.07, pixel.x), dashes(along, pixel.y)));
    // Chevrons fill the gore between the ramp and the through lanes.
    if (width > 6.6 && across > 0.4 && across < width - 4.2) {
      vec2 chevron = markStripe(fract((along - across * 2.0) / 6.0) * 6.0, 3.0, 0.42, pixel.y + pixel.x);
      // Measured along the road, which these stripes cross at a slant.
      white = joinMarks(white, vec2(chevron.x, chevron.y * 0.447));
    }
  } else if (kind == ${KIND.ONCOMING}) {
    fromFirstLane = across - 3.5;
    vec2 lanes = joinMarks(markStripe(across, 5.35, 0.07, pixel.x), markStripe(across, 9.05, 0.07, pixel.x));
    white = joinMarks(markStripe(across, 1.65, 0.07, pixel.x), crossMarks(lanes, dashes(along, pixel.y)));
    yellow = markStripe(across, 12.75, 0.07, pixel.x);
  } else {
    fromFirstLane = across - 2.4;
    white = joinMarks(markStripe(width - across, 0.3, 0.06, pixel.x), crossMarks(markStripe(across, width * 0.5, 0.06, pixel.x), dashes(along, pixel.y)));
    yellow = markStripe(across, 0.3, 0.06, pixel.x);
  }
  float edge = min(across, width - across);
  Pavement p = layPavement(world, vec2(fromFirstLane, along), pixel, concrete, smoothstep(0.2, 1.4, edge), 0.0);
  addDebris(p, 1.0 - smoothstep(0.0, 1.1, edge));
  float paint = paintMarking(p, yellow.x > white.x ? YELLOW_PAINT : WHITE_PAINT, joinMarks(white, yellow), vRoad, pixel);
  vec3 albedo = p.albedo * soakedTone(concrete, paint, uWetness);
  vec3 n = normalize(vec3(-p.slope.x * 0.42, 1.0, -p.slope.y * 0.42));
  vec3 color = shadeDiffuse(albedo, n, vWorldPos, 0.93);
  // There is no planar mirror out here, so a wet road shows the plain sky.
  vec3 view = normalize(cameraPosition - vWorldPos);
  float mirrored = 0.62 * envBRDF(mix(0.04, 0.02, uWetness), mix(p.roughness, 0.3, uWetness), max(view.y, 1e-3));
  color = mix(color, analyticSkyReflection(reflect(-view, vec3(0.0, 1.0, 0.0))), mirrored);
  color += albedo * streetLight(vec3(vBeside.x, 0.0, along), vec3(0.0, 1.0, 0.0), vBeside.y);
  if (kind == ${KIND.ONCOMING} && uNight > 0.0 && uPass == PASS_MAIN) {
    // As on our own side, from the one row that hangs over these lanes.
    LampRows lamps = LampRows(LAMP_SPACING, 0.0, LAMP_HEIGHT, ivec2(${LAMP_ROW.ONCOMING}, ${NO_LAMPS}));
    float film = mix(0.44, 0.26, uWetness) - 0.13 * uRain;
    color += lampStreaks(lamps, vTravel, vBend, n, view, vec2(vBeside.x - ONCOMING_LAMPS, along), film, mix(0.04, 0.02, uWetness))
      * uNight * tunnelSkyVisibility(vWorldPos) * (1.0 + 1.2 * uRain);
  }
  gl_FragColor = finalColor(applyFog(color, vWorldPos), TAG_WORLD);
}`;

/**
 * The oncoming carriageway, the frontage road and the exit ramps, together in stretches that can be
 * culled. The ramps share the track's lateral projection, so their grade meets the main road.
 */
export function createSideRoads(track) {
  const group = new THREE.Group();
  const material = new THREE.ShaderMaterial({ uniforms: withShared(pavementUniforms()), vertexShader, fragmentShader });

  for (let start = 0; start < track.length; start += CHUNK_LENGTH) {
    const end = Math.min(track.length, start + CHUNK_LENGTH);
    const data = { position: [], uv: [], travel: [], build: [], beside: [], bend: [] };
    const indices = [];

    function strip(from, to, edges, kind) {
      const rings = Math.ceil((to - from) / 4);
      for (let i = 0; i <= rings; i++) {
        const s = from + ((to - from) * i) / rings;
        const [left, right] = edges(s);
        const width = right - left;
        const bends = roadBend(track, Math.round(s / track.spacing) % track.count);
        for (const [edge, across] of [[left, 0], [right, width]]) {
          const p = track.lanePose(s, edge);
          const y = kind === KIND.RAMP ? p.y + 0.007 : oncomingHeightAt(track, s);
          data.position.push(p.x, y, p.z);
          data.uv.push(across, s);
          data.travel.push(Math.sin(p.heading), Math.cos(p.heading));
          data.build.push(width, kind, Number(isConcreteAt(s)));
          data.beside.push(edge, exitWidthAt(s));
          data.bend.push(...bends);
        }
        if (i) {
          const k = data.position.length / 3 - 2;
          indices.push(k - 2, k - 1, k, k - 1, k + 1, k);
        }
      }
    }

    strip(start, end, () => ONCOMING, KIND.ONCOMING);
    strip(start, end, frontageAt, KIND.FRONTAGE);
    for (const exit of HOUSTON_EXITS) {
      if (exit.start >= start && exit.start < end) strip(exit.start, exit.start + EXIT_LENGTH, (s) => [10.6, 10.6 + exitWidthAt(s)], KIND.RAMP);
    }

    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['uv', 2], ['travel', 2], ['build', 3], ['beside', 2], ['bend', 2]]) {
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(data[name], size));
    }
    geometry.setIndex(indices);
    // Not in the wet road's mirror: nothing below the road's own level can show there.
    group.add(new THREE.Mesh(geometry, material));
  }
  return group;
}

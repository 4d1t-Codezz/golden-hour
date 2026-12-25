import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { oncomingHeightAt } from '../game/traffic.js';
import { SIDE_LAMP_GLSL, lampShiftAt, sideLampAt } from './exitLamps.js';
import { EXIT_LENGTH, HOUSTON_EXITS, JUNCTION, RAMP, ROAD_EDGE, exitAt, frontageAt, rampAt, vergesAt } from './houstonExits.js';
import { dataTexture } from './pavement.js';
import { ONCOMING, SIDEWALK_EDGE, STREET_HALF } from './sideRoads.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';

/** Where its edge is higher than this, the road stands on retaining walls instead of grass banks. */
export const WALL_HEIGHT = 1.5;
/** Half the side of the plain that the city stands on, in metres, and its level. */
const PLAIN = 7250;
const PLAIN_LEVEL = -0.15;
const STRIP_LENGTH = 600;
const RING = 6;

const vertexShader = /* glsl */ `
// Metres from the centre line, metres along the loop, and how much gravel lies here; below zero, how well the grass is kept.
attribute vec3 road;
// As in sideRoads.js.
attribute vec3 lamps;
varying vec3 vWorld, vNormal, vRoad, vLamps;
void main() {
  vWorld = position;
  vNormal = normal;
  vRoad = road;
  vLamps = lamps;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${STREET_LIGHT_GLSL}
${SIDE_LAMP_GLSL}
uniform sampler2D uGroundCover, uRoadWear;
uniform float uWetness;
varying vec3 vWorld, vNormal, vRoad, vLamps;
void main() {
  vec2 p = vWorld.xz;
  // Brightness of lawn, withered grass and gravel, and clouds of three sizes; all average one half.
  vec3 cover = texture2D(uGroundCover, p / 2.6).rgb;
  float broad = texture2D(uRoadWear, p / 173.0).b - 0.5;
  float patches = texture2D(uRoadWear, p.yx / 37.0).b - 0.5;
  float tufts = texture2D(uRoadWear, p / 7.3).b - 0.5;

  float dry = smoothstep(-0.26, 0.38, 1.7 * broad + 1.3 * patches + 0.7 * tufts);
  // Lusher and darker where water stands, thin and pale where it runs off.
  vec3 lawn = vec3(0.066, 0.080, 0.030) * (0.1 + 1.8 * cover.r) * (1.0 + 1.6 * patches - 1.1 * broad);
  vec3 withered = vec3(0.158, 0.132, 0.074) * (0.15 + 1.7 * cover.g) * (1.0 + 0.9 * tufts);
  vec3 stones = vec3(0.235, 0.215, 0.185) * (0.4 + 1.2 * cover.b);
  vec3 soil = vec3(0.150, 0.112, 0.074) * (0.5 + cover.b);
  vec3 color = mix(lawn, withered, dry);
  color = mix(color, soil, smoothstep(0.16, 0.42, patches - 0.5 * broad + 0.6 * tufts) * 0.85);
  // Fallen leaves gather in drifts, brown where they are old and ochre where they have just come down.
  float drift = smoothstep(0.02, 0.3, 0.8 * tufts - 0.9 * patches + 0.4 * broad);
  vec3 leaves = texture2D(uGroundCover, p.yx / 1.1).rgb;
  vec3 litter = mix(vec3(0.085, 0.055, 0.032), vec3(0.24, 0.145, 0.045), smoothstep(0.45, 0.8, leaves.g)) * (0.4 + 1.2 * leaves.r);
  color = mix(color, litter, drift * smoothstep(0.36, 0.6, leaves.b) * 0.8);
  // The banks of the ramps are sown, watered and mown in passes along the road, now one way and now the other.
  float kept = clamp(-vRoad.z, 0.0, 1.0);
  float pass = smoothstep(-0.15, 0.15, sin(vRoad.x * 3.6)) - 0.5;
  vec3 mown = vec3(0.088, 0.112, 0.038) * (0.45 + 1.1 * cover.r) * (1.0 + 0.7 * patches + 0.14 * pass);
  color = mix(color, mix(mown, withered, 0.45 * smoothstep(0.3, 0.9, dry)), kept);
  // Mowers and run-off keep a ragged strip of bare earth beside the gravel.
  color = mix(color, soil, 0.9 * smoothstep(0.02, 0.22, vRoad.z + (0.35 * tufts + 0.25 * patches) * (1.0 - kept)));
  color = mix(color, stones, smoothstep(0.25, 0.75, vRoad.z + 0.8 * tufts * (1.0 - kept)));
  // Away from the freeway the ground is a patchwork of lots and yards; near by, a grey patch would just look bare.
  float town = smoothstep(60.0, 90.0, abs(vRoad.x)) * smoothstep(160.0, 420.0, distance(cameraPosition, vWorld)) * smoothstep(-0.02, 0.06, broad + 0.25 * patches);
  color = mix(color, vec3(0.105, 0.102, 0.097) * (0.8 + 0.4 * cover.b), town);
  color *= mix(1.0, 0.6, uWetness);

  vec3 lit = shadeDiffuse(color, normalize(vNormal), vWorld, 0.9);
  // Beyond the reach of the freeway's own lamps there are only porch lights and side streets.
  lit += color * (streetLight(vec3(vRoad.x, 0.0, vRoad.y), vec3(0.0, 1.0, 0.0), vLamps.x) + sideLampLight(vec3(vRoad.x, 0.0, vRoad.y), vec3(0.0, 1.0, 0.0), vLamps.yz) + STREET_LAMP_COLOR * 0.05 * uNight);
  gl_FragColor = finalColor(applyFog(lit, vWorld), TAG_WORLD);
}`;

/** Grass is this much below the kerb beside it, whose top is above the road. */
const BEHIND_KERB = 0.1;
/** Value of the shader's `road.z` where a bank is mown. */
const MOWN = -1;

/** Height at the foot of a barrier: just under the road, or street level where that stands on walls. */
function bankAt(track, s, lateral) {
  const edge = track.lanePose(s, lateral).y;
  return edge * (1 - THREE.MathUtils.smoothstep(edge, WALL_HEIGHT, WALL_HEIGHT + 0.6)) - 0.06;
}

/** From the freeway, or a ramp beside it, down to the kerb of the frontage road. */
function outerVerge(track, s) {
  const [inner, outer] = vergesAt(s).at(-1);
  const street = oncomingHeightAt(track, s) + BEHIND_KERB;
  const kerb = outer - 0.3;
  if (!exitAt(s)) {
    const bank = bankAt(track, s, inner + 0.45);
    return [[inner + 0.45, bank, 1], [inner + 1.15, bank - 0.05, 0.2], [(inner + kerb) / 2, 0.0, 0], [kerb, street, 0]];
  }
  // At an exit there is always room for a bank of earth, however high the road.
  const top = track.groundHeightAt(s, inner) - 0.06;
  const width = kerb - inner;
  const at = (share, level) => [inner + width * share, street + (top - street) * level];
  return [[...at(0, 1), 0.7], [...at(0.12, 0.93), MOWN], [...at(0.7, 0.1), MOWN], [kerb, street, MOWN]];
}

/** Between the wall that the freeway stands on and the ramp or the frontage road's third lane: a shallow swale level with these. */
function innerVerge(track, s) {
  const [[inner, outer]] = vergesAt(s);
  const { joined } = rampAt(s);
  const road = track.groundHeightAt(s, outer) + (joined ? BEHIND_KERB : -0.06);
  const width = outer - inner;
  const depth = Math.min(0.55, width * 0.05);
  return [[inner + 0.1, road - depth * 0.4, 0.5], [inner + width * 0.2, road - depth * 0.7, MOWN], [inner + width * 0.6, road - depth, MOWN], [outer - (joined ? 0.3 : 0.02), road, joined ? MOWN : 0.5]];
}

function beyondFrontage(track, s) {
  const edge = frontageAt(s)[1] + SIDEWALK_EDGE;
  const street = oncomingHeightAt(track, s) + BEHIND_KERB;
  return [[edge - 0.04, street, 0], [edge + 1.2, street - 0.03, 0], [edge + 4, 0.03, 0], [edge + 18, PLAIN_LEVEL - 0.05, 0]];
}

function median(track, s) {
  const bank = bankAt(track, s, -ROAD_EDGE - 0.45);
  return [[-ROAD_EDGE - 0.45, bank, 1], [-11.9, bank - 0.06, 0.25], [-13.6, 0.0, 0.1], [ONCOMING[1] + 0.1, oncomingHeightAt(track, s) - 0.02, 0.7]];
}

function beyondOncoming(track, s) {
  const road = oncomingHeightAt(track, s) - 0.02;
  const outer = ONCOMING[0];
  return [[outer - 0.55, road, 0.9], [outer - 1.8, road * 0.6, 0.2], [outer - 9, 0.05, 0], [outer - 26, PLAIN_LEVEL - 0.05, 0]];
}

/**
 * The ground beside the freeway as strips { from, to, profile(track, s) }. A profile is a cross-section of
 * four points [lateral, height, gravel] from the inside out. Banks fall from the barriers to street level,
 * or start there where the road stands on walls.
 */
export function planGround(track) {
  const whole = { from: 0, to: track.length };
  const strips = [median, beyondOncoming].map((profile) => ({ ...whole, profile }));
  let open = 0;
  let corner = 0;
  // The side streets and their sidewalks cut through the verge beyond the frontage road.
  const street = STREET_HALF + SIDEWALK_EDGE - 0.04;
  // The verge runs out in a point where ramp and frontage road become one pavement; it stops just short of that.
  const split = RAMP.SPLIT - 0.1;
  for (const { start } of HOUSTON_EXITS) {
    const end = start + EXIT_LENGTH;
    strips.push({ from: open, to: start + split, profile: outerVerge }, { from: start + RAMP.NOSE, to: end - RAMP.NOSE, profile: innerVerge });
    strips.push({ from: corner, to: start + JUNCTION - street, profile: beyondFrontage });
    open = end - split;
    corner = start + JUNCTION + street;
  }
  strips.push({ from: corner, to: track.length, profile: beyondFrontage });
  strips.push({ from: open, to: track.length, profile: outerVerge });
  return strips;
}

/** Height of the open ground beside the freeway: in the median, the verges and beyond the outermost roads. */
export function openGroundHeightAt(track, s, lateral) {
  const ramp = rampAt(s);
  const profile = lateral < ONCOMING[0] ? beyondOncoming
    : lateral < 0 ? median
      : lateral > frontageAt(s)[1] ? beyondFrontage
        : ramp && !ramp.attached && lateral < ramp.left ? innerVerge : outerVerge;
  const points = profile(track, s);
  const out = Math.abs(lateral);
  const next = Math.max(1, points.findIndex(([at], i) => Math.abs(at) >= out || i === points.length - 1));
  const [[from, low], [to, high]] = [points[next - 1], points[next]];
  return THREE.MathUtils.lerp(low, high, THREE.MathUtils.clamp((lateral - from) / (to - from), 0, 1));
}

/** Grass, soil and gravel: detailed banks along the road, and a plain under the city. */
export function createFreewayGround(track) {
  const group = new THREE.Group();
  group.name = 'ground';
  const material = new THREE.ShaderMaterial({
    uniforms: withShared({ uGroundCover: { value: dataTexture('ground-cover.jpg') }, uRoadWear: { value: dataTexture('road-wear.jpg') } }),
    vertexShader,
    fragmentShader,
  });

  function add(positions, road, lamps, indices) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('road', new THREE.Float32BufferAttribute(road, 3));
    geometry.setAttribute('lamps', new THREE.Float32BufferAttribute(lamps, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    // Not in the wet road's mirror: nothing below the road's own level can show there.
    mesh.layers.enable(LAYER.PROBE);
    group.add(mesh);
  }

  const strips = planGround(track);
  // Profiles change where roads part and meet; each strip stays on its own side of that.
  const INSIDE = 0.01;
  for (let start = 0; start < track.length; start += STRIP_LENGTH) {
    const end = Math.min(track.length, start + STRIP_LENGTH);
    const positions = [];
    const road = [];
    const lamps = [];
    const indices = [];
    for (const { from, to, profile } of strips) {
      const [first, last] = [Math.max(from, start), Math.min(to, end)];
      if (first >= last) continue;
      const rings = Math.ceil((last - first) / RING);
      for (let i = 0; i <= rings; i++) {
        const s = Math.min(to - INSIDE, Math.max(from + INSIDE, first + ((last - first) * i) / rings));
        const points = profile(track, s);
        const lampsHere = [lampShiftAt(s), ...sideLampAt(s)];
        let vertex = positions.length / 3;
        // Listed from the inside out, so the winding flips from one side of the road to the other.
        const outward = Math.sign(points[0][0]);
        points.forEach(([lateral, y, gravel], k) => {
          const p = track.lanePose(s, lateral);
          positions.push(p.x, y, p.z);
          road.push(lateral, s, gravel);
          lamps.push(...lampsHere);
          if (i && k) {
            const [a, b, c, d] = [vertex - points.length - 1, vertex - points.length, vertex - 1, vertex];
            indices.push(...(outward > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d]));
          }
          vertex++;
        });
      }
    }
    add(positions, road, lamps, indices);
  }

  const corners = [[-PLAIN, -PLAIN], [-PLAIN, PLAIN], [PLAIN, PLAIN], [PLAIN, -PLAIN]];
  add(corners.flatMap(([x, z]) => [x, PLAIN_LEVEL, z]), corners.flatMap(() => [PLAIN, 0, 0]), corners.flatMap(() => [0, 0, 0]), [0, 1, 2, 0, 2, 3]);
  return group;
}

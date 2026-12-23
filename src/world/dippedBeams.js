import * as T from 'three';
import { oncomingHeightAt } from '../game/traffic.js';
import { LIGHTING_GLSL, sharedUniforms, withShared } from '../render/sharedLighting.js';
import { exitWidthAt } from './houstonExits.js';
import { ONCOMING } from './sideRoads.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';

/** Metres ahead of the player within which other vehicles light the road, and where that fades out. */
const FAR = 150;
const FADE = 35;
/** Metres ahead of a vehicle at which its pool is laid onto the road; it ends at the last. */
const ROWS = [1, 7, 14, 22, 31, 40];
/** Edges of our own carriageway, in metres from the centre line; a ramp widens the right-hand one. */
const OUR_ROAD = [-10.6, 10.6];
/** Just above the road, like the shadows of the vehicles. */
const LIFT = 0.03;
const CAPACITY = 64;
/** How bright a pool is at its brightest beside the player's own. */
const BRIGHTNESS = 0.8;
/**
 * Metres ahead at which a pool has lost half of that. The beams meet the road ever flatter: a pair of
 * them gives it about 11 lux 8 m ahead, as much as the street lamps, but 4 at 15 m and under 1 at 30 m.
 * The player's own are drawn longer than that, so that the driver can read the road.
 */
const HALF_REACH = 11;

const vertexShader = /* glsl */ `
attribute vec2 beam;
attribute vec3 road;
attribute vec3 lamp;
varying vec3 vWorldPos;
varying vec2 vBeam;
varying vec3 vRoad;
varying vec3 vLamp;
void main() {
  vWorldPos = position;
  vBeam = beam;
  vRoad = road;
  vLamp = lamp;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${STREET_LIGHT_GLSL}
uniform float uWetness;
varying vec3 vWorldPos;
// Metres to the side and ahead of the vehicle.
varying vec2 vBeam;
// Metres from the centre line, station, and the width of a ramp beside the road.
varying vec3 vRoad;
varying vec3 vLamp;
void main() {
  float reach = vBeam.y / ${HALF_REACH.toFixed(1)};
  float beam = headlightBeam(vec3(vBeam.x, 0.0, vBeam.y)) * (1.0 - smoothstep(28.0, ${ROWS.at(-1).toFixed(1)}, vBeam.y)) / (1.0 + reach * reach * reach);
  if (beam < 0.004) discard;
  // A wet road mirrors nearly all of it onward.
  vec3 light = vLamp * dot(DIPPED_BEAM, vec3(0.2126, 0.7152, 0.0722)) * beam * (1.0 - 0.85 * uWetness);
  vec3 up = vec3(0.0, 1.0, 0.0);
  float ours = headlightBeam((uCarMatrixInv * vec4(vWorldPos, 1.0)).xyz);
  vec3 others = ambientLightAt(up, vWorldPos) + DIPPED_BEAM * ours * uNight
    + streetLight(vec3(vRoad.x, 0.0, vRoad.y), up, vRoad.z) * tunnelSkyVisibility(vWorldPos);
  // What the road shows grows by the share of light added, whatever its colour. The blend multiplies
  // gamma-encoded colour, hence the root.
  gl_FragColor = vec4(pow(1.0 + light / max(others, vec3(1e-3)), vec3(1.0 / 2.2)) - 1.0, 0.0);
}`;

/**
 * The light that other vehicles' dipped beams throw on the road ahead of them, in one draw: a strip
 * per vehicle that follows the road and brightens what is already drawn there.
 */
export function createDippedBeams(track) {
  const corners = CAPACITY * ROWS.length * 2;
  const geometry = new T.BufferGeometry();
  const attributes = Object.fromEntries(
    Object.entries({ position: 3, beam: 2, road: 3, lamp: 3 }).map(([name, size]) => {
      const attribute = new T.BufferAttribute(new Float32Array(corners * size), size).setUsage(T.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      return [name, attribute];
    }),
  );
  const indices = [];
  for (let strip = 0; strip < CAPACITY; strip++) {
    for (let row = 0; row < ROWS.length - 1; row++) {
      const k = (strip * ROWS.length + row) * 2;
      indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  geometry.setIndex(indices);
  const material = new T.ShaderMaterial({
    uniforms: withShared(),
    vertexShader,
    fragmentShader,
    // Seen from above, but wound either way: the strips run with and against the road.
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.DstColorFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'Traffic dipped beams';
  mesh.frustumCulled = false;
  // Under the vehicles' shadows and the glare of their lamps.
  mesh.renderOrder = -1;
  let count = 0;

  function begin() {
    count = 0;
  }

  /**
   * Lights the road ahead of a vehicle at `place` ({ s, lateral, dir }) that is `distance` metres
   * ahead of the player. `overhang` is how much farther ahead its lamps are than a car's.
   */
  function add({ x, z, heading, distance }, { s, dir }, overhang, color) {
    const strength = sharedUniforms.uNight.value * BRIGHTNESS * T.MathUtils.clamp((FAR - distance) / FADE, 0, 1);
    if (strength <= 0 || distance < -ROWS.at(-1) - overhang || count === CAPACITY) return;
    const [aheadX, aheadZ] = [Math.sin(heading), Math.cos(heading)];
    ROWS.forEach((row, i) => {
      const reach = row + overhang;
      const station = (((s + dir * reach) % track.length) + track.length) % track.length;
      const middle = track.lanePose(station, 0);
      const [rightX, rightZ] = [-Math.cos(middle.heading), Math.sin(middle.heading)];
      const exit = dir > 0 ? exitWidthAt(station) : 0;
      const [left, right] = dir > 0 ? [OUR_ROAD[0], OUR_ROAD[1] + exit] : ONCOMING;
      // The beams go straight on where the road bends.
      const axis = (x + aheadX * reach - middle.x) * rightX + (z + aheadZ * reach - middle.z) * rightZ;
      const halfWidth = 3 + 0.2 * row;
      [axis - halfWidth, axis + halfWidth].forEach((edge, side) => {
        const lateral = T.MathUtils.clamp(edge, left, right);
        const corner = (count * ROWS.length + i) * 2 + side;
        const [px, pz] = [middle.x + rightX * lateral, middle.z + rightZ * lateral];
        const y = dir > 0 ? track.surfaceHeightAt(station, lateral) : oncomingHeightAt(track, station);
        attributes.position.setXYZ(corner, px, y + LIFT, pz);
        attributes.beam.setXY(corner, (px - x) * aheadZ - (pz - z) * aheadX, (px - x) * aheadX + (pz - z) * aheadZ - overhang);
        attributes.road.setXYZ(corner, lateral, station, exit);
        attributes.lamp.setXYZ(corner, color.r * strength, color.g * strength, color.b * strength);
      });
    });
    count++;
  }

  function finish() {
    geometry.setDrawRange(0, count * (ROWS.length - 1) * 6);
    if (count) for (const attribute of Object.values(attributes)) attribute.needsUpdate = true;
  }

  finish();
  return { mesh, begin, add, finish };
}

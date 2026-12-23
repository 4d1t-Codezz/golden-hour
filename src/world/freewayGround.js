import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { exitWidthAt } from './houstonExits.js';
import { dataTexture } from './pavement.js';
import { ONCOMING, frontageAt } from './sideRoads.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';

/** Where its edge is higher than this, the road stands on retaining walls instead of grass banks. */
export const WALL_HEIGHT = 1.5;
/** Half the side of the plain that the city stands on, in metres, and its level. */
const PLAIN = 7250;
const PLAIN_LEVEL = -0.15;
const STRIP_LENGTH = 600;
const RING = 6;

const vertexShader = /* glsl */ `
// Metres from the centre line, metres along the loop, and how much gravel lies here.
attribute vec3 road;
varying vec3 vWorld, vNormal, vRoad;
void main() {
  vWorld = position;
  vNormal = normal;
  vRoad = road;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${STREET_LIGHT_GLSL}
uniform sampler2D uGroundCover, uRoadWear;
uniform float uWetness;
varying vec3 vWorld, vNormal, vRoad;
void main() {
  vec2 p = vWorld.xz;
  // Brightness of lawn, withered grass and gravel, and clouds of three sizes; all average one half.
  vec3 cover = texture2D(uGroundCover, p / 2.6).rgb;
  float broad = texture2D(uRoadWear, p / 173.0).b - 0.5;
  float patches = texture2D(uRoadWear, p.yx / 37.0).b - 0.5;
  float tufts = texture2D(uRoadWear, p / 7.3).b - 0.5;

  float dry = smoothstep(-0.26, 0.38, 1.7 * broad + 1.3 * patches + 0.7 * tufts);
  // Lusher and darker where water stands, thin and pale where it runs off.
  vec3 lawn = vec3(0.080, 0.094, 0.036) * (0.25 + 1.5 * cover.r) * (1.0 + 1.6 * patches - 1.1 * broad);
  vec3 withered = vec3(0.185, 0.158, 0.088) * (0.3 + 1.4 * cover.g) * (1.0 + 0.9 * tufts);
  vec3 stones = vec3(0.235, 0.215, 0.185) * (0.4 + 1.2 * cover.b);
  vec3 soil = vec3(0.150, 0.112, 0.074) * (0.5 + cover.b);
  vec3 color = mix(lawn, withered, dry);
  color = mix(color, soil, smoothstep(0.16, 0.42, patches - 0.5 * broad + 0.6 * tufts) * 0.85);
  // Mowers and run-off keep a ragged strip of bare earth beside the gravel.
  color = mix(color, soil, 0.9 * smoothstep(0.02, 0.22, vRoad.z + 0.35 * tufts + 0.25 * patches));
  color = mix(color, stones, smoothstep(0.25, 0.75, vRoad.z + 0.8 * tufts));
  // Away from the freeway the ground is a patchwork of lots and yards.
  float town = smoothstep(60.0, 90.0, abs(vRoad.x)) * smoothstep(-0.02, 0.06, broad + 0.25 * patches);
  color = mix(color, vec3(0.105, 0.102, 0.097) * (0.8 + 0.4 * cover.b), town);
  color *= mix(1.0, 0.6, uWetness);

  vec3 lit = shadeDiffuse(color, normalize(vNormal), vWorld, 0.9);
  // Beyond the reach of the freeway's own lamps there are only porch lights and side streets.
  lit += color * (streetLight(vec3(vRoad.x, 0.0, vRoad.y), vec3(0.0, 1.0, 0.0), 0.0) + STREET_LAMP_COLOR * 0.05 * uNight);
  gl_FragColor = finalColor(applyFog(lit, vWorld), TAG_WORLD);
}`;

/**
 * Cross-sections of the ground beside the freeway: runs of [lateral, height, gravel], each from the
 * inside out. Banks fall from the barriers to street level, or start at street level where the road
 * stands on walls.
 */
export function groundProfiles(track, s) {
  const bankAt = (lateral) => {
    const edge = track.lanePose(s, lateral).y;
    return edge * (1 - THREE.MathUtils.smoothstep(edge, WALL_HEIGHT, WALL_HEIGHT + 0.6)) - 0.06;
  };
  const right = 11.05 + exitWidthAt(s);
  const [near, far] = frontageAt(s);
  const kerb = Math.max(near + 0.1, right + 1.4);
  const [outer, inner] = ONCOMING;
  const bank = bankAt(right);
  const median = bankAt(-11.05);
  return [
    [[right, bank, 1], [right + 0.7, bank - 0.05, 0.8], [(right + kerb) / 2, 0.0, 0], [kerb, 0.03, 0.35]],
    [[far - 0.1, 0.03, 0.4], [far + 1.2, 0.05, 0.1], [far + 8, 0.02, 0], [far + 20, PLAIN_LEVEL - 0.05, 0]],
    [[-11.05, median, 1], [-11.9, median - 0.06, 0.8], [-13.6, 0.0, 0.1], [inner + 0.1, 0.03, 0.7]],
    [[outer - 0.55, 0.03, 0.9], [outer - 1.8, 0.0, 0.2], [outer - 9, 0.05, 0], [outer - 26, PLAIN_LEVEL - 0.05, 0]],
  ];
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

  function add(positions, road, indices) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('road', new THREE.Float32BufferAttribute(road, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    // Not in the wet road's mirror: nothing below the road's own level can show there.
    mesh.layers.enable(LAYER.PROBE);
    group.add(mesh);
  }

  for (let start = 0; start < track.length; start += STRIP_LENGTH) {
    const end = Math.min(track.length, start + STRIP_LENGTH);
    const rings = Math.ceil((end - start) / RING);
    const positions = [];
    const road = [];
    const indices = [];
    for (let i = 0; i <= rings; i++) {
      const s = start + ((end - start) * i) / rings;
      const profiles = groundProfiles(track, s);
      const perRing = profiles.flat().length;
      let vertex = positions.length / 3;
      for (const profile of profiles) {
        // Listed from the inside out, so the winding flips from one side of the road to the other.
        const outward = Math.sign(profile[0][0]);
        profile.forEach(([lateral, y, gravel], k) => {
          const p = track.lanePose(s, lateral);
          positions.push(p.x, y, p.z);
          road.push(lateral, s, gravel);
          if (i && k) {
            const [a, b, c, d] = [vertex - perRing - 1, vertex - perRing, vertex - 1, vertex];
            indices.push(...(outward > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d]));
          }
          vertex++;
        });
      }
    }
    add(positions, road, indices);
  }

  const corners = [[-PLAIN, -PLAIN], [-PLAIN, PLAIN], [PLAIN, PLAIN], [PLAIN, -PLAIN]];
  add(corners.flatMap(([x, z]) => [x, PLAIN_LEVEL, z]), corners.flatMap(() => [PLAIN, 0, 0]), [0, 1, 2, 0, 2, 3]);
  return group;
}

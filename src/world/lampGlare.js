import * as THREE from 'three';
import { LENS_GLARE, RADIANCE_PER_NIT } from '../render/glare.js';
import { LANTERN_BEAM_GLSL } from '../render/nightLights.js';
import { LAYER, withShared } from '../render/sharedLighting.js';
import { POOL_STRENGTH } from './streetLightGlsl.js';

/** Candela that a street lamp sends straight down, from the light it throws on the road. */
const CANDELA = (POOL_STRENGTH * Math.PI) / RADIANCE_PER_NIT;
/** A camera's lens is cleaner than the headlights' glare assumes: these lamps are always in the picture. */
const CLEAN_LENS = 0.03;
/** Radiance at which glare is lost against the night. */
const FAINT = 0.02;
/** Half the lens in metres, across the road and along it: from afar it is seen almost edge on. */
const LENS = Object.freeze({ across: 0.2, along: 0.13, edge: 0.015 });

const vertexShader = /* glsl */ `
attribute vec3 lamp, tint;
attribute float bowl;
uniform float uNight, uFogDensity;
varying vec2 vOffset;
varying vec3 vColor;
// Glare 1 m from the lamp, brightness of the source, metres to the sprite's edge.
flat varying vec3 vGlare;
// Half the width and height of the source.
flat varying vec2 vSource;
// Light that the air scatters 1 m from the lamp.
flat varying float vAir;
${LANTERN_BEAM_GLSL}
void main() {
  vec3 toEye = cameraPosition - lamp;
  float away = length(toEye);
  float down = -toEye.y / away;
  // Lanterns point at the road: none of their light goes up, and hardly any far along it. Drop glass
  // also shines to the sides.
  float stray = mix(0.6 * max(down, 0.0), 0.28 * smoothstep(-0.12, 0.06, down), bowl);
  float candela = ${CANDELA.toFixed(1)} * (lanternBeam(down) + stray);
  float reached = exp(-uFogDensity * away);
  vGlare.x = candela * ${(LENS_GLARE * CLEAN_LENS * RADIANCE_PER_NIT).toExponential(3)} * reached;
  // Far away the source is smaller than a pixel. It is drawn as one, with as much light as before, so
  // that the row runs on to the horizon as clean points that do not flicker.
  float pixel = 2.0 * away / (projectionMatrix[1][1] * 1100.0);
  vSource = max(vec2(${LENS.across}, ${LENS.along} * max(down, 0.0) + ${LENS.edge}), 0.9 * pixel);
  float radiance = candela * reached * ${(RADIANCE_PER_NIT / Math.PI).toFixed(4)} / (vSource.x * vSource.y);
  // From close by the lens itself shows, with its rows of LEDs.
  vGlare.y = 5.0 * radiance / (radiance + 5.0) * smoothstep(0.02, 0.06, pixel);
  // Mist and rain light up below the lamp, where its beam is.
  vAir = ${((CANDELA * RADIANCE_PER_NIT) / 4).toFixed(1)} * max(uFogDensity - 0.0006, 0.0) * reached;
  vGlare.z = max(3.0 * vSource.x, min(sqrt(vGlare.x / ${FAINT}) + vAir / ${FAINT}, 12.0));
  vColor = tint * uNight * step(1e-4, candela);
  vOffset = position.xy * 2.0 * vGlare.z;
  vec4 centre = viewMatrix * vec4(lamp, 1.0);
  centre.xy += vOffset;
  // Glare arises in the lens, so neither the head nor the arm may cut into it: moved toward the eye
  // along the line of sight, which leaves the picture as it is.
  centre.xyz *= 1.0 - 0.7 / max(-centre.z, 2.0);
  // A dead lamp has none.
  gl_Position = vColor.r > 0.0 ? projectionMatrix * centre : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const fragmentShader = /* glsl */ `
varying vec2 vOffset;
varying vec3 vColor;
flat varying vec3 vGlare;
flat varying vec2 vSource;
flat varying float vAir;
${LANTERN_BEAM_GLSL}
void main() {
  float r2 = dot(vOffset, vOffset);
  vec2 inSource = vOffset / vSource;
  float r = sqrt(r2);
  float edge = max(0.0, 1.0 - r2 / (vGlare.z * vGlare.z));
  float air = vAir > 0.0 ? vAir / (r + 0.4) * (0.15 + lanternBeam(max(-vOffset.y, 0.0) / max(r, 1e-3))) : 0.0;
  float light = (vGlare.x / (r2 + vSource.x * vSource.x) + air) * edge * edge + vGlare.y * exp(-dot(inSource, inSource));
  gl_FragColor = vec4(vColor * light, 0.0);
}`;

/**
 * What the camera sees of the lamps besides their lenses: the bright point, the glare around it and
 * the lit air, all from the light each lamp sends toward the eye. One draw for all of `lamps`, a
 * lampList(). Depth testing hides lamps behind bridges.
 */
export function createLampGlare({ positions, colors, bowls }) {
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.attributes.position);
  for (const [name, values, size] of [['lamp', positions, 3], ['tint', colors, 3], ['bowl', bowls, 1]]) {
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(values), size));
  }
  geometry.instanceCount = bowls.length;
  const material = new THREE.ShaderMaterial({
    uniforms: withShared(),
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const glare = new THREE.Mesh(geometry, material);
  glare.name = 'street lamp glare';
  glare.frustumCulled = false;
  glare.layers.enable(LAYER.MIRROR);
  return glare;
}

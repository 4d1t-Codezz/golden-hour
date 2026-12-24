import * as THREE from 'three';
import { LAYER, withShared } from './sharedLighting.js';
import { PHASE_GLSL, VOLUMETRIC } from './scattering.js';

/**
 * Lamplight in the air: what makes a lamp look as if it shines rather than only lights the road.
 *
 * Seen from a lamp, a view ray sweeps through an angle, and the light scattered along it (inverse
 * square of the distance, times the length of the ray) is even in that angle. So nothing is marched:
 * the part of the angle inside the lamp's cone is known exactly, and a few samples across it take in
 * the shape of the beam. There are no steps to see, hence no noise and nothing to smooth.
 *
 * The cones are drawn into the volumetric light target (volumetrics.js), at a quarter of the
 * resolution and with the scene's depth at hand: light ends at the surface it falls on, and a camera
 * inside a cone sees the rest of it.
 */

/** Filled in by volumetrics.js before it draws the layer. */
export const airUniforms = {
  tDepth: { value: null },
  uInvViewProj: { value: new THREE.Matrix4() },
  uAirTexel: { value: new THREE.Vector2(1, 1) },
  // Samples per cone, and metres from the camera beyond which cones are left out.
  uAirSamples: { value: 1 },
  uAirRange: { value: 1 },
};

/** What the volumetric pass spends on lamps: all of it, or what a slow graphics chip can spare. */
export const AIR_COST = Object.freeze({
  full: Object.freeze({ samples: 6, range: 900 }),
  low: Object.freeze({ samples: 3, range: 220 }),
});

/**
 * How much more the air scatters than the fog's density says. A camera would only show the cones on a
 * clear night after a long exposure; this makes them just visible.
 */
const SCATTER_GAIN = 1.6;

const vertexShader = (place, { edge, flatness, reach }) => /* glsl */ `
uniform float uNight, uFogDensity, uAirRange;
uniform vec2 uAirTexel;
flat varying vec3 vLamp, vAxis, vUp, vLight;
flat varying float vSource;
${place}
void main() {
  // tint: what the lamp sends down the middle of its beam, as radiance times square metres.
  vec3 tint;
  placeLamp(vLamp, vAxis, vUp, tint);
  float away = distance(cameraPosition, vLamp);
  vLight = tint * uNight * uFogDensity * ${SCATTER_GAIN.toFixed(2)} * exp(-uFogDensity * away) * (1.0 - smoothstep(0.7, 1.0, away / uAirRange));
  // The lantern's own size, and at least that of a pixel, or far lamps would flicker.
  vSource = max(0.12, 1.4 * away * uAirTexel.y / projectionMatrix[1][1]);
  vec2 halfSize = vec2(${(reach * Math.sqrt(1 - edge * edge)).toFixed(3)}) / vec2(1.0, ${flatness.toFixed(2)}) + vSource;
  vec3 corner = vLamp + vAxis * (position.z * ${reach.toFixed(2)}) + 2.0 * (cross(vUp, vAxis) * (position.x * halfSize.x) + vUp * (position.y * halfSize.y));
  gl_Position = max(vLight.r, vLight.b) > 0.0 ? projectionMatrix * viewMatrix * vec4(corner, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const fragmentShader = (beam, { edge, flatness, reach }) => /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uInvViewProj;
uniform vec2 uAirTexel;
uniform float uAirSamples;
flat varying vec3 vLamp, vAxis, vUp, vLight;
flat varying float vSource;
const float REACH = ${reach.toFixed(2)};
const float EDGE = ${edge.toFixed(4)};
${PHASE_GLSL}
${beam}
void main() {
  vec2 uv = gl_FragCoord.xy * uAirTexel;
  vec4 endH = uInvViewProj * vec4(vec3(uv, texture(tDepth, uv).r) * 2.0 - 1.0, 1.0);
  vec3 dir = endH.xyz / endH.w - cameraPosition;
  float end = length(dir);
  dir /= end;
  // A beam wider than it is high is a round one in a space stretched upward.
  vec3 from = cameraPosition - vLamp;
  from += vUp * dot(from, vUp) * ${(flatness - 1).toFixed(2)};
  dir += vUp * dot(dir, vUp) * ${(flatness - 1).toFixed(2)};
  float stretch = length(dir);
  dir /= stretch;

  float nearest = -dot(from, dir);
  vec3 across = from + dir * nearest;
  float apart = length(across);
  if (apart >= REACH) discard;
  across /= max(apart, 1e-4);
  float d = sqrt(apart * apart + vSource * vSource);
  // Angles as seen from the lamp, from the nearest point of the ray: the camera and the surface...
  float widest = acos(min(d / REACH, 1.0));
  float first = max(atan(-nearest, d), -widest);
  float last = min(atan(end * stretch - nearest, d), widest);
  // ...and the edges of the cone, whose axis lies toward 'middle' in the plane of ray and lamp.
  vec2 axis = vec2(dot(vAxis, across), dot(vAxis, dir));
  float tilt = length(axis);
  if (tilt <= EDGE) discard;
  float middle = atan(axis.y, axis.x);
  float opening = acos(EDGE / tilt);
  first = max(first, middle - opening);
  last = min(last, middle + opening);
  if (last <= first) discard;

  float sum = 0.0;
  for (float i = 0.5; i < uAirSamples; i++) {
    float angle = mix(first, last, i / uAirSamples);
    float gone = d / (cos(angle) * REACH);
    // sin(angle) is how far this light travels away from the eye.
    sum += beam(tilt * cos(angle - middle)) * max(1.0 - gone * gone, 0.0) * scatteringPhase(-sin(angle));
  }
  gl_FragColor = vec4(vLight * (sum * (last - first) / (uAirSamples * d * stretch)), 0.0);
}`;

/** A box from the lamp (z = 0) to the end of its beam, one unit in size. */
export const airBox = () => new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);

/**
 * The material of a set of lamps, to be drawn on airBox() instances.
 * `place`: GLSL of `void placeLamp(out vec3 lamp, out vec3 axis, out vec3 up, out vec3 tint)`.
 * `beam`: GLSL of `float beam(float c)`, the share of the light that goes at an angle of cosine c from
 * the axis. `edge`: the cosine where that has become 0; `flatness`: how many times wider than high the
 * beam is; `reach`: metres at which it has faded out.
 */
export function createAirMaterial({ place, beam, ...shape }) {
  return new THREE.ShaderMaterial({
    uniforms: withShared(airUniforms),
    vertexShader: vertexShader(place, shape),
    fragmentShader: fragmentShader(beam, shape),
    // The far sides, so that the box still covers the view when the camera is inside.
    side: THREE.BackSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    // The target keeps the distance of each pixel's surface in alpha.
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
}

/** Puts a mesh of cones where only the volumetric pass draws it. */
export function showInAir(mesh) {
  mesh.layers.set(LAYER.AIR);
  mesh.frustumCulled = false;
  return mesh;
}

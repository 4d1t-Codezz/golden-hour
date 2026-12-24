import * as T from 'three';
import { LENS_GLARE, RADIANCE_PER_NIT } from '../render/glare.js';
import { airBox, createAirMaterial, showInAir } from '../render/lampAir.js';
import { LAYER, withShared } from '../render/sharedLighting.js';

/**
 * Luminous intensity of one lamp toward a driver on the road, in candela, that of its dipped beam, and
 * its colour at a luminance of 1 as the camera that LAMP_COLORS (nightLights.js) stands for records it.
 * Half of the cars have LED headlamps, the others halogen.
 */
export const VEHICLE_LAMPS = {
  led: { candela: 400, beam: 6000, color: new T.Color(0.94, 1, 1.12) },
  halogen: { candela: 400, beam: 5000, color: new T.Color(1.3, 0.95, 0.62) },
  tail: { candela: 6, beam: 0, color: new T.Color(4.4, 0.09, 0.03) },
};
/** A tail lamp while its car brakes. */
const STOP_CANDELA = 40;

const WHOLE = [1, 1];

/** Radiance at which glare is lost against the road. */
const FAINT = 0.012;
/** Metres that glare reaches at most: about as far as the road below, which would cut it off in a line. */
const WIDEST = 0.75;

const glareVertex = /* glsl */ `
// Candela toward the eye, candela of the beam.
attribute vec2 candela;
uniform float uNight, uRain;
varying vec2 offset;
varying vec3 lampColor;
// Glare 1 m from the lamp, metres to the sprite's edge, radius and brightness of the lamp itself.
flat varying vec4 glare;
void main() {
  mat4 lamp = modelMatrix * instanceMatrix;
  vec4 p = viewMatrix * lamp[3];
  // Lamps shine along the road: beside a car little of their light is left, and none behind them.
  float facing = dot(normalize(cameraPosition - lamp[3].xyz), normalize(lamp[2].xyz));
  float along = pow(max(facing, 0.0), 12.0);
  float strength = candela.x * mix(0.06 * smoothstep(-0.3, 0.1, facing), 1.0, along) * (1.0 + 0.5 * uRain);
  glare.x = strength * ${(LENS_GLARE * RADIANCE_PER_NIT).toExponential(3)};
  // Distant lamps stay a visible point: the stream of red and white is what shows traffic ahead.
  glare.z = 0.12 * max(1.0, -p.z / 70.0);
  glare.y = max(3.0 * glare.z, min(sqrt(glare.x / ${FAINT}), ${WIDEST}));
  // Every lamp outshines the scene by far: compressed, so that braking still shows. From close by the
  // lens itself shows, in its own shape.
  glare.w = 0.12 * sqrt(strength) * smoothstep(8.0, 25.0, -p.z);
  lampColor = instanceColor * uNight * (1.0 - smoothstep(230.0, 315.0, -p.z));
  offset = position.xy * 2.0 * glare.y;
  p.xy += offset;
  // Glare arises in the lens, so the car's own nose must not cut into it: moved toward the eye
  // along the line of sight, which leaves the picture as it is.
  p.xyz *= 1.0 - 1.5 / max(-p.z, 3.0);
  gl_Position = strength * uNight > 0.0 ? projectionMatrix * p : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const glareFragment = /* glsl */ `
varying vec2 offset;
varying vec3 lampColor;
flat varying vec4 glare;
void main() {
  float r2 = dot(offset, offset);
  float edge = max(0.0, 1.0 - r2 / (glare.y * glare.y));
  float lamp = glare.w * exp(-r2 / (glare.z * glare.z));
  // The blades of the camera's iris draw the brightest lamps out into a small star.
  vec2 blade = abs(mat2(0.94, 0.342, -0.342, 0.94) * offset);
  float star = exp(-min(blade.x, blade.y) / (0.25 * glare.z)) * 0.5 * glare.x / (glare.z * (sqrt(r2) + glare.z));
  gl_FragColor = vec4(lampColor * ((glare.x / (r2 + glare.z * glare.z) + star) * edge * edge + lamp), 0.0);
}`;

/** The dipped beam in the air: flat, tipped to the road, and gone some 25 m ahead of the car. */
const beamMaterial = () =>
  createAirMaterial({
    place: /* glsl */ `
attribute vec2 candela;
void placeLamp(out vec3 at, out vec3 axis, out vec3 up, out vec3 light) {
  mat4 lamp = modelMatrix * instanceMatrix;
  at = lamp[3].xyz;
  vec3 upright = normalize(lamp[1].xyz);
  axis = normalize(normalize(lamp[2].xyz) - 0.06 * upright);
  up = normalize(upright - dot(upright, axis) * axis);
  light = instanceColor * candela.y * ${RADIANCE_PER_NIT.toFixed(3)};
}`,
    beam: /* glsl */ `
float beam(float c) { return smoothstep(EDGE, 1.0, c); }`,
    edge: Math.cos(0.42),
    flatness: 3,
    reach: 26,
  });

/** What the lamps of up to `capacity / 2` pairs do to the picture: glare and star in the lens, beams in the air. */
export function createVehicleLamps(capacity) {
  const candela = new T.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(T.DynamicDrawUsage);
  const glare = new T.InstancedMesh(
    new T.PlaneGeometry(1, 1).setAttribute('candela', candela),
    new T.ShaderMaterial({
      uniforms: withShared(),
      vertexShader: glareVertex,
      fragmentShader: glareFragment,
      transparent: true,
      depthWrite: false,
      blending: T.CustomBlending,
      blendSrc: T.OneFactor,
      blendDst: T.OneFactor,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
    }),
    capacity,
  );
  glare.name = 'vehicle lamp glare';
  glare.frustumCulled = false;
  glare.layers.enable(LAYER.MIRROR);
  glare.setColorAt(0, VEHICLE_LAMPS.led.color);
  const beams = showInAir(new T.InstancedMesh(airBox().setAttribute('candela', candela), beamMaterial(), capacity));
  beams.name = 'vehicle beams';
  // The same lamps.
  beams.instanceMatrix = glare.instanceMatrix;
  beams.instanceColor = glare.instanceColor;
  glare.count = beams.count = 0;
  const group = new T.Group();
  group.add(glare, beams);

  const position = new T.Vector3();
  const matrix = new T.Matrix4();
  return {
    group,
    clear() {
      glare.count = 0;
    },
    /**
     * A pair of lamps of a VEHICLE_LAMPS kind, at [x, y, z] and [-x, y, z] on the vehicle that `body`
     * places. `levels`: how much of the light of the left and of the right one is left; `stopping`: 1 for
     * tail lamps with the brakes on.
     */
    add(body, kind, [x, y, z], { levels = WHOLE, stopping = 0 } = {}) {
      if (glare.count + 2 > capacity) return;
      const { candela: toEye, beam, color } = VEHICLE_LAMPS[kind];
      levels.forEach((level, i) => {
        const side = i ? -1 : 1;
        matrix.copy(body).setPosition(position.set(side * x, y, z).applyMatrix4(body));
        // Lamps shine along their z axis: at the tail that is backward.
        if (z < 0) matrix.scale(position.set(-1, 1, -1));
        glare.setMatrixAt(glare.count, matrix);
        glare.setColorAt(glare.count, color);
        candela.setXY(glare.count++, level * T.MathUtils.lerp(toEye, STOP_CANDELA, stopping), level * beam);
      });
    },
    finish() {
      beams.count = glare.count;
      for (const attribute of [glare.instanceMatrix, glare.instanceColor, candela]) attribute.needsUpdate = true;
    },
  };
}

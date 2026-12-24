import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from './sharedLighting.js';

/** Steam, smoke and dust: soft puffs that drift, grow and thin out. */

const CAPACITY = 72;
// Metres across when it leaves the car and when it is gone, how long that takes, how dense it
// starts, how fast it rises, and how bright it is.
const KINDS = {
  steam: { size: [0.25, 1.9], life: 1.6, density: 0.3, rise: 1.5, tone: 1 },
  smoke: { size: [0.25, 2.1], life: 2, density: 0.4, rise: 1.2, tone: 0.09 },
  dust: { size: [0.4, 2.6], life: 1.1, density: 0.4, rise: 0.5, tone: 0.5 },
};
// Air takes a puff's own speed away, per second.
const DRAG = 2.4;

const vertexShader = /* glsl */ `
attribute vec4 aPlace;
attribute vec3 aLook;
varying vec2 vAt;
varying vec3 vLook;
varying vec3 vWorldPos;
void main() {
  vAt = position.xy * 2.0;
  vLook = aLook;
  vWorldPos = aPlace.xyz;
  vec4 view = viewMatrix * vec4(aPlace.xyz, 1.0);
  view.xy += position.xy * aPlace.w;
  gl_Position = projectionMatrix * view;
}
`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
varying vec2 vAt;
// Opacity, brightness and a number of its own.
varying vec3 vLook;
varying vec3 vWorldPos;
void main() {
  float r = length(vAt);
  float body = exp(-r * r * 2.4) * (1.0 - smoothstep(0.7, 1.0, r));
  float churn = 0.6 + 0.4 * sin(vAt.x * 5.0 + vLook.z) * sin(vAt.y * 4.3 - vLook.z * 1.7);
  // It has no colour of its own: it shows the sky and the sun, and at night the street lamps.
  vec3 light = uSkyAmbient * 1.5 + uSunColor * 0.16 + vec3(0.085, 0.07, 0.05) * uNight;
  gl_FragColor = vec4(finalColor(applyFog(light * vLook.y, vWorldPos), 1.0).rgb, body * churn * vLook.x);
}
`;

export function createSmoke() {
  const puffs = Array.from({ length: CAPACITY }, () => ({ age: 1, life: 1, position: new THREE.Vector3(), velocity: new THREE.Vector3(), kind: KINDS.steam, strength: 1, seed: 0 }));
  let next = 0;
  let alive = 0;
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setIndex(quad.index);
  const place = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const look = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aPlace', place);
  geometry.setAttribute('aLook', look);
  geometry.instanceCount = 0;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      name: 'smoke',
      uniforms: withShared({}),
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      // Over the picture, leaving the material tag in its alpha channel.
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    }),
  );
  mesh.name = 'smoke';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 3;

  return {
    mesh,
    puff(kind, position, velocity, strength = 1, random = Math.random) {
      const puff = puffs[next];
      next = (next + 1) % CAPACITY;
      puff.kind = KINDS[kind];
      puff.age = 0;
      puff.life = puff.kind.life * (0.7 + 0.6 * random());
      puff.position.copy(position);
      puff.velocity.copy(velocity).addScalar((random() - 0.5) * 0.8);
      puff.strength = strength;
      puff.seed = random() * 40;
      alive = 1;
    },
    update(dt) {
      if (!alive) return;
      alive = 0;
      const drag = Math.exp(-DRAG * dt);
      for (const puff of puffs) {
        if (puff.age >= puff.life) continue;
        puff.age += dt;
        puff.velocity.x *= drag;
        puff.velocity.z *= drag;
        puff.velocity.y += (puff.kind.rise - puff.velocity.y) * (1 - drag);
        puff.position.addScaledVector(puff.velocity, dt);
        const t = Math.min(1, puff.age / puff.life);
        const { size, density, tone } = puff.kind;
        place.array.set([puff.position.x, puff.position.y, puff.position.z, size[0] + (size[1] - size[0]) * Math.sqrt(t)], alive * 4);
        look.array.set([puff.strength * density * Math.min(1, t * 12) * (1 - t) ** 1.5, tone, puff.seed], alive * 3);
        alive++;
      }
      geometry.instanceCount = alive;
      place.needsUpdate = look.needsUpdate = true;
      mesh.visible = alive > 0;
    },
    clear() {
      for (const puff of puffs) puff.age = puff.life;
      alive = 0;
      mesh.visible = false;
    },
  };
}

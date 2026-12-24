import * as THREE from 'three';
import { LIGHTING_GLSL, TAG, withShared } from './sharedLighting.js';

/**
 * Sparks where the bodywork grinds along a barrier or wall. Scraping was felt only through the
 * sound and the damage panel; a shower of hot metal trailing off the contact point is what makes
 * a wall touch read on screen.
 *
 * The simulation is a fixed pool on the CPU (a few hundred points at most), drawn as one
 * additive point cloud.
 */
export const SPARKS = Object.freeze({
  capacity: 384,
  // Sliding slower than this (m/s) only scuffs; above it the shower grows with the slide speed.
  slideThreshold: 3,
  perSlideSpeed: 9,
  // Sparks per m/s of closing speed in a hard hit, emitted at once.
  perImpactSpeed: 6,
  maxRate: 520,
  life: [0.18, 0.55],
  gravity: 9.8,
  // Air drag, per second: small hot fragments slow quickly.
  drag: 2.2,
  // Height of the contact above the car's ground point (body sill / bumper).
  contactHeight: 0.32,
});

/** An empty pool. Each spark: position, velocity, age and lifetime (age >= life is dead). */
export function createSparkPool(capacity = SPARKS.capacity) {
  return {
    capacity,
    position: new Float32Array(capacity * 3),
    velocity: new Float32Array(capacity * 3),
    age: new Float32Array(capacity).fill(1),
    life: new Float32Array(capacity).fill(1),
    next: 0,
    carry: 0,
  };
}

/** How many sparks a contact sheds over dt: a steady stream while sliding plus a burst on impact. */
export function sparkCount(slideSpeed, closingSpeed, dt) {
  const stream = Math.max(0, slideSpeed - SPARKS.slideThreshold) * SPARKS.perSlideSpeed;
  return Math.min(SPARKS.maxRate, stream) * dt + Math.max(0, closingSpeed - 1) * SPARKS.perImpactSpeed;
}

/**
 * Emits sparks for one collision contact. `impact` is a collision.step() record (pointX/Z,
 * normalX/Z, slideSpeed, speed and, where it is not the bumper that touches, height above the ground);
 * the car supplies its ground height and velocity. `random`
 * returns [0, 1).
 */
export function emitSparks(pool, impact, car, dt, random = Math.random) {
  const wanted = sparkCount(impact.slideSpeed ?? 0, impact.speed ?? 0, dt) + pool.carry;
  const count = Math.floor(wanted);
  pool.carry = wanted - count;
  const y = (car.y ?? 0) + (impact.height ?? SPARKS.contactHeight);
  for (let n = 0; n < count; n++) {
    const i = pool.next;
    pool.next = (pool.next + 1) % pool.capacity;
    const p = i * 3;
    pool.position[p] = impact.pointX + (random() - 0.5) * 0.3;
    pool.position[p + 1] = y + (random() - 0.5) * 0.15;
    pool.position[p + 2] = impact.pointZ + (random() - 0.5) * 0.3;
    // Fragments keep much of the car's motion along the wall, kick off the wall face and up.
    const carry = 0.45 + 0.4 * random();
    const kick = 0.6 + 2.4 * random();
    pool.velocity[p] = car.vx * carry + impact.normalX * kick + (random() - 0.5) * 2.5;
    pool.velocity[p + 1] = 0.4 + 2.6 * random();
    pool.velocity[p + 2] = car.vz * carry + impact.normalZ * kick + (random() - 0.5) * 2.5;
    pool.age[i] = 0;
    pool.life[i] = SPARKS.life[0] + (SPARKS.life[1] - SPARKS.life[0]) * random();
  }
  return count;
}

/** Advances every live spark; ones that reach the ground bounce once, low and dulled. */
export function stepSparks(pool, dt, groundAt = null) {
  const damping = Math.exp(-SPARKS.drag * dt);
  let alive = 0;
  for (let i = 0; i < pool.capacity; i++) {
    if (pool.age[i] >= pool.life[i]) continue;
    pool.age[i] += dt;
    const p = i * 3;
    pool.velocity[p] *= damping;
    pool.velocity[p + 1] = pool.velocity[p + 1] * damping - SPARKS.gravity * dt;
    pool.velocity[p + 2] *= damping;
    pool.position[p] += pool.velocity[p] * dt;
    pool.position[p + 1] += pool.velocity[p + 1] * dt;
    pool.position[p + 2] += pool.velocity[p + 2] * dt;
    if (groundAt) {
      const ground = groundAt(pool.position[p], pool.position[p + 2]);
      if (pool.position[p + 1] < ground && pool.velocity[p + 1] < 0) {
        pool.position[p + 1] = ground;
        pool.velocity[p + 1] *= -0.3;
      }
    }
    if (pool.age[i] < pool.life[i]) alive++;
  }
  return alive;
}

/** Heat in [0, 1]: white-hot when shed, cooling to dull orange, 0 once dead. */
export function sparkHeat(age, life) {
  if (age >= life) return 0;
  return 1 - age / life;
}

const vertexShader = /* glsl */ `
${LIGHTING_GLSL}
uniform float uViewportHeight;
attribute float aHeat;
varying float vHeat;

void main() {
  vHeat = aHeat;
  if (aHeat <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vec4 viewPos = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewPos;
  // Drawn larger than a real fragment (8 cm) and never under 2.5 px: TAA averages a sub-pixel
  // spark away, and a distant shower should still twinkle.
  float pixelsPerMetre = projectionMatrix[1][1] * 0.5 * uViewportHeight / max(-viewPos.z, 0.1);
  gl_PointSize = clamp(0.08 * (0.6 + 0.6 * aHeat) * pixelsPerMetre, 2.5, 18.0);
}
`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
varying float vHeat;

void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float core = exp(-dot(q, q) * 3.0);
  if (core < 0.03) discard;
  // Cooling steel: white-yellow when shed, deep orange as it dies.
  vec3 hot = mix(vec3(1.0, 0.28, 0.04), vec3(1.0, 0.78, 0.42), vHeat * vHeat);
  vec3 color = hot * core * (2.0 + 8.0 * vHeat);
  gl_FragColor = finalColor(color, ${TAG.WORLD.toFixed(1)});
}
`;

/** The pool plus its point cloud. Call emit() per contact and update() once per step. */
export function createSparks({ groundAt = null } = {}) {
  const pool = createSparkPool();
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(pool.position, 3);
  const heat = new THREE.BufferAttribute(new Float32Array(pool.capacity), 1);
  positions.setUsage(THREE.DynamicDrawUsage);
  heat.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('aHeat', heat);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);

  const material = new THREE.ShaderMaterial({
    uniforms: withShared({ uViewportHeight: { value: 1080 } }),
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    // Adds light to the colour but leaves the alpha channel, which holds the material tag.
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.Points(geometry, material);
  mesh.name = 'sparks';
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  let alive = 0;
  mesh.visible = false;

  function emit(impact, car, dt) {
    if (emitSparks(pool, impact, car, dt) > 0) alive = pool.capacity;
  }

  function update(dt, viewportHeight) {
    if (alive === 0) return;
    alive = stepSparks(pool, dt, groundAt);
    for (let i = 0; i < pool.capacity; i++) heat.array[i] = sparkHeat(pool.age[i], pool.life[i]);
    positions.needsUpdate = true;
    heat.needsUpdate = true;
    material.uniforms.uViewportHeight.value = viewportHeight;
    mesh.visible = alive > 0;
  }

  function reset() {
    pool.age.fill(1);
    pool.life.fill(1);
    alive = 0;
    mesh.visible = false;
  }

  return { mesh, emit, update, reset, pool };
}

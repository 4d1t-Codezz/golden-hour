import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from './sharedLighting.js';
import { createSparkPool, stepSparks } from './sparks.js';

/** Pieces of bodywork tumbling along the road, and the splinters of glass and plastic around them. */

const GRAVITY = 9.81;
const MAX_PIECES = 14;
// A piece is forgotten once it is this far behind (metres) or this old (seconds).
const FORGET_DISTANCE = 220;
const FORGET_AGE = 40;
const BOUNCE = 0.32;
const SLIDE_FRICTION = 5.5;
const AIR_DRAG = 0.25;

const up = new THREE.Vector3(0, 1, 0);
const axis = new THREE.Vector3();
const face = new THREE.Vector3();
const turn = new THREE.Quaternion();

/** Half the height of a box with half size `half` as it lies in `quaternion`. */
function halfHeight(half, quaternion) {
  let height = 0;
  for (const name of ['x', 'y', 'z']) {
    axis.set(name === 'x' ? 1 : 0, name === 'y' ? 1 : 0, name === 'z' ? 1 : 0).applyQuaternion(quaternion);
    height += Math.abs(axis.y) * half[name];
  }
  return height;
}

/**
 * One step of a piece: { position, quaternion, velocity, spin, half }, a tumbling box that bounces,
 * slides to a halt and comes to rest on its flattest side.
 */
export function stepPiece(piece, dt, groundAt) {
  const { position, quaternion, velocity, spin, half } = piece;
  const drag = Math.exp(-AIR_DRAG * dt);
  velocity.multiplyScalar(drag);
  velocity.y -= GRAVITY * dt;
  position.addScaledVector(velocity, dt);
  const rate = spin.length();
  if (rate > 1e-4) quaternion.premultiply(turn.setFromAxisAngle(axis.copy(spin).divideScalar(rate), rate * dt)).normalize();

  const floor = groundAt(position.x, position.z) + halfHeight(half, quaternion);
  if (position.y > floor) return;
  position.y = floor;
  if (velocity.y < 0) velocity.y = velocity.y < -0.8 ? -velocity.y * BOUNCE : 0;
  const speed = Math.hypot(velocity.x, velocity.z);
  const left = speed > 0 ? Math.max(0, speed - SLIDE_FRICTION * dt) / speed : 0;
  velocity.x *= left;
  velocity.z *= left;
  // The road trips it up: it rolls over in the direction it slides, less and less.
  const roll = speed * 1.4;
  const grip = 1 - Math.exp(-6 * dt);
  spin.x += ((velocity.z / (speed || 1)) * roll - spin.x) * grip;
  spin.z += ((-velocity.x / (speed || 1)) * roll - spin.z) * grip;
  spin.y *= Math.exp(-3 * dt);
  if (speed < 3) {
    // Lies down on its flat side.
    const thin = half.x < half.y && half.x < half.z ? 'x' : half.y < half.z ? 'y' : 'z';
    face.set(thin === 'x' ? 1 : 0, thin === 'y' ? 1 : 0, thin === 'z' ? 1 : 0).applyQuaternion(quaternion);
    if (face.y < 0) face.negate();
    turn.setFromUnitVectors(face, up);
    quaternion.premultiply(new THREE.Quaternion().slerp(turn, 1 - Math.exp(-7 * dt)));
    spin.multiplyScalar(Math.exp(-9 * dt));
  }
}

const CHIP_COLOURS = { glass: [0.5, 0.58, 0.56], lamp: [0.75, 0.75, 0.78], tail: [0.4, 0.015, 0.01], plastic: [0.02, 0.02, 0.022] };

const chipVertex = /* glsl */ `
uniform float uViewportHeight;
attribute vec4 aChip;
varying vec3 vColor;
varying vec3 vWorldPos;
varying float vTurn;
void main() {
  if (aChip.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vColor = aChip.rgb;
  vWorldPos = position;
  // Flashes as it tumbles; at rest it lies still.
  vTurn = position.y * 21.0 + position.x * 7.0 + position.z * 9.0;
  vec4 view = viewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * view;
  gl_PointSize = clamp(aChip.w * projectionMatrix[1][1] * 0.5 * uViewportHeight / max(-view.z, 0.1), 1.6, 22.0);
}
`;

const chipFragment = /* glsl */ `
${LIGHTING_GLSL}
varying vec3 vColor;
varying vec3 vWorldPos;
varying float vTurn;
void main() {
  // A splinter: a square cut off askew.
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float c = cos(vTurn);
  float s = sin(vTurn);
  q = mat2(c, s, -s, c) * q;
  if (abs(q.x) > 0.8 || abs(q.y) > 0.45 + 0.35 * q.x) discard;
  vec3 n = normalize(vec3(0.6 * c, 1.0, 0.6 * s));
  float glint = pow(max(0.0, sin(vTurn * 1.7)), 12.0);
  vec3 light = ambientLightAt(n, vWorldPos) + uSunColor * (0.35 + 3.0 * glint) * sunShadow(vWorldPos) + vec3(0.09, 0.075, 0.055) * (1.0 + 5.0 * glint) * uNight;
  gl_FragColor = finalColor(applyFog(vColor * light, vWorldPos), TAG_WORLD);
}
`;

export function createDebris({ groundAt }) {
  const group = new THREE.Group();
  group.name = 'debris';
  const pieces = [];

  // Splinters fly like sparks, only longer.
  const chips = createSparkPool(360);
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(chips.position, 3).setUsage(THREE.DynamicDrawUsage);
  // Colour and size, metres; size 0 is no chip.
  const looks = new THREE.BufferAttribute(new Float32Array(chips.capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('aChip', looks);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  const material = new THREE.ShaderMaterial({ name: 'chips', uniforms: withShared({ uViewportHeight: { value: 1080 } }), vertexShader: chipVertex, fragmentShader: chipFragment });
  const cloud = new THREE.Points(geometry, material);
  cloud.name = 'chips';
  cloud.frustumCulled = false;
  cloud.visible = false;
  group.add(cloud);
  let flying = 0;

  function drop(piece) {
    group.remove(piece.object);
    piece.object.traverse((object) => object.geometry?.dispose());
  }

  return {
    group,
    pieces,
    /** Throws a piece: an object whose origin is its middle, with half its size and its motion in the world. */
    throwPiece({ object, half, position, quaternion, velocity, spin }) {
      const piece = { object, half, position, quaternion, velocity, spin, age: 0 };
      object.traverse((child) => child.layers.enable(LAYER.MIRROR));
      object.position.copy(position);
      object.quaternion.copy(quaternion);
      group.add(object);
      pieces.push(piece);
      if (pieces.length > MAX_PIECES) drop(pieces.shift());
      return piece;
    },
    /** `count` splinters of a kind from around a point, carried along by the car. */
    splinter(kind, count, at, velocity, spread, random = Math.random) {
      for (let n = 0; n < count; n++) {
        const i = chips.next;
        chips.next = (chips.next + 1) % chips.capacity;
        const p = i * 3;
        for (const [c, name] of ['x', 'y', 'z'].entries()) {
          chips.position[p + c] = at[name] + (random() - 0.5) * spread;
          chips.velocity[p + c] = velocity[name] * (0.5 + 0.55 * random()) + (random() - 0.5) * 5;
        }
        chips.velocity[p + 1] = 0.5 + 3.5 * random();
        chips.age[i] = 0;
        chips.life[i] = 2 + 5 * random();
        looks.array.set(CHIP_COLOURS[kind], i * 4);
        looks.array[i * 4 + 3] = 0.012 + 0.03 * random() ** 2;
      }
      flying = chips.capacity;
    },
    update(dt, viewer, viewportHeight) {
      for (let i = pieces.length - 1; i >= 0; i--) {
        const piece = pieces[i];
        piece.age += dt;
        stepPiece(piece, dt, groundAt);
        piece.object.position.copy(piece.position);
        piece.object.quaternion.copy(piece.quaternion);
        if (piece.age > FORGET_AGE || Math.hypot(piece.position.x - viewer.x, piece.position.z - viewer.z) > FORGET_DISTANCE) {
          drop(piece);
          pieces.splice(i, 1);
        }
      }
      if (pieces.length) for (const { object } of pieces) object.updateMatrixWorld(true);
      if (!flying) return;
      flying = stepSparks(chips, dt, groundAt);
      for (let i = 0; i < chips.capacity; i++) {
        if (chips.age[i] >= chips.life[i]) looks.array[i * 4 + 3] = 0;
        // On the road they stop where a spark would go on gliding.
        else if (Math.abs(chips.velocity[i * 3 + 1]) < 0.3) for (const c of [0, 2]) chips.velocity[i * 3 + c] *= Math.exp(-5 * dt);
      }
      positions.needsUpdate = looks.needsUpdate = true;
      material.uniforms.uViewportHeight.value = viewportHeight;
      cloud.visible = flying > 0;
    },
    clear() {
      for (const piece of pieces.splice(0)) drop(piece);
      chips.age.fill(1);
      chips.life.fill(1);
      flying = 0;
      cloud.visible = false;
    },
  };
}

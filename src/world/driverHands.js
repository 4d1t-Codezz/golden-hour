import * as THREE from 'three';
import { createPaddleFingers, handAngle } from '../game/grip.js';
import { COCKPIT_PART as PART, range, vector, wheelPlace } from './cockpitParts.js';
import { merge, sweep } from './cockpitShapes.js';

// The driver's hands on the wheel, in grey leather gloves, and forearms in dark sleeves. The hand is the
// rigged one of the WebXR Input Profiles (MIT): it is bent around the rim once when it loads, and is a
// plain mesh from then on. Its joints follow the WebXR convention: -z along the finger, y out of the
// back of the hand, x to the right of a left hand laid flat, where its thumb is.

export const HAND_URL = new URL('../../assets/cockpit/hand.glb', import.meta.url).href;

const degrees = THREE.MathUtils.degToRad;
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
// Degrees that each joint of a finger bends around the rim, from the knuckle on, and how far the fingers
// spread. `paddle`: the finger lies on the paddle behind the wheel and has pulled it. The bends of the grip
// were fitted by a search, for the skin to lie on a rim as thick as RIM without going into it.
const CURL = Object.freeze({
  index: { grip: [57, 36, 33], paddle: [30, 26, 18], spread: 3 },
  middle: { grip: [59, 50, 38], paddle: [59, 50, 38], spread: 0 },
  ring: { grip: [55, 57, 39], paddle: [55, 57, 39], spread: -2 },
  pinky: { grip: [45, 60, 39], paddle: [45, 60, 39], spread: -5 },
});
// The thumb lies over the front of the rim, toward the spoke: turns of its three joints about x, y and z.
const THUMB = [[3, -19, -2], [-2, -16, 0], [-2, -11, 0]];

// The hands hold a round wheel a little above its middle: how far round from the horizontal (radians).
const HELD_AT = 0.3;
// Half as thick as the rims of the wheels are, in metres.
export const RIM = 0.0165;
// Where the middle of the rim lies in the hand, from the wrist: x, y, z in metres.
const RIM_IN_HAND = vector(-0.001, -0.0474, -0.0764);
// How the hand comes to the rim, about the wheel's own axes: from outside, the thumb on its front, so far round it
// that the driver sees the fingertips come out on the inside.
const TILT = Object.freeze({ up: 0.34, out: 0.45 });

// The elbow, from the driver's eyes: to the side, down and forward.
const ELBOW = Object.freeze([0.27, -0.44, 0.06]);
// Where the glove's cuff begins and ends, in metres from the wrist toward the elbow, and where the sleeve
// comes out of it.
const CUFF = Object.freeze([-0.012, 0.036]);
const SLEEVE_FROM = 0.026;
const ARM_LENGTH = 0.27;

/**
 * How much of its surroundings each vertex of a closed shape sees past the rest of the shape, 0..1: little
 * between the fingers. Each triangle is taken as a disk that covers a part of the view (Bunnell, GPU Gems 2).
 */
export function creases(geometry) {
  const { index, attributes: { position, normal } } = geometry;
  const [a, b, c, n, toward] = range(5, () => vector(0, 0, 0));
  const disks = [];
  for (let i = 0; i < index.count; i += 3) {
    [a, b, c].forEach((corner, k) => corner.fromBufferAttribute(position, index.getX(i + k)));
    const middle = vector(0, 0, 0).add(a).add(b).add(c).divideScalar(3);
    const facing = b.sub(a).cross(c.sub(a)).clone();
    const area = facing.length() / 2;
    if (area > 0) disks.push({ middle, area, facing: facing.normalize() });
  }
  return Float32Array.from({ length: position.count }, (_, i) => {
    a.fromBufferAttribute(position, i);
    n.fromBufferAttribute(normal, i);
    let covered = 0;
    for (const { middle, area, facing } of disks) {
      toward.subVectors(middle, a);
      const square = toward.lengthSq();
      if (square < 1e-10) continue;
      toward.divideScalar(Math.sqrt(square));
      const [ahead, faced] = [n.dot(toward), -facing.dot(toward)];
      if (ahead > 0 && faced > 0) covered += (area * ahead * faced) / (Math.PI * square + area);
    }
    return Math.max(0, 1 - covered);
  });
}

function setOpenness(geometry, openness, seen = null) {
  const { position, normal } = geometry.attributes;
  // Hands on the wheel see the sky through the windscreen from above and ahead; their undersides see none.
  const toward = vector(0, 0.75, 0.66);
  const open = new Float32Array(position.count * 4);
  const n = vector(0, 0, 0);
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i).applyMatrix4(openness);
    open.set([toward.x, toward.y, toward.z, 0.5 * Math.max(0, 0.45 + 0.55 * n.dot(toward)) * (seen ? seen[i] : 1)], i * 4);
  }
  geometry.setAttribute('aOpen', new THREE.BufferAttribute(open, 4));
  return geometry;
}

// Metres from a seam or a joint at which nothing of it is seen any more.
const NO_SEAM = 0.03;

/**
 * Where the glove is sewn and where it folds, for each vertex of the hand as the file has it: metres to the nearest
 * joint of its finger, metres to the seam along the finger's side or, on the back of the hand, along the bone
 * under it; and whether there are any here, 0 or 1. All lie in planes, so that they are exact between the vertices.
 */
export function seamsOf({ skeleton, geometry }) {
  const names = skeleton.bones.map(({ name }) => name);
  const middleOf = (bone) => vector(0, 0, 0).setFromMatrixPosition(skeleton.boneInverses[bone].clone().invert());
  const lengthOf = (bone, next) => middleOf(bone).distanceTo(middleOf(next));
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const seams = new Float32Array(position.count * 3);
  const p = vector(0, 0, 0);
  for (let i = 0; i < position.count; i++) {
    const most = [0, 1, 2, 3].reduce((best, k) => (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best) ? k : best), 0);
    const bone = skinIndex.getComponent(i, most);
    const [, finger, joint] = names[bone].match(/^(\w+?)(?:-finger)?-(metacarpal|phalanx-\w+)$/) ?? [];
    if (!joint) continue;
    p.fromBufferAttribute(position, i).applyMatrix4(skeleton.boneInverses[bone]);
    // -z runs along the finger and y out of its back.
    if (joint === 'metacarpal') {
      // The thumb's is sewn along its side, as its other bones are.
      const isThumb = finger === 'thumb';
      const isSewn = isThumb || (p.y > 0 && FINGERS.slice(0, 3).includes(finger));
      const knuckle = p.z + lengthOf(bone, names.indexOf(`${finger}${isThumb ? '' : '-finger'}-phalanx-proximal`));
      seams.set([knuckle, isThumb ? p.y : isSewn ? p.x : NO_SEAM, isSewn ? 1 : 0], i * 3);
    } else seams.set([p.z, p.y, 1], i * 3);
  }
  return seams;
}

/** How freely light reaches the glove past the rim in it: `gap`, metres from the rim's surface. */
const pastRim = (gap) => 0.35 + 0.65 * THREE.MathUtils.smoothstep(gap, 0, 0.018);

/** Bends the hand of the file (a GLTF scene): the positions of its vertices from the wrist, with the finger at the paddle or not. */
export function bendHand(scene, pose) {
  let mesh = null;
  scene.traverse((object) => {
    if (object.isSkinnedMesh) mesh = object;
  });
  const { skeleton, geometry } = mesh;
  const rest = new Map(skeleton.bones.map((bone, i) => [bone.name, skeleton.boneInverses[i].clone().invert()]));
  const bent = new Map([['wrist', new THREE.Matrix4()]]);
  const turn = new THREE.Matrix4();
  const bend = (name, before, [x, y, z]) => {
    const step = rest.get(before).clone().invert().multiply(rest.get(name));
    bent.set(name, bent.get(before).clone().multiply(step).multiply(turn.makeRotationFromEuler(new THREE.Euler(degrees(x), degrees(y), degrees(z)))));
  };
  for (const finger of FINGERS) {
    const { [pose]: curl, spread } = CURL[finger];
    const joint = (name) => `${finger}-finger-${name}`;
    bend(joint('metacarpal'), 'wrist', [0, 0, 0]);
    bend(joint('phalanx-proximal'), joint('metacarpal'), [-curl[0], -spread, 0]);
    bend(joint('phalanx-intermediate'), joint('phalanx-proximal'), [-curl[1], 0, 0]);
    bend(joint('phalanx-distal'), joint('phalanx-intermediate'), [-curl[2], 0, 0]);
    bend(joint('tip'), joint('phalanx-distal'), [0, 0, 0]);
  }
  bend('thumb-metacarpal', 'wrist', THUMB[0]);
  bend('thumb-phalanx-proximal', 'thumb-metacarpal', THUMB[1]);
  bend('thumb-phalanx-distal', 'thumb-phalanx-proximal', THUMB[2]);
  bend('thumb-tip', 'thumb-phalanx-distal', [0, 0, 0]);
  if (bent.size !== rest.size) throw new Error('The hand has other joints than expected');

  const moves = skeleton.bones.map((bone, i) => bent.get(bone.name).clone().multiply(skeleton.boneInverses[i]));
  const { position, skinIndex, skinWeight } = geometry.attributes;
  const result = new Float32Array(position.count * 3);
  const [from, part, sum] = [vector(0, 0, 0), vector(0, 0, 0), vector(0, 0, 0)];
  for (let i = 0; i < position.count; i++) {
    from.fromBufferAttribute(position, i);
    sum.set(0, 0, 0);
    let total = 0;
    for (let k = 0; k < 4; k++) {
      const weight = skinWeight.getComponent(i, k);
      if (weight === 0) continue;
      sum.addScaledVector(part.copy(from).applyMatrix4(moves[skinIndex.getComponent(i, k)]), weight);
      total += weight;
    }
    result.set([sum.x / total, sum.y / total, sum.z / total], i * 3);
  }
  return { positions: result, index: [...geometry.index.array], uv: geometry.attributes.uv, seams: seamsOf(mesh) };
}

/** From the left hand's wrist to the wheel's frame (x to the driver's right, z toward them), at rest. */
function gripPlace(radius, held = HELD_AT) {
  const hand = new THREE.Matrix4().makeBasis(vector(0, 1, 0), vector(-1, 0, 0), vector(0, 0, 1));
  return new THREE.Matrix4().makeRotationZ(-held)
    .multiply(new THREE.Matrix4().makeTranslation(-radius, 0, 0))
    .multiply(new THREE.Matrix4().makeRotationX(TILT.up))
    .multiply(new THREE.Matrix4().makeRotationY(TILT.out))
    .multiply(hand)
    .multiply(new THREE.Matrix4().makeTranslation(-RIM_IN_HAND.x, -RIM_IN_HAND.y, -RIM_IN_HAND.z));
}

/** Metres from the surface of an ordinary rim to a vertex of the hand that holds it. */
function rimGap(positions, i) {
  const RADIUS = 0.165;
  const { x, y, z } = vector(0, 0, 0).fromArray(positions, i * 3).applyMatrix4(gripPlace(RADIUS));
  return Math.hypot(Math.hypot(x, y) - RADIUS, z) - RIM;
}

/** The hands' surface, smooth over the seams of the texture, where the file splits its vertices. */
function smoothNormals(geometry) {
  geometry.computeVertexNormals();
  const { position, normal } = geometry.attributes;
  const shared = new Map();
  const n = vector(0, 0, 0);
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map((value) => Math.round(value * 1e5)).join();
    if (!shared.has(key)) shared.set(key, { sum: vector(0, 0, 0), at: [] });
    const entry = shared.get(key);
    entry.sum.add(n.fromBufferAttribute(normal, i));
    entry.at.push(i);
  }
  for (const { sum, at } of shared.values()) {
    sum.normalize();
    for (const i of at) normal.setXYZ(i, sum.x, sum.y, sum.z);
  }
}

/** Rings around the arm, along +z from the wrist to the elbow: size(t) half its width at the share t of the way. */
function armRings(from, to, count, part, size, twist = () => 0) {
  const path = range(count, (t) => vector(0, -0.004 * Math.sin(t * Math.PI), from + (to - from) * t));
  return sweep(path, (t) => range(25, (u) => u * Math.PI * 2).slice(0, -1)
    .map((angle) => [size(t) * 1.1 * Math.cos(angle), size(t) * 0.92 * Math.sin(angle + twist(t))]), part, vector(1, 0, 0));
}

/** The sleeve, with the folds of cloth pushed up it, and the glove's cuff with its rolled hem around its end. */
function forearm() {
  const folds = (t) => 1 + 0.016 * Math.sin(t * 41) * Math.sin(t * 13 + 1) + 0.012 * Math.sin(t * 77 + 2);
  const sleeve = armRings(SLEEVE_FROM, ARM_LENGTH, 34, PART.SLEEVE, (t) => (0.031 + 0.01 * Math.min(1, t * 1.5)) * folds(t), (t) => 0.08 * Math.sin(t * 19));
  const cuff = armRings(...CUFF, 25, PART.GLOVE, (t) => {
    const hem = Math.sqrt(Math.max(0, 1 - ((t - 0.88) / 0.12) ** 2));
    // A dip before the hem, as if a band held it, and the cuff's end turned in to the sleeve.
    return 0.0295 + 0.0055 * Math.min(1, t * 1.6) - 0.0012 * Math.exp(-(((t - 0.68) / 0.06) ** 2)) + 0.0026 * hem - 0.006 * Math.max(0, t - 0.97) / 0.03;
  });
  return merge([cuff, sleeve]);
}

/**
 * makeMesh(name): an empty mesh in the cabin's material that shows what lies in its `matrix`, in car space.
 * holdsAt: two vectors that keep where on the rim the hands are, in car space.
 * load() once, then setCar() for each car and update() for each frame.
 */
export function createDriverHands({ makeMesh, loadModel, holdsAt = [vector(0, 0, 0), vector(0, 0, 0)] }) {
  const sides = [{ name: 'left', side: 1 }, { name: 'right', side: -1 }].map((entry) => ({
    ...entry, hand: makeMesh(`${entry.name}Hand`), arm: makeMesh(`${entry.name}Arm`), pulled: 0, elbow: vector(0, 0, 0),
  }));
  const fingers = createPaddleFingers();
  let shapes = null;
  let atRest = new THREE.Matrix4();
  let grip = new THREE.Matrix4();
  const wrist = vector(0, 0, 0);
  const [right, up, back] = [vector(0, 0, 0), vector(0, 0, 0), vector(0, 0, 0)];
  const turn = new THREE.Matrix4();
  const turned = new THREE.Matrix4();
  const mirrored = new THREE.Matrix4().makeScale(-1, 1, 1);

  function place(mesh, matrix) {
    mesh.matrix.copy(matrix);
    mesh.matrixWorldNeedsUpdate = true;
    mesh.material.uniforms.uInCar.value.copy(matrix);
  }

  /** Moves the vertices of a hand toward the pose at the paddle. */
  function pull(entry, share) {
    if (entry.pulled === share) return;
    entry.pulled = share;
    const { position } = entry.hand.geometry.attributes;
    for (let i = 0; i < position.array.length; i++) position.array[i] = shapes.grip[i] + (shapes.paddle[i] - shapes.grip[i]) * share;
    position.needsUpdate = true;
  }

  return {
    async load() {
      if (shapes) return;
      const scene = await loadModel(HAND_URL);
      const [held, atPaddle] = ['grip', 'paddle'].map((pose) => bendHand(scene, pose));
      // On the wheel's near side the hand's own axes are turned: see gripPlace().
      const toCar = new THREE.Matrix4().extractRotation(new THREE.Matrix4().multiplyMatrices(wheelPlace({ eye: [0, 0, 0], wheel: { at: [0, 0], lean: 0.4 } }), gripPlace(0)));
      // The inner side of an arm points up, as the thumb does.
      const armToCar = new THREE.Matrix4().makeBasis(vector(0, 1, 0), vector(1, 0, 0), vector(0, 0, -1));
      let seen = null;
      // The right hand is the left one in a mirror. Each has vertices of its own, for its finger to move.
      for (const { hand, arm } of sides) {
        const geometry = new THREE.BufferGeometry().setIndex(held.index);
        geometry.setAttribute('position', new THREE.BufferAttribute(held.positions.slice(), 3).setUsage(THREE.DynamicDrawUsage));
        const uv = held.uv.clone();
        // Metres of leather, roughly, for its grain.
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.34, uv.getY(i) * 0.34);
        geometry.setAttribute('uv', uv);
        smoothNormals(geometry);
        geometry.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(uv.count).fill(PART.GLOVE), 1));
        geometry.setAttribute('aSeam', new THREE.BufferAttribute(held.seams, 3));
        seen ??= creases(geometry).map((share, i) => share * pastRim(rimGap(held.positions, i)));
        setOpenness(geometry, toCar, seen);
        hand.geometry = geometry;
        arm.geometry = setOpenness(forearm(), armToCar);
      }
      shapes = { grip: held.positions, paddle: atPaddle.positions };
    },
    setCar(fit) {
      atRest = wheelPlace(fit);
      grip = gripPlace(fit.wheel.radius - RIM, fit.wheel.held);
      const [x, y, z] = fit.eye;
      for (const { side, elbow } of sides) elbow.set(x + side * ELBOW[0], y + ELBOW[1], z + ELBOW[2]);
    },
    update(vehicle, wheelAngle, dt) {
      if (!shapes) return;
      const pulled = fingers.update(vehicle, dt);
      turn.makeRotationZ(-handAngle(wheelAngle));
      sides.forEach((entry, i) => {
        const { name, side, hand, arm, elbow } = entry;
        pull(entry, pulled[name]);
        turned.multiplyMatrices(atRest, turn);
        if (side < 0) turned.multiply(mirrored);
        turned.multiply(grip);
        place(hand, turned);
        holdsAt[i].copy(RIM_IN_HAND).applyMatrix4(turned);
        wrist.setFromMatrixPosition(turned);
        // The forearm goes from the wrist to the elbow, and turns half as much as the hand does.
        back.subVectors(elbow, wrist).normalize();
        right.setFromMatrixColumn(turned, 0);
        up.crossVectors(back, right).normalize();
        right.crossVectors(up, back);
        turned.makeBasis(right, up, back).setPosition(wrist);
        place(arm, turned);
      });
    },
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createPaddleFingers, handAngle } from '../src/game/grip.js';
import { COCKPIT_PART, wheelPlace } from '../src/world/cockpitParts.js';
import { COCKPITS } from '../src/world/cockpits/index.js';
import { HAND_URL, RIM, creases, createDriverHands } from '../src/world/driverHands.js';

const FRAME = 1 / 60;

async function hands(car = 'c8') {
  const { buffer, byteOffset, byteLength } = readFileSync(new URL(HAND_URL));
  const loadModel = async () => (await new GLTFLoader().parseAsync(buffer.slice(byteOffset, byteOffset + byteLength), '')).scene;
  const meshes = {};
  const makeMesh = (name) => (meshes[name] = new THREE.Mesh(new THREE.BufferGeometry(), { uniforms: { uInCar: { value: new THREE.Matrix4() } } }));
  const holdsAt = [new THREE.Vector3(), new THREE.Vector3()];
  const driver = createDriverHands({ makeMesh, loadModel, holdsAt });
  await driver.load();
  const { fit } = COCKPITS[car];
  driver.setCar(fit);
  driver.update({}, 0, FRAME);
  return { driver, meshes, fit, holdsAt };
}

/** The vertices of `mesh` as seen from the wheel: x to the driver's right, y up, z toward the driver. */
function onWheel(mesh, fit) {
  const toWheel = wheelPlace(fit).invert().multiply(mesh.matrix);
  const { position } = mesh.geometry.attributes;
  return Array.from({ length: position.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(toWheel));
}

test('each hand holds the rim on its own side: all round, and not through it', async () => {
  const { meshes, fit } = await hands();
  for (const [name, side] of [['leftHand', -1], ['rightHand', 1]]) {
    const middle = fit.wheel.radius - RIM;
    const touching = new Set();
    for (const { x, y, z } of onWheel(meshes[name], fit)) {
      const outward = Math.hypot(x, y) - middle;
      const gap = Math.hypot(outward, z) - RIM;
      assert.ok(x * side > 0, name);
      assert.ok(gap > -0.0015, `${name} is ${-gap * 1000} mm inside the rim`);
      if (gap < 0.003) touching.add(Math.floor((Math.atan2(z, outward) / Math.PI + 1) * 2));
    }
    // Every quarter of the rim's section: in front and behind, on the inside and on the outside.
    assert.deepEqual([...touching].sort(), [0, 1, 2, 3], name);
  }
});

test('it is dark between the fingers and light on a smooth ball', async () => {
  const ball = new THREE.IcosahedronGeometry(0.03, 6);
  ball.setIndex([...ball.attributes.position.array.keys()].slice(0, ball.attributes.position.count));
  assert.ok(Math.min(...creases(ball)) > 0.95);

  const { meshes } = await hands();
  const seen = [...creases(meshes.leftHand.geometry)].sort((a, b) => a - b);
  const at = (share) => seen[Math.floor(share * (seen.length - 1))];
  assert.ok(at(0.1) < 0.45, `the creases see ${at(0.1)}`);
  assert.ok(at(0.9) > 0.85, `the back of the hand sees ${at(0.9)}`);
});

test('the light on the rim gives way where the hands hold it, also when they turn with it', async () => {
  const { driver, holdsAt, fit } = await hands();
  const toWheel = wheelPlace(fit).invert();
  for (const angle of [0, 0.7]) {
    driver.update({}, angle, FRAME);
    const [left, right] = holdsAt.map((at) => at.clone().applyMatrix4(toWheel));
    for (const { x, y, z } of [left, right]) assert.ok(Math.abs(Math.hypot(x, y) - (fit.wheel.radius - RIM)) < 1e-4 && Math.abs(z) < 1e-4);
    // Clockwise as the driver sees it: the left hand goes up.
    if (angle === 0) assert.ok(left.x < 0 && right.x > 0 && Math.abs(left.y - right.y) < 1e-4);
    else assert.ok(left.y > right.y + 0.1);
  }
});

test('the gloves are sewn along the fingers and fold at their joints', async () => {
  const { meshes } = await hands();
  const { aSeam, aPart } = meshes.leftHand.geometry.attributes;
  assert.equal(aSeam.count, aPart.count);
  const sewn = Array.from({ length: aSeam.count }, (_, i) => i).filter((i) => aSeam.getZ(i) > 0);
  assert.ok(sewn.length > aSeam.count * 0.4 && sewn.length < aSeam.count, `${sewn.length} of ${aSeam.count}`);
  // On both sides of joints and seams, and no farther from them than a finger is long, or the ball of the thumb thick.
  for (const [axis, most] of [['getX', 0.08], ['getY', 0.035]]) {
    const away = sewn.map((i) => aSeam[axis](i));
    assert.ok(Math.min(...away) < -0.003 && Math.max(...away) > 0.003, axis);
    assert.ok(away.every((value) => Math.abs(value) < most), `${axis}: ${Math.min(...away)} to ${Math.max(...away)}`);
  }
});

test('the glove ends in a cuff around the sleeve', async () => {
  const { meshes } = await hands();
  const { position, aPart } = meshes.leftArm.geometry.attributes;
  const [cuff, sleeve] = [COCKPIT_PART.GLOVE, COCKPIT_PART.SLEEVE].map((part) => Array.from({ length: position.count }, (_, i) => i).filter((i) => aPart.getX(i) === part));
  const end = Math.max(...cuff.map((i) => position.getZ(i)));
  const width = (among, from, to) => Math.max(...among.filter((i) => position.getZ(i) >= from && position.getZ(i) <= to).map((i) => position.getX(i)));
  assert.ok(width(cuff, end - 0.01, end) > width(sleeve, end - 0.01, end) + 0.001);
  assert.ok(Math.min(...sleeve.map((i) => position.getZ(i))) < end - 0.005, 'the sleeve begins inside it');
});

test('a yoke is held by its grips, not above them where a round wheel has its rim', async () => {
  const { meshes, fit } = await hands('roadster');
  for (const [name, side] of [['leftHand', -1], ['rightHand', 1]]) {
    const points = onWheel(meshes[name], fit);
    assert.ok(points.every(({ x }) => x * side > 0), name);
    // The upper edge of the yoke, assets/cockpit/tesla-roadster-wheel.glb.
    assert.ok(Math.max(...points.map(({ y }) => y)) < 0.044, `${name} reaches over the yoke`);
  }
});

test('the hands go round with the wheel, and the rim slips through them when it turns far', () => {
  assert.equal(handAngle(0.8), 0.8);
  assert.equal(handAngle(-0.8), -0.8);
  assert.ok(handAngle(3) < 1.5 && handAngle(3) > 0.9);
  assert.ok(handAngle(6) > handAngle(3) && handAngle(6) < 1.5);
});

test('the forearms stay with the hands', async () => {
  const { driver, meshes } = await hands();
  for (const angle of [0, 1, -1, 6]) {
    driver.update({}, angle, FRAME);
    for (const side of ['left', 'right']) {
      const [hand, arm] = ['Hand', 'Arm'].map((part) => new THREE.Vector3().setFromMatrixPosition(meshes[side + part].matrix));
      assert.ok(hand.distanceTo(arm) < 1e-6);
      assert.ok(meshes[`${side}Arm`].matrix.elements.every(Number.isFinite));
    }
  }
});

test('the right finger pulls to shift up and the left one to shift down, and lets go again', () => {
  const fingers = createPaddleFingers();
  const run = (state, seconds) => {
    const most = { left: 0, right: 0 };
    let now;
    for (let t = 0; t < seconds; t += FRAME) {
      now = fingers.update(state, FRAME);
      for (const hand of ['left', 'right']) most[hand] = Math.max(most[hand], now[hand]);
    }
    return { most, now: { ...now } };
  };
  assert.deepEqual(run({}, 0.2).most, { left: 0, right: 0 });
  const up = run({ shifting: true, shiftUp: true }, 0.5);
  assert.ok(up.most.right > 0.9 && up.most.left === 0);
  assert.equal(up.now.right, 0);
  run({}, 0.1);
  const down = run({ shifting: true, shiftUp: false }, 0.5);
  assert.ok(down.most.left > 0.9 && down.most.right === 0);
});

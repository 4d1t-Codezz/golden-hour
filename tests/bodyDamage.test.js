import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CAR_MODEL_URL, createCar } from '../src/world/car.js';
import { CAR_MODELS } from '../src/world/carModels.js';
import { createWreck } from '../src/world/wreck.js';
import { crushDepth, DENT_SPEED, strikeFrom } from '../src/world/bodyDamage.js';
import { LAYER } from '../src/render/sharedLighting.js';
import { createDamage } from '../src/game/damage.js';

globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
const load = async (url) => {
  const bytes = readFileSync(fileURLToPath(url));
  const file = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file, '')).scene;
};

const LENGTH = { front: 2.27, rear: -2.27 };
/** An impact as collision.step() reports it: localX counts to the car's right. */
const front = (speed, localX = 0, kind = 'wall') => ({ speed, localX, localZ: LENGTH.front, localNormalX: 0, localNormalZ: -1, slideSpeed: 0, kind });
const rear = (speed, localX = 0) => ({ speed, localX, localZ: LENGTH.rear, localNormalX: 0, localNormalZ: 1, slideSpeed: 0, kind: 'wall' });
const right = (speed, localZ = 0) => ({ speed, localX: 0.95, localZ, localNormalX: -1, localNormalZ: 0, slideSpeed: 0, kind: 'wall' });

async function wreckOf(name) {
  const carModel = createCar({ model: load(CAR_MODEL_URL), loadModel: load });
  await carModel.ready;
  if (name !== 'gt3') await carModel.setModel(name);
  const damage = createDamage();
  const wreck = createWreck({ carModel, sparks: { emit() {} }, groundAt: () => 0, random: () => 0.5 });
  const state = { x: 0, y: 0, z: 0, vx: 0, vz: 20, speed: 20, yawRate: 0, heading: 0 };
  // Long enough apart that every one counts as a blow of its own.
  const hit = (impact) => {
    wreck.update(0.5, state, damage, 1080);
    wreck.hit(impact, state);
  };
  return { carModel, wreck, hit, damage, state };
}
const paintOf = (carModel) => carModel.bodyMeshes().filter((mesh) => ['carPaint', 'carPrint'].includes(mesh.material.name));
function extent(carModel, axis, sign, accept = () => true) {
  let most = -Infinity;
  for (const mesh of paintOf(carModel)) {
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) if (accept(position.getX(i), position.getY(i), position.getZ(i))) most = Math.max(most, sign * position.getComponent(i, axis));
  }
  return most;
}

test('crush depth grows with the hit and light touches bend nothing', () => {
  assert.equal(crushDepth(DENT_SPEED - 0.1, 'front'), 0);
  const depths = [4, 8, 14, 25, 60].map((speed) => crushDepth(speed, 'front'));
  for (let i = 1; i < depths.length; i++) assert.ok(depths[i] > depths[i - 1]);
  assert.ok(depths[0] < 0.06 && depths[2] > 0.2 && depths[4] <= 0.5);
});

test('an impact on the right of the car strikes the model on its -x side', () => {
  const strike = strikeFrom(right(10, 0.4));
  assert.equal(strike.side, 'side');
  assert.ok(strike.x < 0 && strike.nx > 0.99);
  assert.equal(strike.z, 0.4);
});

for (const name of Object.keys(CAR_MODELS)) {
  test(`${name}: hits crush it where they land, add up, and a repair gives back the very same car`, async () => {
    const { carModel, wreck, hit } = await wreckOf(name);
    const pristine = carModel.bodyMeshes().map((mesh) => mesh.geometry);
    const nose = extent(carModel, 2, 1);
    const tail = extent(carModel, 2, -1);
    const roof = extent(carModel, 1, 1, (x, y, z) => Math.abs(z) < 0.6);

    hit(front(1));
    assert.equal(extent(carModel, 2, 1), nose, 'a touch only scratches');
    hit(front(8));
    const once = extent(carModel, 2, 1);
    assert.ok(nose - once > 0.05, `${nose - once} m after 29 km/h`);
    hit(front(20));
    const twice = extent(carModel, 2, 1);
    assert.ok(nose - twice > 0.22 && nose - twice < 0.6, `${nose - twice} m after 72 km/h more`);
    for (let i = 0; i < 8; i++) hit(front(30));
    assert.ok(nose - extent(carModel, 2, 1) < 0.65, 'the car never collapses altogether');
    assert.equal(extent(carModel, 2, -1), tail, 'the tail is untouched');
    assert.ok(Math.abs(extent(carModel, 1, 1, (x, y, z) => Math.abs(z) < 0.6) - roof) < 0.02, 'the roof stands');

    hit(right(15));
    for (const mesh of carModel.bodyMeshes()) {
      const { position, normal, aWound } = mesh.geometry.attributes;
      assert.ok(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite), 'no broken numbers');
      const { array } = mesh.geometry.index;
      assert.ok(array.every((vertex) => vertex < position.count), 'indices in range');
      if (aWound) assert.ok(aWound.array.every((value) => value >= 0 && value <= 1));
    }
    wreck.repair();
    assert.deepEqual(carModel.bodyMeshes().map((mesh) => mesh.geometry), pristine);
    carModel.bodyMeshes().forEach((mesh, i) => assert.equal(mesh.geometry, pristine[i]));
    assert.equal(extent(carModel, 2, 1), nose);
    assert.equal(wreck.loose.length, 0);
  });

  test(`${name}: medium hits tear a bumper loose, hard ones throw parts off, a flank hit takes the mirror`, async () => {
    const { carModel, wreck, hit } = await wreckOf(name);
    hit(front(4));
    assert.equal(wreck.loose.length + wreck.debris.pieces.length, 0);
    hit(front(8, 0.5));
    assert.equal(wreck.loose.length, 1);
    hit(rear(20));
    assert.equal(wreck.loose.length, 0, 'the next hard blow finishes off what hung');
    const thrown = wreck.debris.pieces.length;
    assert.ok(thrown >= 2);
    const widthWhereHit = () => extent(carModel, 0, -1, (x, y, z) => Math.abs(z - 0.3) < 0.3);
    const wide = widthWhereHit();
    hit(right(6, 0.3));
    if (CAR_MODELS[name].mirror === null) {
      // The Roadster's model has no door mirrors: nothing there to break off.
      assert.equal(wreck.debris.pieces.length, thrown, 'no mirror to lose');
    } else {
      assert.ok(wreck.debris.pieces.length > thrown, 'mirror');
      assert.ok(widthWhereHit() < wide);
    }
    for (const { half } of wreck.debris.pieces) assert.ok(half.x < 1.1 && half.y < 0.6 && half.z < 1.1, `${half.x} ${half.y} ${half.z}`);
  });
}

test('a hit only hurts its own corner of the car', async () => {
  const { carModel, hit } = await wreckOf('488');
  hit(front(12, 0.6, 'lamp'));
  let struck = 0;
  let far = 0;
  for (const mesh of paintOf(carModel)) {
    const { position, aWound } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      if (position.getZ(i) > 1.9 && position.getX(i) < -0.4) struck = Math.max(struck, aWound.getY(i));
      if (position.getZ(i) < 0.5 || position.getX(i) > 0.75) far = Math.max(far, aWound.getY(i));
    }
  }
  assert.ok(struck > 0.7);
  assert.ok(far < 0.05, `${far}`);
});

test('a crash from the driver\'s seat bends the whole car, not the view of it, and never the cockpit', async () => {
  const outside = await wreckOf('c8');
  const seated = await wreckOf('c8');
  const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.5, 0.5).translate(0, 0.8, 0.6), new THREE.ShaderMaterial({ name: 'cockpit' }));
  const untouched = cockpit.geometry;
  seated.carModel.body.add(cockpit);
  seated.carModel.setInside(true);
  for (const { hit } of [outside, seated]) {
    hit(front(20, 0.4));
    hit(rear(20));
  }
  const seen = () => {
    const paint = [];
    seated.carModel.body.traverseVisible((object) => object.isMesh && object.material.name === 'carPaint' && paint.push(object));
    return paint;
  };
  assert.equal(cockpit.geometry, untouched);
  assert.equal(seated.wreck.debris.pieces.length, outside.wreck.debris.pieces.length);
  const [view] = seen();
  const [whole] = paintOf(seated.carModel);
  assert.equal(view.geometry.attributes.position, whole.geometry.attributes.position, 'the driver sees the bent bonnet');
  assert.ok(view.geometry.index.count < whole.geometry.index.count);
  seated.carModel.setInside(false);
  assert.deepEqual(seen(), paintOf(seated.carModel));
  for (const [axis, sign] of [[2, 1], [2, -1], [0, 1]]) assert.equal(extent(seated.carModel, axis, sign), extent(outside.carModel, axis, sign));

  // Repaired from the seat, it is whole from there too.
  seated.carModel.setInside(true);
  seated.wreck.repair();
  assert.equal(seen()[0].geometry.attributes.position, paintOf(seated.carModel)[0].geometry.attributes.position);
});

test('a repair lights the lamps again at once, and torn parts stay out of the light in the air', async () => {
  const { carModel, wreck, hit } = await wreckOf('gt3');
  const glow = () => JSON.stringify(carModel.lamps.children.map(({ geometry }) => [geometry.instanceCount, ...Object.values(geometry.attributes).map(({ array }) => [...array.slice(0, 64)])]));
  carModel.setLights({ headlights: 1 });
  const whole = glow();
  hit(front(20, 0.5));
  hit(front(30, -0.5));
  carModel.setLights({ headlights: 1 });
  assert.notEqual(glow(), whole, 'broken lamps glow less');
  for (const { object } of wreck.debris.pieces) object.traverse(({ layers }) => assert.equal(layers.isEnabled(LAYER.AIR), false));
  wreck.repair();
  assert.equal(glow(), whole);
});

test('parts that fly at the driver are not drawn inside the cabin', async () => {
  const { carModel, wreck, hit, damage, state } = await wreckOf('gt3');
  hit(front(20));
  const [piece] = wreck.debris.pieces;
  const shows = (x, y, z) => {
    piece.position.set(x, y, z);
    piece.velocity.set(0, 0, 0);
    wreck.update(1 / 60, state, damage, 1080);
    return piece.object.visible;
  };
  assert.ok(shows(0, 0.9, 0), 'from outside every piece shows');
  carModel.setInside(true);
  assert.equal(shows(0, 0.9, 0.2), false);
  assert.ok(shows(0, 0.9, 3), 'ahead of the windscreen');
  assert.ok(shows(3, 0.9, 0), 'beside the car');
  assert.ok(shows(0, 0.9, -4), 'behind it');
  carModel.setInside(false);
  assert.ok(shows(0, 0.9, 0.2));
});

test('burst tyres sink onto the rim and are whole after a repair', async () => {
  const { carModel, wreck, hit, damage, state } = await wreckOf('c8');
  const tyre = () => carModel.wheels[1].spin.children[0].geometry;
  const pristine = tyre();
  const strike = right(18, 1.2);
  damage.applyImpact(strike);
  hit(strike);
  wreck.update(1 / 60, state, damage, 1080);
  assert.notEqual(tyre(), pristine);
  assert.ok(carModel.wheels[1].pivot.position.y < carModel.wheels[1].restY - 0.01);
  wreck.repair();
  assert.equal(tyre(), pristine);
});

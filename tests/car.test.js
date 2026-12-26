import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CAR_MODEL_URL, PART, TRACK_HALF, WHEELBASE_HALF, createCar, damageLevels, lampPlaces, windowTransmission } from '../src/world/car.js';
import { DEFAULT_LIVERY, LIVERY_PRESETS } from '../src/game/livery.js';
import { createDamage } from '../src/game/damage.js';
import { LAYER } from '../src/render/sharedLighting.js';

// GLTFLoader decodes embedded images with createImageBitmap, which Node lacks. These tests only
// look at geometry, layers and uniforms, so a blank bitmap is enough.
globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });

const glb = readFileSync(new URL('../assets/car/porsche_911_gt3_rs.glb', import.meta.url));

async function loadCar() {
  const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  const car = createCar({ model: Promise.resolve(gltf.scene) });
  await car.ready;
  car.group.updateMatrixWorld(true);
  return car;
}

const meshes = (group) => {
  const list = [];
  group.traverse((o) => o.isMesh && list.push(o));
  return list;
};

const triangles = (mesh) => (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.attributes.position.count) / 3;

test('the group exists before the model has loaded and fills in once it has', async () => {
  let resolveModel;
  const car = createCar({ model: new Promise((resolve) => (resolveModel = resolve)) });
  assert.equal(car.group.name, 'car');
  assert.equal(meshes(car.group).length, 0);
  // Calls made while loading must not throw, and must still apply once the wheels exist.
  car.setWheels(0.3, 0);
  car.setEnvMap(new THREE.CubeTexture());

  const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  resolveModel((await new GLTFLoader().parseAsync(buffer, '')).scene);
  await car.ready;
  car.group.updateMatrixWorld(true);
  assert.ok(meshes(car.group).length > 0);
  const forward = new THREE.Vector3(0, 0, 1).transformDirection(car.group.getObjectByName('wheelFrontLeft').matrixWorld);
  assert.ok(forward.x < -0.25);
  for (const mesh of meshes(car.group)) assert.equal(mesh.material.uniforms.uEnvEnabled.value, 1);
});

test('the car is real size, nose toward +z, standing on y = 0', async () => {
  const { group } = await loadCar();
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.z - 4.57) < 0.05, `length ${size.z}`);
  // Body about 1.90 m; the door mirrors stick out a little further.
  assert.ok(size.x > 1.88 && size.x < 2.06, `width ${size.x}`);
  // Roof about 1.37 m; the swan-neck wing stands a little above it.
  assert.ok(box.max.y > 1.3 && box.max.y < 1.45, `height ${box.max.y}`);
  assert.ok(Math.abs(box.min.y) < 0.005, `lowest point ${box.min.y}`);
  // The front overhang is shorter than the rear one on a rear-engined 911.
  assert.ok(box.max.z < -box.min.z, `nose ${box.max.z}, tail ${box.min.z}`);
});

test('wheel pivots sit on the axles used for terrain sampling, at rolling radius', async () => {
  const { group } = await loadCar();
  const expected = {
    wheelFrontLeft: [1, 1],
    wheelFrontRight: [-1, 1],
    wheelRearLeft: [1, -1],
    wheelRearRight: [-1, -1],
  };
  for (const [name, [side, end]] of Object.entries(expected)) {
    const pivot = group.getObjectByName(name);
    assert.ok(pivot, name);
    assert.ok(Math.abs(pivot.position.x - side * TRACK_HALF) < 0.01, `${name} x ${pivot.position.x}`);
    assert.ok(Math.abs(pivot.position.z - end * WHEELBASE_HALF) < 0.01, `${name} z ${pivot.position.z}`);
    assert.ok(pivot.position.y > 0.3 && pivot.position.y < 0.4, `${name} y ${pivot.position.y}`);
  }
});

test('the car fits a draw-call and triangle budget', async () => {
  const { group } = await loadCar();
  // The mechanicals are hidden, and so cost nothing, until a crystal body shows them.
  const list = meshes(group).filter((mesh) => mesh.visible);
  const total = list.reduce((sum, mesh) => sum + triangles(mesh), 0);
  assert.ok(list.length <= 20, `${list.length} meshes`);
  assert.ok(total <= 260000, `${total} triangles`);
});

test('every car part is a ShaderMaterial in the mirror sets only, the wheels in that of a wet road', async () => {
  const { group } = await loadCar();
  for (const mesh of meshes(group)) {
    assert.ok(mesh.material.isShaderMaterial, mesh.name);
    assert.ok(mesh.layers.isEnabled(LAYER.MAIN));
    const isWheel = mesh.material.name === 'carWheel';
    assert.equal(mesh.layers.isEnabled(LAYER.MIRROR), !isWheel, mesh.name);
    assert.equal(mesh.layers.isEnabled(LAYER.WET_MIRROR), isWheel, mesh.name);
    assert.ok(!mesh.layers.isEnabled(LAYER.PROBE));
    assert.ok(!mesh.layers.isEnabled(LAYER.SHADOW_CASTER));
  }
});

test('setEnvMap reaches every material through the shared uniform', async () => {
  const { group, setEnvMap } = await loadCar();
  const cube = new THREE.CubeTexture();
  setEnvMap(cube);
  for (const mesh of meshes(group)) {
    assert.equal(mesh.material.uniforms.uEnvMap.value, cube);
    assert.equal(mesh.material.uniforms.uEnvEnabled.value, 1);
  }
});

test('positive steer turns the front wheels to the right (-x); rear wheels stay straight', async () => {
  const { group, setWheels } = await loadCar();
  setWheels(0.3, 0);
  group.updateMatrixWorld(true);
  const forward = (name) => new THREE.Vector3(0, 0, 1).transformDirection(group.getObjectByName(name).matrixWorld);
  assert.ok(forward('wheelFrontLeft').x < -0.25);
  assert.ok(forward('wheelFrontRight').x < -0.25);
  assert.ok(Math.abs(forward('wheelRearLeft').x) < 1e-9);
});

test('rolling forward turns the top of the wheel forward, one turn per circumference', async () => {
  const { group, setWheels } = await loadCar();
  const radius = group.getObjectByName('wheelRearLeft').position.y;
  const topOfWheel = () => {
    group.updateMatrixWorld(true);
    return new THREE.Vector3(0, radius, 0).applyMatrix4(group.getObjectByName('wheelRearLeftSpin').matrixWorld);
  };
  setWheels(0, 0);
  const start = topOfWheel();
  setWheels(0, 0.05);
  assert.ok(topOfWheel().z > start.z);
  setWheels(0, 2 * Math.PI * radius);
  assert.ok(topOfWheel().distanceTo(start) < 1e-6);
});

test('each wheel is one mesh whose tyre reaches the ground', async () => {
  const { group } = await loadCar();
  for (const name of ['wheelFrontLeft', 'wheelFrontRight', 'wheelRearLeft', 'wheelRearRight']) {
    const wheelMeshes = meshes(group.getObjectByName(name));
    assert.equal(wheelMeshes.length, 1, name);
    const box = new THREE.Box3().setFromObject(wheelMeshes[0]);
    assert.ok(Math.abs(box.min.y) < 0.005, `${name} lowest point ${box.min.y}`);
  }
});

test('the model URL is resolved relative to the module, so the game runs under a sub-path', () => {
  assert.ok(!CAR_MODEL_URL.startsWith('/'));
  assert.ok(existsSync(fileURLToPath(CAR_MODEL_URL)), CAR_MODEL_URL);
});

// A point given in the body's own car space, as it ends up in the world.
const bodyPoint = (group, x, y, z) => {
  group.updateMatrixWorld(true);
  return new THREE.Vector3(x, y, z).applyMatrix4(group.getObjectByName('car_paint').matrixWorld);
};
const wheelPositions = (group) => {
  group.updateMatrixWorld(true);
  return ['wheelFrontLeft', 'wheelFrontRight', 'wheelRearLeft', 'wheelRearRight'].map((name) =>
    new THREE.Vector3().setFromMatrixPosition(group.getObjectByName(name).matrixWorld),
  );
};

test('body pose: nose up lifts the nose and drops the tail; the wheels stay put', async () => {
  const { group, setBodyPose } = await loadCar();
  const wheelsBefore = wheelPositions(group);
  const nose = bodyPoint(group, 0, 0.5, 2.0);
  const tail = bodyPoint(group, 0, 0.5, -2.0);
  setBodyPose({ pitch: 0.05 });
  assert.ok(bodyPoint(group, 0, 0.5, 2.0).y > nose.y + 0.08);
  assert.ok(bodyPoint(group, 0, 0.5, -2.0).y < tail.y - 0.08);
  // The pivot is near the centre of mass, so the middle of the car barely moves.
  assert.ok(bodyPoint(group, 0, 0.5, 0).distanceTo(new THREE.Vector3(0, 0.5, 0)) < 1e-6);
  wheelPositions(group).forEach((p, i) => assert.ok(p.distanceTo(wheelsBefore[i]) < 1e-9));
});

test('body pose: positive roll drops the right (-x) side; heave lifts the whole body', async () => {
  const { group, setBodyPose } = await loadCar();
  setBodyPose({ roll: 0.04 });
  assert.ok(bodyPoint(group, -0.9, 0.5, 0).y < 0.47);
  assert.ok(bodyPoint(group, 0.9, 0.5, 0).y > 0.53);
  setBodyPose({ heave: 0.03 });
  for (const [x, z] of [[0.9, 2], [-0.9, -2], [0, 0]]) assert.ok(Math.abs(bodyPoint(group, x, 0.5, z).y - 0.53) < 1e-6);
  // Absurd input is limited instead of folding the body through the wheels.
  setBodyPose({ pitch: 5, heave: Number.NaN });
  assert.ok(bodyPoint(group, 0, 0.5, 2.0).y < 1.0);
  setBodyPose();
  assert.ok(Math.abs(bodyPoint(group, 0, 0.5, 2.0).y - 0.5) < 1e-6);
});

test('the tyres stay on the ground whatever the body does', async () => {
  const { group, setBodyPose } = await loadCar();
  setBodyPose({ pitch: -0.04, roll: 0.03, heave: -0.02 });
  group.updateMatrixWorld(true);
  for (const name of ['wheelFrontLeft', 'wheelFrontRight', 'wheelRearLeft', 'wheelRearRight']) {
    const box = new THREE.Box3().setFromObject(group.getObjectByName(`${name}Mesh`));
    assert.ok(Math.abs(box.min.y) < 0.005, `${name} lowest point ${box.min.y}`);
  }
});

test('wheel compression pushes a wheel up into its arch', async () => {
  const { group, setWheelCompression } = await loadCar();
  const before = wheelPositions(group);
  setWheelCompression([0.03, 0, 0, -0.02]);
  const after = wheelPositions(group);
  assert.ok(Math.abs(after[0].y - before[0].y - 0.03) < 1e-9);
  assert.ok(Math.abs(after[1].y - before[1].y) < 1e-9);
  assert.ok(Math.abs(after[3].y - before[3].y + 0.02) < 1e-9);
});

test('lights are clamped to 0..1 and reach the trim and wheel materials', async () => {
  const { group, setLights } = await loadCar();
  setLights({ brake: 3, reverse: -1, headlights: 0.5 });
  const trim = group.getObjectByName('car_trim').material.uniforms.uLights.value;
  assert.deepEqual(trim.toArray(), [1, 0, 0.5]);
  assert.equal(group.getObjectByName('wheelRearLeftMesh').material.uniforms.uLights.value, trim);
  setLights();
  assert.deepEqual(trim.toArray(), [0, 0, 0]);
});

test('a crystal body is see-through and shows the mechanicals; any other finish hides them again', async () => {
  const { group, setLivery } = await loadCar();
  const panels = ['car_paint', 'car_accent', 'car_carbon'].map((name) => group.getObjectByName(name));
  const works = group.getObjectByName('car_works');
  const seenThrough = () => panels.map(({ material }) => material.transparent && !material.depthWrite);
  assert.deepEqual(seenThrough(), [false, false, false]);
  assert.equal(works.visible, false);
  const carbon = panels[2].material;
  setLivery({ finish: 'crystal', paint: '#14307f', accent: '#dfe9f6' });
  assert.deepEqual(seenThrough(), [true, true, true]);
  assert.equal(works.visible, true);
  const [body, wing] = panels.map(({ material }) => material.blendColor);
  assert.ok(body.b > 2 * body.r && wing.r > 0.75, 'a blue body with a clear wing');
  setLivery({ finish: 'gloss' });
  assert.deepEqual(seenThrough(), [false, false, false]);
  assert.equal(panels[2].material, carbon);
  assert.equal(works.visible, false);
});

test('the carbon panels can be painted like the body, and bared again', async () => {
  const { group, setLivery } = await loadCar();
  const panels = group.getObjectByName('car_carbon');
  const carbon = panels.material;
  setLivery({ bareCarbon: false });
  assert.equal(panels.material, group.getObjectByName('car_paint').material);
  setLivery({});
  assert.equal(panels.material, carbon);
});

test('setLivery sanitizes and drives paint, wheel and caliper colours', async () => {
  const car = createCar({ model: new Promise(() => {}) });
  // Before the model loads the default livery is in place, and a new one may already be set.
  assert.deepEqual(car.getLivery(), { ...DEFAULT_LIVERY });
  const red = LIVERY_PRESETS.find((preset) => preset.id === 'guards-red').livery;
  assert.deepEqual(car.setLivery({ ...red, paint: 'not a colour' }), { ...red, paint: DEFAULT_LIVERY.paint });

  const loaded = await loadCar();
  loaded.setLivery(red);
  const paint = loaded.group.getObjectByName('car_paint').material.uniforms;
  assert.ok(paint.uPaintColor.value.equals(new THREE.Color(red.paint)));
  const wheel = loaded.group.getObjectByName('wheelFrontLeftMesh').material.uniforms;
  assert.ok(wheel.uCaliperColor.value.equals(new THREE.Color(red.caliperColor)));
  assert.ok(wheel.uWheelColor.value.equals(new THREE.Color(red.wheelColor)));
  loaded.setLivery({ ...red, finish: 'matte' });
  assert.ok(paint.uFinish.value.x < 0.5, 'matte has a weak clear coat');
});

test('windows show the cabin: blended glass whose transmission falls with the tint', async () => {
  const { group, setLivery } = await loadCar();
  const glass = group.getObjectByName('car_glass').material;
  assert.ok(glass.transparent && !glass.depthWrite);
  setLivery({ windowTint: 0.2 });
  const light = glass.blendColor.r;
  setLivery({ windowTint: 0.9 });
  assert.ok(glass.blendColor.r < light && glass.blendColor.r > 0);
  assert.ok(windowTransmission(1) < windowTransmission(0) && windowTransmission(0) < 1);

  // Something to see: geometry other than glass inside the cabin.
  const cabin = new THREE.Box3(new THREE.Vector3(-0.5, 0.45, -0.5), new THREE.Vector3(0.5, 1.0, 0.4));
  const point = new THREE.Vector3();
  let inside = 0;
  for (const mesh of meshes(group)) {
    if (mesh.name === 'car_glass') continue;
    const position = mesh.geometry.attributes.position;
    for (let i = 0; i < position.count; i++) if (cabin.containsPoint(point.fromBufferAttribute(position, i))) inside++;
  }
  assert.ok(inside > 3000, `${inside} cabin vertices`);
});

test('damage levels come from a damage.js report or a plain object', () => {
  const damage = createDamage();
  // A hard hit on the car's front right (+x is right in damage.js's frame).
  damage.applyImpact({ speed: 20, localX: 0.6, localZ: 1.9, localNormalX: -0.5, localNormalZ: -0.85, kind: 'wall' });
  const levels = damageLevels(damage.report());
  assert.ok(levels.front > 0.5);
  assert.ok(levels.fr > levels.fl);
  assert.equal(levels.rear, 0);
  assert.deepEqual(damageLevels({ front: 2, left: -1, rr: 0.4 }), { front: 1, rear: 0, left: 0, right: 0, fl: 0, fr: 0, rl: 0, rr: 0.4 });
  assert.deepEqual(damageLevels(null), damageLevels([]));
});

test('visible damage: bent corners splay their wheel, broken lamps dim', async () => {
  const { group, setDamage, setWheels } = await loadCar();
  setWheels(0, 0);
  const trim = group.getObjectByName('car_trim').material.uniforms;
  setDamage({ front: 1, fr: 1 });
  group.updateMatrixWorld(true);
  // The wheel's top leans in toward the car: the bottom of a right-hand (-x) wheel splays out.
  const top = new THREE.Vector3(0, 0.3, 0).applyMatrix4(group.getObjectByName('wheelFrontRight').matrixWorld);
  const hub = new THREE.Vector3().setFromMatrixPosition(group.getObjectByName('wheelFrontRight').matrixWorld);
  assert.ok(top.x > hub.x + 0.01);
  const leftTop = new THREE.Vector3(0, 0.3, 0).applyMatrix4(group.getObjectByName('wheelFrontLeft').matrixWorld);
  assert.ok(Math.abs(leftTop.x - group.getObjectByName('wheelFrontLeft').position.x) < 1e-9);
  assert.ok(trim.uLampHealth.value.x < 0.2, 'front lamps broken');
  assert.equal(trim.uLampHealth.value.y, 1, 'rear lamps intact');
  setDamage([]);
  assert.equal(trim.uLampHealth.value.x, 1);
});

test('GT3 RS stays centred with a level chase horizon under cornering load', async () => {
  const { createVehicle, stepVehicle } = await import('../src/game/vehicle.js');
  const { createChaseCamera } = await import('../src/game/chaseCamera.js');
  const model = await loadCar();
  model.setModel('gt3');
  const camera = new THREE.PerspectiveCamera(42, 16/9, .25, 1000);
  const chase = createChaseCamera(camera, () => 0);
  const vehicle = createVehicle(0, 0, 0);
  let peakRoll = 0, peakOffset = 0, peakG = 0;
  for (let i = 0; i < 360; i++) {
    stepVehicle(vehicle, {throttle: i < 180 ? 1 : .28, steer: i < 180 ? 0 : .4}, 1/60);
    model.group.position.set(vehicle.x, 0, vehicle.z);
    model.group.rotation.y = vehicle.heading;
    model.setBodyPose(vehicle.body);
    model.setWheels(vehicle.steerAngle, i*.2);
    model.group.updateMatrixWorld(true);
    chase.update({...vehicle, y:0, vehicle, matrix:model.group.matrixWorld}, 1/60);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const centre = model.group.getObjectByName('carBody').localToWorld(new THREE.Vector3(0,.65,0));
    peakOffset = Math.max(peakOffset, Math.abs(centre.project(camera).x));
    peakRoll = Math.max(peakRoll, Math.abs(right.y));
    peakG = Math.max(peakG, Math.abs(vehicle.latG));
  }
  assert.ok(peakG > .8, String(peakG));
  assert.ok(peakRoll < 1e-8, String(peakRoll));
  assert.ok(peakOffset < .15, String(peakOffset));
});

test('the lamps shine from the outer part of the lights on the left, and a car without lights has none', () => {
  const light = (part, corners) =>
    new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(corners.flat(), 3))
      .setAttribute('aPart', new THREE.Float32BufferAttribute(corners.map(() => part), 1));
  // A light bar across the whole tail, and one pair of running lights.
  const bar = light(PART.TAIL_LIGHT, [[-0.8, 0.8, -2.1], [0.8, 0.9, -2.1], [0.1, 0.8, -2.2]]);
  const running = light(PART.DRL, [[0.5, 0.6, 1.9], [0.9, 0.7, 1.8], [-0.5, 0.6, 1.9], [-0.9, 0.7, 1.8]]);
  const { front, rear } = lampPlaces([bar, running]);
  assert.ok(front[0] > 0.7 && front[0] < 0.9 && front[2] > 1.8);
  assert.ok(rear[0] > 0.5 && rear[0] <= 0.8 && rear[2] < -2.1);
  // Round lamps that are tail light and brake light in one.
  const round = light(PART.TAIL_BRAKE_LIGHT, [[0.5, 0.7, -2.1], [0.7, 0.8, -2.1], [-0.6, 0.7, -2.1]]);
  assert.ok(lampPlaces([round]).rear[0] > 0.5);
  assert.deepEqual(lampPlaces([light(PART.INTERIOR, [[0.5, 0.6, 1.9]])]), {});
});

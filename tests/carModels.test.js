import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CAR_MODEL_URL, WHEEL_NAMES, createCar } from '../src/world/car.js';
import { CAR_MODELS, DEFAULT_CAR, LICENCE_URLS, carModelOrDefault } from '../src/world/carModels.js';
import { CAR_SPECS } from '../src/game/carSpecs.js';

// GLTFLoader decodes embedded images with createImageBitmap, which Node lacks; the textures are
// not looked at here.
globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });

const downloaded = Object.entries(CAR_MODELS).filter(([, model]) => model.file);
const assetPath = (file) => fileURLToPath(new URL(`../assets/car/${file}`, import.meta.url));

async function loadModel(url) {
  const { buffer, byteOffset, byteLength } = readFileSync(fileURLToPath(url));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (await loader.parseAsync(buffer.slice(byteOffset, byteOffset + byteLength), '')).scene;
}

async function loadGarage() {
  const requested = [];
  const car = createCar({
    model: loadModel(CAR_MODEL_URL),
    loadModel: (url) => {
      requested.push(url);
      return loadModel(url);
    },
  });
  await car.ready;
  return { car, requested };
}

const shown = (group) => {
  const list = [];
  group.traverseVisible((object) => object.isMesh && list.push(object));
  return list;
};

test('every car in the garage has a name, flames if it has an engine, and every borrowed model is credited', () => {
  for (const [id, model] of Object.entries(CAR_MODELS)) {
    assert.ok(model.label, id);
    if (CAR_SPECS[id].electric) {
      assert.equal(model.exhaust, null, `${id} burns nothing`);
      continue;
    }
    const [x, y, z] = model.exhaust;
    assert.ok(x >= 0 && x < 0.9 && y > 0.1 && y < 1 && z < -1.8 && z > -2.6, `${id} exhaust ${model.exhaust}`);
  }
  for (const [id, { file, credit }] of [['gt3', CAR_MODELS.gt3], ...downloaded]) {
    if (file) assert.ok(existsSync(assetPath(file)), `${id} ${file}`);
    for (const { title, author, changes, url, licence } of [credit, CAR_MODELS[id].wheelCredit ?? []].flat()) {
      assert.ok(title && author && changes, id);
      assert.match(url, /^https:\/\/sketchfab\.com\/3d-models\//, id);
      assert.ok(LICENCE_URLS[licence], `${id} licence ${licence}`);
    }
  }
});

test('every car in the garage drives with its own figures', () => {
  for (const id of Object.keys(CAR_MODELS)) assert.ok(Object.hasOwn(CAR_SPECS, id), id);
});

test('a saved car that no longer exists falls back to the default', () => {
  assert.equal(carModelOrDefault('m4'), 'm4');
  for (const name of [null, undefined, '', 'toString', 'gone']) assert.equal(carModelOrDefault(name), DEFAULT_CAR);
  // The two cars built in code left the garage, but players had them selected.
  for (const name of ['sera', 'corsa']) assert.equal(carModelOrDefault(name), DEFAULT_CAR);
});

test('a player whose saved car left the garage gets a whole car', async () => {
  const { car } = await loadGarage();
  await car.setModel('sera');
  assert.ok(car.group.getObjectByName('car_paint').visible);
  assert.ok(car.group.getObjectByName('wheelFrontLeft').visible);
});

test('a car is downloaded when it is picked, once', async () => {
  const { car, requested } = await loadGarage();
  assert.deepEqual(requested, []);
  await car.setModel('m4');
  await car.setModel('gt3');
  await car.setModel('m4');
  assert.equal(requested.length, 1);
  assert.ok(requested[0].endsWith(CAR_MODELS.m4.file));
});

test('every downloaded car stands on its own four wheels, lit and glazed', async () => {
  const { car } = await loadGarage();
  const materialOf = (name) => shown(car.group).find((mesh) => mesh.material.name === name);
  for (const [id, model] of downloaded) {
    car.setWheels(0, 0);
    await car.setModel(id);
    car.group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const mesh of shown(car.group)) box.expandByObject(mesh);
    const size = box.getSize(new THREE.Vector3());
    // A Formula One car is longer and has neither headlights nor windows.
    const racing = model.printed;
    assert.ok(size.z > 4.3 && size.z < (racing ? 5.5 : 5.1), `${id} length ${size.z}`);
    assert.ok(size.x > 1.8 && size.x < 2.3, `${id} width ${size.x}`);
    assert.ok(size.y > 1.05 && size.y < 1.6, `${id} height ${size.y}`);
    assert.ok(box.min.y > -0.02, `${id} reaches ${box.min.y} below the road`);

    for (const name of WHEEL_NAMES) {
      const pivot = car.group.getObjectByName(`${id}_${name}`);
      const wheel = new THREE.Box3().setFromObject(pivot);
      assert.ok(Math.abs(wheel.min.y) < 0.005, `${id} ${name} touches ${wheel.min.y}`);
      assert.ok(pivot.position.y > 0.3 && pivot.position.y < 0.4, `${id} ${name} hub height ${pivot.position.y}`);
      assert.equal(pivot.position.z > 0, name.includes('Front'));
      assert.equal(pivot.position.x > 0, name.includes('Left'));
      const longest = Math.max(1.45, CAR_SPECS[id].wheelbase / 2 + 0.05);
      assert.ok(Math.abs(pivot.position.z) > 1.2 && Math.abs(pivot.position.z) < longest, `${id} ${name} axle ${pivot.position.z}`);
    }
    assert.ok(!car.group.getObjectByName('wheelFrontLeft').visible, `${id} hides the 911's wheels`);
    for (const look of racing ? ['carPrint', 'carTrim'] : ['carPaint', 'carTrim', 'carGlass']) assert.ok(materialOf(look), `${id} ${look}`);
    const parts = new Set(materialOf('carTrim').geometry.attributes.aPart.array);
    // PART.TAIL_LIGHT and PART.DRL; the SVJ has no separate PART.BRAKE_LIGHT, and the Supra's round lamps are both in one.
    const rear = parts.has(25) ? [25] : model.roles ? [8] : [8, 9];
    for (const lamp of racing ? [9] : [...rear, 10]) assert.ok(parts.has(lamp), `${id} lacks lamp ${lamp}`);
  }
});

test('every road car wears one rear number plate, readable from behind and in front of its panel', async () => {
  const { car } = await loadGarage();
  const PLATE = 22;
  const back = new THREE.Vector3(0, 0, -1);
  const [a, b, c, normal] = Array.from({ length: 4 }, () => new THREE.Vector3());
  for (const id of Object.keys(CAR_MODELS).filter((name) => !CAR_MODELS[name].printed)) {
    await car.setModel(id);
    car.group.updateMatrixWorld(true);
    const face = new THREE.Box3();
    let triangles = 0;
    for (const { geometry } of shown(car.group).filter((mesh) => mesh.material.name === 'carTrim')) {
      const { aPart, position, uv } = geometry.attributes;
      for (let i = 0; i < geometry.index.count; i += 3) {
        const corners = [0, 1, 2].map((k) => geometry.index.getX(i + k));
        if (aPart.getX(corners[0]) !== PLATE) continue;
        [a, b, c].forEach((point, k) => point.fromBufferAttribute(position, corners[k]));
        THREE.Triangle.getNormal(a, b, c, normal);
        if (normal.dot(back) < 0.9) continue;
        triangles++;
        [a, b, c].forEach((point) => face.expandByPoint(point));
        // Seen from behind, the car's left (+x) is on the left: that is where the text starts.
        for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) {
          const across = position.getX(corners[q]) - position.getX(corners[p]);
          const up = position.getY(corners[q]) - position.getY(corners[p]);
          const u = uv.getX(corners[q]) - uv.getX(corners[p]);
          const v = uv.getY(corners[q]) - uv.getY(corners[p]);
          assert.ok(Math.abs(across) < 1e-4 ? Math.abs(u) < 1e-4 : u * across < 0, `${id} plate is mirrored`);
          assert.ok(Math.abs(up) < 1e-4 ? Math.abs(v) < 1e-4 : v * up > 0, `${id} plate is upside down`);
        }
      }
    }
    assert.equal(triangles, 2, `${id} has one plate`);
    const size = face.getSize(new THREE.Vector3());
    const middle = face.getCenter(new THREE.Vector3());
    assert.ok(Math.abs(middle.x) < 0.01 && middle.y > 0.35 && middle.y < 0.9 && middle.z < -1.9, `${id} plate at ${middle.toArray()}`);
    assert.ok(size.x > 0.3 && size.x < 0.53 && size.y > 0.09 && size.y < 0.16, `${id} plate measures ${size.toArray()}`);

    // Looking forward from behind the car, the plate is what is seen first.
    for (const [x, y] of [[0, 0], [-0.48, -0.45], [0.48, -0.45], [-0.48, 0.45], [0.48, 0.45]]) {
      const from = new THREE.Vector3(middle.x + x * size.x, middle.y + y * size.y, -5);
      const [hit] = new THREE.Raycaster(from, new THREE.Vector3(0, 0, 1)).intersectObjects(shown(car.group), false);
      assert.equal(hit.object.geometry.attributes.aPart.getX(hit.face.a), PLATE, `${id} plate is covered at ${x}, ${y}`);
      assert.equal(hit.object.material.name, 'carTrim', id);
    }
  }
});

test('the gaps between panels show a dark shade of the paint', async () => {
  const { car } = await loadGarage();
  for (const id of ['m4', 'amgone']) {
    await car.setModel(id);
    const colorOf = (name) => shown(car.group).find((mesh) => mesh.material.name === name)?.material.uniforms.uPaintColor.value;
    for (const paint of ['#f4f4f0', '#0a3d1c', '#050506']) {
      car.setLivery({ paint });
      const { r, g, b } = colorOf('carPaint');
      const gap = colorOf('carGap');
      assert.ok(gap, `${id} has gaps`);
      for (const [dark, light] of [[gap.r, r], [gap.g, g], [gap.b, b]]) assert.ok(dark > light * 0.2 && dark < light * 0.45, `${id} ${paint}: ${dark} of ${light}`);
    }
  }
});

test('a wheel rolls once per its own circumference and the front pair steers', async () => {
  const { car } = await loadGarage();
  await car.setModel('svj');
  const pivot = car.group.getObjectByName('svj_wheelFrontLeft');
  const tyre = new THREE.Box3().setFromObject(pivot);
  const radius = Math.max(...WHEEL_NAMES.map((name) => {
    const box = new THREE.Box3().setFromObject(car.group.getObjectByName(`svj_${name}`));
    return (box.max.y - box.min.y) / 2;
  }));
  assert.ok(tyre.max.y > 0.6);
  car.setWheels(0.3, Math.PI * radius);
  assert.ok(Math.abs(car.group.getObjectByName('svj_wheelFrontLeftSpin').rotation.x - Math.PI) < 0.05);
  assert.equal(pivot.rotation.y, -0.3);
  assert.equal(car.group.getObjectByName('svj_wheelRearLeft').rotation.y, 0);
});

// The Porsche and the SVJ came as they are; scripts/prepare-car.py makes the others.
test('prepared cars are small to download and to draw', async () => {
  for (const [id, model] of downloaded.filter(([, entry]) => !entry.roles)) {
    assert.ok(statSync(assetPath(model.file)).size < 7e6, `${id} file size`);
    const scene = await loadModel(new URL(`../assets/car/${model.file}`, import.meta.url).href);
    let triangles = 0;
    scene.traverse((object) => object.isMesh && (triangles += object.geometry.index.count / 3));
    assert.ok(triangles > 40000 && triangles < 210000, `${id} ${triangles} triangles`);
  }
});

test('a racing car has its driver in it, seen by every camera but the one in the driver\'s eyes', async () => {
  const { car } = await loadGarage();
  const level = { pitch: 0, yaw: 0, roll: 0 };
  const racing = Object.keys(CAR_MODELS).filter((id) => CAR_MODELS[id].printed);
  assert.ok(racing.length >= 2);
  const seen = () => shown(car.group).filter((mesh) => mesh.parent.name === 'helmet');
  for (const id of racing) {
    await car.setModel(id);
    car.setDriver(true, level);
    car.group.updateMatrixWorld(true);
    const helmet = seen().reduce((box, mesh) => box.expandByObject(mesh), new THREE.Box3());
    const size = helmet.getSize(new THREE.Vector3());
    assert.ok(size.x > 0.22 && size.x < 0.3 && size.y > 0.24 && size.y < 0.34, `${id} helmet ${size.toArray()}`);
    assert.ok(Math.abs(helmet.getCenter(new THREE.Vector3()).x) < 0.02);
    car.setDriver(false, level);
    assert.equal(seen().length, 0, id);
  }
  car.setDriver(true, level);
  await car.setModel('m4');
  assert.equal(seen().length, 0, 'the road cars keep to themselves who drives');
});

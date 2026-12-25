import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createDriverHead, driverFov } from '../src/game/driverView.js';
import { createNavigation } from '../src/game/navigation.js';
import { carSpec } from '../src/game/carSpecs.js';
import { createCar } from '../src/world/car.js';
import { CAR_MODELS } from '../src/world/carModels.js';
import { createCockpit } from '../src/world/cockpit.js';
import { readCabin } from '../src/world/cockpitCabin.js';
import { cabinSeat } from '../src/game/chaseCamera.js';
import { MIRROR_SPACE, passesMirror } from '../src/world/cockpitFits.js';
import { buildCockpit, leavesThrough } from '../src/world/cockpitGeometry.js';
import { COCKPIT_PART, DISPLAY, wheelPlace } from '../src/world/cockpitParts.js';
import { cockpitFileUrl, readWheel } from '../src/world/cockpitWheel.js';
import { COCKPITS } from '../src/world/cockpits/index.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';

// GLTFLoader decodes embedded images with createImageBitmap, which Node lacks.
globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });

async function loadModel(url) {
  const { buffer, byteOffset, byteLength } = readFileSync(new URL(url));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (await loader.parseAsync(buffer.slice(byteOffset, byteOffset + byteLength), '')).scene;
}

const stock = await loadModel(new URL('../assets/car/porsche_911_gt3_rs.glb', import.meta.url));
const car = createCar({ model: Promise.resolve(stock), loadModel });
await car.ready;
const names = Object.keys(CAR_MODELS);
// All but the racing cars without a roof, whose own body is the cockpit.
const roofed = names.filter((name) => !COCKPITS[name].fit.open);
const open = names.filter((name) => COCKPITS[name].fit.open);

const modelled = {};
for (const [name, { wheel }] of Object.entries(COCKPITS)) if (wheel) modelled[name] = readWheel(await loadModel(cockpitFileUrl(wheel)));
const modelledCabins = {};
for (const [name, { cabin }] of Object.entries(COCKPITS)) if (cabin) modelledCabins[name] = readCabin(await loadModel(cockpitFileUrl(cabin))).cabin;
const build = (name) => buildCockpit(COCKPITS[name], modelled[name], modelledCabins[name]);

/** What is drawn of the car: { triangles, box } per material name. */
function drawn() {
  const looks = {};
  const visit = (object) => {
    if (!object.visible) return;
    if (object.isMesh) {
      const { index, attributes: { position } } = object.geometry;
      const look = (looks[object.material.name] ??= { triangles: 0, box: new THREE.Box3() });
      look.triangles += index.count / 3;
      const corner = new THREE.Vector3();
      for (const i of index.array) look.box.expandByPoint(corner.fromBufferAttribute(position, i));
    }
    object.children.forEach(visit);
  };
  visit(car.group);
  return looks;
}

test('every garage car has a cockpit', () => {
  assert.deepEqual(Object.keys(COCKPITS).sort(), [...names].sort());
});

test('each cockpit stands where the car\'s own glass is', async () => {
  for (const name of roofed) {
    await car.setModel(name);
    const { box } = drawn().carGlass;
    const { eye, screen, belt } = COCKPITS[name].fit;
    assert.ok(eye[0] > 0.3 && eye[0] < belt[0] - 0.2, `${name}: the driver sits on the left, inside the door`);
    assert.ok(eye[1] < screen.topSide[1] + 0.03 && eye[1] > screen.base[0] + 0.1, `${name}: the eyes are level with the windscreen`);
    assert.ok(box.max.y > screen.top[0] - 0.06, `${name}: the glass reaches the roof edge`);
    assert.ok(Math.abs(box.max.z - screen.base[1]) < 0.45, `${name}: the dashboard ends where the glass does (${box.max.z})`);
  }
});

test('from the seat the bonnet stays, and the cabin, glass and wheels go', async () => {
  for (const name of roofed) {
    await car.setModel(name);
    const outside = drawn();
    car.setInside(true);
    const inside = drawn();
    assert.ok(inside.carPaint.triangles > 0, `${name}: some bonnet is left`);
    assert.ok(inside.carPaint.triangles < outside.carPaint.triangles * 0.75, `${name}: the tail is left out`);
    assert.equal(inside.carGlass, undefined, `${name}: no tinted glass before the eyes`);
    assert.equal(inside.carWheel, undefined, name);
    const { eye, belt } = COCKPITS[name].fit;
    assert.ok(inside.carPaint.box.min.z > eye[2], `${name}: nothing beside or behind the driver`);
    assert.ok(belt[0] > eye[0]);
    car.setInside(false);
    assert.deepEqual(drawn(), outside, `${name}: outside, everything is back`);
  }
});

test('in an open car the driver sees all of the car, wheels included, and the road in its mirrors', async () => {
  for (const name of open) {
    await car.setModel(name);
    const outside = drawn();
    car.setInside(true);
    const { doorMirrors, ...inside } = drawn();
    assert.deepEqual(inside, outside, name);
    assert.ok(doorMirrors.triangles > 0 && doorMirrors.box.min.x < -0.5 && doorMirrors.box.max.x > 0.5, `${name}: both mirrors`);
    car.setInside(false);
    assert.deepEqual(drawn(), outside, name);
  }
});

test('in an open car nothing but its own body is around the driver, who has the wheel below the eyes', async () => {
  car.setDriver(false, { pitch: 0, yaw: 0, roll: 0 });
  for (const name of open) {
    await car.setModel(name);
    car.group.updateMatrixWorld(true);
    const { fit } = COCKPITS[name];
    const eye = new THREE.Vector3(...fit.eye);
    const body = [];
    car.group.traverseVisible((object) => object.isMesh && body.push(object));
    // The halo's one pillar stands in the middle: past it on both sides the road is free.
    for (const across of [-0.12, 0.12]) {
      const toRoad = new THREE.Vector3(across, -0.03, 1).normalize();
      const [hit] = new THREE.Raycaster(eye, toRoad, 0, 1.6).intersectObjects(body, false);
      assert.equal(hit?.object.material.name, undefined, `${name}: the road at ${across}`);
    }
    const { cabin, wheel, displays, panes } = build(name);
    const triangles = [cabin, wheel, displays].reduce((sum, { index }) => sum + index.count / 3, 0);
    assert.ok(triangles < 60000, `${name}: ${triangles} triangles`);
    assert.ok(leavesThrough(panes, eye, new THREE.Vector3(0.9, 0.3, 0.1).normalize()), `${name}: sky beside the driver`);
    wheel.computeBoundingBox();
    assert.ok(fit.wheel.at[0] + wheel.boundingBox.max.y < fit.eye[1] - 0.05, `${name}: the road shows over the wheel`);
    const { aPart, position } = displays.attributes;
    for (let i = 0; i < position.count; i++) assert.ok(position.getY(i) < fit.eye[1] - 0.03, `${name}: display ${aPart.getX(i)} below the eyes`);
  }
});

test('a car picked while sitting inside is seen from inside too', async () => {
  await car.setModel('c8');
  car.setInside(true);
  await car.setModel('m4');
  assert.equal(drawn().carGlass, undefined);
  car.setInside(false);
  await car.setModel('c8');
  assert.ok(drawn().carGlass.triangles > 0);
});

test('each cockpit is sound, within budget, and leaves the driver a clear view of the road', () => {
  for (const name of roofed) {
    const fit = COCKPITS[name].fit;
    const { cabin, wheel, displays, panes } = build(name);
    const triangles = [cabin, wheel, displays].reduce((sum, { index }) => sum + index.count / 3, 0);
    assert.ok(triangles < (modelledCabins[name] ? 160000 : 60000), `${name}: ${triangles} triangles`);
    if (modelledCabins[name]) assert.ok(statSync(new URL(cockpitFileUrl(COCKPITS[name].cabin))).size < 3e6, `${name}: a small file`);
    for (const geometry of [cabin, wheel, displays]) {
      for (const [attribute, { array }] of Object.entries(geometry.attributes)) {
        assert.ok(array.every(Number.isFinite), `${name}: ${attribute} has a number in every place`);
      }
      const { normal } = geometry.attributes;
      const length = new THREE.Vector3();
      for (let i = 0; i < normal.count; i++) assert.ok(length.fromBufferAttribute(normal, i).length() > 0.9, `${name}: normal ${i}`);
    }
    // Straight ahead, a little below the horizon and into the bends on either side.
    const eye = new THREE.Vector3(...fit.eye);
    const cabinMesh = new THREE.Mesh(cabin, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    for (const [across, down] of [[0, 0], [0, -0.03], [-0.3, 0], [0.15, 0]]) {
      const toRoad = new THREE.Vector3(across, down, 1).normalize();
      assert.ok(leavesThrough(panes, eye, toRoad), `${name}: ${across}, ${down} goes through the glass`);
      assert.equal(new THREE.Raycaster(eye, toRoad).intersectObject(cabinMesh).length, 0, `${name}: nothing stands at ${across}, ${down}`);
    }
  }
});

test('the road fills the picture: little roof above it, the instruments below, the mirror over the horizon', () => {
  const { pitch } = createDriverHead().update({}, 0, 0, 1 / 60);
  const halfHeight = Math.tan(THREE.MathUtils.degToRad(driverFov(42) / 2));
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  for (const name of roofed) {
    const fit = COCKPITS[name].fit;
    const { cabin, wheel, displays } = build(name);
    const wheelMesh = new THREE.Mesh(wheel, material);
    wheelMesh.applyMatrix4(wheelPlace(fit));
    wheelMesh.updateMatrixWorld();
    const eye = new THREE.Vector3(...fit.eye);
    // Down the middle of the picture, as shares of its height from the top.
    const isBlocked = (share) => {
      const toward = new THREE.Vector3(0, (1 - 2 * share) * halfHeight, 1).applyEuler(new THREE.Euler(-pitch, 0, 0)).normalize();
      return new THREE.Raycaster(eye, toward).intersectObjects([new THREE.Mesh(cabin, material), wheelMesh]).length > 0;
    };
    const shares = Array.from({ length: 67 }, (_, i) => i / 100);
    const roof = shares.find((share) => !isBlocked(share));
    const glass = shares.find((share) => share > roof && isBlocked(share)) - roof;
    assert.ok(roof <= 0.13, `${name}: roof ${roof}`);
    assert.ok(glass >= 0.4, `${name}: glass ${glass}`);

    const { position, aPart } = displays.attributes;
    const corner = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      corner.fromBufferAttribute(position, i).sub(eye);
      const below = corner.y / corner.z;
      if (aPart.getX(i) === DISPLAY.MIRROR) assert.ok(below > 0.05, `${name}: the mirror hangs over the road ahead`);
      if (aPart.getX(i) === DISPLAY.CLUSTER) assert.ok(Math.atan(below) > pitch - Math.atan(halfHeight * 0.8), `${name}: the instruments are in the picture`);
    }
  }
});

test('no road shows through a modelled cabin below its windows', () => {
  for (const name of Object.keys(modelledCabins)) {
    const { fit } = COCKPITS[name];
    const { cabin, displays } = build(name);
    const solid = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const inside = [cabin, displays].map((geometry) => new THREE.Mesh(geometry, solid));
    const eye = new THREE.Vector3(...fit.eye);
    // Down to the floor on both sides, ahead of the driver: where the head's own movement still looks.
    for (let across = -40; across <= 40; across += 4) {
      for (let down = 27; down <= 42; down += 3) {
        const toward = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(THREE.MathUtils.degToRad(down), THREE.MathUtils.degToRad(across), 0, 'YXZ'));
        const [hit] = new THREE.Raycaster(eye, toward).intersectObjects(inside);
        assert.ok(hit, `${name}: open at ${across} degrees across, ${down} down`);
      }
    }
  }
});

test('light reaches the top of the dashboard but not the depths below it', () => {
  const { fit } = COCKPITS.svj;
  const { cabin } = build('svj');
  const { position, normal, aOpen } = cabin.attributes;
  const mean = (matches) => {
    let [sum, count] = [0, 0];
    for (let i = 0; i < position.count; i++) {
      if (!matches(position.getX(i), position.getY(i), position.getZ(i), normal.getY(i))) continue;
      sum += aOpen.getW(i);
      count++;
    }
    return sum / count;
  };
  const top = mean((x, y, z, up) => x < 0 && up > 0.8 && y > fit.dash.y - 0.03 && y < fit.dash.y + 0.01 && z > fit.dash.z + 0.03);
  const foot = mean((x, y) => y < fit.dash.y - 0.3);
  assert.ok(top > 0.4, `top ${top}`);
  assert.ok(foot < top / 3, `foot ${foot}`);
});

test('every cockpit has instruments, a mirror, and shows navigation and music in their own proportions', () => {
  for (const name of names) {
    const { attributes: { aPart, position, uv }, index } = build(name).displays;
    const shows = new Set(aPart.array);
    assert.ok([DISPLAY.CLUSTER, DISPLAY.CENTRE, ...(COCKPITS[name].fit.open ? [] : [DISPLAY.MIRROR])].every((kind) => shows.has(kind)), name);
    const { width, height } = COCKPITS[name].centre;
    const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
    let highest = 0;
    let lowest = 1;
    for (let i = 0; i < index.count; i += 3) {
      const [from, to] = [index.getX(i), index.getX(i + 1)];
      if (aPart.getX(from) !== DISPLAY.CENTRE) continue;
      const onScreen = a.fromBufferAttribute(position, from).distanceTo(b.fromBufferAttribute(position, to));
      const onPicture = Math.hypot((uv.getX(from) - uv.getX(to)) * width, (uv.getY(from) - uv.getY(to)) * height);
      assert.ok(Math.abs(onScreen - onPicture) < 1e-4, `${name}: ${onScreen} shows ${onPicture}`);
      highest = Math.max(highest, uv.getY(from));
      lowest = Math.min(lowest, uv.getY(from));
    }
    assert.ok(highest > 0.99 && lowest < 0.01, `${name}: the whole picture shows`);
  }
});

test('the sign lies on the hub in front of the driver, all of it in the picture', () => {
  const { pitch } = createDriverHead().update({}, 0, 0, 1 / 60);
  const lowest = pitch - THREE.MathUtils.degToRad(driverFov(42) / 2);
  // Most modelled wheels bring their own sign, where the real one has it.
  for (const name of names.filter((name) => !modelled[name] || COCKPITS[name].badge)) {
    const { fit } = COCKPITS[name];
    const { displays: { attributes: { aPart, position, uv } }, wheel } = build(name);
    assert.ok(aPart.array.includes(DISPLAY.BADGE), name);
    const hub = new THREE.Mesh(wheel, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const toWheel = wheelPlace(fit).invert();
    const point = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      if (aPart.getX(i) !== DISPLAY.BADGE) continue;
      point.fromBufferAttribute(position, i);
      const { y, z } = point.clone().sub(new THREE.Vector3(...fit.eye));
      // No sign reaches into the corners of its square.
      if (Math.abs(uv.getX(i) - 0.5) < 0.1) assert.ok(Math.atan2(y, z) > lowest, `${name}: in the picture`);
      if (Math.hypot(uv.getX(i) - 0.5, uv.getY(i) - 0.5) > 0.51) continue;
      point.applyMatrix4(toWheel).setZ(0.1);
      const hit = new THREE.Raycaster(point, new THREE.Vector3(0, 0, -1)).intersectObject(hub)[0];
      const depth = hit.point.z - new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(toWheel).z;
      assert.ok(depth < -0.0002 && depth > -0.006, `${name}: ${depth} in front of it at ${uv.getX(i)}, ${uv.getY(i)}`);
    }
  }
});

test('a car with a second leather has it low on the dashboard and in both doors, and none above the dashboard', () => {
  const second = names.filter((name) => COCKPITS[name].fit.colors.second && !COCKPITS[name].fit.open && !modelledCabins[name]);
  assert.ok(second.length >= 8);
  for (const name of second) {
    const { fit } = COCKPITS[name];
    const { aPart, position } = build(name).cabin.attributes;
    const box = new THREE.Box3();
    const at = new THREE.Vector3();
    let onDashboard = 0;
    for (let i = 0; i < position.count; i++) {
      if (aPart.getX(i) !== COCKPIT_PART.SECOND) continue;
      box.expandByPoint(at.fromBufferAttribute(position, i));
      if (Math.abs(at.x) < 0.4) onDashboard++;
    }
    assert.ok(onDashboard > 0 && box.min.x < -0.5 && box.max.x > 0.5, `${name}: ${box.min.x} to ${box.max.x}`);
    assert.ok(box.max.y < fit.dash.y + 1e-6, `${name}: up to ${box.max.y}`);
  }
});

test('the light of each screen starts at the screen and shines at the driver', () => {
  for (const name of names) {
    const { eye, dash, wheel: { at: [y, z] } } = COCKPITS[name].fit;
    const near = dash ?? { y, z };
    const { screenLights } = build(name);
    assert.equal(screenLights.length, 2, name);
    for (const { at, toward } of screenLights) {
      assert.ok(Math.abs(at.y - near.y) < 0.3 && Math.abs(at.z - near.z) < 0.25, `${name}: ${at.toArray()}`);
      assert.ok(toward.dot(new THREE.Vector3(...eye).sub(at).normalize()) > 0.6, `${name}: it faces the driver`);
    }
  }
});

test('a modelled wheel is as large as the real one and faces the driver', () => {
  const diameters = { m4: 0.37, chiron: 0.36, huayra: 0.35, c8: 0.36, gt3: 0.36, svj: 0.36, '720s': 0.36, rb22: 0.268, sf26: 0.28, gt500: 0.37, roadster: 0.39, supra: 0.37, sf90: 0.37 };
  assert.deepEqual(Object.keys(modelled).sort(), Object.keys(diameters).sort());
  for (const [name, { wheel, badge, picture, print }] of Object.entries(modelled)) {
    wheel.computeBoundingBox();
    const { min, max } = wheel.boundingBox;
    assert.ok(Math.abs(max.x - min.x - diameters[name]) < 0.004, `${name}: ${max.x - min.x} wide`);
    assert.ok(Math.abs(max.x + min.x) < 0.002, `${name}: turns about its middle`);
    // A yoke has no rim over its column, only the hub.
    if (name === 'roadster') assert.ok(max.y > 0.03 && min.y < -0.1, `${name}: its column is at the hub`);
    else assert.ok(Math.abs(COCKPITS[name].fit.open ? max.y + min.y : max.y - diameters[name] / 2) < 0.002, `${name}: turns about its middle`);
    const { normal, position, aPart } = wheel.attributes;
    // A sign that is part of the hub is on the driver's side of the rim; the test above covers the others.
    // What a racing car's wheel says is printed on it.
    if (COCKPITS[name].fit.open) assert.ok(print, name);
    else if (!COCKPITS[name].badge) {
      const depths = badge ? Array.from({ length: badge.attributes.position.count }, (_, i) => badge.attributes.position.getZ(i))
        : Array.from({ length: position.count }, (_, i) => i).filter((i) => aPart.getX(i) === COCKPIT_PART.SIGN).map((i) => position.getZ(i));
      assert.ok(depths.length > 0 && Math.min(...depths) > 0, `${name}: the driver sees its front`);
    }
    let toward = 0;
    for (let i = 0; i < normal.count; i++) toward += normal.getZ(i) > 0.7 ? 1 : 0;
    assert.ok(toward > normal.count * 0.1, name);
    assert.equal(Boolean(badge), Boolean(picture), name);
  }
  for (const name of ['m4', 'c8', 'gt3']) assert.ok(modelled[name].badge, `${name}: the sign is a picture`);
});

const GUIDE = createNavigation(createHoustonTrack()).guide({ x: 0, z: 0, heading: 0 });

test('a car with two dials has a needle for the speed and one for the revs, and leaves none behind', async () => {
  const cockpit = createCockpit({ bodyMatrix: new THREE.Matrix4(), loadModel });
  const { uNeedle, uDial } = cockpit.group.getObjectByName('cockpitDisplays').material.uniforms;
  const drive = (speed, rpm) => cockpit.update({ steerAngle: 0, speed, gear: 3, rpm }, new THREE.Vector3(), 0, 1, GUIDE, 'mph');
  await cockpit.load('huayra');
  cockpit.setCar('huayra', { label: 'Pagani Huayra', redline: carSpec('huayra').redline });
  assert.ok(uDial.value.every(({ z }) => z > 0));
  drive(0, 4000);
  const [standing, revs] = uNeedle.value;
  assert.equal(standing, 0);
  assert.ok(revs > 0.3 && revs < 0.7, `half way up the scale: ${revs}`);
  drive(50, 4000);
  assert.ok(uNeedle.value[0] > 0.3);
  assert.equal(uNeedle.value[1], revs);
  await cockpit.load('chiron');
  cockpit.setCar('chiron', { label: 'Bugatti Chiron', redline: carSpec('chiron').redline });
  assert.deepEqual(uDial.value.map(({ z }) => z > 0), [true, false]);
});

test('the cockpit starts hidden, draws in seven calls and turns its wheel with the steering', async () => {
  const cockpit = createCockpit({ bodyMatrix: new THREE.Matrix4(), loadModel });
  assert.equal(cockpit.group.visible, false);
  await cockpit.load('c8');
  cockpit.setCar('c8', { label: 'Corvette C8', redline: carSpec('c8').redline });
  assert.deepEqual(cockpit.eye(), COCKPITS.c8.fit.eye);
  // The cabin, the wheel, the displays, and the driver's two hands and two forearms.
  assert.equal(cockpit.group.children.length, 7);

  const wheel = cockpit.group.getObjectByName('cockpitWheel');
  // Hands take their time: a second later the wheel is there.
  const topOfRim = (steerAngle) => {
    cockpit.update({ steerAngle, speed: 0, gear: 1, rpm: 900 }, new THREE.Vector3(...COCKPITS.c8.fit.eye), 0, 1, GUIDE, 'mph', 1);
    return new THREE.Vector3(0, 0.15, 0).applyMatrix4(wheel.matrix).x;
  };
  const straight = topOfRim(0);
  // The car's left is +x.
  assert.ok(topOfRim(0.05) < straight - 0.02, 'steering right turns the top of the wheel to the right');
  assert.ok(topOfRim(-0.05) > straight + 0.02);
});

test('each part gives its shader all it asks for: materials share a program, which keeps what another part set', () => {
  for (const { name, material } of createCockpit({ bodyMatrix: new THREE.Matrix4(), loadModel }).group.children) {
    const source = `${material.vertexShader}\n${material.fragmentShader}`;
    const asked = [...source.matchAll(/^\s*uniform\s+(?:(?:low|medium|high)p\s+)?\w+\s+([^;]+);/gm)]
      .flatMap(([, list]) => list.split(',').map((item) => item.trim().replace(/\[.*/, '')))
      // One that is only declared, never read, does not count.
      .filter((uniform) => source.match(new RegExp(`\\b${uniform}\\b`, 'g')).length > 1);
    assert.ok(asked.length > 10, name);
    assert.deepEqual(asked.filter((uniform) => !(uniform in material.uniforms)), [], name);
  }
});

test('the camera in the cabin sees the mirror whole or, held right at it, not at all', () => {
  const passes = (name) => passesMirror(build(name).mirrorAt, cabinSeat(COCKPITS[name].fit.eye));
  assert.deepEqual(['sf90', 'c8', 'chiron'].map(passes), [true, true, true]);
  assert.deepEqual(['gt3', 'svj', 'm4', '720s', 'huayra'].map(passes), [false, false, false, false, false]);
  assert.equal(passes('rb22'), false, 'a car without one');
});

test('a mirror that the passenger is past leaves nothing hanging in the windscreen', () => {
  const { from, to } = MIRROR_SPACE;
  for (const name of Object.keys(COCKPITS)) {
    const { cabin, mirrorAt } = build(name);
    const seat = cabinSeat(COCKPITS[name].fit.eye);
    if (!passesMirror(mirrorAt, seat)) continue;
    const { position } = cabin.attributes;
    const corners = cabin.index?.array ?? Array.from({ length: position.count }, (_, i) => i);
    let left = 0;
    for (let i = 0; i < corners.length; i += 3) {
      const points = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, corners[i + k]));
      const hidden = points.filter((point) => point.clone().sub(mirrorAt).toArray().every((value, axis) => value > from[axis] && value < to[axis]));
      const middle = points[0].clone().add(points[1]).add(points[2]).divideScalar(3);
      const ahead = middle.z - seat[2];
      // Lower than this is the dashboard, higher the roof: between them there is only the glass.
      const rise = (middle.y - seat[1]) / ahead;
      if (hidden.length < 3 && middle.distanceTo(mirrorAt) < 0.25 && ahead > 0.1 && rise > 0 && rise < 0.35) left++;
    }
    assert.equal(left, 0, `${name}: ${left} triangles`);
  }
});

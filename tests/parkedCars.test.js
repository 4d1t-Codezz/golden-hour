import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, BufferAttribute, PerspectiveCamera, Vector3 } from 'three';
import { TRAFFIC_TYPES } from '../src/game/trafficTypes.js';
import { layLot, layYard, lotRecords } from '../src/world/cityLots.js';
import { planCity } from '../src/world/cityPlan.js';
import { FacadeGeometry } from '../src/world/facadeGeometry.js';
import { FacadeRecords } from '../src/world/facadeRecords.js';
import { footprints } from '../src/world/houstonFootprints.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { CAPACITY, createParkedCars, parkCar } from '../src/world/parkedCars.js';

const track = createHoustonTrack();

function parkedAlongTheLap() {
  const plan = planCity(track, { footprints, crossings: [], ramps: [] });
  const geometry = new FacadeGeometry(1 << 16);
  const records = new FacadeRecords();
  const add = (options) => records.add(options);
  const shared = lotRecords(add);
  const cars = [];
  const target = { geometry, signs: geometry, add, isFree: plan.isFree, cars };
  for (const lot of plan.lots) layLot(lot, track, target, shared);
  for (const site of plan.sites) if (site.yard) layYard(site, target, shared);
  return cars;
}
const cars = parkedAlongTheLap();

/** A box in place of each model. */
const shapes = new Map(Object.keys(TRAFFIC_TYPES).map((name) => {
  const box = new BoxGeometry(1.8, 1.5, 4.5).translate(0, 0.75, 0);
  box.setAttribute('role', new BufferAttribute(new Float32Array(box.attributes.position.count), 1));
  box.setAttribute('axle', new BufferAttribute(new Float32Array(box.attributes.position.count * 3), 3));
  return [name, box];
}));
const probe = { texture: null, maxLod: 5, center: new Vector3() };

function driverAt(station) {
  const camera = new PerspectiveCamera(60, 16 / 9, 0.3, 9000);
  const from = track.lanePose(station, 0);
  const to = track.lanePose(station + 20, 0);
  camera.position.set(from.x, from.y + 2, from.z);
  camera.lookAt(to.x, to.y + 1.5, to.z);
  camera.updateMatrixWorld();
  return camera;
}
const drawn = (parked) => parked.group.children.filter(({ name }) => /^Parked \S+$/.test(name)).map(({ count }) => count);

test('car parks hold a believable mix: several models, mostly white, silver, grey and black', () => {
  const share = (is) => cars.filter(is).length / cars.length;
  assert.ok(cars.length > 5000, `${cars.length} cars`);
  for (const model of new Set(cars.map((car) => car.model))) assert.ok(share((car) => car.model === model) < 0.5, model);
  const isGrey = ({ paint }) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(paint.slice(at, at + 2), 16));
    return Math.max(r, g, b) - Math.min(r, g, b) < 14;
  };
  assert.ok(share(isGrey) > 0.75 && share(isGrey) < 0.95, `${share(isGrey)} grey`);
});

test('a parked car stands in its bay, a little askew', () => {
  for (let i = 0; i < 400; i++) {
    const bay = { x: 10, y: 0, z: -4, heading: 1.1, lamp: [0, 0] };
    const car = parkCar(bay, [(i * 0.618) % 1, (i * 0.414) % 1]);
    assert.ok(Math.hypot(car.x - bay.x, car.z - bay.z) < 0.35 && Math.abs(car.heading - bay.heading) < 0.05);
  }
});

test('each car is lit by the lamp whose pool of light it stands in', () => {
  // Lamps are 22 m apart along the lot, and some 17 m across it.
  for (const { x, z, lamp } of cars) assert.ok(Math.hypot(x - lamp[0], z - lamp[1]) < 16);
});

test('all the way round the lap there is room to draw every car in view, and only those are drawn', () => {
  const parked = createParkedCars(cars, shapes, probe);
  let most = 0;
  for (let station = 0; station < track.length; station += 40) {
    parked.update(driverAt(station));
    most = Math.max(most, ...drawn(parked));
  }
  assert.ok(most > 10 && most < CAPACITY, `${most} of one kind at once`);
});

test('cars behind the driver and far ahead are left out, and so are models that do not exist', () => {
  const ahead = track.lanePose(5000, 40);
  const camera = driverAt(4900);
  const countAt = (place, model) => {
    const parked = createParkedCars([{ model, paint: '#ffffff', ...place, y: 0, heading: 0, lamp: [0, 0] }], shapes, probe);
    parked.update(camera);
    return drawn(parked).reduce((sum, count) => sum + count, 0);
  };
  assert.equal(countAt(ahead, 'suv'), 1);
  assert.equal(countAt(track.lanePose(4800, 0), 'suv'), 0);
  assert.equal(countAt(track.lanePose(5600, 0), 'suv'), 0);
  assert.equal(countAt(ahead, 'zeppelin'), 0);
});

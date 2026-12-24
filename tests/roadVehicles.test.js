import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ROLE, coachBuilder } from '../src/world/coachwork.js';
import {
  createHatchbackGeometry, createLargeSuvGeometry, createMinivanGeometry, createPickupGeometry, createSedanGeometry, createTaxiGeometry,
} from '../src/world/roadVehicles.js';
import { TRAFFIC_TYPES } from '../src/game/trafficTypes.js';
import { coarsen, detailLevels, withoutOptions } from '../src/world/vehicleDetail.js';

const KINDS = {
  sedan: createSedanGeometry, taxi: createTaxiGeometry, hatchback: createHatchbackGeometry, pickup: createPickupGeometry,
  'large-suv': createLargeSuvGeometry, minivan: createMinivanGeometry,
};
const corner = () => new THREE.Vector3();

for (const [name, create] of Object.entries(KINDS)) {
  const geometry = create();
  const { position, normal, role, axle } = geometry.attributes;
  const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES[name];

  test(`the ${name} stands on the road and fills the size traffic and collisions use`, () => {
    const box = new THREE.Box3().setFromBufferAttribute(position);
    assert.ok(Math.abs(box.min.y) < 0.02);
    assert.ok(Math.abs(box.max.z - halfZ) < 0.05 && Math.abs(box.min.z + halfZ) < 0.05, `${box.min.z} to ${box.max.z}`);
    // Mirrors stand out past the body, which is as wide as said.
    assert.ok(box.max.x < halfX + 0.25);
    let widest = 0;
    for (let i = 0; i < position.count; i++) if (role.getX(i) === ROLE.PAINT && position.getY(i) < 0.8) widest = Math.max(widest, position.getX(i));
    assert.ok(Math.abs(widest - halfX) < 0.03, `body ${widest} wide, ${halfX} in the simulation`);
  });

  test(`the ${name} has finite unit normals that match the way its faces wind`, () => {
    const [a, b, c, n] = [corner(), corner(), corner(), corner()];
    let wrong = 0;
    for (let i = 0; i < position.count; i += 3) {
      a.fromBufferAttribute(position, i);
      const face = b.fromBufferAttribute(position, i + 1).sub(a).cross(c.fromBufferAttribute(position, i + 2).sub(a));
      n.fromBufferAttribute(normal, i);
      assert.ok(Math.abs(n.length() - 1) < 1e-3);
      if (face.length() > 1e-6 && n.dot(face.normalize()) < 0) wrong++;
    }
    assert.equal(wrong, 0, `${wrong} faces inside out`);
  });

  test(`the ${name} rolls on wheels of its own radius`, () => {
    const tyres = new Set();
    for (let i = 0; i < position.count; i++) {
      if (role.getX(i) !== ROLE.RUBBER) continue;
      assert.equal(axle.getZ(i), 1);
      assert.ok(Math.hypot(position.getY(i) - axle.getX(i), position.getZ(i) - axle.getY(i)) < wheelRadius + 1e-3);
      tyres.add(`${Math.sign(position.getX(i))} ${axle.getY(i)}`);
    }
    assert.equal(tyres.size, 4);
  });

  test(`the ${name} has lamps where they belong, plates and mirrors`, () => {
    const reach = { [ROLE.RED]: [], [ROLE.PLATE]: [], [ROLE.MIRROR]: [], [ROLE.WHITE]: [] };
    for (let i = 0; i < position.count; i++) reach[role.getX(i)]?.push([position.getX(i), position.getZ(i), position.getY(i)]);
    for (const side of [-1, 1]) {
      assert.ok(reach[ROLE.RED].some(([x, z]) => x * side > 0.5 && z < -halfZ + 0.4), 'tail lamp');
      assert.ok(reach[ROLE.WHITE].some(([x, z]) => x * side > 0.5 && z > halfZ - 0.6), 'headlamp');
      assert.ok(reach[ROLE.MIRROR].some(([x]) => x * side > halfX), 'mirror');
      assert.ok(reach[ROLE.PLATE].some(([, z]) => z * side > halfZ - 0.2), 'plate');
    }
    assert.ok(reach[ROLE.RED].every(([, z]) => z < 0));
  });

  test(`the ${name} is light enough to be drawn many times over`, () => {
    const near = coarsen(geometry, 0.0025).index.count / 3;
    assert.ok(near < 15000, `${near} triangles`);
  });
}

test('optional parts are marked, survive simplifying and can be left out', () => {
  const builder = coachBuilder();
  builder.box(ROLE.PAINT, [2, 1, 4], [0, 1, 0]);
  builder.option(2, () => builder.box(ROLE.TRIM, [1, 0.5, 1], [0, 2, 0]));
  builder.box(ROLE.TRIM, [1, 0.1, 1], [0, 0.4, 0]);
  const whole = coarsen(builder.merge(), 0.05);
  const marks = new Set(Array.from({ length: whole.attributes.axle.count }, (_, i) => whole.attributes.axle.getZ(i)));
  assert.deepEqual(marks, new Set([0, 3]));
  assert.equal(whole.index.count, 36 * 3);
  assert.equal(withoutOptions(whole).index.count, 36 * 2);
});

test('a shape laid over a curved body stays close to it and leaves no gap in it', () => {
  const builder = coachBuilder();
  const body = builder.shell(ROLE.PAINT, {
    nose: (u) => 2 - 0.4 * u ** 3, tail: () => -2, top: () => 1.2, bottom: () => 0.3, half: (y) => 0.9 - 0.1 * (y - 0.7) ** 2, radius: 0.06,
  });
  builder.drape(ROLE.GLASS, body, 'front', [[-0.7, 0.5], [0.7, 0.5], [0.7, 0.9], [-0.7, 0.9]], { both: false, cut: true });
  const geometry = builder.merge();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  const { role } = geometry.attributes;
  for (let x = -0.85; x <= 0.85; x += 0.05) {
    for (let y = 0.4; y <= 1.1; y += 0.05) {
      const [hit] = new THREE.Raycaster(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1)).intersectObject(mesh);
      assert.ok(hit, `a hole at ${x.toFixed(2)}, ${y.toFixed(2)}`);
      assert.ok(Math.abs(hit.point.z - (2 - 0.4 * (Math.abs(x) / 0.9) ** 3)) < 0.08, `${hit.point.z} at ${x}`);
      const isInside = Math.abs(x) < 0.69 && y > 0.51 && y < 0.89;
      if (isInside) assert.equal(role.getX(hit.face.a), ROLE.GLASS);
    }
  }
});

test('a shut line stays whole in the copy that is drawn close by', () => {
  const builder = coachBuilder();
  const body = builder.shell(ROLE.PAINT, {
    nose: () => 2, tail: () => -2, top: () => 1.2, bottom: () => 0.3, half: (y) => 0.9 - 0.25 * (y - 0.7) ** 2, radius: 0.06,
  });
  const path = [[0.31, 0.4], [0.37, 0.7], [0.33, 1.05]];
  builder.line(ROLE.TRIM, body, 'side', path);
  const [near] = detailLevels(builder.merge());
  const mesh = new THREE.Mesh(near, new THREE.MeshBasicMaterial());
  for (let i = 1; i < path.length; i++) {
    for (let t = 0.02; t < 1; t += 0.02) {
      const [z, y] = [0, 1].map((axis) => THREE.MathUtils.lerp(path[i - 1][axis], path[i][axis], t));
      const [hit] = new THREE.Raycaster(new THREE.Vector3(5, y, z), new THREE.Vector3(-1, 0, 0)).intersectObject(mesh);
      assert.equal(near.attributes.role.getX(hit.face.a), ROLE.TRIM, `paint shows through at ${z.toFixed(3)}, ${y.toFixed(3)}`);
    }
  }
});

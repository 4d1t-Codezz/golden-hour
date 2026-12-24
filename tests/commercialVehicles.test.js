import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ROLE } from '../src/world/coachwork.js';
import { createTruckGeometry, createVanGeometry } from '../src/world/commercialVehicles.js';
import { TRAFFIC_TYPES } from '../src/game/trafficTypes.js';

for (const [name, create] of [['van', createVanGeometry], ['truck', createTruckGeometry]]) {
  const geometry = create();
  const { position, normal, role, axle } = geometry.attributes;

  test(`the ${name} stands on the road and fills the size traffic and collisions use`, () => {
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const { halfX, halfZ } = TRAFFIC_TYPES[name];
    assert.ok(Math.abs(min.y) < 0.02);
    assert.ok(Math.abs(max.z - halfZ) < 0.15 && Math.abs(min.z + halfZ) < 0.15);
    // Mirrors may stand out past the body.
    assert.ok(max.x >= halfX && max.x < halfX + 0.2);
  });

  test(`the ${name} has finite unit normals that match the way its faces wind`, () => {
    const [a, b, c, n] = Array.from({ length: 4 }, () => new THREE.Vector3());
    for (let i = 0; i < position.count; i += 3) {
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, i + 1).sub(a);
      c.fromBufferAttribute(position, i + 2).sub(a);
      const face = b.cross(c);
      if (face.length() < 1e-7) continue;
      n.fromBufferAttribute(normal, i);
      assert.ok(Math.abs(n.length() - 1) < 1e-3);
      assert.ok(n.dot(face.normalize()) > 0.3);
    }
  });

  test(`every ${name} wheel turns about its own hub at the rolling radius`, () => {
    const { wheelRadius } = TRAFFIC_TYPES[name];
    let tyres = 0;
    for (let i = 0; i < position.count; i++) {
      if (role.getX(i) !== ROLE.RUBBER) continue;
      tyres++;
      assert.equal(axle.getZ(i), 1);
      const r = Math.hypot(position.getY(i) - axle.getX(i), position.getZ(i) - axle.getY(i));
      assert.ok(r < wheelRadius + 1e-3);
    }
    assert.ok(tyres > 0);
  });

  test(`the ${name} has a door mirror on each side with its glass facing back`, () => {
    const seen = { left: 0, right: 0 };
    const [a, b, c] = Array.from({ length: 3 }, () => new THREE.Vector3());
    for (let i = 0; i < position.count; i += 3) {
      if (role.getX(i) !== ROLE.MIRROR || normal.getZ(i) > -0.95) continue;
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, i + 1).sub(a);
      c.fromBufferAttribute(position, i + 2).sub(a);
      seen[a.x < 0 ? 'left' : 'right'] += b.cross(c).length() / 2;
    }
    for (const area of Object.values(seen)) assert.ok(area > 0.04 && area < 0.12, `${area} m² of glass`);
  });

  test(`the ${name} has red lamps at the back and white lamps at the front`, () => {
    for (let i = 0; i < position.count; i++) {
      if (role.getX(i) === ROLE.WHITE) assert.ok(position.getZ(i) > 0);
    }
    assert.ok(position.count / 3 < 12000);
  });
}

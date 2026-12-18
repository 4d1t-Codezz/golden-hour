import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrack } from '../src/world/track.js';
import { PARKED_CAR, SHUTTER_GAP, TOWN_LAYOUT, createTownFootprint, facadeLayout, planTown, rectanglesOverlap } from '../src/world/townPlan.js';

// One track for every test: building it regenerates the whole landscape.
const track = createTrack();
const plan = planTown(track);
const townSection = track.sections.find((section) => section.kind === 'town');

function corners(box) {
  const out = [];
  for (const [a, b] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    out.push({
      x: box.cx + box.ax.x * box.hx * a + box.away.x * box.hz * b,
      z: box.cz + box.ax.z * box.hx * a + box.away.z * box.hz * b,
    });
  }
  return out;
}

/** Points spread over a footprint (corners, edge midpoints and the centre). */
function footprintPoints(box) {
  const points = [];
  for (const a of [-1, -0.5, 0, 0.5, 1]) {
    for (const b of [-1, 0, 1]) {
      points.push({
        x: box.cx + box.ax.x * box.hx * a + box.away.x * box.hz * b,
        z: box.cz + box.ax.z * box.hx * a + box.away.z * box.hz * b,
      });
    }
  }
  return points;
}

test('the town has terraced rows on both sides of the street and a church tower', () => {
  const houses = plan.buildings.filter((b) => b.kind === 'house');
  assert.ok(houses.length >= 40, `only ${houses.length} houses`);
  assert.ok(houses.some((b) => b.side > 0) && houses.some((b) => b.side < 0), 'both sides of the street');
  assert.equal(plan.buildings.filter((b) => b.kind === 'tower').length, 1);
  assert.equal(plan.buildings.filter((b) => b.kind === 'church').length, 1);
  const tower = plan.buildings.find((b) => b.kind === 'tower');
  const tallestHouse = Math.max(...houses.map((b) => b.wallTop));
  assert.ok(tower.wallTop > tallestHouse + 5, 'the tower stands clear of the roofs as a landmark');
});

test('houses vary between two and five storeys, in width, wall material and roof', () => {
  const houses = plan.buildings.filter((b) => b.kind === 'house');
  const storeys = new Set(houses.map((b) => b.storeys));
  for (const n of storeys) assert.ok(n >= 2 && n <= 5, `${n} storeys`);
  assert.ok(storeys.size >= 3, 'several heights in the skyline');
  assert.ok(new Set(houses.map((b) => b.wallType)).size === 3, 'render, brick and stone');
  assert.ok(new Set(houses.map((b) => b.roof)).size >= 3, 'flat, gabled and front-gabled roofs');
  const widths = houses.map((b) => b.width);
  assert.ok(Math.max(...widths) - Math.min(...widths) > 4, 'varied plot widths');
  assert.ok(houses.some((b) => b.shop) && houses.some((b) => !b.shop), 'some ground-floor shops');
});

test('every building stands behind the sidewalk, clear of any road', () => {
  for (const building of plan.buildings) {
    for (const point of footprintPoints(building)) {
      const near = track.project(point.x, point.z);
      assert.ok(
        near.distance >= TOWN_LAYOUT.buildingFront - 0.3,
        `${building.kind} at s=${building.s.toFixed(0)} is ${near.distance.toFixed(2)} m from the centre-line`,
      );
    }
  }
});

test('buildings sit along the town section only', () => {
  for (const building of plan.buildings) {
    const near = track.project(building.cx, building.cz);
    assert.equal(track.sectionAt(near.s).kind, 'town', `building at s=${near.s.toFixed(0)}`);
  }
});

test('no two buildings, side streets or the plaza overlap', () => {
  const boxes = [...plan.buildings, ...plan.stubs, plan.plaza];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      // The church tower is built into the front of the nave.
      const pair = [boxes[i].kind, boxes[j].kind].sort().join('+');
      if (pair === 'church+tower') continue;
      assert.ok(!rectanglesOverlap(boxes[i], boxes[j], -0.05), `${boxes[i].kind} overlaps ${boxes[j].kind}`);
    }
  }
});

test('colliders are oriented boxes matching every building, lamp and parked car', () => {
  const expected = plan.buildings.length + plan.lamps.length + plan.parkedCars.length;
  assert.equal(plan.colliders.length, expected);
  for (const collider of plan.colliders) {
    for (const key of ['cx', 'cz', 'hx', 'hz', 'angle']) assert.ok(Number.isFinite(collider[key]), key);
    // The collision module reads x / z / rotY; they must agree with cx / cz / angle.
    assert.equal(collider.x, collider.cx);
    assert.equal(collider.z, collider.cz);
    assert.equal(collider.rotY, collider.angle);
    assert.ok(collider.hx > 0 && collider.hz > 0);
  }
  // rotY follows three.js rotation.y: local +x maps to (cos, -sin), which is the building's front.
  const house = plan.buildings.find((b) => b.kind === 'house');
  const collider = plan.colliders.find((c) => c.cx === house.cx && c.cz === house.cz);
  assert.ok(Math.abs(Math.cos(collider.angle) - house.ax.x) < 1e-9);
  assert.ok(Math.abs(-Math.sin(collider.angle) - house.ax.z) < 1e-9);
});

test('street furniture: lamps on the sidewalks, parked cars off the carriageway, zebra crossings', () => {
  assert.ok(plan.lamps.length >= 20, `${plan.lamps.length} lamps`);
  for (const lamp of plan.lamps) {
    const near = track.project(lamp.x, lamp.z);
    assert.ok(near.distance > track.halfWidth + 0.9 && near.distance < TOWN_LAYOUT.buildingFront, 'lamp on the sidewalk');
  }
  assert.ok(plan.parkedCars.length >= 5);
  for (const car of plan.parkedCars) {
    for (const point of corners(car)) {
      assert.ok(track.project(point.x, point.z).distance > track.halfWidth + 2, 'parked car clear of the street');
    }
  }
  assert.ok(plan.crossings.length >= 3);
  for (const crossing of plan.crossings) {
    assert.ok(crossing.s > townSection.start && crossing.s < townSection.end);
  }
});

test('the footprint covers the town and its buildings but nothing elsewhere on the lap', () => {
  const contains = createTownFootprint(track, plan);
  for (const building of plan.buildings) assert.ok(contains(building.cx, building.cz), building.kind);
  const middle = track.pointAt((townSection.start + townSection.end) / 2);
  assert.ok(contains(middle.x, middle.z), 'the street itself');
  for (const s of [0, 1000, 2000, 4100, 5000, 7300]) {
    const p = track.pointAt(s);
    assert.ok(!contains(p.x, p.z), `s=${s}`);
  }
  assert.ok(!contains(1700, 1700));
});

test('the plan is deterministic', () => {
  const again = planTown(track);
  assert.deepEqual(
    again.buildings.map((b) => [b.cx, b.cz, b.wallTop]),
    plan.buildings.map((b) => [b.cx, b.cz, b.wallTop]),
  );
});

test('rectanglesOverlap separates boxes on any axis', () => {
  const box = (cx, cz, angle) => ({
    cx,
    cz,
    hx: 2,
    hz: 1,
    ax: { x: Math.cos(angle), z: -Math.sin(angle) },
    away: { x: Math.sin(angle), z: Math.cos(angle) },
  });
  assert.ok(rectanglesOverlap(box(0, 0, 0), box(3, 0, 0), 0));
  assert.ok(!rectanglesOverlap(box(0, 0, 0), box(4.5, 0, 0), 0));
  assert.ok(!rectanglesOverlap(box(0, 0, 0), box(0, 2.5, 0), 0));
  // Rotated a quarter turn, the second box is 1 m wide along x: 3.2 m away no longer touches.
  assert.ok(!rectanglesOverlap(box(0, 0, 0), box(3.2, 0, Math.PI / 2), 0));
  assert.ok(rectanglesOverlap(box(0, 0, 0), box(2.8, 0, Math.PI / 2), 0));
});

test('street-front openings fit their face, floor by floor', () => {
  for (const b of plan.buildings.filter((building) => building.kind === 'house')) {
    const layout = facadeLayout(b);
    const halfBay = layout.bayWidth / 2;
    for (const w of layout.windows) {
      const centre = (w.bay + 0.5) * layout.bayWidth;
      assert.ok(w.u0 >= 0 && w.u1 <= b.width, 'inside the face');
      assert.ok(w.u1 - w.u0 < layout.bayWidth, 'narrower than its bay');
      assert.ok(w.v1 <= b.wallTop - 0.45, 'below the cornice');
      if (w.storey >= 0) {
        const floor = b.groundHeight + w.storey * b.storeyHeight;
        assert.ok(w.v0 >= floor && w.v1 <= floor + b.storeyHeight, 'within its storey');
      }
      if (w.balcony) assert.equal(w.storey, 0, 'balconies on the first floor only');
      if (w.shutters === 'open') {
        const reach = w.u1 - centre + SHUTTER_GAP + (w.u1 - w.u0) / 2;
        assert.ok(reach <= halfBay, 'open shutters stay in their bay');
      }
    }
    if (b.shop) assert.equal(layout.door, null, 'shops have a shopfront, not a house door');
    else assert.ok(layout.door, 'every other house has a front door');
  }
});

test('the town has shutters, balconies and doors in some variety', () => {
  const windows = plan.buildings.filter((b) => b.kind === 'house').flatMap((b) => facadeLayout(b).windows);
  const count = (state) => windows.filter((w) => w.shutters === state).length;
  assert.ok(count('open') > 50 && count('closed') > 20 && count('none') > 20);
  assert.ok(windows.filter((w) => w.balcony).length >= 10);
});

test('parked cars stand on all four wheels', () => {
  // A tilted plane well above the street, so the ground under every car is that plane.
  const heightAt = (x, z) => 40 + 0.06 * x - 0.04 * z;
  const tilted = planTown(track, { heightAt });
  for (const car of tilted.parkedCars) {
    for (const l of [-PARKED_CAR.axle, PARKED_CAR.axle]) {
      for (const w of [-PARKED_CAR.track, PARKED_CAR.track]) {
        const x = car.cx + car.away.x * l + car.ax.x * w;
        const z = car.cz + car.away.z * l + car.ax.z * w;
        const wheel = car.base + car.slope * l + car.roll * w;
        assert.ok(Math.abs(wheel - (heightAt(x, z) + 0.06)) < 1e-6, `wheel ${wheel} vs ground`);
      }
    }
  }
});

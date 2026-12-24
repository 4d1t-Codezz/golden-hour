import test from 'node:test';
import assert from 'node:assert/strict';
import { BRANCH_POINTS, MAP_BEHIND, ROUTE_POINTS, ROUTE_STEP, createNavigation } from '../src/game/navigation.js';
import { HOUSTON_EXITS, RAMP } from '../src/world/houstonExits.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';

const track = createHoustonTrack();
const navigation = createNavigation(track);
const [first, , exit] = HOUSTON_EXITS;
const carAt = (s, turned = 0) => {
  const { x, z, heading } = track.lanePose(s);
  return { x, z, heading: heading + turned };
};
const isNear = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, `${a} is not ${b}`);

test('the next exit comes up with its number, and its distance counts down', () => {
  const far = navigation.nextEvent(exit.start - 1000);
  assert.deepEqual([far.turn, far.name, far.number], ['exit', exit.name, exit.number]);
  isNear(far.distance, 1000);
  isNear(navigation.nextEvent(exit.start - 250).distance, 250);
});

test('an exit stays up while its lane can still be taken, and then the next thing follows', () => {
  assert.equal(navigation.nextEvent(exit.start + 100).name, exit.name);
  assert.equal(navigation.nextEvent(exit.start + 100).distance, 0);
  assert.notEqual(navigation.nextEvent(exit.start + RAMP.PAINT + 1).name, exit.name);
});

test('the change to the next freeway is announced', () => {
  for (const { kind, start } of track.sections) {
    const next = navigation.nextEvent(start - 50);
    assert.equal(next.name, kind);
    isNear(next.distance, 50);
    assert.equal(next.number, null);
  }
});

test('at the end of the lap the count goes on into the next one', () => {
  const beforeLine = navigation.nextEvent(track.length - 20);
  assert.equal(beforeLine.name, track.sections[0].kind);
  isNear(beforeLine.distance, 20);
  const exitsOnly = createNavigation({ ...track, sections: [] }).nextEvent(track.length - 20);
  assert.equal(exitsOnly.name, first.name);
  isNear(exitsOnly.distance, first.start + 20);
});

test('a bend to the right is a turn to the right', () => {
  const quarter = (side) => ({
    ...track,
    sections: [{ start: 5000, kind: 'Next' }],
    tangentAt: (s) => (s < 5000 ? { x: 0, z: 1 } : { x: -side, z: 0 }),
  });
  // Heading +z, the driver's right is -x.
  assert.equal(createNavigation(quarter(1), []).nextEvent(0).turn, 'right');
  assert.equal(createNavigation(quarter(-1), []).nextEvent(0).turn, 'left');
});

test('the map has the car in its place, the road ahead above it and the right on the right', () => {
  const s = 13000;
  const { road, map: { route } } = navigation.guide(carAt(s));
  assert.equal(road, track.sectionAt(s).kind);
  assert.equal(route.length, 2 * ROUTE_POINTS);
  const here = Math.round(MAP_BEHIND / ROUTE_STEP);
  assert.ok(Math.hypot(route[2 * here], route[2 * here + 1]) < ROUTE_STEP, 'the route passes under the car');
  assert.ok(route[1] < -100 && route.at(-1) > 300);
  // A larger heading is further to the left (+x), so the road ahead moves to the right.
  assert.ok(navigation.guide(carAt(s, 0.5)).map.route.at(-2) > 100);
  assert.ok(navigation.guide(carAt(s, -0.5)).map.route.at(-2) < -100);
});

test('the ramps show on the right while an exit is in view, and only then', () => {
  const near = navigation.guide(carAt(exit.start)).map;
  assert.equal(near.branch.length, 2 * BRANCH_POINTS);
  assert.ok(near.branch[2] > 20 && near.branch[3] > near.branch[1]);
  assert.ok(near.street[0] < 0 && near.street[2] > 0);
  assert.ok(navigation.guide(carAt(exit.start + 1200)).map.branch.every((value) => value > 1e5));
});

test('the map runs on over the end of the lap', () => {
  const { route } = navigation.guide(carAt(track.length - 100)).map;
  for (let i = 1; i < ROUTE_POINTS; i++) {
    const step = Math.hypot(route[2 * i] - route[2 * i - 2], route[2 * i + 1] - route[2 * i - 1]);
    assert.ok(step > ROUTE_STEP * 0.8 && step < ROUTE_STEP * 1.1, `${step}`);
  }
});

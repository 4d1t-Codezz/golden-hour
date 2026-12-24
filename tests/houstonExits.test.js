import assert from 'node:assert/strict';
import test from 'node:test';
import { CAR_HALF_WIDTH, createCollision } from '../src/game/collision.js';
import { oncomingHeightAt } from '../src/game/traffic.js';
import { createVehicle, resetVehicle, stepVehicle } from '../src/game/vehicle.js';
import { tunnelNear } from '../src/world/freewayTunnels.js';
import {
  EXIT_LENGTH, HOUSTON_EXITS, JUNCTION, RAMP, ROAD_EDGE, carriagewaysAt, exitAt, exitWidthAt, frontageAt, rampAt, vergesAt,
} from '../src/world/houstonExits.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';

const track = createHoustonTrack();
const STEP = 1;
/** Every station of every exit, `margin` metres before and after it included. */
function* stations(margin = 0) {
  for (const { start } of HOUSTON_EXITS) for (let along = -margin; along <= EXIT_LENGTH + margin; along += STEP) yield start + along;
}

test('exits keep apart from each other and from the tunnels', () => {
  HOUSTON_EXITS.forEach(({ start }, i) => {
    assert.ok(start > 0 && start + EXIT_LENGTH < track.length);
    if (i) assert.ok(start - HOUSTON_EXITS[i - 1].start > EXIT_LENGTH + 300);
    for (let along = -100; along <= EXIT_LENGTH + 100; along += 20) assert.ok(!tunnelNear(start + along, 0));
  });
  assert.equal(new Set(HOUSTON_EXITS.map(({ number }) => number)).size, HOUSTON_EXITS.length);
});

test('a ramp leaves the freeway, reaches the frontage road and comes back', () => {
  for (const { start } of HOUSTON_EXITS) {
    assert.equal(exitWidthAt(start), 0);
    assert.ok(exitWidthAt(start + RAMP.TAPER) > 4);
    assert.ok(!rampAt(start + RAMP.NOSE + 1).attached && !rampAt(start + RAMP.NOSE + 1).joined);
    assert.ok(rampAt(start + JUNCTION).joined);
    assert.ok(rampAt(start + EXIT_LENGTH - RAMP.NOSE + 1).attached);
    assert.equal(exitWidthAt(start + EXIT_LENGTH), 0);
  }
});

test('ramps are wide enough for a lane with shoulders and have no kinks', () => {
  let before = null;
  for (const s of stations()) {
    const ramp = rampAt(s);
    if (before && ramp && exitAt(s).exit === exitAt(s - STEP)?.exit) {
      for (const line of ['middle', 'rightLine']) assert.ok(Math.abs(ramp[line] - before[line]) < 0.2, `${line} jumps at ${s}`);
    }
    before = ramp;
    if (!ramp || ramp.from < RAMP.TAPER) continue;
    const start = ramp.attached ? ramp.leftLine : ramp.left;
    assert.ok(ramp.right - start > 4 && ramp.leftLine >= start - 1e-9 && ramp.rightLine <= ramp.right, `the lane does not fit at ${s}`);
  }
});

test('carriageways never overlap, and what lies between them is wide enough for a barrier', () => {
  for (const s of stations(100)) {
    for (const [inner, outer] of vergesAt(s)) assert.ok(outer - inner > 0.7, `only ${(outer - inner).toFixed(2)} m at ${s}`);
    for (const { left, right } of carriagewaysAt(s)) assert.ok(right - left > 4.4, `a carriageway ${(right - left).toFixed(1)} m wide at ${s}`);
  }
});

test('the frontage road swings gently, also where it makes room for ramps', () => {
  for (let s = 1; s < track.length; s++) assert.ok(Math.abs(frontageAt(s)[0] - frontageAt(s - 1)[0]) < 0.08, `a kink at ${s}`);
});

test('a ramp meets the freeway and the frontage road at their level and is never steep', () => {
  let highest = 0;
  for (const { start } of HOUSTON_EXITS) {
    for (const end of [RAMP.NOSE, EXIT_LENGTH - RAMP.NOSE]) {
      const s = start + end;
      highest = Math.max(highest, track.roadHeightAt(s) - oncomingHeightAt(track, s));
      assert.ok(Math.abs(track.groundHeightAt(s, rampAt(s).middle) - track.surfaceHeightAt(s, rampAt(s).middle)) < 0.02);
    }
    for (const at of [RAMP.SPLIT, JUNCTION]) assert.ok(Math.abs(track.groundHeightAt(start + at, rampAt(start + at).middle) - oncomingHeightAt(track, start + at)) < 0.02);
    for (let along = 2; along < EXIT_LENGTH; along++) {
      const [here, last] = [start + along, start + along - 1].map((s) => track.groundHeightAt(s, rampAt(s).middle));
      assert.ok(Math.abs(here - last) < 0.07, `a grade of ${Math.round(Math.abs(here - last) * 100)} % at ${start + along}`);
    }
  }
  assert.ok(highest > 2, 'the ramps have no height to come down from');
});

test('the ground has no steps across the roads', () => {
  for (const s of stations(100)) {
    for (const { left, right } of carriagewaysAt(s)) {
      for (let lateral = left + 0.25; lateral <= right; lateral += 0.25) {
        const rise = Math.abs(track.groundHeightAt(s, lateral) - track.groundHeightAt(s, lateral - 0.25));
        assert.ok(rise < 0.04, `a step of ${rise.toFixed(2)} m at ${s}, ${lateral.toFixed(1)} m out`);
      }
    }
  }
});

test('a point beside the road projects to the height of what lies there', () => {
  const [{ start }] = HOUSTON_EXITS;
  for (const [along, lateral] of [[JUNCTION, 32], [260, rampAt(start + 260).middle], [100, 12], [450, 0]]) {
    const { x, z } = track.lanePose(start + along, lateral);
    assert.ok(Math.abs(track.project(x, z).height - track.groundHeightAt(start + along, lateral)) < 0.03);
  }
});

/** Drives a car along `lateralAt(s)` from one station to another and returns everything it hit. */
function driveAlong(lateralAt, from, to, speed = 25) {
  const collision = createCollision({ track });
  const dt = 1 / 60;
  const car = createVehicle(0, 0, 0);
  const hits = [];
  for (let s = from; s < to; s += speed * dt) {
    const [here, next] = [s, s + 1].map((station) => track.lanePose(station, lateralAt(station)));
    Object.assign(car, { x: here.x, z: here.z, heading: Math.atan2(next.x - here.x, next.z - here.z), speed, y: track.project(here.x, here.z).height });
    for (const impact of collision.step(car, dt)) hits.push(`${impact.kind} at ${(s - from).toFixed(0)} m`);
  }
  return hits;
}

test('a car can take every exit and come back up onto the freeway without touching anything', () => {
  for (const { start, name } of HOUSTON_EXITS) {
    const hits = driveAlong((s) => rampAt(s)?.middle ?? 7.4, start + 60, start + EXIT_LENGTH - 60);
    assert.deepEqual(hits, [], name);
  }
});

test('a car can stay on the freeway, or on the frontage road, all the way past an exit', () => {
  for (const { start, name } of HOUSTON_EXITS) {
    assert.deepEqual(driveAlong(() => 7.4, start - 100, start + EXIT_LENGTH + 100), [], name);
    assert.deepEqual(driveAlong((s) => frontageAt(s)[0] + 4.4, start - 100, start + EXIT_LENGTH + 100), [], name);
  }
});

test('barriers and kerbs hold a car that drifts off any carriageway', () => {
  const [{ start }] = HOUSTON_EXITS;
  for (const along of [-50, 100, 255, JUNCTION, 650]) {
    const s = start + along;
    for (const { left, right } of carriagewaysAt(s)) {
      for (const [edge, side] of [[left, -1], [right, 1]]) {
        const collision = createCollision({ track });
        const pose = track.lanePose(s, edge - side * (CAR_HALF_WIDTH + 0.3));
        const car = resetVehicle(createVehicle(0, 0, 0), pose.x, pose.z, pose.heading - side * 0.2, 25);
        let hits = 0;
        for (let i = 0; i < 90; i++) {
          stepVehicle(car, { throttle: 0.5, steer: side * 0.3 }, 1 / 60);
          car.y = track.project(car.x, car.z).height;
          hits += collision.step(car, 1 / 60).length;
          const at = track.project(car.x, car.z);
          const road = carriagewaysAt(at.s).find((way) => at.lateral > way.left && at.lateral < way.right);
          assert.ok(road, `off the road at ${along} m, ${edge.toFixed(1)} m out: ${at.lateral.toFixed(1)}`);
        }
        assert.ok(hits, `nothing stops a car at ${along} m, ${edge.toFixed(1)} m out`);
      }
    }
  }
});

test('the freeway keeps its own barrier behind a ramp', () => {
  const s = HOUSTON_EXITS[0].start + 260;
  assert.equal(track.boundsAt(s).right, ROAD_EDGE);
  assert.equal(track.boundsAt(s, rampAt(s).middle).right, rampAt(s).right);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXIT_LENGTH, HOUSTON_EXITS, RAMP } from '../src/world/houstonExits.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';
import { createTraffic } from '../src/game/traffic.js';
import { TRAFFIC_TYPES } from '../src/game/trafficTypes.js';
import { sessionSettings, clockLabel } from '../src/game/session.js';
import { createCollision, reflectVelocity } from '../src/game/collision.js';

const track = createHoustonTrack();
test('Houston defaults to dusk and handles invalid or out of range saved settings', () => {
  assert.equal(clockLabel(sessionSettings(null).hour), '19:00');
  assert.deepEqual(sessionSettings({ hour: 24, density: -10, sky: 'bad', pace: 137 }), {
    hour: 23.5,
    density: 0,
    sky: 'clear',
    pace: 135,
  });
  assert.equal(clockLabel(0.5), '00:30');
});
test('Houston loop uses five through lanes with a clear spawn and an empty-road option', () => {
  assert.equal(track.sections.length, 3);
  assert.ok(track.length > 29500 && track.length < 30100);
  assert.equal(createTraffic(track, 20, true, { density: 0 }).cars.length, 0);
  const fleet = createTraffic(track, 20, true, { density: 100 });
  assert.equal(new Set(fleet.cars.map((c) => c.lane)).size, 5);
  for (const c of fleet.cars) {
    assert.ok(Math.abs(c.lateral) + c.halfX < track.boundsAt(c.s).left);
    assert.ok(Math.abs(c.s - 20) > 15);
  }
});
test('a close pass scores once and a collision ends the run', () => {
  const fleet = createTraffic(track, 20, true);
  const c = fleet.cars.find((c) => c.lane === 2);
  const player = { ...track.lanePose(c.s - 1, 3.7), speed: 40 };
  fleet.update(0, player);
  Object.assign(player, track.lanePose(c.s + 1, 3.7));
  fleet.update(0.016, player);
  const score = fleet.score();
  assert.equal(score.lastPass.model, c.model);
  assert.equal(score.chain, 1);
  assert.ok(score.points > 0);
  fleet.update(0.016, player);
  assert.equal(fleet.score().points, score.points);
  fleet.crash();
  assert.equal(fleet.score().chain, 0);
  assert.equal(fleet.score().points, 0);
});
test('rear-end impact responds to relative speed', () => {
  const collision = createCollision({ applyImpulse: reflectVelocity });
  const player = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: 30, speed: 30, lateralSpeed: 0 };
  const other = { x: 0, y: 0, z: 4, heading: 0, vx: 0, vz: 20, speed: 20, halfX: 0.91, halfZ: 2.23, kind: 'traffic' };
  const impacts = collision.step(player, 1 / 60, [other]);
  assert.equal(impacts.length, 1);
  assert.ok(player.speed > 15 && player.speed <= 20);
});

test('Houston exits widen only the right side and rejoin the mainline smoothly', () => {
  for (const { start } of HOUSTON_EXITS) {
    const end = start + EXIT_LENGTH;
    for (const s of [start, start + RAMP.NOSE + 1, end - RAMP.NOSE - 1, end]) assert.equal(track.boundsAt(s).right, track.halfWidth);
    for (const s of [start + RAMP.TAPER, end - RAMP.TAPER]) {
      assert.ok(track.boundsAt(s).right > track.halfWidth + 3.7, `no room for a lane at ${s}`);
      assert.equal(track.boundsAt(s).left, track.halfWidth);
      const pose = track.lanePose(s, track.halfWidth + 3);
      const point = track.project(pose.x, pose.z);
      assert.ok(point.lateral > track.halfWidth && point.lateral < track.boundsAt(point.s).right);
      assert.ok(Math.abs(point.height - pose.y) < 0.08);
    }
    for (let along = 1; along < RAMP.NOSE; along++) {
      const step = Math.abs(track.boundsAt(start + along).right - track.boundsAt(start + along - 1).right);
      assert.ok(step < 0.15, `the barrier jumps ${step.toFixed(2)} m at ${start + along}`);
    }
  }
});

test('room traffic agrees across clients regardless of their local position and tick history', () => {
  const one = createTraffic(track, 13000, true);
  const two = createTraffic(track, 13000, true);
  one.update(0.016, { ...track.lanePose(12990), speed: 24 }, 8.12);
  const a = one.update(0.017, { ...track.lanePose(13000), speed: 33 }, 8.64);
  const b = two.update(0.042, { ...track.lanePose(13038), speed: 44 }, 8.64);
  const shared = a.filter((car) => b.some((other) => other.id === car.id));
  assert.ok(shared.length > 15);
  for (const car of shared) {
    const other = b.find((other) => other.id === car.id);
    assert.equal(other.s, car.s);
    assert.equal(other.x, car.x);
    assert.equal(other.z, car.z);
  }
});

test('opposite traffic stays beyond the median and respects zero density', () => {
  const player = { ...track.lanePose(13000), speed: 25 };
  const stream = createTraffic(track, 13000, true).update(.02, player);
  const opposing = stream.filter(c => c.kind === 'opposing');
  assert.ok(opposing.length > 0);
  assert.ok(opposing.every(c => track.project(c.x, c.z).lateral < -15));
  assert.deepEqual(createTraffic(track, 13000, true, {density:0}).update(.02, player), []);
});

test('a quick change of sides after moving across the road earns the weave bonus', () => {
  const fleet = createTraffic(track, 13000, true);
  const car = fleet.cars.find(c => c.lane === 2);
  function pass(other, lateral) {
    fleet.update(0, {...track.lanePose(other.s - 1, lateral), speed: 43});
    fleet.update(.016, {...track.lanePose(other.s + 1, lateral), speed: 43});
  }
  pass(car, -2.4);
  assert.equal(fleet.lastPass.kind, 'Near miss');
  pass(fleet.cars.find(c => c.lane === 1), .1);
  assert.equal(fleet.lastPass.kind, 'Weave');
  assert.equal(fleet.score().chain, 2);
  fleet.crash();
  assert.equal(fleet.lastPass, null);
  assert.notEqual(fleet.recoveryPose(car.s), 0);
});

test('a solo merge moves progressively and reset restores the original lanes', () => {
  const fleet = createTraffic(track, 13000, true, {density:85});
  const initial = fleet.cars.map(c => c.lateral);
  let merging;
  for (let i = 0; i < 300 && !merging; i++) {
    fleet.update(.05, {...track.lanePose(13000 + i * 2.3), speed:46});
    merging = fleet.cars.find(c => c.merge);
  }
  assert.ok(merging);
  const before = merging.lateral;
  fleet.update(.05, {...track.lanePose(13000), speed:46});
  assert.ok(Math.abs(merging.lateral - before) > 0 && Math.abs(merging.lateral - before) < .1);
  fleet.reset();
  assert.deepEqual(fleet.cars.map(c => c.lateral), initial);
});

test('box trucks keep out of the fast lanes and vans and trucks carry their own size', () => {
  const { cars } = createTraffic(track, 13000, true, { density: 100 });
  const trucks = cars.filter((c) => c.model === 'truck');
  const vans = cars.filter((c) => c.model === 'van');
  assert.ok(trucks.length > 20 && vans.length > 20);
  assert.ok(trucks.every((c) => c.lane >= 2));
  assert.ok(trucks.every((c) => c.halfZ > 3.5) && vans.every((c) => c.halfZ > 2.7 && c.halfZ < 3.5));
});

test('traffic never drives into the back of a longer vehicle', () => {
  const fleet = createTraffic(track, 13000, true, { density: 100 });
  const player = { ...track.lanePose(13000, 0), speed: 20 };
  for (let i = 0; i < 60 * 40; i++) fleet.update(1 / 60, player);
  for (const lane of [0, 1, 2, 3, 4]) {
    const row = fleet.cars.filter((c) => c.lane === lane && !c.merge).sort((a, b) => a.s - b.s);
    for (let i = 1; i < row.length; i++) {
      const space = row[i].s - row[i - 1].s - row[i].halfZ - row[i - 1].halfZ;
      assert.ok(space > 0.4, `lane ${lane}: ${row[i - 1].model} is ${space.toFixed(2)} m behind a ${row[i].model}`);
    }
  }
});

test('the ends of a long vehicle are as solid as its middle', () => {
  for (const [z, speed] of [[-11, 30], [11, -30]]) {
    const collision = createCollision({ applyImpulse: reflectVelocity });
    const player = { x: 0, y: 0, z, heading: 0, vx: 0, vz: speed, speed, lateralSpeed: 0 };
    const semi = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: 0, speed: 0, halfX: 1.28, halfZ: 9.5, kind: 'traffic' };
    assert.equal(collision.step(player, 1 / 60, [semi]).length, 1, `player at ${z}`);
  }
});

test('nothing changes lane into the side of a long vehicle', () => {
  const fleet = createTraffic(track, 13000, true, { density: 100 });
  let merges = 0;
  for (let i = 0; i < 20 * 90; i++) {
    const before = new Set(fleet.cars.filter((c) => c.merge));
    fleet.update(1 / 20, { ...track.lanePose(13000 + i * 1.9), speed: 38 });
    for (const c of fleet.cars) {
      if (!c.merge) continue;
      merges += Number(!before.has(c));
      assert.ok(!TRAFFIC_TYPES[c.model].heavy, `a ${c.model} changes lane`);
      for (const other of fleet.cars) {
        if (other === c || Math.abs(other.lateral - c.lateral) > other.halfX + c.halfX) continue;
        assert.ok(Math.abs(other.s - c.s) > other.halfZ + c.halfZ, `a ${c.model} moves into a ${other.model}`);
      }
    }
  }
  assert.ok(merges > 5, `${merges} merges`);
});

test('a run starts and restarts clear of long vehicles', () => {
  for (const start of [20, 5000, 13000, 21000]) {
    const { cars, recoveryPose } = createTraffic(track, start, true, { density: 100 });
    for (const c of cars) assert.ok(Math.abs(c.s - start) - c.halfZ > 13, `a ${c.model} near the start`);
    const long = cars.find((c) => c.lane === 2 && c.halfZ > 3.5);
    const lateral = recoveryPose(long.s + long.halfZ + 3);
    assert.notEqual(lateral, long.lateral);
  }
});

/** The player's car hits `other` from behind or from its right, `speed` m/s faster. */
function strike(other, speed, from) {
  const forward = [Math.sin(other.heading), Math.cos(other.heading)];
  const right = [-forward[1], forward[0]];
  const [nx, nz] = from === 'behind' ? forward.map((v) => -v) : right;
  const reach = from === 'behind' ? other.halfZ : other.halfX;
  return { speed, normalX: nx, normalZ: nz, pointX: other.x + nx * reach, pointZ: other.z + nz * reach, kind: 'traffic' };
}
function followed() {
  const fleet = createTraffic(track, 20, true);
  const other = fleet.cars.find((c) => c.lane === 2 && !TRAFFIC_TYPES[c.model].heavy);
  const player = { ...track.lanePose(other.s - 40, 7.4), speed: other.speed };
  const drive = (seconds, room = null) => {
    for (let t = 0; t < seconds; t += 1 / 60) fleet.update(1 / 60, Object.assign(player, track.lanePose(other.s - 40, 7.4)), room);
  };
  drive(0.1);
  return { fleet, other, drive };
}
test('a car hit from behind is shoved forward', () => {
  const { fleet, other } = followed();
  const before = other.speed;
  fleet.knock(other, strike(other, 6, 'behind'));
  assert.ok(other.speed > before + 2 && other.speed < before + 6);
});
test('a nudge from the side pushes a car across the road and it steers back into its lane', () => {
  const { fleet, other, drive } = followed();
  const lane = other.lateral;
  const aside = () => track.project(other.x, other.z).lateral - lane;
  fleet.knock(other, strike(other, 6, 'right'));
  drive(0.4);
  assert.ok(aside() < -0.3, `pushed ${aside()} m`);
  drive(12);
  assert.ok(Math.abs(aside()) < 0.1);
  assert.ok(other.speed > 5);
});
test('a hard hit disables a car: it slews round, stops inside the barriers and is whole again out of sight', () => {
  const { fleet, other, drive } = followed();
  const hit = strike(other, 15, 'right');
  hit.pointX -= Math.sin(other.heading) * 1.8;
  hit.pointZ -= Math.cos(other.heading) * 1.8;
  fleet.knock(other, hit);
  drive(8);
  assert.equal(other.speed, 0);
  assert.ok(Math.abs(Math.sin(other.heading - track.lanePose(other.s, 0).heading)) > 0.1);
  assert.ok(Math.abs(track.project(other.x, other.z).lateral) + other.halfX <= track.boundsAt(other.s).left + 0.05);
  fleet.update(1 / 60, { ...track.lanePose(other.s + 500, 0), speed: 0 });
  assert.equal(other.knocked, null);
});
test('in a room a struck car returns to the place all friends see it in', () => {
  const { fleet, other } = followed();
  const player = () => ({ ...track.lanePose(other.s - 40, 7.4), speed: 20 });
  fleet.update(1 / 60, player(), 5);
  fleet.knock(other, strike(other, 15, 'right'));
  for (let i = 0; i < 900; i++) fleet.update(1 / 60, player(), 5 + i / 60);
  assert.equal(other.knocked, null);
  assert.ok(Math.abs(track.project(other.x, other.z).lateral - other.lateral) < 0.05);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFriendMotion } from '../src/game/friendMotion.js';
import { createRoomClock } from '../src/game/roomClock.js';
import { PROTOCOL, cleanName, packKnock, packPose, readKnock, readPose, readProfile } from '../src/game/roomProtocol.js';
import { createRooms } from '../src/game/rooms.js';
import { factoryLivery, sanitizeLivery } from '../src/game/livery.js';
import { createTraffic } from '../src/game/traffic.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';

const pose = (values = {}) => ({
  time: 10, x: 100, y: 3, z: -200, heading: 0.5, pitch: 0, bank: 0.01, speed: 60, turn: 0, steer: 0.1,
  points: 1200, chain: 4, crashes: 1, braking: true, boosting: false, away: false, wrecked: false, ...values,
});

test('a pose survives the trip, and an impossible one is refused', () => {
  assert.deepEqual(readPose(JSON.parse(JSON.stringify(packPose(pose())))), pose());
  for (const bad of [null, {}, [], packPose(pose()).slice(1), packPose(pose({ x: NaN })), packPose(pose({ speed: 5000 })), packPose(pose({ points: -1 }))]) {
    assert.equal(readPose(JSON.parse(JSON.stringify(bad))), null);
  }
  const knocked = { aside: 0.5, velocity: -3, yaw: 0.1, spin: 1 };
  assert.deepEqual(readKnock(packKnock(12, knocked)), { id: 12, ...knocked });
  assert.equal(readKnock([1, 2, 3, 'x', 0]), null);
});

test('names and cars of others are made safe to show', () => {
  assert.equal(cleanName('  Max \n\u202e V  '), 'Max V');
  assert.equal(cleanName(''), 'Driver');
  assert.equal(cleanName({ toString: () => 'x' }), 'Driver');
  assert.equal(Array.from(cleanName('🏎️'.repeat(40))).length <= 14, true);
  const friend = readProfile({ name: 'Sam', car: 'svj', livery: { paint: '#ff0000' } });
  assert.equal(friend.car, 'svj');
  assert.equal(friend.livery.paint, sanitizeLivery({ paint: '#ff0000' }).paint);
  // A newer game may have cars this one does not: theirs is then shown as the default car in its own paint.
  const unknown = readProfile({ name: 'Sam', car: '__proto__', livery: { paint: '#ff0000' } });
  assert.equal(unknown.car, 'gt3');
  assert.deepEqual(unknown.livery, sanitizeLivery(factoryLivery('gt3')));
});

test('a guest finds the time of the host in spite of a slow and uneven connection', () => {
  let time = 5000;
  const clock = createRoomClock(() => time);
  const hostTime = () => time - 2000;
  for (let i = 0; i < 200; i++) {
    const there = 40 + (i % 7 === 3 ? 180 : (i * 13) % 9);
    const back = 40 + ((i * 7) % 11);
    const sent = time;
    time += there + 20;
    const answered = hostTime();
    time += back;
    clock.answer(answered, sent, 20);
  }
  assert.ok(Math.abs(clock.time() - hostTime()) < 12, `${clock.time() - hostTime()} ms off`);
});

test('a friend at 180 mph is drawn where it is, not where it was', () => {
  const friend = createFriendMotion();
  const speed = 80;
  const truth = (time) => pose({ time, x: 0, z: speed * time, heading: 0, speed, turn: 0 });
  let worst = 0;
  let last = null;
  let roughest = 0;
  for (let frame = 0; frame < 300; frame++) {
    const now = 1 + frame / 60;
    // Twenty poses a second that each take 120 ms.
    if (frame % 3 === 0) friend.receive(truth(now - 0.12), now);
    const shown = friend.step(now, 1 / 60);
    if (frame > 30) worst = Math.max(worst, Math.abs(shown.z - speed * now));
    if (last !== null) roughest = Math.max(roughest, Math.abs(shown.z - last - speed / 60));
    last = shown.z;
  }
  assert.ok(worst < 0.05, `${worst} m behind`);
  assert.ok(roughest < 0.05, `${roughest} m of jerk`);
});

test('a wrong guess is made good smoothly, a long silence stops the car, and old news is ignored', () => {
  const friend = createFriendMotion();
  friend.receive(pose({ time: 1, x: 0, z: 0, heading: 0, speed: 50 }), 1);
  friend.step(1, 1 / 60);
  friend.step(1.2, 0.2);
  friend.receive(pose({ time: 1.2, x: 2, z: 10, heading: 0, speed: 50 }), 1.2);
  const first = friend.step(1.2, 1 / 60);
  assert.ok(first.x < 0.5, 'no jump');
  assert.ok(Math.abs(friend.step(1.7, 0.5).x - 2) < 0.05, 'but it gets there');
  const stopped = friend.step(20, 0.1).z;
  assert.equal(friend.step(30, 0.1).z.toFixed(3), stopped.toFixed(3));
  friend.receive(pose({ time: 1.1, x: 500, z: 500 }), 30);
  assert.ok(friend.step(30, 1).x < 3);
});

/** A PeerJS of our own: every packet is copied and arrives `delay` ms later. */
function createNetwork(delay = 40) {
  let time = 0;
  let queue = [];
  const peers = new Map();
  const later = (run, wait = delay) => queue.push({ at: time + wait, run });
  const emitter = () => {
    const handlers = {};
    return { on: (name, run) => (handlers[name] ??= []).push(run), emit: (name, value) => handlers[name]?.forEach((run) => run(value)) };
  };
  class Peer {
    constructor(id = `guest-${peers.size}-${time}`) {
      Object.assign(this, emitter(), { id, links: [] });
      peers.set(id, this);
      later(() => this.emit('open', id));
    }
    connect(id) {
      const [near, far] = [emitter(), emitter()];
      const host = peers.get(id);
      if (!host) {
        later(() => this.emit('error', { type: 'peer-unavailable' }));
        return near;
      }
      const join = (from, to, peer) => Object.assign(from, {
        peer, open: false,
        send: (data) => { const copy = JSON.stringify(data); later(() => to.open && to.emit('data', JSON.parse(copy))); },
        close: () => later(() => { for (const end of [from, to]) if (end.open) { end.open = false; end.emit('close'); } }),
      });
      join(near, far, id);
      join(far, near, this.id);
      this.links.push(near);
      host.links.push(far);
      later(() => { host.emit('connection', far); near.open = far.open = true; far.emit('open'); near.emit('open'); });
      return near;
    }
    destroy() {
      peers.delete(this.id);
      for (const link of this.links) link.close();
    }
  }
  return {
    Peer, now: () => time,
    async run(ms, frame = () => {}) {
      for (const end = time + ms; time < end; ) {
        time += 10;
        const due = queue.filter(({ at }) => at <= time);
        queue = queue.filter(({ at }) => at > time);
        for (const { run } of due) run();
        frame(time);
        await null;
      }
    },
  };
}

function createPlayer(network, name, car = 'gt3') {
  const player = { status: null, config: null, near: null, pose: pose(), friends: [], knocks: [], z: 0 };
  player.rooms = createRooms({
    onStatus: (status) => (player.status = status),
    onConfig: (config, near) => Object.assign(player, { config, near }),
    onKnock: (knock) => player.knocks.push(knock),
    loadPeer: async () => network.Peer,
    now: network.now,
  });
  player.rooms.setProfile({ name, car, livery: {} });
  player.frame = () => (player.friends = player.rooms.update(0.01, player.pose));
  return player;
}

test('friends join by code, see each other with name, car and score, and leave again', async () => {
  const network = createNetwork();
  const [host, sam, kim] = [createPlayer(network, 'Max', 'svj'), createPlayer(network, 'Sam', 'm4'), createPlayer(network, 'Kim')];
  const all = [host, sam, kim];
  const frame = () => all.forEach((player) => player.frame());
  host.rooms.connect('', { hour: 22, density: 80 });
  await network.run(300, frame);
  assert.ok(host.status.active && host.status.hosting);
  const { code } = host.status;
  sam.rooms.connect(code.toLowerCase(), {});
  kim.rooms.connect(code, {});
  sam.pose = pose({ x: 500, points: 9000 });
  await network.run(1500, frame);
  for (const player of all) {
    assert.ok(player.status.active, player.status.status);
    assert.equal(player.friends.length, 2);
    assert.deepEqual(player.status.people.map(({ name }) => name).sort(), ['Kim', 'Max', 'Sam']);
  }
  assert.deepEqual(sam.config, { hour: 22, density: 80 });
  assert.equal(sam.near.x, 100, 'a guest is told where the host is');
  const seen = kim.friends.find(({ name }) => name === 'Sam');
  assert.equal(seen.car, 'm4');
  assert.equal(seen.points, 9000);
  assert.ok(Math.abs(sam.rooms.seconds() - host.rooms.seconds()) < 0.03, 'one clock for the traffic');

  sam.rooms.setProfile({ name: 'Sammy', car: 'c8', livery: {} });
  host.rooms.setConfig({ hour: 22, density: 30 });
  kim.rooms.sendKnock(7, { aside: 0.2, velocity: 4, yaw: 0, spin: 1 });
  await network.run(500, frame);
  assert.ok(host.friends.some(({ name, car }) => name === 'Sammy' && car === 'c8'));
  assert.ok(kim.friends.some(({ name }) => name === 'Sammy'));
  assert.equal(kim.config.density, 30);
  assert.deepEqual([host.knocks.length, sam.knocks.length, kim.knocks.length], [1, 1, 0]);
  assert.equal(sam.knocks[0].id, 7);

  sam.rooms.leave();
  await network.run(500, frame);
  assert.equal(host.friends.length, 1);
  assert.equal(kim.status.people.length, 2);
  host.rooms.leave();
  await network.run(500, frame);
  assert.equal(kim.status.active, false);
  assert.match(kim.status.status, /host closed/i);
});

test('the room goes on for the guests while the host looks at another window', async () => {
  const network = createNetwork();
  const [host, sam, kim] = ['Max', 'Sam', 'Kim'].map((name) => createPlayer(network, name));
  host.rooms.connect('', {});
  await network.run(300, () => host.frame());
  sam.rooms.connect(host.status.code, {});
  kim.rooms.connect(host.status.code, {});
  await network.run(1000, () => [host, sam, kim].forEach((player) => player.frame()));
  // A hidden window draws no frames; it only hears the network.
  await network.run(3000, (time) => {
    sam.pose = pose({ x: 1000 + time / 100, time: sam.rooms.seconds() });
    sam.frame();
    kim.frame();
  });
  const friend = kim.friends.find(({ name }) => name === 'Sam');
  assert.ok(Math.abs(friend.x - sam.pose.x) < 20, `${friend.x} for ${sam.pose.x}`);
});

test('a guest whose first answer was lost asks again and is let in once', async () => {
  const network = createNetwork();
  const host = createPlayer(network, 'Max');
  host.rooms.connect('', {});
  await network.run(300, () => host.frame());
  const replies = [];
  const guest = new network.Peer('slow');
  await network.run(100);
  const link = guest.connect(`golden-hour-r${PROTOCOL}-${host.status.code}`);
  const hello = { type: 'hello', version: PROTOCOL, sent: 0, profile: { name: 'Sam' } };
  link.on('data', (data) => data.type === 'room' && replies.push(data));
  link.on('open', () => [link.send(hello), link.send(hello)]);
  await network.run(500, () => host.frame());
  assert.equal(replies.length, 2);
  assert.equal(replies[1].you, 1);
  assert.equal(host.status.people.length, 2);
  host.rooms.leave();
});

test('a wrong code, a full room and another version are told apart', async () => {
  const network = createNetwork();
  const host = createPlayer(network, 'Max');
  const guests = Array.from({ length: 6 }, (_, i) => createPlayer(network, `Guest ${i}`));
  const frame = () => [host, ...guests].forEach((player) => player.frame());
  guests[0].rooms.connect('hello', {});
  assert.match(guests[0].status.status, /10-character/);
  guests[0].rooms.connect('0123456789', {});
  await network.run(500, frame);
  assert.match(guests[0].status.status, /no room/i);
  host.rooms.connect('', {});
  await network.run(300, frame);
  for (const guest of guests) {
    guest.rooms.connect(host.status.code, {});
    await network.run(600, frame);
  }
  assert.equal(guests.filter(({ status }) => status.active).length, 5);
  assert.match(guests[5].status.status, /full/i);

  const other = createNetwork();
  const host2 = createPlayer(other, 'Max');
  host2.rooms.connect('', {});
  await other.run(300, () => host2.frame());
  const replies = [];
  const old = new other.Peer('old');
  await other.run(100);
  const link = old.connect(`golden-hour-r2-${host2.status.code}`);
  link.on('open', () => link.send({ type: 'hello', version: PROTOCOL + 1, sent: 0, profile: {} }));
  link.on('data', (data) => replies.push(data));
  await other.run(500, () => host2.frame());
  assert.equal(replies[0].type, 'refused');
  assert.match(replies[0].reason, /version/i);
  assert.equal(host2.friends.length, 0);
});

const track = createHoustonTrack();
const trafficFor = (density) => createTraffic(track, 20, true, { density, pace: 100 });
const onRoad = (s, lateral = 0, speed = 60) => {
  const { x, z, heading } = track.lanePose(s, lateral);
  return { x, z, heading, speed };
};

test('the traffic of a room is the same for everybody, whenever they joined and wherever they are', () => {
  const [one, other] = [trafficFor(100), trafficFor(100)];
  // One has watched from the start, the other joins later and a little way back.
  for (let t = 0; t < 120; t += 0.1) one.update(0.1, onRoad(4000), t);
  const places = (seen) => new Map(seen.filter(({ kind }) => kind === 'traffic').map(({ id, x, z, lane, merge }) => [id, { x, z, lane, merge }]));
  const first = places(one.update(0.1, onRoad(4000), 120));
  const second = places(other.update(0.1, onRoad(3900), 120));
  const common = [...first.keys()].filter((id) => second.has(id));
  assert.ok(common.length > 20);
  for (const id of common) assert.deepEqual(first.get(id), second.get(id));
});

test('cars in a room change lanes, signal first, and never drive into each other', () => {
  for (const density of [40, 70, 100]) {
    const traffic = trafficFor(density);
    const crossed = new Set();
    for (let t = 0; t < 66; t += 0.25) {
      // Only cars within sight are placed, so the whole road is looked at in turns.
      const seen = traffic.update(0.25, onRoad(1000 + (t / 66) * 20000), t).filter(({ kind }) => kind === 'traffic');
      for (const car of seen) {
        if (car.merge) crossed.add(car.id);
        if (car.merge?.time < 1) assert.ok(Math.min(...[-7.4, -3.7, 0, 3.7, 7.4].map((lane) => Math.abs(lane - car.lateral))) < 0.01, 'still in its lane while it signals');
      }
      for (const [i, a] of seen.entries()) {
        for (const b of seen.slice(i + 1)) {
          const apart = Math.abs(a.distance - b.distance) - a.halfZ - b.halfZ;
          if (Math.abs(a.lateral - b.lateral) < a.halfX + b.halfX) assert.ok(apart > 2, `${apart} m between ${a.id} and ${b.id} at ${t} s, density ${density}`);
        }
      }
    }
    assert.ok(crossed.size > 8, `${crossed.size} lane changes at density ${density}`);
  }
});

test('passing traffic beside a friend is worth half as much again', () => {
  const score = (together) => {
    const traffic = trafficFor(70);
    let s = 3000;
    for (let t = 0; t < 30; t += 1 / 60) traffic.update(1 / 60, onRoad((s += 1), 1.85), t, together);
    return traffic.score();
  };
  const [alone, together] = [score(false), score(true)];
  assert.ok(alone.points > 0);
  assert.ok(Math.abs(together.points / alone.points - 1.5) < 0.01, `${together.points} / ${alone.points}`);
  assert.equal(together.lastPass.together, true);
});

test('a car that a friend has hit swerves here as well, and recovers', () => {
  const traffic = trafficFor(70);
  const player = onRoad(4000);
  const [target] = traffic.update(0.1, player, 50).filter(({ kind }) => kind === 'traffic');
  const { lateral } = target;
  traffic.receiveKnock({ id: target.id, aside: 0, velocity: 5, yaw: 0, spin: 1 });
  traffic.receiveKnock({ id: 99999, aside: 0, velocity: 5, yaw: 0, spin: 1 });
  traffic.update(0.2, player, 50.2);
  assert.ok(target.knocked.aside > 0.5);
  for (let t = 50.2; t < 60; t += 0.1) traffic.update(0.1, player, t);
  assert.equal(target.knocked, null);
  assert.ok(Number.isFinite(lateral));
});

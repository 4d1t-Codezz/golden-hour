// The player who opens a room is its host: everyone else talks to that game alone, and it passes on
// who is there and where they are. The host also sets the clock, the weather and the traffic.
import { createFriendMotion } from './friendMotion.js';
import { createRoomClock } from './roomClock.js';
import { PROTOCOL, packKnock, packPose, readKnock, readPose, readProfile } from './roomProtocol.js';

const PREFIX = `golden-hour-r${PROTOCOL}-`;
const MAX_GUESTS = 5;
export const MAX_DRIVERS = MAX_GUESTS + 1;
const HOST_ID = 0;
const EXPIRE_MS = 3500;
const SEND_EVERY_MS = 50;
// The free service that introduces the players can take ten seconds over it, and more when it is busy.
const CONNECT_TIMEOUT_MS = 40000;
const SLOW_AFTER_MS = 5000;
const HELLO_EVERY_MS = 1000;
const IDLE_STATUS = 'Create a room or enter a code.';
let library;

function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('../../node_modules/peerjs/dist/peerjs.min.js', import.meta.url).href;
    script.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('Multiplayer could not start')));
    script.onerror = () => reject(new Error('Multiplayer could not load'));
    document.head.append(script);
  }).catch((error) => {
    library = null;
    throw error;
  });
  return library;
}

const randomHex = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (v) => v.toString(16).padStart(2, '0')).join('');

const isHidden = () => globalThis.document?.hidden ?? false;

/**
 * onStatus({ code, hosting, active, pending, people: [{ id, name, car, isYou, isHost }], status }) on every change;
 * onConfig(config, hostPose) when the room's weather and traffic apply, with the host's place on joining;
 * onKnock({ id, aside, ... }) when a friend has hit a car of the shared traffic.
 */
export function createRooms({ onStatus, onConfig, onKnock, loadPeer: load = loadPeer, now = () => performance.now() }) {
  const clock = createRoomClock(now);
  let peer = null;
  let hostConnection = null;
  let code = '';
  let hosting = false;
  let active = false;
  let pending = false;
  let ownId = HOST_ID;
  let profile = readProfile({});
  let config;
  let ownPose = null;
  let deadline;
  let patience;
  let greeting;
  let nextSend = 0;
  let attempt = 0;
  let lastStatus = IDLE_STATUS;
  // The host's guests: id -> { connection, sentAt, heardAt }, for those who have introduced themselves.
  const guests = new Map();
  /** Everyone else: id -> { profile, motion, pose, seen }. */
  const friends = new Map();

  function report(status = lastStatus) {
    lastStatus = status;
    const person = (id, { name, car }) => ({ id, name, car, isYou: id === ownId, isHost: id === HOST_ID });
    const people = active ? [person(ownId, profile), ...[...friends].map(([id, friend]) => person(id, friend.profile))] : [];
    onStatus({ code, hosting, active, pending, people: people.sort((a, b) => a.id - b.id), status });
  }

  function stopWaiting() {
    clearTimeout(deadline);
    clearTimeout(patience);
    clearInterval(greeting);
  }

  function leave(status = IDLE_STATUS) {
    attempt++;
    stopWaiting();
    const oldPeer = peer;
    peer = hostConnection = ownPose = null;
    active = hosting = pending = false;
    code = '';
    ownId = HOST_ID;
    guests.clear();
    friends.clear();
    clock.reset();
    oldPeer?.destroy();
    report(status);
  }

  const seconds = () => clock.time() / 1000;

  function receivePose(id, values) {
    const friend = friends.get(id);
    const pose = friend && readPose(values);
    if (!pose) return;
    friend.pose = pose;
    friend.seen = now();
    friend.motion.receive(pose, seconds());
  }

  function meet(id, input) {
    const friend = friends.get(id) ?? { motion: createFriendMotion(), pose: null, seen: now() };
    friends.set(id, { ...friend, profile: readProfile(input) });
  }

  // ---- The host's side ----------------------------------------------------------------------
  const sendToGuests = (packetFor, except) => {
    for (const [id, guest] of guests) if (id !== except && guest.connection.open) guest.connection.send(packetFor(id, guest));
  };

  /** How long ago a guest's last question came, for it to work out the host's time from the answer. */
  const answer = ({ sentAt, heardAt }) => ({ now: clock.time(), sentAt, held: now() - heardAt });

  const poses = () => [
    ...(ownPose ? [[HOST_ID, packPose({ ...ownPose, away: ownPose.away || isHidden() })]] : []),
    ...[...friends].filter(([, { pose }]) => pose).map(([id, { pose }]) => [id, packPose(pose)]),
  ];

  /** Who is here and under what sky: to everyone, whenever that changes. */
  function sendRoom() {
    const people = [[HOST_ID, profile], ...[...friends].map(([id, friend]) => [id, friend.profile])];
    sendToGuests((id, guest) => ({ type: 'room', you: id, people, config, poses: poses(), ...answer(guest) }));
  }

  // A hidden window draws no frames, so the host passes poses on when they arrive, too.
  function sendPoses() {
    if (now() < nextSend) return;
    nextSend = now() + SEND_EVERY_MS;
    const current = poses();
    sendToGuests((id, guest) => ({ type: 'poses', poses: current.filter(([of]) => of !== id), ...answer(guest) }));
  }

  function welcome(connection) {
    let id = null;
    const refuse = (reason) => {
      connection.send({ type: 'refused', reason });
      // Time for the reason to arrive.
      setTimeout(() => connection.close(), 1000);
    };
    connection.on('data', (packet) => {
      if (!hosting || !packet || typeof packet !== 'object') return;
      if (id === null) {
        if (packet.type !== 'hello') return;
        if (packet.version !== PROTOCOL) return refuse('Your friend has another version of the game. Update both and try again.');
        id = Array.from({ length: MAX_GUESTS }, (_, i) => i + 1).find((free) => !guests.has(free)) ?? null;
        if (id === null) return refuse('This room is full.');
        guests.set(id, { connection, sentAt: packet.sent, heardAt: now() });
        meet(id, packet.profile);
        sendRoom();
        report();
        return;
      }
      if (packet.type === 'hello') sendRoom();
      else if (packet.type === 'pose') {
        Object.assign(guests.get(id), { sentAt: packet.sent, heardAt: now() });
        receivePose(id, packet.pose);
        sendPoses();
      } else if (packet.type === 'profile') {
        meet(id, packet.profile);
        sendRoom();
        report();
      } else if (packet.type === 'knock') {
        const knock = readKnock(packet.knock);
        if (!knock) return;
        onKnock(knock);
        sendToGuests(() => ({ type: 'knock', knock: packKnock(knock.id, knock) }), id);
      }
    });
    const remove = () => {
      if (id === null || guests.get(id)?.connection !== connection) return;
      guests.delete(id);
      friends.delete(id);
      sendRoom();
      report();
    };
    connection.on('close', remove);
    connection.on('error', remove);
  }

  // ---- A guest's side -----------------------------------------------------------------------
  function hear(packet) {
    if (!packet || typeof packet !== 'object') return;
    if (packet.type === 'refused') {
      leave(typeof packet.reason === 'string' ? packet.reason.slice(0, 120) : 'The host did not let you in.');
      return;
    }
    if (packet.type === 'knock') {
      const knock = active && readKnock(packet.knock);
      if (knock) onKnock(knock);
      return;
    }
    if (packet.type !== 'room' && packet.type !== 'poses') return;
    clock.answer(packet.now, packet.sentAt, packet.held);
    const entries = (list) => (Array.isArray(list) ? list.slice(0, MAX_DRIVERS) : []).filter((entry) => Number.isInteger(entry?.[0]) && entry[0] !== ownId);
    if (packet.type === 'room') {
      ownId = packet.you;
      const people = entries(packet.people);
      for (const id of friends.keys()) if (!people.some(([here]) => here === id)) friends.delete(id);
      for (const [id, person] of people) meet(id, person);
    }
    for (const [id, pose] of entries(packet.poses)) receivePose(id, pose);
    if (packet.type !== 'room') return;
    const isNew = !active;
    const configChanged = JSON.stringify(config) !== JSON.stringify(packet.config);
    config = packet.config;
    active = true;
    pending = false;
    stopWaiting();
    if (isNew || configChanged) onConfig(config, isNew ? (friends.get(HOST_ID)?.pose ?? null) : null);
    report(isNew ? 'You are in. Drive!' : undefined);
  }

  /** Opens a room, or joins the one with the code `invite`. `ownConfig`: weather and traffic for a new one. */
  async function connect(invite, ownConfig) {
    const requested = invite.trim().toUpperCase();
    if (requested && !/^[A-F0-9]{10}$/.test(requested)) {
      report('Enter the 10-character code your friend sent you.');
      return;
    }
    leave();
    const request = attempt;
    const isCurrent = () => attempt === request;
    hosting = !requested;
    code = requested || randomHex(5).toUpperCase();
    pending = true;
    config = ownConfig;
    report('Connecting…');
    deadline = setTimeout(() => leave('That took too long. Check the code and try again.'), CONNECT_TIMEOUT_MS);
    patience = setTimeout(() => report('Still connecting. This can take half a minute…'), SLOW_AFTER_MS);
    try {
      const Peer = await load();
      if (!isCurrent()) return;
      // Without a name of its own a guest would first have to ask the service for one, which takes seconds.
      peer = new Peer(hosting ? PREFIX + code : `golden-hour-guest-${randomHex(16)}`);
      peer.on('error', ({ type }) => {
        if (!isCurrent()) return;
        if (type === 'peer-unavailable') leave('There is no room with this code. Your friend may have closed it or have another version of the game.');
        // The players are connected directly: an open room outlives the service that introduced them.
        else if (!active) leave('Could not connect. Check your internet connection and try again.');
      });
      // Without the service nobody new can find the room.
      peer.on('disconnected', () => {
        if (isCurrent() && active && hosting) peer.reconnect();
      });
      peer.on('open', () => {
        if (!isCurrent() || active) return;
        if (hosting) {
          clock.start();
          active = true;
          pending = false;
          stopWaiting();
          onConfig(config, null);
          report('Room open. Send your friends the invite.');
          return;
        }
        hostConnection = peer.connect(PREFIX + code, { serialization: 'json', reliable: false });
        const greet = () => hostConnection.send({ type: 'hello', version: PROTOCOL, sent: now(), profile });
        hostConnection.on('open', () => {
          if (!isCurrent()) return;
          greet();
          // Until the host has answered: its end may open a moment later and miss the first one.
          greeting = setInterval(greet, HELLO_EVERY_MS);
        });
        hostConnection.on('data', (packet) => {
          if (isCurrent()) hear(packet);
        });
        hostConnection.on('close', () => {
          if (isCurrent()) leave('The host closed the room.');
        });
        hostConnection.on('error', () => {
          if (isCurrent()) leave('The connection to the room broke.');
        });
      });
      peer.on('connection', (connection) => {
        if (isCurrent() && hosting) welcome(connection);
        else connection.close();
      });
    } catch (error) {
      if (isCurrent()) leave(error.message);
    }
  }

  /**
   * Once per frame: tells the others where the own car is (see roomProtocol.js for what a pose holds) and
   * returns the friends who are driving, each { id, name, car, livery, ...pose }.
   */
  function update(dt, pose) {
    if (!active) return [];
    ownPose = { ...pose, time: seconds() };
    if (hosting) sendPoses();
    else if (now() >= nextSend && hostConnection.open) {
      nextSend = now() + SEND_EVERY_MS;
      hostConnection.send({ type: 'pose', sent: now(), pose: packPose(ownPose) });
    }
    const present = [];
    for (const [id, { profile: who, motion, seen }] of friends) {
      const place = motion.step(seconds(), dt);
      if (place && now() - seen < EXPIRE_MS) present.push({ id, ...who, ...place });
    }
    return present;
  }

  return {
    connect,
    leave,
    update,
    seconds,
    get active() {
      return active;
    },
    get hosting() {
      return hosting;
    },
    /** The own name, car and paint, as the others shall see them. */
    setProfile(next) {
      profile = readProfile(next);
      if (!active) return;
      if (hosting) sendRoom();
      else hostConnection.send({ type: 'profile', profile });
      report();
    },
    setConfig(next) {
      if (!hosting) return;
      config = { ...next };
      sendRoom();
    },
    /** Tells the others that the own car has hit the traffic car `id`. */
    sendKnock(id, knocked) {
      if (!active) return;
      const packet = { type: 'knock', knock: packKnock(id, knocked) };
      if (hosting) sendToGuests(() => packet);
      else hostConnection.send(packet);
    },
  };
}

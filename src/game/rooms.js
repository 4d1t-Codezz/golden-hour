// The room host relays car snapshots. Only the host supplies the traffic clock and settings.
const PREFIX = 'golden-hour-r1-';
const MAX_GUESTS = 5;
const EXPIRE_MS = 3500;
let library;

function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('../../node_modules/peerjs/dist/peerjs.min.js', import.meta.url).href;
    script.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS failed to initialize')));
    script.onerror = () => reject(new Error('Multiplayer could not load'));
    document.head.append(script);
  }).catch((error) => {
    library = null;
    throw error;
  });
  return library;
}

function parsePose(values) {
  if (!Array.isArray(values) || values.length !== 6 || values.some((n) => !Number.isFinite(n))) return null;
  const [x, y, z, heading, pitch, bank] = values;
  if (
    Math.abs(x) > 9000 ||
    Math.abs(z) > 9000 ||
    Math.abs(y) > 25 ||
    Math.abs(heading) > 7 ||
    Math.abs(pitch) > 1 ||
    Math.abs(bank) > 1
  )
    return null;
  return { x, y, z, heading, pitch, bank };
}

export function createRooms(onStatus, onConfig) {
  let peer,
    hostConnection,
    code = '',
    hosting = false,
    active = false,
    pending = false;
  let epoch = 0,
    offset = 0,
    deadline,
    nextSend = 0,
    attempt = 0,
    config;
  let lastReported = -1,
    pendingReport = true;
  const guests = new Map();
  const drivers = new Map();

  const report = (status) => onStatus({ code, hosting, active, pending, drivers: active ? 1 + drivers.size : 0, status });
  function leave(status = 'Create a room or enter an invite code.') {
    attempt++;
    pendingReport = true;
    clearTimeout(deadline);
    const oldPeer = peer;
    peer = hostConnection = null;
    active = hosting = pending = false;
    code = '';
    guests.clear();
    drivers.clear();
    oldPeer?.destroy();
    report(status);
  }

  function receive(id, data) {
    const target = parsePose(data);
    if (!target) return;
    const previous = drivers.get(id);
    const largeJump = previous && Math.hypot(previous.pose.x - target.x, previous.pose.z - target.z) > 35;
    drivers.set(id, { pose: previous && !largeJump ? previous.pose : { ...target }, target, seen: performance.now() });
  }

  async function connect(invite = '', ownConfig) {
    const requested = invite.trim().toUpperCase();
    if (requested && !/^[A-F0-9]{10}$/.test(requested)) {
      report('Enter a 10-character room code.');
      return;
    }
    leave();
    const request = attempt;
    hosting = !requested;
    code =
      requested ||
      Array.from(crypto.getRandomValues(new Uint8Array(5)), (v) => v.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase();
    pending = true;
    config = ownConfig;
    report('Connecting…');
    deadline = setTimeout(() => leave('Connection timed out. Check the code or try again.'), 12000);
    try {
      const Peer = await loadPeer();
      if (attempt !== request) return;
      peer = hosting ? new Peer(PREFIX + code) : new Peer();
      peer.on('error', () => {
        if (attempt === request) leave('Could not connect to the room. Check your connection or invite code.');
      });
      peer.on('open', () => {
        if (attempt !== request) return;
        if (hosting) {
          epoch = Date.now();
          offset = 0;
          active = true;
          pending = false;
          clearTimeout(deadline);
          onConfig(config);
          report('Room open. Share the invite link.');
          return;
        }
        hostConnection = peer.connect(PREFIX + code, { serialization: 'json', reliable: false });
        hostConnection.on('data', (packet) => {
          if (
            attempt !== request ||
            !packet ||
            packet.type !== 'room' ||
            !Number.isFinite(packet.now) ||
            !Number.isFinite(packet.epoch) ||
            !Array.isArray(packet.drivers)
          )
            return;
          epoch = packet.epoch;
          const measured = packet.now - Date.now();
          offset = active ? offset * 0.97 + measured * 0.03 : measured;
          const configChanged = JSON.stringify(config) !== JSON.stringify(packet.config);
          config = packet.config;
          const firstPacket = !active;
          active = true;
          const hostPose = firstPacket && parsePose(packet.drivers.find(entry => entry?.[0] === hostConnection.peer)?.[1]);
          if (firstPacket || configChanged) onConfig(config, hostPose);
          pending = false;
          clearTimeout(deadline);
          for (const entry of packet.drivers.slice(0, MAX_GUESTS + 1)) {
            if (typeof entry?.[0] === 'string' && entry[0].length <= 120 && entry[0] !== peer.id) receive(entry[0], entry[1]);
          }
        });
        hostConnection.on('close', () => {
          if (attempt === request) leave('The host closed the room.');
        });
        hostConnection.on('error', () => {
          if (attempt === request) leave('The room connection failed.');
        });
      });
      peer.on('connection', (connection) => {
        if (!hosting || guests.size >= MAX_GUESTS) {
          connection.on('open', () => connection.close());
          return;
        }
        guests.set(connection.peer, connection);
        connection.on('data', (packet) => {
          if (packet?.type === 'pose') receive(connection.peer, packet.pose);
        });
        const remove = () => {
          guests.delete(connection.peer);
          drivers.delete(connection.peer);
        };
        connection.on('close', remove);
        connection.on('error', remove);
      });
    } catch (error) {
      if (attempt === request) leave(error.message);
    }
  }

  function update(now, pose) {
    const [localX, , localZ] = pose;
    if (!active) return [];
    for (const [id, state] of drivers) if (now - state.seen > EXPIRE_MS) drivers.delete(id);
    if (now >= nextSend) {
      nextSend = now + 66;
      if (hosting) {
        const snapshots = [[peer.id, pose]];
        for (const [id, { target }] of drivers) {
          snapshots.push([id, [target.x, target.y, target.z, target.heading, target.pitch, target.bank]]);
        }
        const data = { type: 'room', now: Date.now(), epoch, config, drivers: snapshots };
        for (const guest of guests.values()) if (guest.open) guest.send(data);
      } else if (hostConnection?.open) hostConnection.send({ type: 'pose', pose });
      if (drivers.size !== lastReported || pendingReport) {
        lastReported = drivers.size;
        pendingReport = false;
        report(hosting ? 'Room open. Share the invite link.' : 'Connected to room.');
      }
    }
    return [...drivers.values()].map(({ pose, target }, i) => {
      for (const key of ['x', 'y', 'z', 'pitch', 'bank']) pose[key] += (target[key] - pose[key]) * 0.22;
      pose.heading += Math.atan2(Math.sin(target.heading - pose.heading), Math.cos(target.heading - pose.heading)) * 0.22;
      return { ...pose, id: i, lane: 0, friend: true, distance: Math.hypot(pose.x - localX, pose.z - localZ) };
    });
  }
  return {
    connect,
    leave,
    update,
    get active() {
      return active;
    },
    get hosting() {
      return hosting;
    },
    seconds() {
      return Math.max(0, (Date.now() + offset - epoch) / 1000);
    },
    setConfig(next) {
      if (hosting) config = next;
    },
  };
}

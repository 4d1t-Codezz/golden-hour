// While the slider moves, the app is told the volume this often at most.
const VOLUME_INTERVAL = 150;
// A music app says nothing when it has started, so it is asked until it answers.
const OPENING_INTERVAL = 1500;
const OPENING_ATTEMPTS = 14;

/**
 * Shows and controls a music app on this Mac through the desktop shell (desktop/preload.cjs).
 * The app announces its own changes, so nothing is polled.
 */
export function createAppSource({ desktop, app, changed }) {
  let connected = false;
  let running = false;
  let latest = 0;
  let volumeTimer = null;
  let nextVolume = null;

  async function send(action, value, sayClosed = true) {
    const request = ++latest;
    const state = await desktop.send(app, action, value);
    // Only the answer to the newest request still describes the app.
    if (!connected || request !== latest) return;
    running = Boolean(state.running);
    if (state.error) changed({ status: state.error });
    else if (!running) sayClosed && changed({ status: 'closed' });
    else changed({ status: state.title ? 'ready' : 'silent', ...state });
  }

  function sendVolume() {
    volumeTimer = null;
    if (nextVolume === null) return;
    send('volume', nextVolume);
    nextVolume = null;
    volumeTimer = setTimeout(sendVolume, VOLUME_INTERVAL);
  }

  desktop.onChange((changedApp) => {
    if (connected && changedApp === app) send('read');
  });

  return {
    async connect() {
      connected = true;
      changed({ status: 'connecting' });
      await send('read');
    },
    disconnect() {
      connected = false;
    },
    async open() {
      changed({ status: 'connecting' });
      desktop.open(app);
      for (let i = 0; i < OPENING_ATTEMPTS && connected && !running; i++) {
        await new Promise((resolve) => setTimeout(resolve, OPENING_INTERVAL));
        await send('read', undefined, i === OPENING_ATTEMPTS - 1);
      }
    },
    send(action, value) {
      if (action !== 'volume') return send(action);
      nextVolume = value;
      if (volumeTimer === null) sendVolume();
    },
  };
}

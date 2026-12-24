// While a slider moves, the app is told its value this often at most.
const SLIDER_INTERVAL = 150;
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

  /** Sends the first value at once and then the newest one after each interval and answer. */
  function limited(action) {
    let busy = false;
    let waiting = null;
    async function sendWaiting() {
      busy = true;
      while (connected && waiting !== null) {
        const interval = new Promise((resolve) => setTimeout(resolve, SLIDER_INTERVAL));
        const answer = send(action, waiting);
        waiting = null;
        await Promise.all([answer, interval]);
      }
      busy = false;
    }
    return (value) => {
      waiting = value;
      if (!busy) sendWaiting();
    };
  }
  const sliders = { volume: limited('volume'), seek: limited('seek') };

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
      desktop.send(app, 'release'); // Its volume, which the game has turned down.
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
      if (sliders[action]) sliders[action](value);
      else send(action);
    },
  };
}

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * The music apps the game can show and control on a Mac. It asks the app itself, through macOS
 * automation, so there is no login and nothing is sent anywhere. `event` is what each app
 * broadcasts whenever a song starts, stops or changes.
 */
export const MUSIC_APPS = Object.freeze({
  spotify: Object.freeze({ id: 'com.spotify.client', event: 'com.spotify.client.PlaybackStateChanged' }),
  appleMusic: Object.freeze({ id: 'com.apple.Music', event: 'com.apple.Music.playerInfo' }),
});

/**
 * A music app plays past the game, which can only turn it down. This share of the app's volume is
 * the full slider of the music card, so that even a loud song stays behind the engine, as the
 * player's own files do (src/music/fileSource.js).
 */
export const APP_SHARE = 0.15;

const ACTIONS = new Set(['read', 'toggle', 'next', 'previous', 'seek', 'volume', 'release']);
// macOS asks the player for permission the first time and the script waits for the answer.
const TIMEOUT_MS = 125_000;
const MAX_COVER_BYTES = 40_000_000;
const NOT_PERMITTED = '-1743';
const NOT_INSTALLED = '-2700';

const COVER_SCRIPT = 'tell application id "com.apple.Music" to get raw data of artwork 1 of current track';

/**
 * Runs inside macOS's script host rather than Node: it may only use its own arguments.
 * `Application` is that host's way to reach another app.
 */
export function controlMusicApp(Application, [id, action, value]) {
  const app = Application(id);
  // Talking to a closed app would open it.
  if (!app.running()) return { running: false };
  if (action === 'toggle') app.playpause();
  else if (action === 'next') app.nextTrack();
  else if (action === 'previous') app.previousTrack();
  else if (action === 'seek') app.playerPosition = Number(value);
  else if (action === 'volume') app.soundVolume = Number(value);
  const volume = app.soundVolume() / 100;
  const playerState = app.playerState();
  if (playerState === 'stopped') return { running: true, playing: false, volume };
  const track = app.currentTrack;
  const isSpotify = id === 'com.spotify.client';
  return {
    running: true,
    playing: playerState === 'playing',
    volume,
    title: track.name(),
    artist: track.artist(),
    artwork: isSpotify ? track.artworkUrl() : null,
    position: app.playerPosition(),
    // Spotify counts in milliseconds, Music in seconds.
    duration: track.duration() / (isSpotify ? 1000 : 1),
  };
}

const CONTROL_SCRIPT = `${controlMusicApp}\nfunction run(argv) { return JSON.stringify(controlMusicApp(Application, argv)); }`;

const runFile = promisify(execFile);
const runScript = async (args) =>
  (await runFile('/usr/bin/osascript', args, { timeout: TIMEOUT_MS, maxBuffer: 2 * MAX_COVER_BYTES })).stdout;

/** AppleScript prints binary data as «data xxxx0123ABCD…», where xxxx is a type code. */
export function coverFromScriptOutput(output) {
  const hex = /^«data ....([0-9A-F]+)»\s*$/.exec(output)?.[1];
  if (!hex) return null;
  const type = hex.startsWith('89504E47') ? 'image/png' : hex.startsWith('FFD8') ? 'image/jpeg' : null;
  return type && `data:${type};base64,${Buffer.from(hex, 'hex').toString('base64')}`;
}

function failure(error) {
  const text = String(error.stderr ?? error.message);
  if (text.includes(NOT_PERMITTED)) return { error: 'denied' };
  if (text.includes(NOT_INSTALLED)) return { error: 'missing' };
  return { error: 'failed' };
}

const percent = (fraction) => Math.round(100 * Math.min(1, fraction));
// Spotify answers with one percent less than it was told.
const isSame = (a, b) => Math.abs(a - b) <= 1;

/**
 * @param {(args: string[]) => Promise<string>} [script] runs osascript and resolves to its output
 * @param {{ load(): object, save(held: object): void }} [memory] outlives a game that was cut short
 */
export function createMusicApps(script = runScript, memory = { load: () => ({}), save() {} }) {
  let cover = { song: null, image: null };
  // What the game has made of each app's volume, in percent: { card: what the music card shows,
  // told: what the app was set to, own: what it goes back to }.
  const held = memory.load();
  // The apps this game has turned down itself; `held` may also know them from the last one.
  const borrowed = new Set();
  const queues = {};

  function hold(key, volumes) {
    if (volumes) held[key] = volumes;
    else delete held[key];
    memory.save(held);
  }

  // Music hands over the picture itself, up to a few megabytes: once per song is enough.
  async function appleMusicCover(state) {
    const song = `${state.artist}\n${state.title}`;
    if (cover.song !== song) {
      const image = await script(['-e', COVER_SCRIPT]).then(coverFromScriptOutput, () => null);
      cover = { song, image };
    }
    return cover.image;
  }

  const control = async (key, action, argument = 0) =>
    JSON.parse(await script(['-l', 'JavaScript', '-e', CONTROL_SCRIPT, MUSIC_APPS[key].id, action, String(argument)]));

  /** Whether the app still has the volume the game gave it, now or in a game that could not let go. */
  function isTurnedDown(key, volume) {
    if (!held[key] || !isSame(volume, held[key].told)) return false;
    return borrowed.has(key) || held[key].told !== held[key].own;
  }

  async function turnTo(key, card) {
    const told = Math.round(card * APP_SHARE);
    const state = await control(key, 'volume', told);
    if (state.running) hold(key, { card, told, own: card });
    return state;
  }

  /** Gives the app its volume back, unless its owner has changed it there. */
  async function release(key) {
    if (!borrowed.delete(key)) return {};
    const state = await control(key, 'read');
    if (!state.running) return state;
    const { told, own } = held[key];
    if (isSame(percent(state.volume), told)) await control(key, 'volume', own);
    hold(key, null);
    return state;
  }

  async function perform(key, action, value) {
    if (action === 'release') return release(key);
    const amount = Math.max(0, Number(value) || 0);
    let state = action === 'volume' ? await turnTo(key, percent(amount)) : await control(key, action, amount);
    if (!state.running) {
      borrowed.delete(key);
      return state;
    }
    const volume = percent(state.volume);
    if (action !== 'volume' && !isTurnedDown(key, volume)) {
      // Its owner's choice in the app counts as it is; only a volume from before the game is turned down.
      if (borrowed.has(key)) hold(key, { card: percent(volume / APP_SHARE / 100), told: volume, own: volume });
      else state = await turnTo(key, volume);
    }
    borrowed.add(key);
    return { ...state, volume: held[key].card / 100 };
  }

  /** Performs one action and resolves to the app's state afterwards, or to `{ error }`. */
  return async function send(key, action, value) {
    if (!Object.hasOwn(MUSIC_APPS, key) || !ACTIONS.has(action)) return { error: 'failed' };
    try {
      // One after the other: an answer from before a new volume would look like its owner's change.
      const answer = (queues[key] ?? Promise.resolve()).then(() => perform(key, action, value));
      queues[key] = answer.catch(() => {});
      const state = await answer;
      if (key === 'appleMusic' && state.title) state.artwork = await appleMusicCover(state);
      return state;
    } catch (error) {
      return failure(error);
    }
  };
}

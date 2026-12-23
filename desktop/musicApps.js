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

const ACTIONS = new Set(['read', 'toggle', 'next', 'previous', 'seek', 'volume']);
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

/** @param {(args: string[]) => Promise<string>} [script] runs osascript and resolves to its output */
export function createMusicApps(script = runScript) {
  let cover = { song: null, image: null };

  // Music hands over the picture itself, up to a few megabytes: once per song is enough.
  async function appleMusicCover(state) {
    const song = `${state.artist}\n${state.title}`;
    if (cover.song !== song) {
      const image = await script(['-e', COVER_SCRIPT]).then(coverFromScriptOutput, () => null);
      cover = { song, image };
    }
    return cover.image;
  }

  /** Performs one action and resolves to the app's state afterwards, or to `{ error }`. */
  return async function send(key, action, value) {
    if (!Object.hasOwn(MUSIC_APPS, key) || !ACTIONS.has(action)) return { error: 'failed' };
    const amount = Math.max(0, Number(value) || 0);
    // The apps count the volume in percent and the place in a song in seconds.
    const argument = action === 'volume' ? Math.round(100 * Math.min(1, amount)) : amount;
    try {
      const { id } = MUSIC_APPS[key];
      const state = JSON.parse(await script(['-l', 'JavaScript', '-e', CONTROL_SCRIPT, id, action, String(argument)]));
      if (key === 'appleMusic' && state.title) state.artwork = await appleMusicCover(state);
      return state;
    } catch (error) {
      return failure(error);
    }
  };
}

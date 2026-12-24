import { createAppSource } from './appSource.js';
import { createFileSource } from './fileSource.js';
import { loadSongs, saveSongs } from './songLibrary.js';

export const MUSIC_SOURCES = Object.freeze({
  spotify: Object.freeze({ label: 'Spotify', isApp: true }),
  appleMusic: Object.freeze({ label: 'Apple Music', isApp: true }),
  files: Object.freeze({ label: 'My songs', isApp: false }),
});

const OFF = Object.freeze({ status: 'off' });

/**
 * The game's music: one source at a time, with one kind of state whatever plays it:
 * { source, status, title, artist, artwork, playing, position, duration, volume, at }.
 * status: off, connecting, ready, silent (open, no song), closed, denied, missing, failed, empty.
 * `at` is when `position` was read. `desktop` is the Mac app's bridge, absent everywhere else.
 */
export function createMusicPlayer({
  desktop = globalThis.desktopMusic,
  library = { load: loadSongs, save: saveSongs },
  audio,
  now = () => performance.now(),
} = {}) {
  const listeners = new Set();
  const sources = {};
  let selected = null;
  let state = OFF;
  let masterVolume = 1;

  function publish(next) {
    state = next;
    for (const listener of listeners) listener(state);
  }

  const available = Object.keys(MUSIC_SOURCES).filter((key) => desktop || !MUSIC_SOURCES[key].isApp);

  function source(key) {
    const changed = (next) => {
      if (selected === key) publish({ source: key, at: now(), ...next });
    };
    return (sources[key] ??= MUSIC_SOURCES[key].isApp
      ? createAppSource({ desktop, app: key, changed })
      : createFileSource({ library, audio, changed, masterVolume }));
  }

  function select(key) {
    const next = available.includes(key) ? key : null;
    if (next === selected) return;
    if (selected) sources[selected].disconnect();
    selected = next;
    if (next) source(next).connect();
    else publish(OFF);
  }

  return {
    available,
    get state() {
      return state;
    },
    /** @returns {() => void} unsubscribes */
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    select,
    retry: () => selected && source(selected).connect(),
    openApp: () => selected && source(selected).open?.(),
    chooseFiles(files) {
      select('files');
      return source('files').choose(files);
    },
    toggle: () => selected && source(selected).send('toggle'),
    next: () => selected && source(selected).send('next'),
    previous: () => selected && source(selected).send('previous'),
    /** Moves to a place in the song, in seconds. */
    seek(seconds) {
      if (state.status !== 'ready') return;
      const position = Math.min(state.duration, Math.max(0, seconds));
      publish({ ...state, position, at: now() }); // The app's own answer takes a moment.
      source(selected).send('seek', position);
    },
    /** The volume of the whole game, which the own songs follow. A music app only follows its own. */
    setMasterVolume(volume) {
      masterVolume = volume;
      sources.files?.setMasterVolume(volume);
    },
    setVolume: (volume) => selected && source(selected).send('volume', Math.min(1, Math.max(0, volume))),
  };
}

/** Seconds into the song at time `now`, from the last state the source reported. */
export function songPosition({ position = 0, duration = 0, playing, at = 0 }, now) {
  const elapsed = playing ? Math.max(0, now - at) / 1000 : 0;
  return Math.min(duration, position + elapsed);
}

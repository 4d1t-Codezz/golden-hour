import { readSong } from './songTags.js';

// Beyond this many seconds "previous" starts the song again, as every music player does.
const RESTART_AFTER = 3;
// The music is there to accompany the car. At the full slider, the loudest songs (-9 LUFS) then
// play about 2 LU below the idling engine, 6 below a cruise and 13 below full throttle. Like the
// car's own sound this is before the master volume, so that turning the game down keeps the distance.
const LOUDEST_GAIN = 0.19;

function shuffled(files, random) {
  const order = [...files];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/**
 * Plays the player's own music files in random order. `library` keeps them between visits (see
 * songLibrary.js); `audio` is a media element. `changed` is called with every new state.
 * `masterVolume` is that of the whole game.
 */
export function createFileSource({ library, audio = new Audio(), changed, masterVolume, random = Math.random }) {
  let songs = [];
  let index = 0;
  let details = null;
  let audioUrl = null;
  let volume = 0.8;
  let failures = 0;
  let connected = false;
  // Whether the song on show was meant to play, so that a broken one does not start the next.
  let wanted = false;

  function report() {
    if (!songs.length) return changed({ status: 'empty' });
    changed({
      status: 'ready',
      title: details?.title ?? '',
      artist: details?.artist ?? '',
      artwork: details?.artwork ?? null,
      playing: !audio.paused,
      position: audio.currentTime || 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      volume,
    });
  }

  const release = (url) => url && URL.revokeObjectURL(url);

  function play() {
    wanted = true;
    audio.play().catch(() => {}); // Refused before the first click, or skipped meanwhile: stays paused.
  }

  async function show(next, start) {
    index = (next + songs.length) % songs.length;
    const file = songs[index];
    release(audioUrl);
    audioUrl = URL.createObjectURL(file);
    audio.src = audioUrl;
    wanted = start;
    if (start) play();
    const { title, artist, cover } = await readSong(file);
    if (songs[index] !== file) return;
    release(details?.artwork);
    details = { title, artist, artwork: cover && URL.createObjectURL(cover) };
    if (mediaSession) {
      mediaSession.metadata = new MediaMetadata({ title, artist, artwork: details.artwork ? [{ src: details.artwork }] : [] });
    }
    report();
  }

  // The keyboard's own music keys; play and pause already work without this.
  const mediaSession = globalThis.navigator?.mediaSession;
  function useMusicKeys(use) {
    mediaSession?.setActionHandler('nexttrack', use ? () => send('next') : null);
    mediaSession?.setActionHandler('previoustrack', use ? () => send('previous') : null);
  }

  function applyVolume() {
    audio.volume = volume * masterVolume * LOUDEST_GAIN;
  }

  applyVolume();
  for (const event of ['play', 'pause', 'seeked', 'durationchange']) audio.addEventListener(event, report);
  audio.addEventListener('playing', () => (failures = 0));
  // The keyboard's play key still reaches a source that has been switched off.
  audio.addEventListener('play', () => connected || audio.pause());
  audio.addEventListener('ended', () => show(index + 1, true));
  // A file this browser cannot play: go on, but stop once every song has failed.
  audio.addEventListener('error', () => {
    if (songs.length && ++failures < songs.length) show(index + 1, wanted);
  });

  function send(action, value) {
    if (action === 'volume') {
      volume = value;
      applyVolume();
      report();
    }
    if (!songs.length) return;
    if (action === 'toggle') audio.paused ? play() : audio.pause();
    else if (action === 'next') show(index + 1, true);
    else if (action === 'seek') audio.currentTime = value;
    else if (action === 'previous') {
      if (audio.currentTime > RESTART_AFTER) audio.currentTime = 0;
      else show(index - 1, true);
    }
  }

  return {
    async connect() {
      connected = true;
      useMusicKeys(true);
      if (songs.length) return report();
      changed({ status: 'connecting' });
      const saved = await library.load();
      if (songs.length) return; // Chosen while the saved ones were loading.
      songs = shuffled(saved, random);
      if (songs.length) await show(0, false);
      else report();
    },
    disconnect() {
      connected = false;
      useMusicKeys(false);
      audio.pause();
    },
    /** Replaces the songs and starts playing. Resolves to false when they last for this visit only. */
    async choose(files) {
      if (!files.length) return true;
      songs = shuffled(files, random);
      failures = 0;
      await show(0, true);
      return library.save(files);
    },
    send,
    setMasterVolume(value) {
      masterVolume = value;
      applyVolume();
    },
  };
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createMusicPlayer, songPosition } from '../src/music/musicPlayer.js';

/** The Mac app's bridge with a music app behind it. */
function fakeDesktop(initial = {}) {
  const app = { running: true, playing: true, volume: 0.5, title: 'One', artist: 'Somebody', position: 3, duration: 100, ...initial };
  const calls = [];
  let announce;
  return {
    app,
    calls,
    announce: (key) => announce(key),
    send: async (...args) => {
      calls.push(args);
      const [, action, value] = args;
      if (action === 'toggle') app.playing = !app.playing;
      if (action === 'next') app.title = 'Two';
      if (action === 'volume') app.volume = value;
      if (action === 'seek') app.position = value;
      return { ...app };
    },
    open: (key) => calls.push([key, 'open']),
    onChange: (listener) => (announce = listener),
  };
}

/** The parts of a media element the player uses. */
class FakeAudio extends EventTarget {
  paused = true;
  currentTime = 0;
  duration = NaN;
  volume = 1;
  source = '';
  get src() {
    return this.source;
  }
  set src(url) {
    this.source = url;
    this.paused = true;
    this.currentTime = 0;
  }
  async play() {
    this.paused = false;
    this.dispatchEvent(new Event('play'));
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
}
const song = (name) => new File(['x'], `${name}.mp3`);
function filePlayer(saved = []) {
  const audio = new FakeAudio();
  const library = { files: saved, load: async () => library.files, save: async (files) => ((library.files = files), true) };
  return { audio, library, player: createMusicPlayer({ desktop: undefined, library, audio }) };
}
const settle = () => wait(5);

test('music starts switched off and offers only what this device can do', () => {
  assert.deepEqual(filePlayer().player.available, ['files']);
  const mac = createMusicPlayer({ desktop: fakeDesktop() });
  assert.deepEqual(mac.available, ['spotify', 'appleMusic', 'files']);
  assert.equal(mac.state.status, 'off');
});

test('shows and controls the song in the chosen app', async () => {
  const desktop = fakeDesktop();
  const player = createMusicPlayer({ desktop });
  player.select('spotify');
  assert.equal(player.state.status, 'connecting');
  await settle();
  assert.equal(player.state.title, 'One');
  player.next();
  await settle();
  assert.equal(player.state.title, 'Two');
  player.toggle();
  await settle();
  assert.equal(player.state.playing, false);
});

test('follows changes made in the app itself, but only of the chosen app', async () => {
  const desktop = fakeDesktop();
  const player = createMusicPlayer({ desktop });
  player.select('spotify');
  await settle();
  desktop.app.title = 'Changed there';
  const before = desktop.calls.length;
  desktop.announce('appleMusic');
  assert.equal(desktop.calls.length, before);
  desktop.announce('spotify');
  await settle();
  assert.equal(player.state.title, 'Changed there');
});

test('says what is wrong when there is no song to show', async () => {
  for (const [answer, status] of [[{ running: false }, 'closed'], [{ error: 'denied' }, 'denied'], [{ error: 'missing' }, 'missing'], [{ running: true, title: undefined }, 'silent']]) {
    const player = createMusicPlayer({ desktop: fakeDesktop(answer) });
    player.select('spotify');
    await settle();
    assert.equal(player.state.status, status);
  }
});

test('hands the app back when the music comes from somewhere else', async () => {
  const desktop = fakeDesktop();
  const player = createMusicPlayer({ desktop });
  player.select('spotify');
  await settle();
  player.select(null);
  assert.deepEqual(desktop.calls.at(-1).slice(0, 2), ['spotify', 'release']);
});

test('dragging the volume sends the last value without flooding the app', async () => {
  const desktop = fakeDesktop();
  const player = createMusicPlayer({ desktop });
  player.select('spotify');
  await settle();
  for (let i = 0; i <= 50; i++) player.setVolume(i / 100);
  await wait(400);
  const sent = desktop.calls.filter(([, action]) => action === 'volume');
  assert.ok(sent.length <= 3, `${sent.length} calls`);
  assert.equal(sent.at(-1)[2], 0.5);
});

test('plays chosen files, skips through all of them and keeps them for next time', async () => {
  const { player, audio, library } = filePlayer();
  player.select('files');
  await settle();
  assert.equal(player.state.status, 'empty');
  const files = ['A', 'B', 'C'].map(song);
  await player.chooseFiles(files);
  assert.equal(player.state.playing, true);
  const heard = new Set([player.state.title]);
  for (let i = 0; i < 2; i++) {
    player.next();
    await settle();
    heard.add(player.state.title);
  }
  assert.deepEqual([...heard].sort(), ['A', 'B', 'C']);
  audio.dispatchEvent(new Event('ended'));
  await settle();
  assert.equal(player.state.playing, true, 'goes on with the next song');
  assert.deepEqual(library.files, files);
});

test('own songs keep their distance to the car when the game is turned down as a whole', async () => {
  const { player, audio } = filePlayer([song('A')]);
  player.setMasterVolume(0.8);
  player.select('files');
  await settle();
  const before = audio.volume;
  player.setMasterVolume(0.4);
  assert.ok(Math.abs(audio.volume - before / 2) < 1e-9);
  assert.equal(player.state.volume, 0.8, 'the card still shows what was chosen there');
  player.setVolume(0.4);
  assert.ok(Math.abs(audio.volume - before / 4) < 1e-9);
});

test('previous restarts a song that has been playing, or goes back at its start', async () => {
  const { player, audio } = filePlayer([song('A'), song('B')]);
  player.select('files');
  await settle();
  const first = player.state.title;
  player.toggle();
  audio.currentTime = 40;
  player.previous();
  await settle();
  assert.equal(player.state.title, first);
  assert.equal(audio.currentTime, 0);
  player.previous();
  await settle();
  assert.notEqual(player.state.title, first);
});

test('saved songs wait for the player to press play', async () => {
  const { player } = filePlayer([song('A')]);
  player.select('files');
  await settle();
  assert.equal(player.state.title, 'A');
  assert.equal(player.state.playing, false);
});

test('files that cannot be played are skipped once, not forever', async () => {
  const { player, audio } = filePlayer([song('A'), song('B')]);
  player.select('files');
  await settle();
  let loads = 0;
  audio.play = async () => {
    loads++;
    queueMicrotask(() => audio.dispatchEvent(new Event('error')));
  };
  player.toggle();
  await wait(30);
  assert.equal(loads, 2);
});

test('a broken first song does not start the music by itself', async () => {
  const { player, audio } = filePlayer([song('A'), song('B')]);
  player.select('files');
  await settle();
  audio.dispatchEvent(new Event('error'));
  await settle();
  assert.equal(player.state.playing, false);
});

test('coming back to my songs goes on where they stopped', async () => {
  const { player, audio } = filePlayer(['A', 'B', 'C'].map(song));
  player.select('files');
  await settle();
  player.next();
  await settle();
  const { title } = player.state;
  audio.currentTime = 30;
  player.select(null);
  await audio.play();
  assert.equal(audio.paused, true, 'the play key of the keyboard does not wake a source that is off');
  player.select('files');
  await settle();
  assert.equal(player.state.title, title);
  assert.equal(player.state.position, 30);
});

test('switching the source silences the old one', async () => {
  const { audio } = filePlayer();
  const player = createMusicPlayer({ desktop: fakeDesktop(), library: { load: async () => [song('A')], save: async () => true }, audio });
  player.select('files');
  await settle();
  player.toggle();
  player.select('spotify');
  await settle();
  assert.equal(audio.paused, true);
  assert.equal(player.state.source, 'spotify');
  player.select(null);
  assert.equal(player.state.status, 'off');
});

test('the position runs on while a song plays and stops at its end', () => {
  const state = { position: 10, duration: 60, playing: true, at: 1000 };
  assert.equal(songPosition(state, 3000), 12);
  assert.equal(songPosition({ ...state, playing: false }, 3000), 10);
  assert.equal(songPosition(state, 1e6), 60);
});

test('moves within the song, in a music app and in the own files alike', async () => {
  const mac = createMusicPlayer({ desktop: fakeDesktop() });
  mac.select('spotify');
  await settle();
  mac.seek(42);
  await settle();
  assert.equal(mac.state.position, 42);
  mac.seek(500);
  await settle();
  assert.equal(mac.state.position, 100, 'never beyond the end');

  const { audio, player } = filePlayer([song('One')]);
  player.select('files');
  await settle();
  audio.duration = 200;
  audio.dispatchEvent(new Event('durationchange'));
  player.seek(42);
  assert.equal(audio.currentTime, 42);
});

test('holding a key on the song bar asks the app only now and then, and ends at the last place', async () => {
  const desktop = fakeDesktop();
  const player = createMusicPlayer({ desktop });
  player.select('spotify');
  await settle();
  for (let seconds = 10; seconds <= 60; seconds += 10) player.seek(seconds);
  player.setVolume(0.3);
  await wait(200);
  const sent = (action) => desktop.calls.filter((call) => call[1] === action).map((call) => call[2]);
  assert.deepEqual(sent('seek'), [10, 60]);
  assert.deepEqual(sent('volume'), [0.3], 'the volume does not wait for the song bar');
});

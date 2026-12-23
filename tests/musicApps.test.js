import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MUSIC_APPS, controlMusicApp, coverFromScriptOutput, createMusicApps } from '../desktop/musicApps.js';

/** A stand-in for a scriptable music app, as macOS's script host presents one. */
function fakeApp({ running = true, state = 'playing', duration = 200_000 } = {}) {
  const songs = ['One', 'Two', 'Three'];
  let index = 1;
  let volume = 50;
  let position = 12.5;
  const app = {
    running: () => running,
    playerState: () => state,
    playpause: () => (state = state === 'playing' ? 'paused' : 'playing'),
    nextTrack: () => index++,
    previousTrack: () => index--,
    currentTrack: {
      name: () => songs[index],
      artist: () => 'Somebody',
      artworkUrl: () => `https://covers.example/${index}`,
      duration: () => duration,
    },
  };
  Object.defineProperty(app, 'soundVolume', { get: () => () => volume, set: (next) => (volume = next) });
  Object.defineProperty(app, 'playerPosition', { get: () => () => position, set: (next) => (position = next) });
  return app;
}
const SPOTIFY = MUSIC_APPS.spotify.id;

test('reads the current song from Spotify', () => {
  assert.deepEqual(controlMusicApp(() => fakeApp(), [SPOTIFY, 'read', '0']), {
    running: true, playing: true, volume: 0.5, title: 'Two', artist: 'Somebody',
    artwork: 'https://covers.example/1', position: 12.5, duration: 200,
  });
});

test('skips, pauses, moves within the song and changes the volume', () => {
  const app = fakeApp();
  const send = (...args) => controlMusicApp(() => app, [SPOTIFY, ...args]);
  assert.equal(send('next').title, 'Three');
  assert.equal(send('previous').title, 'Two');
  assert.equal(send('toggle').playing, false);
  assert.equal(send('volume', '80').volume, 0.8);
  assert.equal(send('seek', '90.5').position, 90.5);
});

test('a closed music app is left closed', () => {
  const app = { running: () => false };
  assert.deepEqual(controlMusicApp(() => app, [SPOTIFY, 'toggle', '0']), { running: false });
});

test('a stopped app has no song', () => {
  assert.deepEqual(controlMusicApp(() => fakeApp({ state: 'stopped' }), [SPOTIFY, 'read', '0']), { running: true, playing: false, volume: 0.5 });
});

test('only known apps and actions reach macOS', async () => {
  const calls = [];
  const send = createMusicApps(async (args) => {
    calls.push(args);
    return '{"running":false}';
  });
  assert.deepEqual(await send('finder', 'read'), { error: 'failed' });
  assert.deepEqual(await send('toString', 'read'), { error: 'failed' });
  assert.deepEqual(await send('spotify', 'delete'), { error: 'failed' });
  assert.equal(calls.length, 0);
  await send('spotify', 'volume', '1"; do shell script "x');
  await send('spotify', 'volume', 7);
  await send('spotify', 'seek', '1"; do shell script "x');
  await send('spotify', 'seek', 90.5);
  assert.deepEqual(calls.map((args) => args.slice(-3)), [
    [SPOTIFY, 'volume', '0'], [SPOTIFY, 'volume', '100'], [SPOTIFY, 'seek', '0'], [SPOTIFY, 'seek', '90.5'],
  ]);
});

test('tells apart refused permission and a missing app', async () => {
  const failing = (stderr) => createMusicApps(async () => Promise.reject(Object.assign(new Error('Command failed'), { stderr })));
  assert.deepEqual(await failing('execution error: Not authorized to send Apple events to Spotify. (-1743)')('spotify', 'read'), { error: 'denied' });
  assert.deepEqual(await failing("Error: Application can't be found. (-2700)")('spotify', 'read'), { error: 'missing' });
  assert.deepEqual(await failing('something else')('spotify', 'read'), { error: 'failed' });
});

test('fetches an Apple Music cover once per song', async () => {
  let title = 'One';
  let covers = 0;
  const send = createMusicApps(async (args) => {
    if (args[0] === '-l') return JSON.stringify({ running: true, playing: true, title, artist: 'Somebody' });
    covers++;
    return '«data tdtaFFD8FF00»\n';
  });
  assert.equal((await send('appleMusic', 'read')).artwork, 'data:image/jpeg;base64,/9j/AA==');
  await send('appleMusic', 'toggle');
  assert.equal(covers, 1);
  title = 'Two';
  await send('appleMusic', 'read');
  assert.equal(covers, 2);
});

test('ignores covers that are not pictures', () => {
  assert.equal(coverFromScriptOutput('missing value'), null);
  assert.equal(coverFromScriptOutput('«data tdta00112233»'), null);
});

test('the Mac app says why it wants to control the music app, and ships the bridge', () => {
  const { build } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.match(build.mac.extendInfo.NSAppleEventsUsageDescription, /music/i);
  assert.ok(build.files.includes('desktop/*.cjs'));
});

// Nobody can listen in a test, so the sounds are held to what makes a switch sound like a switch:
// short, dry, quiet, low enough, without a note in it, and never the same twice in a row.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { MENU_SOUNDS, createMenuSoundPlayer, renderMenuSound } from '../src/audio/menuSounds.js';
import { createCarAudio } from '../src/audio/carAudio.js';
import { describeSound } from './describeSound.js';
import { FakeAudioContext, gainToSpeakers, installFakeAudio } from './fakeAudioContext.js';

const RATE = 48000;
const names = Object.keys(MENU_SOUNDS);
const described = Object.fromEntries(names.map((name) => [name, describeSound(renderMenuSound(name, RATE), RATE)]));

before(installFakeAudio);

test('the set is small: one sound for each thing a menu can answer', () => {
  assert.deepEqual(names.toSorted(), ['back', 'blocked', 'confirm', 'detent', 'drive', 'move']);
});

test('every sound is a short tick or thud, from silence to silence', () => {
  for (const name of names) {
    const sound = renderMenuSound(name, RATE);
    const { milliseconds } = described[name];
    assert.ok(milliseconds >= 10 && milliseconds <= 90, `${name}: ${milliseconds} ms`);
    assert.ok(Math.abs(sound[0]) < 0.001 && Math.abs(sound.at(-1)) < 0.001, `${name} would click at its ends`);
  }
});

test('nothing rings long enough to be heard as a note', () => {
  for (const [name, { strikes }] of Object.entries(MENU_SOUNDS)) {
    for (const { hz, tau } of strikes.flatMap((strike) => strike.modes)) {
      assert.ok(hz * tau < 3.5, `${name}: ${hz} Hz lasts ${(hz * tau).toFixed(1)} turns`);
    }
  }
});

test('moving and turning tick, the rest is a low muted thud', () => {
  for (const name of ['move', 'detent']) assert.ok(described[name].centroidHz > 900 && described[name].centroidHz < 3000, `${name}: ${described[name].centroidHz} Hz`);
  for (const name of ['confirm', 'back', 'blocked', 'drive']) assert.ok(described[name].centroidHz < 900, `${name}: ${described[name].centroidHz} Hz`);
  // Lower than this, a laptop's speakers would swallow it.
  for (const name of names) assert.ok(described[name].centroidHz > 150, `${name}: ${described[name].centroidHz} Hz`);
  assert.ok(described.back.centroidHz < described.confirm.centroidHz, 'back is the darker of the pair');
  assert.ok(described.drive.milliseconds > described.confirm.milliseconds);
});

test('what is heard most is the quietest', () => {
  for (const name of ['confirm', 'back', 'drive']) assert.ok(described[name].peakDb > described.move.peakDb, name);
  for (const name of names) assert.ok(described[name].peakDb <= -26 && described[name].peakDb >= -46, `${name}: ${described[name].peakDb} dB`);
});

test('repeats vary a little, and a held key or a dragged slider is not a machine gun', () => {
  let now = 0;
  const context = new FakeAudioContext();
  const player = createMenuSoundPlayer(context, context.destination, { now: () => now });
  const played = () => context.nodes.filter((node) => node.kind === 'BufferSource');
  for (; now < 1000; now += 8) player.play('detent');
  assert.ok(played().length >= 10 && played().length <= 20, `${played().length} in a second`);
  const pitches = played().map((node) => node.playbackRate.value);
  assert.ok(new Set(pitches).size > 5);
  for (const pitch of pitches) assert.ok(Math.abs(pitch - 1) < 0.06);
});

test('the game falls silent in the menus while the menus can still be heard', async () => {
  const audio = createCarAudio();
  audio.suspend();
  await audio.start();
  const { nodes } = FakeAudioContext.latest;
  const engine = nodes.find((node) => node.kind === 'AudioWorklet');
  assert.equal(gainToSpeakers(engine), 0);
  audio.menuSound('confirm');
  const tick = nodes.filter((node) => node.kind === 'BufferSource').at(-1);
  assert.ok(gainToSpeakers(tick) > 0);
  assert.equal(FakeAudioContext.latest.state, 'running');
  audio.resume();
  assert.ok(gainToSpeakers(engine) > 0);
});

test('menu sounds follow the master volume and their own, and 0 is off', async () => {
  const audio = createCarAudio();
  audio.suspend();
  await audio.start();
  const { nodes } = FakeAudioContext.latest;
  const sources = () => nodes.filter((node) => node.kind === 'BufferSource');
  const loudness = (volume) => {
    audio.setVolume({ master: 1, ...volume });
    audio.menuSound('confirm');
    return gainToSpeakers(sources().at(-1));
  };
  assert.ok(loudness({ menu: 1 }) > 0);
  const before = sources().length;
  audio.setVolume({ menu: 0 });
  audio.menuSound('back');
  assert.equal(sources().length, before);
  audio.setVolume({ menu: 1, master: 0 });
  assert.equal(gainToSpeakers(sources().at(-1)), 0);
  audio.resume();
});

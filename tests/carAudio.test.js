// The Web Audio graph as a whole, built from fakes: what reaches the speakers, and how loud.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createCarAudio } from '../src/audio/carAudio.js';
import { FakeAudioContext, gainToSpeakers, installFakeAudio } from './fakeAudioContext.js';

before(installFakeAudio);

const DRIVING = { rpm: 6000, maxRpm: 9500, throttle: 1, load: 1, speed: 40, surface: 'asphalt', tunnel: 0 };
const FRAME = 1 / 60;
const db = (gain) => 20 * Math.log10(gain);

async function drive(prepare = () => {}) {
  const audio = createCarAudio();
  prepare(audio);
  await audio.start();
  audio.update(DRIVING, FRAME);
  const { nodes } = FakeAudioContext.latest;
  const engine = nodes.find((node) => node.kind === 'AudioWorklet');
  const noise = nodes.find((node) => node.kind === 'BufferSource');
  return { audio, engine, noise };
}

test('music turns the engine and the effects down by a few dB and gives them back afterwards', async () => {
  const { audio, engine, noise } = await drive();
  audio.update({ ...DRIVING, wheelSlip: 0.8 }, FRAME);
  const levels = () => [engine, noise].map(gainToSpeakers);
  const before = levels();
  audio.setMusicPlaying(true);
  levels().forEach((level, i) => {
    const change = db(level / before[i]);
    assert.ok(change < -2.5 && change > -6, `${change.toFixed(1)} dB`);
  });
  audio.setMusicPlaying(false);
  assert.deepEqual(levels(), before);
});

test('music that was already playing when the engine starts is respected', async () => {
  const plain = await drive();
  const withMusic = await drive((audio) => audio.setMusicPlaying(true));
  assert.ok(gainToSpeakers(withMusic.engine) < gainToSpeakers(plain.engine) * 0.8);
});

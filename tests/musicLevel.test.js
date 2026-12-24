// The car against the music: how loud each reaches the speakers, from the levels the engines are
// made to (scripts/levelEngines.mjs) and the gains on the way.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { APP_SHARE } from '../desktop/musicApps.js';
import { engineLoudness, targetLoudness } from '../scripts/levelEngines.mjs';
import { createCarAudio } from '../src/audio/carAudio.js';
import { engineLayout } from '../src/audio/engineLayouts.js';
import { CAMERA_MODES } from '../src/game/chaseCamera.js';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import { createFileSource } from '../src/music/fileSource.js';
import { DEFAULT_SETTINGS } from '../src/ui/settingsStore.js';
import { FakeAudioContext, gainToSpeakers, installFakeAudio } from './fakeAudioContext.js';

before(installFakeAudio);

const db = (gain) => 20 * Math.log10(gain);
// The browser's limiter turns everything up by this much; the fake one does not.
const LIMITER_MAKEUP_DB = 1.7;
// LUFS of about the loudest masters there are.
const LOUD_SONG = -9;
// The master volume a new player has, which createCarAudio also starts with.
const { masterVolume } = DEFAULT_SETTINGS;
/** How far (LU) the engine alone has to be in front, by revs (0 idle .. 1 redline) and load. */
const DRIVING = [
  { name: 'idling', revs: 0, load: 0, lead: 1 },
  // Tyres and wind add 3 LU to this one.
  { name: 'rolling with the pedal up', revs: 0.55, load: 0, lead: 0 },
  { name: 'cruising at 65 mph', revs: 0.28, load: 0.25, lead: 4 },
  { name: 'flat out', revs: 0.9, load: 1, lead: 11 },
];

async function engineGain() {
  const audio = createCarAudio();
  await audio.start();
  audio.update({ rpm: 3000, speed: 29, throttle: 0.25, load: 0.25 }, 1 / 60);
  return db(gainToSpeakers(FakeAudioContext.latest.nodes.find((node) => node.kind === 'AudioWorklet'))) + LIMITER_MAKEUP_DB;
}

function ownSongGain(slider) {
  const audio = Object.assign(new EventTarget(), { volume: 1 });
  let shown;
  const source = createFileSource({ library: {}, audio, masterVolume, changed: (state) => (shown = state) });
  source.send('volume', slider);
  assert.equal(shown.status, 'empty');
  return db(audio.volume);
}

test('the engine is in front of the loudest song at any speed, with the music slider at its end', async () => {
  const engine = await engineGain();
  for (const [player, music] of Object.entries({ files: ownSongGain(1), apps: db(APP_SHARE) })) {
    for (const { name, revs, load, lead } of DRIVING) {
      const ahead = targetLoudness(revs, load) + engine - (LOUD_SONG + music);
      assert.ok(ahead > lead, `${name}, ${player}: ${ahead.toFixed(1)} LU`);
      assert.ok(ahead < lead + 4, `${name}, ${player}: ${ahead.toFixed(1)} LU, and the music would be lost`);
    }
  }
});

test('even idling, no car falls behind the loudest song in any camera, with the music slider where it starts', async () => {
  const engine = await engineGain();
  const music = LOUD_SONG + ownSongGain(0.8);
  for (const { name: view } of CAMERA_MODES) {
    for (const [car, spec] of Object.entries(CAR_SPECS)) {
      // Nothing turns in an electric car that stands.
      if (spec.electric) continue;
      const ahead = engineLoudness(spec, engineLayout(spec.engine), 0, 0, view) + engine - music;
      assert.ok(ahead > 0.5, `${car}, ${view}: ${ahead.toFixed(1)} LU`);
    }
  }
});

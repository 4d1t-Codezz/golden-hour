import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  surfaceFromGrip,
  rollingNoise,
  windNoise,
  tyreSqueal,
  jointHits,
  jointThump,
  generateJointSound,
  generateTrimSound,
  trimRattle,
  pillarWind,
  windBuffet,
  passingPath,
} from '../src/audio/mixModel.js';
import { createAudioStateTracker } from '../src/audio/audioState.js';

test('surface follows the terrain grip bands', () => {
  assert.equal(surfaceFromGrip(1), 'asphalt');
  assert.equal(surfaceFromGrip(0.7), 'gravel');
  assert.equal(surfaceFromGrip(0.45), 'grass');
});

test('rolling noise is silent at rest, grows with speed and picks the surface layer', () => {
  const still = rollingNoise(0, 'asphalt');
  assert.equal(still.asphalt + still.gravel + still.grass, 0);
  assert.ok(rollingNoise(40, 'asphalt').asphalt > rollingNoise(10, 'asphalt').asphalt);
  const gravel = rollingNoise(20, 'gravel');
  assert.ok(gravel.gravel > 0 && gravel.asphalt === 0 && gravel.grass === 0);
  assert.ok(gravel.gravel > rollingNoise(20, 'asphalt').asphalt, 'gravel is louder than tarmac');
});

test('wind rises faster than linearly with speed and its pitch climbs', () => {
  const slow = windNoise(15);
  const fast = windNoise(60);
  assert.ok(fast.gain > slow.gain * 4);
  assert.ok(fast.frequency > slow.frequency);
  assert.ok(fast.gain <= 1);
});

test('tyres squeal only once they slide, and only properly on tarmac', () => {
  assert.equal(tyreSqueal(0.05, 30, 'asphalt').gain, 0);
  const sliding = tyreSqueal(0.8, 30, 'asphalt');
  assert.ok(sliding.gain > 0.5);
  assert.ok(tyreSqueal(0.8, 30, 'grass').gain < sliding.gain * 0.3);
  assert.equal(tyreSqueal(0.8, 0, 'asphalt').gain, 0, 'a parked car cannot squeal');
  assert.ok(tyreSqueal(0.9, 30, 'asphalt').frequency > tyreSqueal(0.3, 30, 'asphalt').frequency);
});

test('a tyre hums as it reaches its limit, well short of a full squeal', () => {
  const nearing = tyreSqueal(0.15, 30, 'asphalt').gain;
  const limit = tyreSqueal(0.3, 30, 'asphalt').gain;
  assert.ok(nearing > 0.05 && nearing < limit);
  assert.ok(limit > 0.2 && limit < tyreSqueal(0.8, 30, 'asphalt').gain * 0.5);
});

test('each axle beats once on every pour joint, the rear a wheelbase behind the front', () => {
  const speed = 30;
  const dt = 1 / 60;
  const wheelbase = 2.6;
  const beats = [];
  for (let i = 0; i < 600; i++) {
    for (const delay of jointHits(i * dt * speed, (i + 1) * dt * speed, dt, wheelbase)) beats.push(i * dt + delay);
  }
  beats.sort((a, b) => a - b);
  // 300 m of road has 49 joints for each axle.
  assert.ok(Math.abs(beats.length - 98) <= 1, `${beats.length} beats`);
  const gaps = beats.slice(1).map((beat, i) => beat - beats[i]);
  const [axles, rest] = [wheelbase / speed, (6.1 - wheelbase) / speed];
  for (const gap of gaps) assert.ok(Math.min(Math.abs(gap - axles), Math.abs(gap - rest)) < 1e-6, `gap ${gap}`);
});

test('no joint beats while parked, after a reset or on a road without them', () => {
  assert.deepEqual(jointHits(100, 100, 1 / 60, 2.6), []);
  assert.deepEqual(jointHits(100, 9000, 1 / 60, 2.6), []);
  assert.deepEqual(jointHits(NaN, 100, 1 / 60, 2.6), []);
  assert.deepEqual(jointHits(undefined, undefined, 1 / 60, 2.6), []);
});

test('the joint beat is a short thump that grows with speed', () => {
  const sound = generateJointSound(48000);
  assert.ok(sound.every((x) => Math.abs(x) <= 1));
  assert.ok(Math.abs(sound[0]) < 0.05 && Math.abs(sound.at(-1)) < 0.02, 'starts and ends without a click');
  assert.ok(jointThump(55) > jointThump(15) * 2);
  assert.equal(jointThump(0), 0);
});

test('traction control lets the driven tyres be heard on a hard launch', () => {
  const tracker = createAudioStateTracker();
  const car = { wheelSlip: [0, 0, 0, 0], speed: 10, tractionActive: true };
  const launch = tracker.update(car, { throttle: 1 }, { grip: 1 });
  assert.ok(tyreSqueal(launch.wheelSlip, 10, 'asphalt').gain > 0.05);
  assert.equal(tracker.update({ ...car, tractionActive: false }, { throttle: 1 }, { grip: 1 }).wheelSlip, 0);
});

test('the state tracker maps the vehicle simulation onto the audio state', () => {
  const tracker = createAudioStateTracker();
  const car = {
    speed: 20,
    rpm: 6100,
    maxRpm: 8800,
    gear: 3,
    shifting: true,
    shiftEvent: 4,
    engineLoad: 0.7,
    // vehicle.js reports slip per tyre; the squeal follows the worst one.
    wheelSlip: [0.1, 0.3, 0.2, 0],
  };
  const state = tracker.update(car, { throttle: 1, brake: 0, steer: 0, handbrake: false }, { grip: 1 });
  assert.equal(state.rpm, 6100);
  assert.equal(state.maxRpm, 8800);
  assert.equal(state.gear, 3);
  assert.equal(state.shifting, true);
  assert.equal(state.shiftEvent, 4);
  assert.equal(state.load, 0.7);
  assert.equal(state.wheelSlip, 0.3);
  assert.equal(state.surface, 'asphalt');
  assert.equal(state.impact, 0);
  assert.equal(state.tunnel, 0);
});

test('the environment supplies impacts, the tunnel roof and where on the freeway the car is', () => {
  const tracker = createAudioStateTracker();
  const state = tracker.update({ speed: 10, rpm: 2000, wheelSlip: [0, 0, 0, 0] }, { throttle: 0 }, { grip: 0.7, impact: 0.4, tunnel: 0.7, along: 2300 });
  assert.equal(state.impact, 0.4);
  assert.equal(state.tunnel, 0.7);
  assert.equal(state.along, 2300);
  assert.equal(state.surface, 'gravel');
});

test('the tracker passes the barrier scrape speed and the camera view through', () => {
  const tracker = createAudioStateTracker();
  const scraping = tracker.update({ speed: 30, rpm: 6000 }, { throttle: 1 }, { grip: 1, scrape: 12.5, view: 'hood' });
  assert.equal(scraping.scrape, 12.5);
  assert.equal(scraping.view, 'hood');
  const plain = tracker.update({ speed: 30, rpm: 6000 }, { throttle: 1 }, { grip: 1 });
  assert.equal(plain.scrape, 0);
  assert.equal(plain.view, 'chase');
});

test('the roar of the tyres gets brighter as well as louder with speed', () => {
  assert.ok(rollingNoise(50, 'asphalt').cutoff > rollingNoise(15, 'asphalt').cutoff * 1.3);
});

test('the wind whistles round the pillars only above about 100 mph', () => {
  const mph = 0.447;
  assert.equal(pillarWind(80 * mph).gain, 0);
  assert.ok(pillarWind(110 * mph).gain > 0);
  assert.ok(pillarWind(150 * mph).gain > pillarWind(110 * mph).gain * 2);
  assert.ok(pillarWind(150 * mph).frequency > pillarWind(110 * mph).frequency);
});

test('the wind buffets a driver in the open: not at rest, hard at speed, never steadily', () => {
  assert.equal(windBuffet(0, 3), 0);
  const at = (speed) => Array.from({ length: 200 }, (_, i) => windBuffet(speed, i / 20));
  const mean = (values) => values.reduce((a, b) => a + b) / values.length;
  assert.ok(mean(at(80)) > mean(at(30)) * 3);
  assert.ok(Math.max(...at(80)) > Math.min(...at(80)) * 1.5);
  assert.ok(at(80).every((gain) => gain >= 0));
});

test('trim keeps quiet on a smooth road and ticks on hard bumps and loose ground', () => {
  assert.equal(trimRattle(0.03, 40, 'asphalt'), 0);
  assert.ok(trimRattle(0.4, 40, 'asphalt') > trimRattle(0.2, 40, 'asphalt'));
  assert.ok(trimRattle(0, 20, 'grass') > 0);
  assert.equal(trimRattle(0, 0, 'grass'), 0);
  const sound = generateTrimSound(48000);
  assert.ok(sound.every((x) => Math.abs(x) <= 1));
  assert.ok(Math.abs(sound[0]) < 0.05 && Math.abs(sound.at(-1)) < 0.02, 'starts and ends without a click');
});

test('a car that is passed drops in pitch by the Doppler shift and is loudest beside the listener', () => {
  const path = passingPath({ speed: 54, otherSpeed: 24, ahead: 8 });
  const beside = path.findIndex(({ offset }) => offset <= 0);
  assert.ok(path[0].offset > 0 && beside > 0 && beside < path.length - 1);
  // (c + v) / (c + u) closing in on it and (c - v) / (c - u) leaving it behind.
  assert.ok(path[0].pitch > 1.06 && path[0].pitch < (343 + 54) / (343 + 24));
  assert.ok(path.at(-1).pitch < 0.92 && path.at(-1).pitch > (343 - 54) / (343 - 24));
  for (let i = 1; i < path.length; i++) {
    assert.ok(path[i].pitch < path[i - 1].pitch, 'falling all the way');
    assert.ok(path[i].seconds > path[i - 1].seconds);
  }
  const loudest = path.reduce((most, step, i) => (step.level > path[most].level ? i : most), 0);
  assert.ok(Math.abs(loudest - beside) <= 1);
  assert.ok(path.at(-1).level < 0.25, 'and gone at the end');
});

test('a car hardly slower than the player still goes by in a moment', () => {
  const path = passingPath({ speed: 25, otherSpeed: 24, ahead: 8 });
  assert.ok(path.at(-1).seconds < 3 && path.every(({ pitch }) => Number.isFinite(pitch)));
});

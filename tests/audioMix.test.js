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
  tunnelMix,
  generateImpulseResponse,
} from '../src/audio/mixModel.js';
import { createAudioStateTracker } from '../src/audio/audioState.js';

const rms = (data, from, to) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / (to - from));
};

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

test('tunnel mix adds wet reverb and keeps the dry path', () => {
  assert.equal(tunnelMix(0).wet, 0);
  const inside = tunnelMix(1);
  assert.ok(inside.wet > 0.2);
  assert.ok(inside.dry >= 1);
});

test('the generated impulse response is stereo, finite and decays', () => {
  const sampleRate = 8000;
  const [left, right] = generateImpulseResponse({ sampleRate, seconds: 2, rt60: 1.6, seed: 3 });
  assert.equal(left.length, 16000);
  assert.ok(left.every(Number.isFinite) && right.every(Number.isFinite));
  const early = rms(left, 0, 4000);
  const late = rms(left, 12000, 16000);
  assert.ok(late < early * 0.1, `late ${late} vs early ${early}`);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference += Math.abs(left[i] - right[i]);
  assert.ok(difference > 1, 'channels are decorrelated for width');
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

test('the environment supplies impacts and the tunnel send', () => {
  const tracker = createAudioStateTracker();
  const state = tracker.update({ speed: 10, rpm: 2000, wheelSlip: [0, 0, 0, 0] }, { throttle: 0 }, { grip: 0.7, impact: 0.4, tunnel: 0.7 });
  assert.equal(state.impact, 0.4);
  assert.equal(state.tunnel, 0.7);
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

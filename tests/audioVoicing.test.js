// The playback voicing of the engine (bass exciter, camera perspective) and the master-bus and
// scrape curves it shares with the main-thread mixer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EngineVoicing } from '../src/audio/engineVoicing.js';
import { perspectiveMix, softClipCurve, scrapeNoise } from '../src/audio/mixModel.js';

const SAMPLE_RATE = 48000;
const BLOCK = 128;

/** Runs `seconds` of the signal f(t) through a voicing as the exhaust, block by block. */
function voice(voicing, seconds, f, bayValue = 0) {
  const blocks = Math.ceil((seconds * SAMPLE_RATE) / BLOCK);
  const exhaust = new Float32Array(blocks * BLOCK);
  const bay = new Float32Array(blocks * BLOCK);
  for (let b = 0; b < blocks; b++) {
    const e = new Float32Array(BLOCK);
    const y = new Float32Array(BLOCK).fill(bayValue);
    for (let i = 0; i < BLOCK; i++) e[i] = f((b * BLOCK + i) / SAMPLE_RATE);
    voicing.process(e, y);
    exhaust.set(e, b * BLOCK);
    bay.set(y, b * BLOCK);
  }
  return { exhaust, bay };
}

function powerDb(signal, frequency, from = signal.length >> 1, to = signal.length) {
  const omega = (2 * Math.PI * frequency) / SAMPLE_RATE;
  const coefficient = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let i = from; i < to; i++) {
    const s0 = signal[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from))) + coefficient * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return 10 * Math.log10((s1 * s1 + s2 * s2 - coefficient * s1 * s2) / ((to - from) / 2) ** 2 + 1e-30);
}

test('the bass exciter restores a low fundamental as harmonics a small speaker can play', () => {
  const tone = (t) => 0.3 * Math.sin(2 * Math.PI * 50 * t);
  const { exhaust } = voice(new EngineVoicing(SAMPLE_RATE), 1, tone);
  assert.ok(exhaust.every(Number.isFinite));
  // A pure 50 Hz tone has nothing at 250 Hz; the exciter puts its harmonic series there.
  assert.ok(powerDb(exhaust, 250) > powerDb(exhaust, 50) - 30, 'harmonics in the small-speaker band');
  // ...on the harmonic series only, so an engine keeps its orders.
  assert.ok(powerDb(exhaust, 250) > powerDb(exhaust, 275) + 20);
});

test('the exciter scales with its input, so quiet and loud engines are voiced alike', () => {
  const at = (amplitude) => voice(new EngineVoicing(SAMPLE_RATE), 1, (t) => amplitude * Math.sin(2 * Math.PI * 50 * t)).exhaust;
  const relative = (signal) => powerDb(signal, 250) - powerDb(signal, 50);
  assert.ok(Math.abs(relative(at(0.02)) - relative(at(0.4))) < 1);
});

test('the exhaust is spread out in time, for headroom, without changing its spectrum', () => {
  // The spike train of an engine whose harmonics all peak together, 100 Hz apart.
  const spikes = (t) => {
    let sum = 0;
    for (let k = 3; k <= 30; k++) sum += 0.03 * Math.cos(2 * Math.PI * 100 * k * t);
    return sum;
  };
  const { exhaust } = voice(new EngineVoicing(SAMPLE_RATE), 1, spikes);
  const plain = exhaust.map((_, i) => spikes(i / SAMPLE_RATE));
  const largest = exhaust.subarray(SAMPLE_RATE / 2).reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  assert.ok(largest < 0.7 * spikes(0), `peak ${largest.toFixed(2)} of ${spikes(0).toFixed(2)}`);
  // Above the band the bass exciter adds to.
  for (const frequency of [1500, 2000, 2500]) {
    assert.ok(Math.abs(powerDb(exhaust, frequency) - powerDb(plain, frequency)) < 1, `${frequency} Hz`);
  }
});

test('the onboard camera hears a darker, quieter exhaust and more of the engine bay', () => {
  const chase = perspectiveMix('chase');
  const hood = perspectiveMix('hood');
  assert.ok(hood.exhaust < chase.exhaust && hood.exhaustCutoff < chase.exhaustCutoff);
  assert.ok(hood.bay > chase.bay);
  assert.ok(hood.boomDb > 0);
  assert.equal(perspectiveMix('no such camera'), chase);
});

test('in the driver\'s seat the wind and the road are quieter than out on the hood', () => {
  const [cockpit, hood] = [perspectiveMix('cockpit'), perspectiveMix('hood')];
  assert.ok(cockpit.wind < hood.wind && cockpit.road < hood.road);
  assert.ok(cockpit.exhaustCutoff < hood.exhaustCutoff && cockpit.boomDb >= hood.boomDb);
});

test('the camera inside the car hears what the driver hears, and both hear the outside muffled', () => {
  assert.deepEqual(perspectiveMix('cabin'), perspectiveMix('cockpit'));
  assert.deepEqual(perspectiveMix('cabin', true), perspectiveMix('cockpit', true));
  for (const view of ['chase', 'far', 'hood', 'bumper', 'onboard']) {
    assert.ok(perspectiveMix(view).outsideCutoff > perspectiveMix('cockpit').outsideCutoff * 4, view);
    assert.equal(perspectiveMix(view).enclosed, 0, view);
  }
  assert.equal(perspectiveMix('cockpit').enclosed, 1);
});

test('behind an open cockpit the engine is right there and the wind is strongest', () => {
  const onboard = perspectiveMix('onboard');
  const cockpit = perspectiveMix('cockpit');
  assert.ok(onboard.exhaustCutoff > cockpit.exhaustCutoff && onboard.bayCutoff > cockpit.bayCutoff);
  assert.equal(onboard.boomDb, 0, 'no cabin to boom');
  for (const view of ['chase', 'far', 'cockpit', 'hood', 'bumper']) assert.ok(onboard.wind > perspectiveMix(view).wind, view);
});

test('onboard a front-engined car the engine bay leads and the tailpipes are far behind', () => {
  for (const view of ['cockpit', 'hood', 'bumper']) {
    const behind = perspectiveMix(view);
    const ahead = perspectiveMix(view, true);
    assert.ok(ahead.bay > behind.bay && ahead.exhaust < behind.exhaust, view);
  }
  assert.equal(perspectiveMix('chase', true), perspectiveMix('chase'), 'from outside the exhaust leads either way');
});

test('a camera switch glides the voicing instead of jumping', () => {
  const voicing = new EngineVoicing(SAMPLE_RATE);
  const tone = (t) => 0.3 * Math.sin(2 * Math.PI * 3000 * t);
  voice(voicing, 0.5, tone, 0.1);
  voicing.setPerspective('hood');
  const { exhaust, bay } = voice(voicing, 0.6, tone, 0.1);
  let jump = 0;
  for (let i = 1; i < exhaust.length; i++) jump = Math.max(jump, Math.abs(exhaust[i] - exhaust[i - 1]));
  // A 3 kHz sine of 0.3 steps at most 0.3 * 2 * pi * 3000 / 48000 = 0.12 per sample.
  assert.ok(jump < 0.13, `largest step ${jump}`);
  // Settled: the bay at its onboard level, the 3 kHz exhaust well below its chase level.
  assert.ok(Math.abs(bay.at(-1) - 0.1 * perspectiveMix('hood').bay) < 0.01);
  assert.ok(powerDb(exhaust, 3000, exhaust.length - 9600) < powerDb(voice(new EngineVoicing(SAMPLE_RATE), 0.5, tone).exhaust, 3000) - 6);
});

test('the soft clipper is transparent below its knee and never exceeds its ceiling', () => {
  const inputRange = 2;
  const curve = softClipCurve(4001, { knee: 0.6, ceiling: 0.97, inputRange });
  const inputAt = (i) => ((i / (curve.length - 1)) * 2 - 1) * inputRange;
  for (let i = 1; i < curve.length; i++) assert.ok(curve[i] >= curve[i - 1], 'monotonic');
  for (let i = 0; i < curve.length; i++) {
    assert.ok(Math.abs(curve[i]) <= 0.97);
    if (Math.abs(inputAt(i)) <= 0.6) assert.ok(Math.abs(curve[i] - inputAt(i)) < 1e-6);
  }
});

test('scraping is silent at rest and grows louder and brighter with the sliding speed', () => {
  assert.equal(scrapeNoise(0).gain, 0);
  const slow = scrapeNoise(4);
  const fast = scrapeNoise(25);
  assert.ok(slow.gain > 0.2);
  assert.ok(fast.gain > slow.gain && fast.frequency > slow.frequency);
  assert.ok(scrapeNoise(100).gain <= 1);
});

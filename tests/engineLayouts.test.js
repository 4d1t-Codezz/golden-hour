// Every car's engine, rendered offline as the audio worklet runs it, against what its crankshaft,
// turbochargers and motors should sound like.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EngineSynth } from '../src/audio/engineSynth.js';
import { EngineVoicing } from '../src/audio/engineVoicing.js';
import { createEngineControl } from '../src/audio/engineControl.js';
import { createAudioStateTracker } from '../src/audio/audioState.js';
import { ENGINE_LAYOUTS, engineLayout } from '../src/audio/engineLayouts.js';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import { createVehicle, stepVehicle } from '../src/game/vehicle.js';

const RATE = 48000;
const BLOCK = 128;
const FRAME = 1 / 60;
const IDLE = { load: 0, throttle: 0, cut: 0, limiter: 0, overrun: 0, spool: 0, speed: 0 };
const PULL = { ...IDLE, load: 1, throttle: 1 };

/** The mix heard from the chase camera; params may be a function of the time in seconds. */
function render(layout, seconds, params, onBlock = () => {}) {
  const synth = new EngineSynth(RATE, layout, 7);
  const voicing = new EngineVoicing(RATE);
  const blocks = Math.ceil((seconds * RATE) / BLOCK);
  const out = new Float32Array(blocks * BLOCK);
  const exhaust = new Float32Array(BLOCK);
  const bay = new Float32Array(BLOCK);
  for (let b = 0; b < blocks; b++) {
    const t = (b * BLOCK) / RATE;
    onBlock(synth, t);
    synth.render(typeof params === 'function' ? params(t) : params, exhaust, bay);
    voicing.process(exhaust, bay);
    for (let i = 0; i < BLOCK; i++) out[b * BLOCK + i] = exhaust[i] + bay[i];
  }
  return out;
}

/** Power (dB) at one frequency over the second half of the signal. */
function levelAt(signal, frequency, from = signal.length >> 1, to = signal.length) {
  const omega = (2 * Math.PI * frequency) / RATE;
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

const rmsDb = (signal, from = signal.length >> 1, to = signal.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += signal[i] * signal[i];
  return 10 * Math.log10(sum / (to - from) + 1e-30);
};
const peak = (signal) => signal.reduce((most, x) => Math.max(most, Math.abs(x)), 0);

/** Mean level (dB) of an engine order over full-throttle pulls across the upper rev range. */
function orderLevel(spec, order) {
  const layout = engineLayout(spec.engine);
  const fractions = [0.5, 0.65, 0.8, 0.95];
  const power = fractions.map((fraction) => {
    const rpm = spec.redline * fraction;
    return 10 ** (levelAt(render(layout, 0.8, { ...PULL, rpm, maxRpm: spec.maxRpm }), (rpm / 60) * order) / 10);
  });
  return 10 * Math.log10(power.reduce((a, b) => a + b) / fractions.length);
}

test('every car has an engine layout, and unknown names sound like the flat-six', () => {
  for (const [id, spec] of Object.entries(CAR_SPECS)) assert.ok(Object.hasOwn(ENGINE_LAYOUTS, spec.engine), `${id}: ${spec.engine}`);
  assert.equal(engineLayout('steam'), ENGINE_LAYOUTS.flatSix);
  assert.equal(engineLayout(undefined), ENGINE_LAYOUTS.flatSix);
});

test('layouts describe every cylinder and fill the four-stroke cycle', () => {
  for (const [name, { banks, intervals, offsets, balance, primaries }] of Object.entries(ENGINE_LAYOUTS)) {
    const degrees = [...banks].reduce((sum, _, slot) => sum + intervals[slot % intervals.length], 0);
    assert.equal(degrees, 720, name);
    for (const perCylinder of [offsets, balance, primaries]) assert.ok(!perCylinder || perCylinder.length === banks.length, name);
  }
});

test('the note of each engine is its firing order', () => {
  for (const [id, spec] of Object.entries(CAR_SPECS)) {
    const firing = engineLayout(spec.engine).banks.length / 2;
    assert.ok(orderLevel(spec, firing) > orderLevel(spec, firing - 0.25) + 12, `${id}: order ${firing}`);
  }
});

test('a cross-plane V8 burbles where a flat-plane one blares', () => {
  const burble = (spec) => Math.max(orderLevel(spec, 1.5), orderLevel(spec, 2.5)) - orderLevel(spec, 4);
  assert.ok(burble(CAR_SPECS.c8) > burble(CAR_SPECS['720s']) + 8);
  const bankNote = (spec) => orderLevel(spec, 2) - Math.max(orderLevel(spec, 1.5), orderLevel(spec, 2.5));
  assert.ok(bankNote(CAR_SPECS['720s']) > bankNote(CAR_SPECS.c8) + 8);
});

test('every engine is about as loud flat out as the GT3 RS', () => {
  const loudness = (spec) => rmsDb(render(engineLayout(spec.engine), 0.8, { ...PULL, rpm: spec.redline * 0.9, maxRpm: spec.maxRpm }));
  const reference = loudness(CAR_SPECS.gt3);
  for (const [id, spec] of Object.entries(CAR_SPECS)) {
    const difference = loudness(spec) - reference;
    assert.ok(Math.abs(difference) < 3, `${id}: ${difference.toFixed(1)} dB`);
  }
});

test('driven hard through the gears, no engine clips the mix, clicks or breaks', () => {
  for (const [id, spec] of Object.entries(CAR_SPECS)) {
    const car = createVehicle(0, 0, 0, spec);
    const tracker = createAudioStateTracker();
    const control = createEngineControl();
    let params = null;
    let frames = 0;
    const out = render(engineLayout(spec.engine), 4.5, () => params, (synth, t) => {
      if (t < frames * FRAME) return;
      frames++;
      const pedals = { throttle: t < 3.5 ? 1 : 0, brake: t > 4 ? 1 : 0, steer: 0, handbrake: false };
      stepVehicle(car, pedals, FRAME);
      const state = tracker.update(car, pedals, { grip: 1 });
      params = { ...control.update(state, FRAME), spool: state.spool, speed: state.speed };
      if (params.crack > 0) synth.crack(params.crack);
    });
    assert.ok(out.every(Number.isFinite), id);
    // The master limiter and soft clipper take in up to 2 without distorting hard.
    assert.ok(peak(out) < 1.5, `${id}: peak ${peak(out).toFixed(2)}`);
    let jump = 0;
    for (let i = 1; i < out.length; i++) jump = Math.max(jump, Math.abs(out[i] - out[i - 1]));
    assert.ok(jump < 0.9, `${id}: largest sample step ${jump.toFixed(2)}`);
  }
});

test('turbochargers whistle with their speed and vent when the throttle closes', () => {
  const layout = ENGINE_LAYOUTS.flatPlaneV8Turbo;
  const pull = { ...PULL, rpm: 5000, maxRpm: 8400 };
  const pitch = layout.turbo.whistle[1];
  assert.ok(levelAt(render(layout, 0.6, { ...pull, spool: 1 }), pitch) > levelAt(render(layout, 0.6, { ...pull, spool: 0 }), pitch) + 10);

  const lift = (spool) => render(layout, 0.8, (t) => (t < 0.5 ? { ...pull, spool } : { ...IDLE, rpm: 5000, maxRpm: 8400, spool }));
  const venting = (signal) => rmsDb(signal, RATE * 0.52, RATE * 0.6);
  assert.ok(venting(lift(1)) > venting(lift(0)) + 3, 'boost vents on a lift');
});

test('electric drive motors whine with the road speed, not the engine', () => {
  const layout = ENGINE_LAYOUTS.v6Hybrid;
  const rolling = (speed) => render(layout, 0.6, { ...IDLE, rpm: 1200, maxRpm: 11500, load: 0.4, throttle: 0.4, speed });
  const whine = 20 * layout.motors.hzPerSpeed;
  assert.ok(levelAt(rolling(20), whine) > levelAt(rolling(30), whine) + 10);
  assert.ok(levelAt(rolling(20), whine) > levelAt(rolling(0), whine) + 10);
});

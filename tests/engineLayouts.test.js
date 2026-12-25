// Every car's engine, rendered offline as the audio worklet runs it, against what its crankshaft,
// turbochargers and motors should sound like.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSynth } from '../src/audio/createSynth.js';
import { EngineVoicing } from '../src/audio/engineVoicing.js';
import { createEngineControl } from '../src/audio/engineControl.js';
import { createAudioStateTracker } from '../src/audio/audioState.js';
import { ENGINE_LAYOUTS, engineLayout } from '../src/audio/engineLayouts.js';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import { createVehicle, stepVehicle } from '../src/game/vehicle.js';
import { engineLoudness, targetLoudness } from '../scripts/levelEngines.mjs';

const RATE = 48000;
const BLOCK = 128;
const FRAME = 1 / 60;
const IDLE = { load: 0, throttle: 0, cut: 0, limiter: 0, overrun: 0, spool: 0, speed: 0 };
const PULL = { ...IDLE, load: 1, throttle: 1 };
// Only what burns fuel has cylinders, a firing order and an idle; the electric car has tests of its own.
const COMBUSTION_CARS = Object.entries(CAR_SPECS).filter(([, spec]) => !spec.electric);

/** The mix heard from the chase camera; params may be a function of the time in seconds. */
function render(layout, seconds, params, onBlock = () => {}) {
  const synth = createSynth(RATE, layout, 7);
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
  for (const [name, { banks, intervals, offsets, balance, primaries }] of Object.entries(ENGINE_LAYOUTS).filter(([, layout]) => !layout.isElectric)) {
    const degrees = [...banks].reduce((sum, _, slot) => sum + intervals[slot % intervals.length], 0);
    assert.equal(degrees, 720, name);
    for (const perCylinder of [offsets, balance, primaries]) assert.ok(!perCylinder || perCylinder.length === banks.length, name);
  }
});

test('the note of each engine is its firing order', () => {
  for (const [id, spec] of COMBUSTION_CARS) {
    const firing = engineLayout(spec.engine).banks.length / 2;
    assert.ok(orderLevel(spec, firing) > orderLevel(spec, firing - 0.25) + 12, `${id}: order ${firing}`);
  }
});

test('flat out, the engine is a stack of clear harmonics well up the scale, not a tone over hiss', () => {
  for (const [id, spec] of COMBUSTION_CARS) {
    const layout = engineLayout(spec.engine);
    const rpm = spec.redline * 0.8;
    const firing = (rpm / 120) * layout.banks.length;
    const pull = render(layout, 1.4, { ...PULL, rpm, maxRpm: spec.maxRpm });
    // Between two firing harmonics, a quarter of an order off every half order, there is only noise.
    const quarterOrder = rpm / 240;
    const clear = [];
    for (let frequency = firing; frequency < 3000; frequency += firing) {
      clear.push(levelAt(pull, frequency) - Math.max(levelAt(pull, frequency - quarterOrder), levelAt(pull, frequency + quarterOrder)));
    }
    const mean = clear.reduce((a, b) => a + b) / clear.length;
    assert.ok(mean > 15, `${id}: harmonics ${mean.toFixed(0)} dB clear of the noise`);
  }
});

test('a cross-plane V8 burbles where a flat-plane one blares', () => {
  const burble = (spec) => Math.max(orderLevel(spec, 1.5), orderLevel(spec, 2.5)) - orderLevel(spec, 4);
  assert.ok(burble(CAR_SPECS.c8) > burble(CAR_SPECS['720s']) + 8);
  const bankNote = (spec) => orderLevel(spec, 2) - Math.max(orderLevel(spec, 1.5), orderLevel(spec, 2.5));
  assert.ok(bankNote(CAR_SPECS['720s']) > bankNote(CAR_SPECS.c8) + 8);
});

test('the W16 hums an octave above a V8, over the uneven beat of its banks', () => {
  const layout = engineLayout(CAR_SPECS.chiron.engine);
  assert.equal(layout.banks.length, 16);
  assert.ok(orderLevel(CAR_SPECS.chiron, 8) > orderLevel(CAR_SPECS.chiron, 4), 'a pulse every 45 degrees');
  // Each bank fires 45, 90 and 135 degrees apart, which its half orders carry above the noise.
  const beat = Math.max(...[1.5, 2.5, 3.5, 4.5].map((order) => orderLevel(CAR_SPECS.chiron, order)));
  assert.ok(beat > orderLevel(CAR_SPECS.chiron, 7.75) + 6, 'the banks beat underneath');
});

test('turbochargers make a V12 deeper: more of its two sixes, less of the howl', () => {
  const overNote = (spec, order) => orderLevel(spec, order) - orderLevel(spec, 6);
  const { svj, huayra } = CAR_SPECS;
  assert.ok(overNote(huayra, 3) > overNote(svj, 3) + 2);
  assert.ok(overNote(huayra, 18) < overNote(svj, 18) - 2);
});

test('in the same driving, every engine is as loud as the others', () => {
  // Idling, and then revs and loads between the ones the levels were measured at.
  const states = [[0, 0]];
  for (const revs of [0.17, 0.42, 0.78]) for (const load of [0, 0.35, 1]) states.push([revs, load]);
  const wrong = [];
  for (const [revs, load] of states) {
    const errors = COMBUSTION_CARS.map(([, spec]) => engineLoudness(spec, engineLayout(spec.engine), revs, load) - targetLoudness(revs, load));
    const spread = Math.max(...errors) - Math.min(...errors);
    const mean = errors.reduce((a, b) => a + b) / errors.length;
    if (spread > 2 || Math.abs(mean) > 1) wrong.push(`at ${revs} of the revs, load ${load}: ${spread.toFixed(1)} LU apart, ${mean.toFixed(1)} off`);
  }
  // If a change to an engine's sound was meant, scripts/levelEngines.mjs measures the levels again.
  assert.deepEqual(wrong, []);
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

/** Share of the energy (dB) above a frequency, from the slope of the signal: 0 dB is white noise's. */
const hissDb = (signal, from, to) => {
  let slope = 0;
  let level = 0;
  for (let i = from + 1; i < to; i++) {
    slope += (signal[i] - signal[i - 1]) ** 2;
    level += signal[i] ** 2;
  }
  return 10 * Math.log10(slope / (2 * level));
};

test('afterfires are bangs from a pipe, not crackle from a loudspeaker', () => {
  const layout = ENGINE_LAYOUTS.flatSix;
  const coasting = { ...IDLE, rpm: 7000, maxRpm: 9500 };
  const quiet = render(layout, 0.6, coasting);
  const banged = render(layout, 0.6, coasting, (synth, t) => {
    if (Math.abs(t - 0.4) < BLOCK / RATE / 2) synth.crack(1);
  });
  const [from, to] = [RATE * 0.4, RATE * 0.45];
  assert.ok(peak(banged.subarray(from, to)) > 3 * peak(quiet.subarray(from, to)), 'it stands out');
  assert.ok(hissDb(banged, from, to) < -14.5, `${hissDb(banged, from, to).toFixed(1)} dB of hiss`);
});

test('a cruising engine keeps its harmonics instead of humming one note', () => {
  for (const [id, spec] of COMBUSTION_CARS) {
    const layout = engineLayout(spec.engine);
    const rpm = spec.redline / 3;
    const cruise = render(layout, 1.2, { ...IDLE, rpm, maxRpm: spec.maxRpm, load: 0.25, throttle: 0.25 });
    const order = rpm / 60;
    const levels = [];
    for (let k = 0.5; k * order < 1000; k += 0.5) levels.push(10 ** (levelAt(cruise, k * order) / 10));
    const total = levels.reduce((a, b) => a + b);
    const loudest = 10 * Math.log10(Math.max(...levels) / total);
    assert.ok(loudest < -0.5, `${id}: one order holds all but ${loudest.toFixed(2)} dB`);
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

test('boost rushes through the intake as the turbochargers spin up', () => {
  const layout = ENGINE_LAYOUTS.inlineSixTurbo;
  const pull = { ...PULL, rpm: 3500, maxRpm: 7200 };
  // Between the engine's orders, and well below the whistle, there is only the noise of the air.
  const air = (spool) => {
    const signal = render(layout, 0.8, { ...pull, spool });
    const powers = [22.25, 26.25, 30.25, 34.25, 38.25].map((order) => 10 ** (levelAt(signal, (pull.rpm / 60) * order) / 10));
    return 10 * Math.log10(powers.reduce((a, b) => a + b));
  };
  assert.ok(air(1) > air(0) + 2, `${air(1).toFixed(1)} over ${air(0).toFixed(1)}`);
  assert.ok(rmsDb(render(layout, 0.8, { ...pull, spool: 1 })) < rmsDb(render(layout, 0.8, { ...pull, spool: 0 })) + 0.5, 'behind the engine');
});

test('the Formula 1 engine is dense and rough where the road car it resembles is clean, and never shrill', () => {
  const { rb22, amgone } = CAR_SPECS;
  // The half orders between the three clean notes that evenly piped engines of this rhythm have.
  const between = (spec) => {
    const levels = [1, 2, 3.5].map((order) => 10 ** (orderLevel(spec, order) / 10));
    return 10 * Math.log10(levels.reduce((a, b) => a + b)) - orderLevel(spec, 3);
  };
  assert.ok(between(rb22) > between(amgone) + 6, `${between(rb22).toFixed(0)} dB against ${between(amgone).toFixed(0)}`);
  // 3 to 5 kHz is where the ear tires first.
  const pull = render(ENGINE_LAYOUTS.v6Formula, 0.8, { ...PULL, rpm: 11500, maxRpm: rb22.maxRpm, spool: 1, speed: 80 });
  let shrill = 0;
  for (let hz = 3000; hz < 5000; hz += 5) shrill += 10 ** (levelAt(pull, hz) / 10);
  let body = 0;
  for (let hz = 100; hz < 2000; hz += 5) body += 10 ** (levelAt(pull, hz) / 10);
  assert.ok(10 * Math.log10(shrill / body) < -10, `${(10 * Math.log10(shrill / body)).toFixed(1)} dB`);
});

test('a Formula 1 upshift cracks through its own exhaust and is over at once', () => {
  const pull = { ...PULL, rpm: 12000, maxRpm: 13000, spool: 1, speed: 70 };
  const shift = render(ENGINE_LAYOUTS.v6Formula, 0.8, (t) => ({ ...pull, cut: t > 0.5 && t < 0.55 ? 1 : 0 }), (synth, t) => {
    if (Math.abs(t - 0.5) < BLOCK / RATE / 2) synth.crack(1);
  });
  const loudest = (from, to) => peak(shift.subarray(Math.round(from * RATE), Math.round(to * RATE)));
  assert.ok(loudest(0.5, 0.53) > 2 * loudest(0.4, 0.49), `${loudest(0.5, 0.53).toFixed(2)} over ${loudest(0.4, 0.49).toFixed(2)}`);
  assert.ok(loudest(0.62, 0.75) < 1.2 * loudest(0.4, 0.49), 'and pulls on as before');
});

test('a supercharger whines with the crankshaft, once the throttle opens', () => {
  const layout = ENGINE_LAYOUTS.crossPlaneV8Supercharged;
  const rpm = 5000;
  const pitch = (rpm / 60) * layout.supercharger.order;
  const pull = { ...PULL, rpm, maxRpm: 7650 };
  const loaded = render(layout, 0.6, pull);
  assert.ok(levelAt(loaded, pitch) > levelAt(render(layout, 0.6, { ...pull, load: 0, throttle: 0 }), pitch) + 10);
  assert.ok(levelAt(loaded, pitch) > levelAt(render({ ...layout, supercharger: null }, 0.6, pull), pitch) + 10);
});

test('boost that finds no valve flutters back through the compressors: separate chuffs, for longer', () => {
  const { turbo } = ENGINE_LAYOUTS.inlineSixIron;
  assert.equal(turbo.surge, 1);
  // Hiss in short windows after the lift; the slope of the signal leaves the engine's low notes out.
  const chuffs = (surge) => {
    const layout = { ...ENGINE_LAYOUTS.inlineSixIron, turbo: { ...turbo, surge } };
    const lift = render(layout, 0.9, (t) => ({ ...(t < 0.5 ? PULL : IDLE), rpm: 2500, maxRpm: 7200, spool: 1 }));
    const hiss = lift.map((x, i) => (i ? x - lift[i - 1] : 0));
    return Array.from({ length: 56 }, (_, i) => rmsDb(hiss, Math.round(RATE * (0.505 + 0.005 * i)), Math.round(RATE * (0.51 + 0.005 * i))));
  };
  const swing = (levels) => Math.max(...levels.slice(0, 16)) - Math.min(...levels.slice(0, 16));
  const [vented, fluttering] = [chuffs(0), chuffs(1)];
  assert.ok(swing(fluttering) > swing(vented) + 5, `${swing(fluttering).toFixed(0)} dB over ${swing(vented).toFixed(0)}`);
  assert.ok(Math.max(...fluttering.slice(40)) > Math.max(...vented.slice(40)) + 5, 'it goes on after a valve would have closed');
});

test('electric drive motors whine with the road speed, not the engine', () => {
  const layout = ENGINE_LAYOUTS.v6Hybrid;
  const rolling = (speed) => render(layout, 0.6, { ...IDLE, rpm: 1200, maxRpm: 11500, load: 0.4, throttle: 0.4, speed });
  const whine = 20 * layout.motors.hzPerSpeed;
  assert.ok(levelAt(rolling(20), whine) > levelAt(rolling(30), whine) + 10);
  assert.ok(levelAt(rolling(20), whine) > levelAt(rolling(0), whine) + 10);
});

const ELECTRIC = engineLayout(CAR_SPECS.roadster.engine);

test('an electric car is silent at a standstill, even with the pedal down', () => {
  assert.equal(peak(render(ELECTRIC, 0.3, IDLE)), 0);
  assert.ok(peak(render(ELECTRIC, 0.3, PULL)) < 1e-6);
});

test('its motors climb with the road speed, sing under load and only whisper when it coasts', () => {
  const at = (speed, params = PULL) => render(ELECTRIC, 0.8, { ...params, speed });
  const { hzPerSpeed } = ELECTRIC.motors;
  const [order] = ELECTRIC.motors.orders.reduce((loudest, tone) => (tone[1] > loudest[1] ? tone : loudest));
  const tone = 20 * hzPerSpeed * order;
  assert.ok(levelAt(at(20), tone) > levelAt(at(30), tone) + 10);
  assert.ok(rmsDb(at(30)) > rmsDb(at(30, IDLE)) + 9);
  assert.ok(rmsDb(at(30, IDLE)) > -60, 'but it never falls silent on the move');
});

test('the electric car is heard, and stays behind the engines of the others', () => {
  for (const [revs, load] of [[0.2, 1], [0.5, 1], [0.9, 1], [0.5, 0.35]]) {
    const behind = targetLoudness(revs, load) - engineLoudness(CAR_SPECS.roadster, ELECTRIC, revs, load);
    assert.ok(behind > 0 && behind < 7, `at ${revs} of the speed, load ${load}: ${behind.toFixed(1)} LU behind`);
  }
});

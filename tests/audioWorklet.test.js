// Runs the engine AudioWorkletProcessor offline under node with a minimal worklet global scope,
// and checks the rendered sound against the physics it models.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const SAMPLE_RATE = 48000;
const BLOCK = 128;
let Engine;

before(async () => {
  globalThis.sampleRate = SAMPLE_RATE;
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.port = { onmessage: null, postMessage() {} };
    }
  };
  globalThis.registerProcessor = (name, processor) => {
    if (name === 'car-engine') Engine = processor;
  };
  await import('../src/audio/engineWorklet.js');
});

const DEFAULTS = { rpm: 950, maxRpm: 9500, load: 0, throttle: 0, cut: 0, limiter: 0, overrun: 0, spool: 0, speed: 0 };

/** params may be an object or a function of time (seconds) returning one. */
function render(engine, seconds, params) {
  const blocks = Math.ceil((seconds * SAMPLE_RATE) / BLOCK);
  const exhaust = new Float32Array(blocks * BLOCK);
  const bay = new Float32Array(blocks * BLOCK);
  for (let b = 0; b < blocks; b++) {
    const values = { ...DEFAULTS, ...(typeof params === 'function' ? params((b * BLOCK) / SAMPLE_RATE) : params) };
    const parameters = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, new Float32Array([v])]));
    const channels = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    engine.process([], [channels], parameters);
    exhaust.set(channels[0], b * BLOCK);
    bay.set(channels[1], b * BLOCK);
  }
  return { exhaust, bay };
}

/** Power (dB) of one frequency, Hann-windowed Goertzel over [from, to). */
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

const rms = (signal, from = 0, to = signal.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += signal[i] * signal[i];
  return Math.sqrt(sum / (to - from));
};
const peak = (signal, from = 0, to = signal.length) => {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(signal[i]));
  return p;
};

test('the exhaust is finite, bounded and its fundamental is the firing frequency', () => {
  const { exhaust } = render(new Engine(), 1, { rpm: 3000, load: 0.5, throttle: 0.5 });
  assert.ok(exhaust.every(Number.isFinite));
  assert.ok(peak(exhaust) < 1);
  assert.ok(rms(exhaust) > 0.01, 'audible');
  // 3000 rpm: firing (order 3) at 150 Hz and its harmonics; 137 Hz and 162.5 Hz are not engine orders.
  const firing = powerDb(exhaust, 150);
  assert.ok(firing > powerDb(exhaust, 137) + 15);
  assert.ok(firing > powerDb(exhaust, 162.5) + 15);
  assert.ok(powerDb(exhaust, 300) > powerDb(exhaust, 280) + 15, 'second firing harmonic present');
});

test('the bank order (1.5) of the flat-six sits well above unrelated frequencies', () => {
  const { exhaust } = render(new Engine(), 1.5, { rpm: 6000, load: 1, throttle: 1 });
  // 6000 rpm: order 1.5 = 150 Hz; order 1.25 = 125 Hz is not excited.
  assert.ok(powerDb(exhaust, 150) > powerDb(exhaust, 125) + 15);
});

test('the idle is lumpy: successive firings differ more than on a steady cruise', () => {
  const { exhaust } = render(new Engine(), 2, { rpm: 950 });
  // Spread of the level over successive pairs of firings (one per bank).
  const spread = (signal, rpm) => {
    const period = Math.round((2 * SAMPLE_RATE) / ((rpm / 60) * 3));
    const levels = [];
    for (let i = signal.length >> 1; i + period <= signal.length; i += period) levels.push(rms(signal, i, i + period));
    const mean = levels.reduce((a, b) => a + b) / levels.length;
    return Math.sqrt(levels.reduce((a, b) => a + (b - mean) ** 2, 0) / levels.length) / mean;
  };
  const cruise = render(new Engine(), 2, { rpm: 4000, load: 0.4, throttle: 0.4 }).exhaust;
  assert.ok(spread(exhaust, 950) > spread(cruise, 4000) * 1.3);
  assert.ok(rms(exhaust, exhaust.length >> 1) > 0.005, 'the idle is audible');
});

test('load makes the engine louder and brighter at the same rpm', () => {
  const coasting = render(new Engine(), 1, { rpm: 6000, load: 0 }).exhaust;
  const pulling = render(new Engine(), 1, { rpm: 6000, load: 1, throttle: 1 }).exhaust;
  const half = coasting.length >> 1;
  assert.ok(rms(pulling, half) > rms(coasting, half) * 3);
  const brightness = (signal) => powerDb(signal, 3000) - powerDb(signal, 300);
  assert.ok(brightness(pulling) > brightness(coasting));
});

test('the intake breathes through the throttle plate', () => {
  const closed = render(new Engine(), 1, { rpm: 6000, load: 0, throttle: 0 }).bay;
  const open = render(new Engine(), 1, { rpm: 6000, load: 1, throttle: 1 }).bay;
  const half = closed.length >> 1;
  assert.ok(rms(open, half) > rms(closed, half) * 3);
});

test('a full-load rpm sweep changes level smoothly and never clicks', () => {
  const seconds = 4;
  const { exhaust } = render(new Engine(), seconds, (t) => ({ rpm: 1500 + 7000 * (t / seconds), load: 1, throttle: 1 }));
  const window = SAMPLE_RATE / 10;
  let previous = null;
  for (let i = SAMPLE_RATE / 4; i + window <= exhaust.length; i += window) {
    const level = 20 * Math.log10(rms(exhaust, i, i + window));
    if (previous !== null) assert.ok(Math.abs(level - previous) < 4, `level step ${level - previous} dB`);
    previous = level;
  }
  let jump = 0;
  for (let i = 1; i < exhaust.length; i++) jump = Math.max(jump, Math.abs(exhaust[i] - exhaust[i - 1]));
  assert.ok(jump < rms(exhaust) * 2, `largest sample step ${jump}`);
});

test('the firing frequency follows the rpm it is given, so the pitch drops on an upshift', () => {
  // 8500 rpm, then the next gear's 6500 rpm.
  const { exhaust } = render(new Engine(), 1, (t) => ({ rpm: t < 0.5 ? 8500 : 6500, load: 1, throttle: 1 }));
  const before = [SAMPLE_RATE * 0.3, SAMPLE_RATE * 0.5];
  const after = [SAMPLE_RATE * 0.75, SAMPLE_RATE];
  assert.ok(powerDb(exhaust, 425, ...before) > powerDb(exhaust, 325, ...before) + 10);
  assert.ok(powerDb(exhaust, 325, ...after) > powerDb(exhaust, 425, ...after) + 10);
});

test('an ignition cut drops the exhaust level sharply', () => {
  const running = render(new Engine(), 0.5, { rpm: 6000, load: 1, throttle: 1 }).exhaust;
  const cut = render(new Engine(), 0.5, { rpm: 6000, load: 1, throttle: 1, cut: 1 }).exhaust;
  assert.ok(rms(cut, 4800) < rms(running, 4800) * 0.3);
});

test('overrun afterfires crack well above the coasting engine; a steady pull has none', () => {
  const coasting = render(new Engine(), 1, { rpm: 7500, load: 0 }).exhaust;
  const lifted = render(new Engine(), 1, { rpm: 7500, load: 0, overrun: 1 }).exhaust;
  const half = coasting.length >> 1;
  assert.ok(peak(lifted, half) > peak(coasting, half) * 2.5);
  const crest = (signal) => peak(signal, half) / rms(signal, half);
  assert.ok(crest(render(new Engine(), 1, { rpm: 7500, load: 1, throttle: 1 }).exhaust) < 6);
});

test('a crack message produces an afterfire at the next exhaust event', () => {
  const quiet = render(new Engine(), 0.1, { rpm: 5000, load: 0 }).exhaust;
  const engine = new Engine();
  engine.port.onmessage({ data: { type: 'crack', amount: 1 } });
  const cracked = render(engine, 0.1, { rpm: 5000, load: 0 }).exhaust;
  assert.ok(peak(cracked) > peak(quiet) * 3);
});

test('the limiter makes the level stutter at the redline', () => {
  const stutter = (limiter) => {
    const { exhaust } = render(new Engine(), 1, { rpm: 9000, load: 1, throttle: 1, limiter });
    const window = 240;
    const levels = [];
    for (let i = exhaust.length >> 1; i + window <= exhaust.length; i += window) levels.push(rms(exhaust, i, i + window));
    return Math.max(...levels) / Math.min(...levels);
  };
  assert.ok(stutter(1) > stutter(0) * 1.5);
  assert.ok(stutter(1) > 2.5);
});

test('extreme inputs stay finite and bounded', () => {
  for (const params of [{ rpm: 0 }, { rpm: 14000, load: 1, throttle: 1, overrun: 1 }, { rpm: 9500, limiter: 1, cut: 1, overrun: 1 }]) {
    const { exhaust, bay } = render(new Engine(), 0.5, params);
    assert.ok(exhaust.every(Number.isFinite) && bay.every(Number.isFinite));
    assert.ok(peak(exhaust) < 1.5 && peak(bay) < 1.5);
  }
});

/** Summed Goertzel power over [lo, hi) Hz on a log grid: a coarse band level in dB. */
function bandDb(signal, lo, hi, from = signal.length >> 1) {
  let power = 0;
  for (let f = lo; f < hi; f *= 1.03) power += 10 ** (powerDb(signal, f, from) / 10) * f;
  return 10 * Math.log10(power);
}
const mixOf = ({ exhaust, bay }) => exhaust.map((x, i) => x + bay[i]);

test('the idle carries 1-2 kHz mechanical texture, not just a low burble', () => {
  const idle = mixOf(render(new Engine(), 1, { rpm: 950 }));
  assert.ok(bandDb(idle, 1000, 2000) > bandDb(idle, 30, 16000) - 20);
});

test('the 1.5-4 kHz rasp grows with revs and with load', () => {
  const rasp = (params) => bandDb(mixOf(render(new Engine(), 1, params)), 1500, 4000);
  const pull = (rpm) => ({ rpm, load: 1, throttle: 1 });
  assert.ok(rasp(pull(4500)) > rasp(pull(2500)) + 2);
  assert.ok(rasp(pull(8500)) > rasp(pull(4500)) + 2);
  assert.ok(rasp(pull(6500)) > rasp({ rpm: 6500 }) + 10);
});

test('the onboard camera hears the exhaust through the body: darker and with more engine bay', () => {
  const chase = render(new Engine(), 1, { rpm: 6500, load: 1, throttle: 1 });
  const engine = new Engine();
  engine.port.onmessage({ data: { type: 'perspective', view: 'hood' } });
  const hood = render(engine, 1, { rpm: 6500, load: 1, throttle: 1 });
  const brightness = (signal) => bandDb(signal, 2500, 6000) - bandDb(signal, 100, 600);
  assert.ok(brightness(hood.exhaust) < brightness(chase.exhaust) - 6);
  assert.ok(rms(hood.bay, 24000) > rms(chase.bay, 24000) * 1.5);
});

test('the overrun burbles: a lifted engine fires irregular lean burns between the pops', () => {
  const steadiness = (overrun) => {
    const { exhaust } = render(new Engine(), 1, { rpm: 6000, overrun });
    const period = Math.round((2 * SAMPLE_RATE) / ((6000 / 60) * 3));
    const levels = [];
    for (let i = exhaust.length >> 1; i + period <= exhaust.length; i += period) levels.push(rms(exhaust, i, i + period));
    const mean = levels.reduce((a, b) => a + b) / levels.length;
    return Math.sqrt(levels.reduce((a, b) => a + (b - mean) ** 2, 0) / levels.length) / mean;
  };
  assert.ok(steadiness(0.8) > steadiness(0) * 2);
});

test('picking another car swaps the engine without a click', () => {
  const engine = new Engine();
  const pull = { rpm: 7800, load: 1, throttle: 1 };
  const flatSix = render(engine, 0.6, pull).exhaust;
  engine.port.onmessage({ data: { type: 'engine', engine: 'v12' } });
  const v12 = render(engine, 0.6, pull).exhaust;
  // 7800 rpm: a six fires at 390 Hz, a V12 at 780 Hz.
  assert.ok(powerDb(flatSix, 390) > powerDb(flatSix, 780));
  assert.ok(powerDb(v12, 780) > powerDb(v12, 390) + 3);
  const largestStep = (signal) => signal.reduce((most, x, i) => (i ? Math.max(most, Math.abs(x - signal[i - 1])) : most), 0);
  const across = new Float32Array([...flatSix.slice(-BLOCK), ...v12.slice(0, 4 * BLOCK)]);
  assert.ok(largestStep(across) <= Math.max(largestStep(flatSix), largestStep(v12)));
});

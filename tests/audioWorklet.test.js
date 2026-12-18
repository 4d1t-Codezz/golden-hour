// Runs the engine AudioWorkletProcessor offline under node with a minimal worklet global scope.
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
    if (name === 'flat-six-engine') Engine = processor;
  };
  await import('../src/audio/engineWorklet.js');
});

function render(engine, seconds, params) {
  const blocks = Math.ceil((seconds * SAMPLE_RATE) / BLOCK);
  const engineOut = new Float32Array(blocks * BLOCK);
  const popOut = new Float32Array(blocks * BLOCK);
  const parameters = Object.fromEntries(
    Object.entries({ rpm: 900, maxRpm: 9000, load: 0, cut: 0, limiter: 0, overrun: 0, ...params }).map(([k, v]) => [
      k,
      new Float32Array([v]),
    ]),
  );
  for (let b = 0; b < blocks; b++) {
    const channels = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
    engine.process([], [channels], parameters);
    engineOut.set(channels[0], b * BLOCK);
    popOut.set(channels[1], b * BLOCK);
  }
  return { engineOut, popOut };
}

/** Power of one frequency (Goertzel) over the second half of the signal, after the table fades in. */
function powerAt(signal, frequency) {
  const start = signal.length >> 1;
  const omega = (2 * Math.PI * frequency) / SAMPLE_RATE;
  const coefficient = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let i = start; i < signal.length; i++) {
    const s0 = signal[i] + coefficient * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return (s1 * s1 + s2 * s2 - coefficient * s1 * s2) / (signal.length - start) ** 2;
}

const rms = (signal) => Math.sqrt(signal.reduce((sum, x) => sum + x * x, 0) / signal.length);

test('the engine voice is finite, bounded and dominated by the firing frequency', () => {
  const engine = new Engine();
  const { engineOut } = render(engine, 1, { rpm: 3000, load: 0.5 });
  assert.ok(engineOut.every(Number.isFinite));
  assert.ok(Math.max(...engineOut.map(Math.abs)) < 1.5);
  assert.ok(rms(engineOut) > 0.05, 'audible');
  // 3000 rpm: firing (order 3) at 150 Hz; 137 Hz is not an engine order.
  assert.ok(powerAt(engineOut, 150) > powerAt(engineOut, 137) * 20);
});

test('an ignition cut drops the engine level sharply', () => {
  const running = rms(render(new Engine(), 0.5, { rpm: 6000, load: 1 }).engineOut);
  const cut = rms(render(new Engine(), 0.5, { rpm: 6000, load: 1, cut: 1 }).engineOut.subarray(4800));
  assert.ok(cut < running * 0.4, `cut ${cut} vs running ${running}`);
});

test('overrun produces pops on the second channel; a steady pull does not', () => {
  const pulling = render(new Engine(), 0.5, { rpm: 7000, load: 1 }).popOut;
  const lifted = render(new Engine(), 0.5, { rpm: 7000, load: 0, overrun: 1 }).popOut;
  assert.equal(rms(pulling), 0);
  assert.ok(rms(lifted) > 0.01);
});

test('a crack message produces a pop at the next firing event', () => {
  const engine = new Engine();
  engine.port.onmessage({ data: { type: 'crack', amount: 1 } });
  const { popOut } = render(engine, 0.1, { rpm: 5000, load: 0.5 });
  assert.ok(Math.max(...popOut.map(Math.abs)) > 0.05);
});

test('the limiter makes the level stutter at the redline', () => {
  const { engineOut } = render(new Engine(), 1, { rpm: 9000, load: 1, limiter: 1 });
  // Envelope over 5 ms windows swings far more than a steady engine's would.
  const window = 240;
  const levels = [];
  for (let i = engineOut.length >> 1; i + window <= engineOut.length; i += window) levels.push(rms(engineOut.subarray(i, i + window)));
  assert.ok(Math.max(...levels) > Math.min(...levels) * 2.5);
});

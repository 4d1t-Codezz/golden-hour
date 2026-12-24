// Offline check of the procedural engine: renders scripted scenarios with the same synthesiser
// the audio worklet runs, writes WAV files to audio-check/ and prints objective measurements
// (firing-order peaks, level stability, clicks, shift behaviour, CPU cost): the GT3 RS in detail,
// then every car of the garage side by side.
//   node scripts/audioCheck.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EngineSynth } from '../src/audio/engineSynth.js';
import { ENGINE_LAYOUTS } from '../src/audio/engineLayouts.js';
import { EngineVoicing } from '../src/audio/engineVoicing.js';
import { createEngineControl } from '../src/audio/engineControl.js';
import { createAudioStateTracker } from '../src/audio/audioState.js';
import { firingFrequency } from '../src/audio/engineModel.js';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import { createVehicle, stepVehicle } from '../src/game/vehicle.js';

const SR = 48000;
const BLOCK = 128;
const FRAME = 1 / 60;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'audio-check');
mkdirSync(outDir, { recursive: true });

function writeWav(name, samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SR, 24);
  header.writeUInt32LE(SR * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(join(outDir, name), Buffer.concat([header, data]));
}

/**
 * Renders `seconds` of audio through the worklet's synth and voicing, heard from camera `view`;
 * `frameState(t)` returns the drivetrain state each 60 Hz frame.
 */
function render(seconds, frameState, seed, view = 'chase', layout = undefined) {
  const synth = new EngineSynth(SR, layout, seed);
  const voicing = new EngineVoicing(SR);
  voicing.setPerspective(view);
  voicing.mix = { ...voicing.target };
  voicing.updateFilters();
  const control = createEngineControl();
  const total = Math.ceil((seconds * SR) / BLOCK) * BLOCK;
  const out = new Float32Array(total);
  const exhaust = new Float32Array(BLOCK);
  const bay = new Float32Array(BLOCK);
  const trace = [];
  let params = null;
  let nextFrame = 0;
  const smooth = { rpm: null };
  for (let at = 0; at < total; at += BLOCK) {
    const t = at / SR;
    if (t >= nextFrame) {
      const state = frameState(t);
      params = { ...control.update(state, FRAME), spool: state.spool ?? 0, speed: state.speed ?? 0 };
      if (params.crack > 0) synth.crack(params.crack);
      trace.push({ t, rpm: state.rpm, gear: state.gear, cut: params.cut });
      nextFrame += FRAME;
    }
    // The browser ramps rpm with setTargetAtTime(tau 12 ms); emulate it per block.
    smooth.rpm = smooth.rpm === null ? params.rpm : smooth.rpm + (params.rpm - smooth.rpm) * (1 - Math.exp(-BLOCK / SR / 0.012));
    synth.render({ ...params, rpm: smooth.rpm }, exhaust, bay);
    voicing.process(exhaust, bay);
    for (let i = 0; i < BLOCK; i++) out[at + i] = exhaust[i] + bay[i];
  }
  return { out, trace };
}

const rmsDb = (x, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return 10 * Math.log10(s / Math.max(1, to - from) + 1e-20);
};

function goertzel(x, from, to, frequency) {
  const w = (2 * Math.PI * frequency) / SR;
  const c = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = from; i < to; i++) {
    const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from));
    const s0 = x[i] * hann + c * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return 10 * Math.log10((s1 * s1 + s2 * s2 - c * s1 * s2) / ((to - from) / 2) ** 2 + 1e-20);
}

/** Largest jump between neighbouring samples, against the signal's RMS. */
function clickRatio(x, from = 0) {
  let jump = 0;
  let s = 0;
  for (let i = from + 1; i < x.length; i++) {
    jump = Math.max(jump, Math.abs(x[i] - x[i - 1]));
    s += x[i] * x[i];
  }
  return jump / Math.sqrt(s / (x.length - from));
}

function spectralCentroid(x, from, to) {
  let num = 0;
  let den = 0;
  for (let f = 40; f < 8000; f *= 1.06) {
    const p = 10 ** (goertzel(x, from, to, f) / 10) * f; // per-octave density -> per-Hz weighting
    num += f * p;
    den += p;
  }
  return num / den;
}

const peakOf = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
/** Octave-band levels (dB re the loudest band), 63 Hz to 8 kHz: the spectral envelope. */
function octaveBands(x, from, to) {
  const bands = [63, 125, 250, 500, 1000, 2000, 4000, 8000].map((centre) => {
    let power = 0;
    for (let f = centre / Math.SQRT2; f < centre * Math.SQRT2; f *= 1.02) power += 10 ** (goertzel(x, from, to, f) / 10) * f;
    return 10 * Math.log10(power + 1e-20);
  });
  const top = Math.max(...bands);
  return bands.map((b) => Math.round(b - top)).join(' ');
}

/** In-place radix-2 FFT of (re, im), length a power of two. */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const wr = Math.cos(step * k);
        const wi = Math.sin(step * k);
        const a = start + k;
        const b = a + size / 2;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

const WELCH = 8192;
/** Welch power spectrum (Hann, 50 % overlap): power per FFT bin of width SR / WELCH. */
function powerSpectrum(x, from, to) {
  const power = new Float64Array(WELCH / 2);
  let frames = 0;
  for (let start = from; start + WELCH <= to; start += WELCH / 2, frames++) {
    const re = new Float64Array(WELCH);
    const im = new Float64Array(WELCH);
    for (let i = 0; i < WELCH; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WELCH));
    fft(re, im);
    for (let k = 0; k < WELCH / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k];
  }
  return power.map((p) => p / Math.max(1, frames));
}

const binHz = SR / WELCH;
/** Power in [lo, hi) Hz, optionally weighted by a magnitude-squared response weight(f). */
function bandPower(spectrum, lo, hi, weight = () => 1) {
  let sum = 0;
  for (let k = Math.max(1, Math.ceil(lo / binHz)); k < Math.min(spectrum.length, hi / binHz); k++) sum += spectrum[k] * weight(k * binHz);
  return sum;
}
const dbRatio = (a, b) => 10 * Math.log10((a + 1e-30) / (b + 1e-30));
// Small laptop speakers: nothing much below ~200 Hz (4th-order high-pass) and a soft top end.
const laptopSpeaker = (f) => (f / 200) ** 8 / (1 + (f / 200) ** 8) / (1 + (f / 9000) ** 4);

/**
 * Timbre features compared against recordings of naturally aspirated flat-six race engines:
 * the 1-2 kHz mechanical/exhaust texture and the 1.5-4 kHz rasp, both re the full-band level,
 * and how much level survives playback on a laptop speaker.
 */
function timbre(x, from, to) {
  const spectrum = powerSpectrum(x, from, to);
  const total = bandPower(spectrum, 20, 16000);
  // Welch power per bin of a Hann-windowed frame, back to mean-square signal units (dBFS).
  const toMeanSquare = 1 / (WELCH * WELCH * 0.375 / 2);
  return {
    texture1to2kDb: dbRatio(bandPower(spectrum, 1000, 2000), total),
    rasp1k5to4kDb: dbRatio(bandPower(spectrum, 1500, 4000), total),
    raspLevelDbfs: 10 * Math.log10(bandPower(spectrum, 1500, 4000) * toMeanSquare + 1e-20),
    laptopDb: dbRatio(bandPower(spectrum, 20, 16000, laptopSpeaker), total),
  };
}

/** 2nd-order Butterworth high-pass (RBJ), for isolating transients. */
function highpass(x, frequency) {
  const w = (2 * Math.PI * frequency) / SR;
  const alpha = Math.sin(w) / Math.SQRT2;
  const c = Math.cos(w);
  const a0 = 1 + alpha;
  const [b0, b1, b2, a1, a2] = [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - alpha) / a0];
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    y[i] = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y[i];
  }
  return y;
}

/** Peak of x in [from, to) against its RMS over [refFrom, refTo), in dB. */
function crestDb(x, from, to, refFrom, refTo) {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(x[i]));
  return 20 * Math.log10(p + 1e-12) - rmsDb(x, refFrom, refTo);
}

/**
 * Afterfire count: 2 ms windows of the >4 kHz signal (the crack of a pop) whose peak stands 4x (12 dB) above the
 * median window, at least 20 ms apart.
 */
function countPops(x, from, to) {
  const bright = highpass(x, 4000);
  const win = Math.round(SR * 0.002);
  const peaks = [];
  for (let i = from; i + win <= to; i += win) {
    let p = 0;
    for (let j = i; j < i + win; j++) p = Math.max(p, Math.abs(bright[j]));
    peaks.push(p);
  }
  const median = [...peaks].sort((a, b) => a - b)[peaks.length >> 1];
  let count = 0;
  let last = -Infinity;
  peaks.forEach((p, k) => {
    if (p > 4 * median && k - last >= 10) {
      count++;
      last = k;
    }
  });
  return count;
}

const fmt = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : String(v));
const report = {};

// ---- 1. Steady points: firing-order structure, level and brightness ----------------------
const steady = [];
for (const [rpm, load, throttle] of [
  [950, 0, 0],
  [2500, 0.3, 0.3],
  [2500, 1, 1],
  [4500, 1, 1],
  [6500, 1, 1],
  [8500, 1, 1],
  [6500, 0, 0],
]) {
  const { out } = render(2, () => ({ rpm, maxRpm: 9500, throttle, load, shifting: false }), 7);
  const from = SR / 2;
  const to = out.length;
  const f3 = firingFrequency(rpm);
  const order = (o) => goertzel(out, from, to, (rpm / 60) * o);
  // Off-order probes sit between the half orders, where no engine energy should be.
  const offOrder = Math.max(order(2.75), order(3.25), order(1.25));
  const row = {
    rpm,
    load,
    firingHz: fmt(f3),
    rmsDb: fmt(rmsDb(out, from, to)),
    'o0.5': fmt(order(0.5) - order(3)),
    'o1.5': fmt(order(1.5) - order(3)),
    o3: 0,
    o6: fmt(order(6) - order(3)),
    o9: fmt(order(9) - order(3)),
    'o3-vs-offorder dB': fmt(order(3) - offOrder),
    centroidHz: fmt(spectralCentroid(out, from, to), 0),
    'octaves 63..8k': octaveBands(out, from, to),
    clickRatio: fmt(clickRatio(out, from), 2),
  };
  const features = timbre(out, from, to);
  row['1-2kHz dB'] = fmt(features.texture1to2kDb);
  row['rasp 1.5-4kHz dB'] = fmt(features.rasp1k5to4kDb);
  row['rasp dBFS'] = fmt(features.raspLevelDbfs);
  row['laptop dB'] = fmt(features.laptopDb);
  row._features = features;
  steady.push(row);
  writeWav(`steady-${rpm}rpm-load${load}.wav`, out);
}
report.steady = steady;

// ---- 2. Full-load sweep: level must change smoothly with rpm --------------------------------
{
  const seconds = 8;
  const { out } = render(seconds, (t) => ({ rpm: 1500 + (8800 - 1500) * (t / seconds), maxRpm: 9500, throttle: 1, load: 1, shifting: false }), 3);
  writeWav('sweep-1500-8800-full-load.wav', out);
  const win = Math.round(SR * 0.1);
  const levels = [];
  for (let i = SR / 4; i + win <= out.length; i += win) levels.push(rmsDb(out, i, i + win));
  let maxStep = 0;
  for (let i = 1; i < levels.length; i++) maxStep = Math.max(maxStep, Math.abs(levels[i] - levels[i - 1]));
  report.sweep = {
    levelRangeDb: fmt(Math.max(...levels) - Math.min(...levels)),
    firstDb: fmt(levels[0]),
    lastDb: fmt(levels.at(-1)),
    maxStepPer100msDb: fmt(maxStep),
    clickRatio: fmt(clickRatio(out, SR / 4), 2),
    peak: fmt(peakOf(out), 3),
  };
}

// ---- 3. The real vehicle: full-throttle launch through the gears, then lift and coast --------
{
  const car = createVehicle(0, 0, 0);
  const tracker = createAudioStateTracker();
  const seconds = 16;
  let lastT = -FRAME;
  let state = null;
  const { out, trace } = render(
    seconds,
    (t) => {
      const controls = t < 11 ? { throttle: 1, brake: 0, steer: 0, handbrake: false } : { throttle: 0, brake: t > 13.5 ? 0.6 : 0, steer: 0, handbrake: false };
      if (t < 1) controls.throttle = 0; // idle first
      stepVehicle(car, controls, t - lastT, 1);
      lastT = t;
      state = tracker.update(car, controls, { grip: 1 });
      return state;
    },
    11,
  );
  writeWav('vehicle-launch-shifts-lift.wav', out);

  // Upshifts: gear increments in the trace. Measure the cut dip and the firing-frequency drop.
  const shifts = [];
  for (let i = 1; i < trace.length; i++) {
    if (trace[i].gear > trace[i - 1].gear && trace[i - 1].gear >= 1) {
      const t = trace[i].t;
      const before = trace.findLast((p) => p.t < t - 0.12);
      const after = trace.find((p) => p.t > t + 0.15);
      const at = (s) => Math.round(s * SR);
      const preDb = rmsDb(out, at(t - 0.2), at(t - 0.1));
      // The cut starts at the beginning of the shift, about half a shift before the gear changes.
      let dipDb = Infinity;
      for (let s = t - 0.12; s < t + 0.08; s += 0.005) dipDb = Math.min(dipDb, rmsDb(out, at(s), at(s + 0.02)));
      // Peak search for the firing tone around the expected frequency before and after.
      const peakNear = (rpm, s) => {
        let best = -Infinity;
        let bestF = 0;
        for (let f = firingFrequency(rpm) * 0.85; f < firingFrequency(rpm) * 1.15; f += 1) {
          const p = goertzel(out, at(s), at(s + 0.08), f);
          if (p > best) {
            best = p;
            bestF = f;
          }
        }
        return bestF;
      };
      shifts.push({
        gear: `${trace[i - 1].gear}->${trace[i].gear}`,
        t: fmt(t, 2),
        rpmBefore: Math.round(before.rpm),
        rpmAfter: Math.round(after.rpm),
        firingHzBefore: fmt(peakNear(before.rpm, before.t), 0),
        expectedBefore: fmt(firingFrequency(before.rpm), 0),
        firingHzAfter: fmt(peakNear(after.rpm, after.t), 0),
        expectedAfter: fmt(firingFrequency(after.rpm), 0),
        cutDipDb: fmt(dipDb - preDb),
      });
    }
  }
  report.vehicleShifts = shifts;
  // Upshift cracks: the >1 kHz peak in the 120 ms after the ignition cut starts, against the
  // >1 kHz level of the pull just before it.
  const bright = highpass(out, 1000);
  const at = (s) => Math.round(s * SR);
  report.upshiftCracks = [];
  for (let i = 1; i < trace.length; i++) {
    if (trace[i].cut && !trace[i - 1].cut) {
      const t = trace[i].t;
      report.upshiftCracks.push({ t: fmt(t, 2), rpm: Math.round(trace[i].rpm), crackDb: fmt(crestDb(bright, at(t), at(t + 0.12), at(t - 0.25), at(t - 0.05))) });
    }
  }
  report.vehicleLaunch = { clickRatio: fmt(clickRatio(out, SR / 2), 2), peak: fmt(peakOf(out), 3) };
}

// ---- 3b. A brisk part-throttle pull: the gearbox shifts earlier, and those upshifts crack too --
{
  const car = createVehicle(0, 0, 0);
  const tracker = createAudioStateTracker();
  let lastT = -FRAME;
  const { out, trace } = render(
    9,
    (t) => {
      const controls = { throttle: 0.65, brake: 0, steer: 0, handbrake: false };
      stepVehicle(car, controls, t - lastT, 1);
      lastT = t;
      return tracker.update(car, controls, { grip: 1 });
    },
    13,
  );
  writeWav('vehicle-part-throttle-shifts.wav', out);
  const bright = highpass(out, 1000);
  const at = (s) => Math.round(s * SR);
  for (let i = 1; i < trace.length; i++) {
    if (trace[i].cut && !trace[i - 1].cut) {
      const t = trace[i].t;
      report.upshiftCracks.push({ t: fmt(t, 2), rpm: Math.round(trace[i].rpm), throttle: 0.65, crackDb: fmt(crestDb(bright, at(t), at(t + 0.12), at(t - 0.25), at(t - 0.05))) });
    }
  }
}

// ---- 4. Limiter and overrun -----------------------------------------------------------------
{
  const { out } = render(2, () => ({ rpm: 9000, maxRpm: 9500, throttle: 1, load: 1, shifting: false, limiter: true }), 5);
  writeWav('limiter-9000.wav', out);
  const win = Math.round(SR * 0.005);
  const levels = [];
  for (let i = SR / 2; i + win <= out.length; i += win) levels.push(rmsDb(out, i, i + win));
  // Stutter rate: the strongest 5-40 Hz component of the 5 ms level envelope.
  const envelope = levels.map((l) => 10 ** (l / 20));
  const mean = envelope.reduce((a, b) => a + b) / envelope.length;
  let stutterHz = 0;
  let best = 0;
  for (let f = 5; f <= 40; f += 0.25) {
    let re = 0;
    let im = 0;
    envelope.forEach((e, k) => {
      re += (e - mean) * Math.cos((2 * Math.PI * f * k) / 200);
      im += (e - mean) * Math.sin((2 * Math.PI * f * k) / 200);
    });
    if (re * re + im * im > best) {
      best = re * re + im * im;
      stutterHz = f;
    }
  }
  report.limiter = {
    envelopeSwingDb: fmt(Math.max(...levels) - Math.min(...levels)),
    stutterHz: fmt(stutterHz),
    popsPerSecond: fmt(countPops(out, SR / 2, out.length) / ((out.length - SR / 2) / SR)),
  };

  const lift = render(3, (t) => ({ rpm: t < 0.5 ? 8200 : Math.max(3000, 8200 - (t - 0.5) * 2200), maxRpm: 9500, throttle: t < 0.5 ? 1 : 0, load: t < 0.5 ? 1 : 0, shifting: false }), 9).out;
  writeWav('lift-off-overrun.wav', lift);
  const at = (s) => Math.round(s * SR);
  report.overrun = {
    clickRatio: fmt(clickRatio(lift, SR / 4), 2),
    peak: fmt(peakOf(lift), 3),
    popsFirstSecond: countPops(lift, at(0.5), at(1.5)),
    popsLater: countPops(lift, at(1.5), lift.length),
  };
}

// ---- 4b. Perspective: the onboard (hood) camera against the chase camera at 6500 rpm ---------
{
  const pull = () => ({ rpm: 6500, maxRpm: 9500, throttle: 1, load: 1, shifting: false });
  const views = {};
  for (const view of ['chase', 'far', 'hood', 'bumper']) {
    const { out } = render(2, pull, 7, view);
    if (view === 'hood') writeWav('steady-6500rpm-load1-hood.wav', out);
    views[view] = { rmsDb: fmt(rmsDb(out, SR / 2, out.length)), centroidHz: fmt(spectralCentroid(out, SR / 2, out.length), 0), 'octaves 63..8k': octaveBands(out, SR / 2, out.length) };
  }
  report.perspective = views;
}

// ---- 5. CPU cost (synth and voicing, as the worklet runs them) ------------------------------
function cpuPercent(layout, rpm, maxRpm) {
  const synth = new EngineSynth(SR, layout, 1);
  const voicing = new EngineVoicing(SR);
  const exhaust = new Float32Array(BLOCK);
  const bay = new Float32Array(BLOCK);
  const params = { rpm, maxRpm, load: 1, throttle: 1, cut: 0, limiter: 0, overrun: 0.3, spool: 1, speed: 60 };
  const seconds = 0.1;
  let best = Infinity;
  // The quickest of many short runs: the others were interrupted by whatever else the machine does.
  for (let run = 0; run < 150; run++) {
    const start = process.hrtime.bigint();
    for (let b = 0; b < (seconds * SR) / BLOCK; b++) {
      synth.render(params, exhaust, bay);
      voicing.process(exhaust, bay);
    }
    best = Math.min(best, Number(process.hrtime.bigint() - start) / 1e9);
  }
  return (best / seconds) * 100;
}
report.cpu = { percentOfOneCore: fmt(cpuPercent(ENGINE_LAYOUTS.flatSix, 7000, 9500), 2) };

// ---- 6. Targets from recordings of high-revving naturally aspirated flat-six race engines -----
{
  const point = (rpm, load) => steady.find((r) => r.rpm === rpm && r.load === load)._features;
  const idle = point(950, 0);
  const raspFull = [2500, 4500, 6500, 8500].map((rpm) => point(rpm, 1).raspLevelDbfs);
  const raspShare = point(8500, 1).rasp1k5to4kDb;
  const raspLoadGain = point(6500, 1).raspLevelDbfs - point(6500, 0).raspLevelDbfs;
  const cracks = report.upshiftCracks.filter((c) => c.rpm > 5500).map((c) => Number(c.crackDb));
  const check = (ok, value) => `${ok ? 'PASS' : 'FAIL'} (${value})`;
  report.targets = {
    'idle 1-2 kHz texture >= -20 dB': check(idle.texture1to2kDb >= -20, fmt(idle.texture1to2kDb)),
    'rasp level (dBFS) rises with rpm at full load': check(raspFull.every((v, i) => i === 0 || v > raspFull[i - 1]), raspFull.map((v) => fmt(v)).join(' ')),
    'rasp share at 8500 rpm full load >= -8 dB': check(raspShare >= -8, fmt(raspShare)),
    'rasp level rises with load at 6500 rpm >= 10 dB': check(raspLoadGain >= 10, fmt(raspLoadGain)),
    'laptop speaker keeps >= -8 dB everywhere': check(steady.every((r) => r._features.laptopDb >= -8), steady.map((r) => fmt(r._features.laptopDb)).join(' ')),
    'upshift crack >= 9 dB above 5500 rpm': check(cracks.length > 0 && cracks.every((c) => c >= 9), cracks.join(' ')),
    'limiter stutters at 10-20 Hz, >= 10 dB deep': check(Number(report.limiter.stutterHz) >= 10 && Number(report.limiter.stutterHz) <= 20 && Number(report.limiter.envelopeSwingDb) >= 10, `${report.limiter.stutterHz} Hz, ${report.limiter.envelopeSwingDb} dB`),
    'lift-off pops then a sparser burble': check(report.overrun.popsFirstSecond >= 4 && report.overrun.popsLater < report.overrun.popsFirstSecond, `${report.overrun.popsFirstSecond} then ${report.overrun.popsLater}`),
  };
}

for (const row of steady) delete row._features;
console.log(JSON.stringify(report, null, 1));

// ---- 7. Every car: how its engine differs, and that none clips, clicks or costs too much --------
const garage = {};
for (const [id, spec] of Object.entries(CAR_SPECS)) {
  const layout = ENGINE_LAYOUTS[spec.engine];
  // No cylinders, no firing order.
  if (layout.isElectric) continue;
  const steadyAt = (rpm, load, seconds = 1.5) =>
    render(seconds, () => ({ rpm, maxRpm: spec.maxRpm, throttle: load, load, shifting: false, engine: spec.engine, spool: spec.turbo ? load : 0, speed: load ? 50 : 0 }), 7, 'chase', layout).out;
  const pull = steadyAt(spec.redline * 0.9, 1);
  const cruise = steadyAt(spec.redline * 0.4, 0.4);
  const idle = steadyAt(spec.idleRpm, 0);
  const from = SR / 2;
  const firing = layout.banks.length / 2;
  const orders = (signal, rpm) =>
    Array.from({ length: 2 * firing + 1 }, (_, k) => (k + 1) / 2)
      .map((order) => ({ order, level: goertzel(signal, from, signal.length, (rpm / 60) * order) }))
      .sort((a, b) => b.level - a.level);
  const loudest = (list) => list.slice(0, 3).map(({ order, level }) => `${order} (${fmt(level - list[0].level, 0)})`).join(' ');
  const car = createVehicle(0, 0, 0, spec);
  const tracker = createAudioStateTracker();
  let lastT = -FRAME;
  const launch = render(
    12,
    (t) => {
      const controls = { throttle: t > 1 && t < 9 ? 1 : 0, brake: t > 10 ? 0.6 : 0, steer: 0, handbrake: false };
      stepVehicle(car, controls, t - lastT, 1);
      lastT = t;
      return tracker.update(car, controls, { grip: 1 });
    },
    11,
    'chase',
    layout,
  ).out;
  writeWav(`car-${id}.wav`, launch);
  garage[id] = {
    engine: spec.engine,
    'firing order': firing,
    'loudest orders, pull': loudest(orders(pull, spec.redline * 0.9)),
    'loudest, cruise': loudest(orders(cruise, spec.redline * 0.4)),
    'pull dB': fmt(rmsDb(pull, from)),
    'cruise dB': fmt(rmsDb(cruise, from)),
    'idle dB': fmt(rmsDb(idle, from)),
    'centroid Hz pull/cruise/idle': [pull, cruise, idle].map((x) => fmt(spectralCentroid(x, from, x.length), 0)).join('/'),
    'launch peak': fmt(peakOf(launch), 2),
    'launch click': fmt(clickRatio(launch, SR / 4), 2),
    'cpu %': fmt(cpuPercent(layout, spec.redline * 0.9, spec.maxRpm), 2),
  };
}
console.table(garage);
console.log(`WAV files in ${outDir}`);

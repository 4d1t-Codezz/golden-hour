// AudioWorklet engine voice. One wavetable holds a single four-stroke cycle built from the
// order stack in engineModel.js; it is replayed at rpm / 120 Hz with per-cycle timing jitter,
// per-firing amplitude variation and firing-synchronous combustion noise, so the result has
// the slightly irregular texture of a real engine rather than a steady synth tone.
//
// Output channel 0: engine (exhaust) voice. Channel 1: overrun pops and shift cracks, kept
// separate so the main thread can filter them differently.

import { MAX_HARMONICS, harmonicCount, orderLevels, rpmFraction, createRandom } from './engineModel.js';

// Power of two, comfortably above twice MAX_HARMONICS so the table itself never aliases.
const TABLE_SIZE = 1024;
const TABLE_MASK = TABLE_SIZE - 1;
const FIRINGS_PER_CYCLE = 6;
// Rebuilding the table is the only expensive step, so it runs at most this often (in blocks)
// and only when the timbre inputs have moved noticeably.
const REBUILD_INTERVAL_BLOCKS = 6;
const LIMITER_HZ = 17;

class FlatSixEngine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 900, minValue: 0, maxValue: 14000, automationRate: 'k-rate' },
      { name: 'maxRpm', defaultValue: 9000, minValue: 1000, maxValue: 14000, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      // Ignition cut (gear shifts); the limiter adds its own cut on top.
      { name: 'cut', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'limiter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      // Probability of a pop on each firing event.
      { name: 'overrun', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.random = createRandom(0x5eed);
    this.sine = new Float32Array(TABLE_SIZE);
    for (let i = 0; i < TABLE_SIZE; i++) this.sine[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);
    // Fixed random partial phases spread each cycle's energy out: in-phase partials would sum to
    // one hard spike with a crest factor that the limiter downstream would audibly squash.
    this.phaseOffsets = new Uint16Array(MAX_HARMONICS);
    for (let k = 0; k < MAX_HARMONICS; k++) this.phaseOffsets[k] = Math.floor(this.random() * TABLE_SIZE);
    this.levels = new Float32Array(MAX_HARMONICS);
    // One extra sample so linear interpolation can read index + 1 without wrapping.
    this.tables = [new Float32Array(TABLE_SIZE + 1), new Float32Array(TABLE_SIZE + 1)];
    this.active = 0;
    this.fade = 1;
    this.blocksSinceBuild = REBUILD_INTERVAL_BLOCKS;
    this.builtRpm = -1;
    this.builtLoad = -1;

    this.phase = 0;
    this.cycleRate = 1;
    this.slotGains = new Float32Array(FIRINGS_PER_CYCLE + 1).fill(1);
    this.lastSlot = 0;
    this.noiseLow = 0;
    this.cutSmooth = 0;
    this.limiterPhase = 0;
    this.popEnvelope = 0;
    this.popDecay = 0.99;
    this.popLow = 0;
    this.pendingCrack = 0;

    this.port.onmessage = (event) => {
      if (event.data?.type === 'crack') this.pendingCrack = Math.max(this.pendingCrack, event.data.amount ?? 1);
    };
    this.buildTable(900, 0, 9000);
    this.fade = 1;
  }

  buildTable(rpm, load, maxRpm) {
    const count = harmonicCount(rpm, sampleRate);
    orderLevels({ rpm, load, maxRpm }, count, this.levels);
    const target = this.tables[1 - this.active];
    target.fill(0);
    const { sine, levels, phaseOffsets } = this;
    for (let k = 1; k <= count; k++) {
      const amplitude = levels[k - 1] * 0.3;
      if (amplitude < 1e-5) continue;
      const offset = phaseOffsets[k - 1];
      for (let i = 0; i < TABLE_SIZE; i++) target[i] += amplitude * sine[(k * i + offset) & TABLE_MASK];
    }
    target[TABLE_SIZE] = target[0];
    this.active = 1 - this.active;
    this.fade = 0;
    this.builtRpm = rpm;
    this.builtLoad = load;
    this.blocksSinceBuild = 0;
  }

  startCycle(rpmFrac) {
    // Real combustion is never perfectly periodic, and least of all at idle.
    const spread = 0.004 + 0.012 * (1 - rpmFrac);
    this.cycleRate = 1 + (this.random() + this.random() - 1) * spread;
    this.slotGains[0] = this.slotGains[FIRINGS_PER_CYCLE];
    const amplitudeSpread = 0.05 + 0.1 * (1 - rpmFrac);
    for (let i = 1; i <= FIRINGS_PER_CYCLE; i++) this.slotGains[i] = 1 + (this.random() * 2 - 1) * amplitudeSpread;
  }

  triggerPop(amount) {
    if (amount * (0.4 + 0.6 * this.random()) < this.popEnvelope) return;
    this.popEnvelope = amount * (0.5 + 0.5 * this.random());
    // Short sharp cracks and longer bassy bangs: decay time 3-14 ms.
    const decaySeconds = 0.003 + 0.011 * this.random();
    this.popDecay = Math.exp(-1 / (decaySeconds * sampleRate));
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const engineOut = output[0];
    const popOut = output[1] ?? output[0];
    const frames = engineOut.length;

    const maxRpm = parameters.maxRpm[0];
    const load = parameters.load[0];
    const limiterOn = parameters.limiter[0] > 0.5;
    let rpm = parameters.rpm[0];

    // Limiter bounce: the ignition is cut and restored at ~17 Hz while the revs saw around
    // the redline, which is what makes the characteristic stutter.
    let limiterCut = 0;
    if (limiterOn) {
      this.limiterPhase = (this.limiterPhase + (LIMITER_HZ * frames) / sampleRate) % 1;
      limiterCut = this.limiterPhase < 0.45 ? 1 : 0;
      rpm *= 1 - 0.025 * Math.sin(this.limiterPhase * 2 * Math.PI);
    } else this.limiterPhase = 0;
    const cutTarget = Math.max(parameters.cut[0], limiterCut);
    const rpmFrac = rpmFraction(rpm, maxRpm);
    const effectiveLoad = load * (1 - cutTarget);

    this.blocksSinceBuild++;
    if (
      this.blocksSinceBuild >= REBUILD_INTERVAL_BLOCKS &&
      (Math.abs(rpm - this.builtRpm) > this.builtRpm * 0.01 + 5 || Math.abs(effectiveLoad - this.builtLoad) > 0.03)
    ) {
      this.buildTable(rpm, effectiveLoad, maxRpm);
    }

    const current = this.tables[this.active];
    const previous = this.tables[1 - this.active];
    const baseIncrement = ((rpm / 120) * TABLE_SIZE) / sampleRate;
    const fadeStep = 1 / frames;
    // Combustion roar grows with load; a cut engine has no combustion at all.
    const noiseLevel = 0.05 + 0.16 * load * (0.4 + 0.6 * rpmFrac);
    const noiseSmoothing = 0.25 + 0.5 * rpmFrac;
    let overrun = parameters.overrun[0];
    if (cutTarget > 0.5) overrun = Math.max(overrun, limiterOn ? 0.18 : 0.05);

    for (let i = 0; i < frames; i++) {
      this.phase += baseIncrement * this.cycleRate;
      if (this.phase >= TABLE_SIZE) {
        this.phase -= TABLE_SIZE;
        this.startCycle(rpmFrac);
      }
      const index = this.phase | 0;
      const frac = this.phase - index;
      let tone = current[index] + (current[index + 1] - current[index]) * frac;
      if (this.fade < 1) {
        const old = previous[index] + (previous[index + 1] - previous[index]) * frac;
        tone = old + (tone - old) * this.fade;
        this.fade = Math.min(1, this.fade + fadeStep);
      }

      const slotPosition = (this.phase / TABLE_SIZE) * FIRINGS_PER_CYCLE;
      const slot = slotPosition | 0;
      const slotFrac = slotPosition - slot;
      const firingGain = this.slotGains[slot] + (this.slotGains[slot + 1] - this.slotGains[slot]) * slotFrac;

      if (slot !== this.lastSlot) {
        this.lastSlot = slot;
        if (this.pendingCrack > 0) {
          this.triggerPop(this.pendingCrack);
          this.pendingCrack = 0;
        } else if (overrun > 0 && this.random() < overrun * 0.3) {
          this.triggerPop(0.35 + 0.65 * this.random());
        }
      }

      // Each firing is a burst of broadband noise that decays before the next one.
      const burst = Math.exp(-slotFrac * 5);
      this.noiseLow += ((this.random() * 2 - 1) * burst * noiseLevel - this.noiseLow) * noiseSmoothing;

      this.cutSmooth += (cutTarget - this.cutSmooth) * 0.004;
      engineOut[i] = (tone * firingGain + this.noiseLow) * (1 - 0.82 * this.cutSmooth);

      // Pops: white noise through a gentle low-pass so they crack rather than hiss.
      this.popLow += ((this.random() * 2 - 1) * this.popEnvelope - this.popLow) * 0.55;
      this.popEnvelope *= this.popDecay;
      popOut[i] = this.popLow;
    }
    return true;
  }
}

registerProcessor('flat-six-engine', FlatSixEngine);

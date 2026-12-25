// Physically modelled engine, sample by sample, built from a layout (engineLayouts.js). Plain JS
// with no Web Audio dependency, so the audio worklet (engineWorklet.js) wraps it and node tests
// render it directly.
//
// Signal flow:
//   crank angle -> per-cylinder valve events (engineModel.cycleEvents)
//   exhaust blowdown pulses -> left / right bank header waveguides -> three-port collector
//     junction -> collector pipe -> open end (partial reflection) -> muffler -> exhaust out
//     -> shock steepening at the tailpipe (the 1.5-4 kHz rasp)
//   intake suction pulses -> runner waveguide -> throttle body (reflection set by the plate)
//     -> airbox -> intake out, plus valvetrain ticks, block clatter, gearbox whine and, where the
//     layout has them, turbocharger whistle and blow-off and electric motor whine (the bay)
// Overrun afterfires are injected into the collector, so they ring through the same pipes.
//
// Every excitation is a smooth pulse or a resonator impulse response well below Nyquist, and
// every pipe is a lossy, passive waveguide, so the output cannot alias or run away.

import {
  cycleEvents,
  EVENT_EXHAUST,
  EVENT_INTAKE,
  rpmFraction,
  combustionLoad,
  exhaustPulse,
  intakePulse,
  combustionVariation,
  timingScatter,
  cylinderBalance,
  throttleReflection,
  exhaustCutoff,
  firingFrequency,
  outputGain,
  gearWhine,
  superchargerWhine,
  turboWhistle,
  motorWhine,
  EXHAUST_SOUND_SPEED,
  INTAKE_SOUND_SPEED,
  pipeDelaySamples,
  createRandom,
} from './engineModel.js';
import { DEFAULT_LAYOUT } from './engineLayouts.js';

const TAU = 2 * Math.PI;
// Limiter: the ECU cuts and restores the sparks in bursts at about this rate, never quite
// regularly because the revs it reacts to bounce.
const LIMITER_HZ = 15;
const LIMITER_JITTER = 0.2;
// Share of each limiter period with the sparks cut.
const LIMITER_DUTY = 0.45;
// Lean burns per exhaust event on the overrun (scaled by the overrun intensity): the burble.
const BURBLE_CHANCE = 0.3;
// Afterfire chance per event on the overrun, and when a cylinder re-fires after a spark cut and
// lights the unburnt mixture it pushed into the hot pipe.
const OVERRUN_POP_CHANCE = 0.05;
const REFIRE_POP_CHANCE = 0.45;
// Shock steepening: rasp drive per unit of flow (see the tailpipe stage in render()).
const RASP_DRIVE = 90;
const RASP_SATURATION = 0.7;
// Afterfires are bangs: on the overrun they stand well above the quiet, motored engine.
const POP_LEVEL = 1.2;
// Ignored pulse tails: below this envelope a pulse is retired.
const ENVELOPE_FLOOR = 1e-3;
// Balance of the exhaust and the intake; engineModel.outputGain() levels the exhaust's resonances.
const EXHAUST_TRIM = 0.42;
const INTAKE_TRIM = 0.25;
// The level follows the pedal this quickly, too fast to hear and too slow to click.
const GAIN_SECONDS = 0.03;
const BLOW_OFF_LEVEL = 3;
// A compressor swallows far more air than an engine draws by itself: how much louder the intake rushes for it.
const BOOST_RUSH = 60;
// Blow-off: lifting off this far with the compressors spun up this much vents the boost.
const BLOW_OFF_THROTTLE = 0.15;
const BLOW_OFF_SPOOL = 0.35;
const BLOW_OFF_SECONDS = 0.11;
// The vented air chuffs back through the slowing compressor.
const BLOW_OFF_FLUTTER_HZ = 27;
// Without a valve all of it has to go back that way: separate chuffs, for this much longer.
const SURGE_LENGTH = 1.6;

// An engine without a turbocharger or motors has silent ones. Every layout then takes the same path
// through render(): branches that only some engines reach made V8 discard its compiled code again
// at every block, at five times the cost.
const NO_TURBO = { whistle: [0, 0], level: 0, blowOff: 0, surge: 0 };
const NO_MOTORS = { hzPerSpeed: 0, level: 0 };

/** An oscillator phase that has advanced by less than one turn, back in 0..1. */
const wrapPhase = (phase) => (phase >= 1 ? phase - 1 : phase);
/** A sine drawn with parabolas: its 3 % of third harmonic suits a whine, at a fraction of the cost. */
const roughSine = (phase) => (2 * phase - 1) * (4 - 4 * Math.abs(2 * phase - 1));
const onePole = (hz, sampleRate) => 1 - Math.exp((-TAU * hz) / sampleRate);

/** Transposed direct-form II biquad with RBJ cookbook designs. */
export class Biquad {
  constructor() {
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.z1 = 0;
    this.z2 = 0;
  }

  set(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  lowpass(frequency, q, sampleRate) {
    const w = (TAU * frequency) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const c = Math.cos(w);
    this.set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + alpha, -2 * c, 1 - alpha);
  }

  highpass(frequency, q, sampleRate) {
    const w = (TAU * frequency) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const c = Math.cos(w);
    this.set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + alpha, -2 * c, 1 - alpha);
  }

  peaking(frequency, q, gainDb, sampleRate) {
    const w = (TAU * frequency) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const c = Math.cos(w);
    const a = 10 ** (gainDb / 40);
    this.set(1 + alpha * a, -2 * c, 1 - alpha * a, 1 + alpha / a, -2 * c, 1 - alpha / a);
  }

  bandpass(frequency, q, sampleRate) {
    const w = (TAU * frequency) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const c = Math.cos(w);
    this.set(alpha, 0, -alpha, 1 + alpha, -2 * c, 1 - alpha);
  }

  allpass(frequency, q, sampleRate) {
    const w = (TAU * frequency) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const c = Math.cos(w);
    this.set(1 - alpha, -2 * c, 1 + alpha, 1 + alpha, -2 * c, 1 - alpha);
  }

  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/** A pipe: one delay line per travel direction, sharing a ring index. */
class Pipe {
  constructor(length) {
    this.length = length;
    this.forward = new Float32Array(length);
    this.backward = new Float32Array(length);
    this.index = 0;
  }

  /** Wave arriving at the far end (travelling forward). */
  get forwardOut() {
    return this.forward[this.index];
  }

  /** Wave arriving back at the near end. */
  get backwardOut() {
    return this.backward[this.index];
  }

  write(forwardIn, backwardIn) {
    this.forward[this.index] = forwardIn;
    this.backward[this.index] = backwardIn;
    if (++this.index === this.length) this.index = 0;
  }
}

/** One smooth pulse per cylinder slot: raised-cosine attack, exponential decay, optional start delay. */
class PulseBank {
  constructor(count) {
    this.time = new Float64Array(count);
    this.amplitude = new Float32Array(count);
    this.attack = new Float32Array(count);
    this.decay = new Float32Array(count);
    this.envelope = new Float32Array(count);
    this.active = new Uint8Array(count);
  }

  trigger(slot, amplitude, attack, decaySeconds, delay, sampleRate) {
    this.time[slot] = -delay;
    this.amplitude[slot] = amplitude;
    this.attack[slot] = attack;
    this.decay[slot] = Math.exp(-1 / (decaySeconds * sampleRate));
    this.envelope[slot] = 0;
    this.active[slot] = 1;
  }

  /** Advances one slot by dt and returns its current value. */
  next(slot, dt) {
    const t = this.time[slot];
    this.time[slot] = t + dt;
    if (t < 0) return 0;
    const attack = this.attack[slot];
    if (t < attack) {
      // The decay starts from the attack's peak of 1.
      this.envelope[slot] = 1;
      return this.amplitude[slot] * (0.5 - 0.5 * Math.cos((Math.PI * t) / attack));
    }
    const envelope = this.envelope[slot];
    if (envelope < ENVELOPE_FLOOR) {
      this.active[slot] = 0;
      return 0;
    }
    this.envelope[slot] = envelope * this.decay[slot];
    return this.amplitude[slot] * envelope;
  }
}

export class EngineSynth {
  constructor(sampleRate, layout = DEFAULT_LAYOUT, seed = 0x5eed) {
    this.layout = { ...layout, turbo: { ...NO_TURBO, ...layout.turbo }, motors: layout.motors ?? NO_MOTORS };
    this.slots = layout.banks.length;
    this.sampleRate = sampleRate;
    this.dt = 1 / sampleRate;
    this.random = createRandom(seed);
    this.events = cycleEvents(layout);
    this.eventIndex = 0;
    this.theta = 0;
    this.rpm = layout.idleRpm;

    const exhaustDelay = (metres) => pipeDelaySamples(metres, sampleRate, EXHAUST_SOUND_SPEED);
    this.headers = [new Pipe(exhaustDelay(layout.pipes.leftHeader)), new Pipe(exhaustDelay(layout.pipes.rightHeader))];
    this.collector = new Pipe(exhaustDelay(layout.pipes.collector));
    this.runner = new Pipe(pipeDelaySamples(layout.pipes.intakeRunner, sampleRate, INTAKE_SOUND_SPEED));

    this.exhaustPulses = new PulseBank(this.slots);
    this.exhaustBank = new Uint8Array(this.slots);
    this.intakePulses = new PulseBank(this.slots);
    this.popPulse = new PulseBank(1);
    this.pendingCrack = 0;
    this.limiterCount = 0;
    this.limiterPeriod = 0;
    this.unburnt = 0;
    this.previousRadiated = 0;
    this.gain = outputGain(0, 0, this.layout);
    this.targetGain = this.gain;

    // Reflection losses: valves and walls absorb the highs of each round trip.
    this.portLoss = [0, 0];
    this.portCoefficient = onePole(2600, sampleRate);
    this.openEndLow = 0;
    this.openEndCoefficient = onePole(700, sampleRate);
    this.wallLow = 0;
    this.wallCoefficient = onePole(7000, sampleRate);
    this.runnerPortLow = 0;
    this.turbulence = [0, 0];
    this.turbulenceCoefficient = onePole(3500, sampleRate);
    // An afterfire's flame front roars rather than hisses: its noise is dull before the pipe...
    this.popNoise = 0;
    this.popNoiseCoefficient = onePole(2200, sampleRate);
    // ...and what leaves straight from the tailpipe is duller still.
    this.popLow = 0;
    this.popCoefficient = onePole(3800, sampleRate);

    // Muffler: a chamber resonance, a low-pass that opens with flow and the radiation high-pass.
    this.mufflerBody = new Biquad();
    this.mufflerBody.peaking(layout.muffler.body, 0.9, 5, sampleRate);
    this.mufflerTone = new Biquad();
    this.mufflerTone.lowpass(1500, 0.6, sampleRate);
    this.tailRadiation = new Biquad();
    this.tailRadiation.highpass(45, 0.7, sampleRate);

    this.airboxBody = new Biquad();
    this.airboxBody.peaking(layout.airbox, 1.2, 6, sampleRate);
    this.intakeRadiation = new Biquad();
    this.intakeRadiation.highpass(140, 0.7, sampleRate);
    this.intakeTone = new Biquad();
    this.intakeTone.lowpass(3200, 0.7, sampleRate);
    this.hissBand = new Biquad();
    this.hissBand.bandpass(1900, 0.9, sampleRate);
    // The rasp band: a band-pass for the 1.5-4 kHz howl and a low-pass so its spiky source
    // cannot step the output from one sample to the next.
    this.raspBand = new Biquad();
    this.raspBand.bandpass(layout.rasp.frequency, 0.8, sampleRate);
    this.raspTop = new Biquad();
    this.raspTop.lowpass(6500, 0.7, sampleRate);

    // Valvetrain: two plate-like resonances rung by each valve seating.
    this.tickResonators = [
      { frequency: 4300, decay: 0.0007, y1: 0, y2: 0, c1: 0, c2: 0 },
      { frequency: 6900, decay: 0.0004, y1: 0, y2: 0, c1: 0, c2: 0 },
    ];
    for (const r of this.tickResonators) {
      const radius = Math.exp(-1 / (r.decay * sampleRate));
      r.c1 = 2 * radius * Math.cos((TAU * r.frequency) / sampleRate);
      r.c2 = -radius * radius;
      r.gain = 1 - radius;
    }
    this.tickImpulse = 0;
    this.whinePhase = 0;
    this.superchargerPhase = 0;

    // Block and cam-cover clatter: low-Q panel modes rung by short noise bursts at every valve
    // seating, injector click and combustion knock. This is the 1-2 kHz texture of the idle.
    this.clatterModes = [new Biquad(), new Biquad(), new Biquad()];
    this.clatterModes[0].bandpass(1150, 3, sampleRate);
    this.clatterModes[1].bandpass(1650, 3.5, sampleRate);
    this.clatterModes[2].bandpass(2400, 3.5, sampleRate);
    this.clatterEnvelope = 0;
    this.clatterDecay = Math.exp(-1 / (0.0016 * sampleRate));

    this.whistlePhase = 0;
    this.motorPhase = 0;
    this.blowOff = 0;
    this.blowOffDecay = Math.exp(-1 / (BLOW_OFF_SECONDS * (1 + SURGE_LENGTH * this.layout.turbo.surge) * sampleRate));
    this.blowOffPhase = 0;
    this.blowOffBand = new Biquad();
    this.blowOffBand.bandpass(2300, 0.8, sampleRate);

    // Results of engineModel.js's functions, reused so that rendering allocates nothing.
    this.pulse = { attack: 0, decay: 0, amplitude: 0 };
    this.whistle = { frequency: 0, level: 0 };
    this.motor = { frequency: 0, level: 0 };
    this.state = { rpmFrac: 0, load: 0, throttle: 0, cut: 0, limiter: false, overrun: 0, maxRpm: 0 };
  }

  /** Queue a single exhaust crack (gear-shift ignition cut) for the next exhaust event. */
  crack(amount = 1) {
    this.pendingCrack = Math.max(this.pendingCrack, amount);
  }

  gaussian() {
    const r = this.random;
    return (r() + r() + r() - 1.5) * 2;
  }

  onExhaustEvent(event, late) {
    const { rpmFrac, maxRpm, cut, limiter, overrun } = this.state;
    const { layout, rpm } = this;
    let ignition = 1 - cut;
    if (limiter) {
      if (this.limiterCount >= this.limiterPeriod) {
        this.limiterCount = 0;
        const jitter = 1 + LIMITER_JITTER * (2 * this.random() - 1);
        this.limiterPeriod = Math.max(4, Math.round((firingFrequency(rpm, layout) / LIMITER_HZ) * jitter));
      }
      if (this.limiterCount++ < this.limiterPeriod * LIMITER_DUTY) ignition = 0;
    } else {
      this.limiterCount = 0;
      this.limiterPeriod = 0;
    }

    let load = combustionLoad(rpm, this.state.load, layout) * ignition;
    // Overrun burble: with the fuel cut, a few cylinders still catch the lean mixture left in
    // their ports and fire weakly and irregularly.
    if (overrun > 0 && ignition > 0 && this.random() < overrun * BURBLE_CHANCE) load = Math.max(load, 0.1 + 0.3 * this.random());
    this.clatterImpulse(0.25 + 0.75 * load);
    const pulse = exhaustPulse(rpm, load, maxRpm, layout, this.pulse);
    const variation = 1 + this.gaussian() * combustionVariation(rpmFrac, load, layout);
    const amplitude = pulse.amplitude * cylinderBalance(event.slot, rpmFrac, layout) * Math.max(0.2, variation) * layout.bankLevel[event.bank];
    const travel = layout.primaries ? layout.primaries[event.slot] / EXHAUST_SOUND_SPEED : 0;
    const delay = travel + Math.max(0, 0.0003 + this.gaussian() * timingScatter(rpm, rpmFrac) - late);
    this.exhaustPulses.trigger(event.slot, amplitude, pulse.attack, pulse.decay, delay, this.sampleRate);
    this.exhaustBank[event.slot] = event.bank;

    // Afterfire: unburnt fuel lighting off in the hot collector. Only without combustion in the
    // cylinder (overrun fuel cut, shift cut, limiter) and only at high revs.
    let popChance = overrun * OVERRUN_POP_CHANCE;
    if (ignition < 0.5) {
      if (rpmFrac > 0.5) popChance = Math.max(popChance, 0.02);
      this.unburnt = Math.min(this.unburnt + 1, 8);
    } else {
      // The first sparks after a cut light what the cut cylinders pumped into the pipe.
      if (this.unburnt >= 2 && rpmFrac > 0.5) popChance = Math.max(popChance, REFIRE_POP_CHANCE);
      this.unburnt = 0;
    }
    if (this.pendingCrack > 0) {
      this.triggerCrack(this.pendingCrack);
      this.pendingCrack = 0;
    } else if (popChance > 0 && this.random() < popChance) {
      this.triggerPop(0.35 + 0.65 * this.random());
    }
  }

  triggerPop(amount) {
    const pop = this.popPulse;
    if (pop.active[0] && pop.amplitude[0] * this.targetGain > POP_LEVEL * amount * 1.4) return;
    // Short sharp cracks and longer bassy bangs.
    const decay = 0.0015 + 0.0065 * this.random() ** 2;
    this.triggerAfterfire(amount * (0.7 + 0.5 * this.random()), 0.0004, decay);
  }

  /** The shift crack: always short and hard, so it reads as a crack rather than a bang. */
  triggerCrack(amount) {
    this.triggerAfterfire(Math.min(1.2, amount) * (this.layout.crack.level ?? 1), 0.00025, 0.0022);
  }

  /** A bang is as loud whether the engine around it is being turned up or down (outputGain). */
  triggerAfterfire(amount, attack, decay) {
    this.popPulse.trigger(0, (POP_LEVEL * amount) / this.targetGain, attack, decay, 0, this.sampleRate);
  }

  /** Queues a burst of block clatter. */
  clatterImpulse(amount) {
    this.clatterEnvelope += amount * (0.5 + 0.5 * this.random());
  }

  onIntakeEvent(event, late) {
    const pulse = intakePulse(this.rpm, this.state.throttle, this.state.maxRpm, this.layout, this.pulse);
    this.intakePulses.trigger(event.slot, pulse.amplitude, pulse.attack, pulse.decay, -late, this.sampleRate);
  }

  /** `late`: seconds since the crank passed the event's exact angle, less than one sample. */
  onEvent(event, late) {
    if (event.type === EVENT_EXHAUST) this.onExhaustEvent(event, late);
    else if (event.type === EVENT_INTAKE) {
      this.onIntakeEvent(event, late);
      // The injector clicks as it opens for the next charge; on the overrun the fuel is cut.
      if (combustionLoad(this.rpm, this.state.load, this.layout) > 0.02) this.clatterImpulse(0.35);
    } else {
      this.tickImpulse += (0.5 + 0.5 * this.state.rpmFrac) * (0.7 + 0.6 * this.random());
      this.clatterImpulse(0.6);
    }
  }

  /** Crank rotation over one sample, firing every event the crank passes. */
  advanceCrank() {
    const events = this.events;
    const degreesPerSecond = this.rpm * 6;
    let theta = this.theta + degreesPerSecond * this.dt;
    if (theta >= 720) {
      while (this.eventIndex < events.length) this.fire(theta, degreesPerSecond);
      theta -= 720;
      this.eventIndex = 0;
    }
    while (this.eventIndex < events.length && events[this.eventIndex].angle <= theta) this.fire(theta, degreesPerSecond);
    this.theta = theta;
  }

  /** The next event, which the crank at `theta` has just passed. */
  fire(theta, degreesPerSecond) {
    const event = this.events[this.eventIndex++];
    this.onEvent(event, (theta - event.angle) / degreesPerSecond);
  }

  /** One sample of the turbochargers: the whistle, and the boost venting after a lift. */
  turboSample() {
    this.whistlePhase = wrapPhase(this.whistlePhase + this.whistle.frequency * this.dt);
    let sample = this.whistle.level * roughSine(this.whistlePhase);
    if (this.blowOff > ENVELOPE_FLOOR) {
      this.blowOffPhase = wrapPhase(this.blowOffPhase + BLOW_OFF_FLUTTER_HZ * this.dt);
      const flutter = 1 - (1.4 + 0.6 * this.layout.turbo.surge) * Math.abs(this.blowOffPhase - 0.5);
      sample += this.blowOffBand.process((this.random() * 2 - 1) * this.blowOff * flutter) * BLOW_OFF_LEVEL * this.layout.turbo.blowOff;
      this.blowOff *= this.blowOffDecay;
    }
    return sample;
  }

  /**
   * Renders one block. params: { rpm, maxRpm, load, throttle, cut, limiter, overrun }, plus
   * { spool } (0..1) for a turbocharged engine and { speed } (m/s) for one with electric motors;
   * exhaustOut / bayOut: Float32Arrays of equal length (bayOut may be null).
   */
  render(params, exhaustOut, bayOut) {
    const sr = this.sampleRate;
    const dt = this.dt;
    const { layout, slots } = this;
    const maxRpm = params.maxRpm;
    const targetRpm = Math.max(0, params.rpm);
    const state = this.state;
    state.maxRpm = maxRpm;
    if (params.throttle < BLOW_OFF_THROTTLE && state.throttle >= BLOW_OFF_THROTTLE && params.spool > BLOW_OFF_SPOOL) {
      this.blowOff = params.spool;
      this.blowOffPhase = 0;
    }
    state.load = params.load;
    state.throttle = params.throttle;
    state.cut = params.cut;
    state.limiter = params.limiter > 0.5;
    // Cylinders that burn their charge leave nothing to light in the pipes.
    state.overrun = Math.min(1, params.overrun * layout.overrun) * (1 - params.load);
    state.rpmFrac = rpmFraction(targetRpm, maxRpm, layout);
    const rpmFrac = state.rpmFrac;

    const flowLoad = combustionLoad(targetRpm, params.load, layout) * (1 - params.cut);
    this.mufflerTone.lowpass(exhaustCutoff(rpmFrac, flowLoad, layout), 0.6, sr);
    const turbulenceDepth = (0.15 + 0.75 * flowLoad) * layout.turbulence;
    const raspRoughness = 0.35 * layout.turbulence;
    const throttleR = throttleReflection(params.throttle);
    const throttleTransmission = 1 - throttleR;
    const boostRush = BOOST_RUSH * layout.turbo.level * (params.spool ?? 0) ** 2 * params.load;
    const hissLevel = 0.012 * rpmFrac ** 1.5 * (0.3 + 0.7 * params.throttle) + boostRush;
    const whineLevel = gearWhine(rpmFrac, params.load) * layout.gearWhine.level;
    const whineIncrement = (targetRpm / 60) * layout.gearWhine.order * dt;
    const whineHarmonic = whineIncrement * 2 < 0.45 ? 0.3 : 0;
    const superchargerLevel = superchargerWhine(rpmFrac, params.load, layout);
    const superchargerIncrement = superchargerLevel && (targetRpm / 60) * layout.supercharger.order * dt;
    const rpmSmoothing = onePole(60, sr);
    // Rasp: second order in the pulse amplitude, so it already grows with load and revs; the
    // drive adds that faster, fuller flow also makes the pipe flow rougher.
    const raspDrive = RASP_DRIVE * (0.35 + 0.65 * flowLoad) * (0.2 + 0.8 * rpmFrac) * layout.rasp.amount;
    // The valve gear grows louder with revs through the event rate alone; each seating is softer at
    // speed, where the springs and the oil film are working in their designed range. An idle ticks;
    // above it the exhaust is what one hears.
    const seating = (1 - 0.85 * rpmFrac ** 0.35) * layout.mechanical;
    const clatterLevel = 0.65 * seating;
    const tickLevel = 1.1 * seating;
    this.targetGain = outputGain(rpmFrac, params.load, layout);
    const gainStep = (this.targetGain - this.gain) * (1 - Math.exp((-exhaustOut.length * dt) / GAIN_SECONDS)) / exhaustOut.length;
    // Only cars with turbochargers or motors need to say how fast those turn.
    turboWhistle(params.spool ?? 0, params.load, layout, this.whistle);
    const motor = motorWhine(params.speed ?? 0, params.load, layout, this.motor);
    const [clatterA, clatterB, clatterC] = this.clatterModes;

    const [left, right] = this.headers;
    const collector = this.collector;
    const runner = this.runner;
    const pulses = this.exhaustPulses;
    const intake = this.intakePulses;
    const pop = this.popPulse;
    const random = this.random;
    const [tickA, tickB] = this.tickResonators;

    for (let i = 0; i < exhaustOut.length; i++) {
      this.rpm += (targetRpm - this.rpm) * rpmSmoothing;
      this.advanceCrank();

      // ---- Sources ----
      this.turbulence[0] += (random() * 2 - 1 - this.turbulence[0]) * this.turbulenceCoefficient;
      this.turbulence[1] += (random() * 2 - 1 - this.turbulence[1]) * this.turbulenceCoefficient;
      let sourceLeft = 0;
      let sourceRight = 0;
      let suction = 0;
      for (let s = 0; s < slots; s++) {
        if (pulses.active[s]) {
          const bank = this.exhaustBank[s];
          const value = pulses.next(s, dt) * (1 + turbulenceDepth * 0.5 * this.turbulence[bank]);
          if (bank === 0) sourceLeft += value;
          else sourceRight += value;
        }
        if (intake.active[s]) suction += intake.next(s, dt);
      }
      let popValue = 0;
      this.popNoise += (random() * 2 - 1 - this.popNoise) * this.popNoiseCoefficient;
      if (pop.active[0]) popValue = pop.next(0, dt) * (0.6 + 3 * this.popNoise);

      // ---- Exhaust waveguides ----
      const leftAtPort = left.backwardOut;
      const rightAtPort = right.backwardOut;
      const leftAtJunction = left.forwardOut;
      const rightAtJunction = right.forwardOut;
      const collectorAtJunction = collector.backwardOut;
      let collectorAtEnd = collector.forwardOut;

      // Mostly-closed valves reflect the returning wave back down the header, minus the highs.
      this.portLoss[0] += (leftAtPort - this.portLoss[0]) * this.portCoefficient;
      this.portLoss[1] += (rightAtPort - this.portLoss[1]) * this.portCoefficient;
      const leftIn = sourceLeft + 0.72 * this.portLoss[0];
      const rightIn = sourceRight + 0.72 * this.portLoss[1];

      // Three-port junction; the collector's larger bore gives it a larger admittance.
      const junction = (2 * (leftAtJunction + rightAtJunction + 1.6 * collectorAtJunction)) / 3.6;
      left.write(leftIn, junction - leftAtJunction);
      right.write(rightIn, junction - rightAtJunction);

      // Wall losses along the collector, then the open end: lows reflect inverted, highs escape.
      this.wallLow += (collectorAtEnd - this.wallLow) * this.wallCoefficient;
      collectorAtEnd = 0.985 * this.wallLow;
      this.openEndLow += (collectorAtEnd - this.openEndLow) * this.openEndCoefficient;
      const reflected = -0.7 * this.openEndLow;
      collector.write(junction - collectorAtJunction + 0.5 * popValue, reflected);
      const radiated = collectorAtEnd - reflected;

      // Shock steepening at the tailpipe: a strong pulse's crest outruns its foot, so each front
      // sharpens and sheds energy into the 1.5-4 kHz rasp, roughened by the turbulent flow. The
      // radiated pressure here is the negative of the outgoing wave's slope, hence the sign: the
      // added harmonics reinforce the ones the pipes already carry.
      const edge = radiated - this.previousRadiated;
      this.previousRadiated = radiated;
      // Once a front is a shock it cannot steepen further, so the rasp saturates; the band
      // filters come after the saturation so the output stays band-limited.
      let steepening = edge * Math.abs(radiated) * (1 + raspRoughness * this.turbulence[1]) * raspDrive;
      steepening /= 1 + Math.abs(steepening) * RASP_SATURATION;
      const rasp = -this.raspTop.process(this.raspBand.process(steepening));

      this.popLow += (popValue - this.popLow) * this.popCoefficient;
      let exhaust = this.mufflerTone.process(this.mufflerBody.process(radiated));
      // The gain evens out how strongly the pipes happen to resonate at these revs. The rasp and
      // the engine bay do not resonate with them, so they keep their own level: the valve gear
      // must not get quieter because the driver opens the throttle.
      this.gain += gainStep;
      exhaust = this.tailRadiation.process((exhaust + 0.7 * this.popLow) * this.gain + rasp);
      exhaustOut[i] = exhaust * EXHAUST_TRIM;

      if (!bayOut) continue;

      // ---- Intake runner and throttle body ----
      const runnerAtThrottle = runner.forwardOut;
      const runnerAtPort = runner.backwardOut;
      this.runnerPortLow += (runnerAtPort - this.runnerPortLow) * this.portCoefficient;
      runner.write(suction + 0.6 * this.runnerPortLow, throttleR * runnerAtThrottle);
      // Air volume velocity through the bore drives the airbox mouth.
      let induction = this.intakeTone.process(this.airboxBody.process(runnerAtThrottle * throttleTransmission));
      induction += this.hissBand.process((random() * 2 - 1) * hissLevel);
      induction = this.intakeRadiation.process(induction) * INTAKE_TRIM;

      // ---- Valvetrain and gearbox ----
      const impulse = this.tickImpulse;
      this.tickImpulse = 0;
      const ya = tickA.c1 * tickA.y1 + tickA.c2 * tickA.y2 + impulse * tickA.gain;
      tickA.y2 = tickA.y1;
      tickA.y1 = ya;
      const yb = tickB.c1 * tickB.y1 + tickB.c2 * tickB.y2 + impulse * tickB.gain;
      tickB.y2 = tickB.y1;
      tickB.y1 = yb;
      const ticks = (ya + 0.6 * yb) * tickLevel;

      const burst = this.clatterEnvelope * (random() * 2 - 1);
      this.clatterEnvelope *= this.clatterDecay;
      const clatter = (clatterA.process(burst) + 0.8 * clatterB.process(burst) + 0.6 * clatterC.process(burst)) * clatterLevel;

      let whine = 0;
      if (whineLevel > 0 && whineIncrement < 0.45) {
        this.whinePhase = (this.whinePhase + whineIncrement) % 1;
        whine = whineLevel * (Math.sin(TAU * this.whinePhase) + whineHarmonic * Math.sin(2 * TAU * this.whinePhase));
      }
      if (superchargerLevel > 0) {
        this.superchargerPhase = wrapPhase(this.superchargerPhase + superchargerIncrement);
        whine += superchargerLevel * roughSine(this.superchargerPhase);
      }
      this.motorPhase = wrapPhase(this.motorPhase + motor.frequency * dt);
      whine += this.turboSample() + motor.level * roughSine(this.motorPhase);
      bayOut[i] = induction + ticks + clatter + whine;
    }
  }
}

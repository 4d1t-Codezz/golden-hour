// Procedural car audio: a worklet flat-six (engineWorklet.js) plus intake, overrun pops, tyre,
// road, wind and impact layers, a generated tunnel reverb and a master compressor/limiter.
// No audio files. Every continuous parameter is ramped with setTargetAtTime so per-frame
// updates never click.

import {
  rpmFraction,
  engineLoudness,
  intakeHowl,
  overrunIntensity,
  limiterEngaged,
  exhaustCutoff,
} from './engineModel.js';
import { rollingNoise, windNoise, tyreSqueal, tunnelMix, generateImpulseResponse } from './mixModel.js';

// Time constants (seconds) for parameter smoothing.
const FAST = 0.02;
const MEDIUM = 0.06;
const SLOW = 0.25;
const UPSHIFT_CUT_SECONDS = 0.085;
const DOWNSHIFT_BLIP_SECONDS = 0.14;
const IMPACT_COOLDOWN = 0.15;
// The convolver is detached after the car has been out of a tunnel this long, so its FFT work
// only runs where it can be heard.
const REVERB_IDLE_SECONDS = 3;
const NOISE_SECONDS = 3;

function createNoiseBuffer(context, seconds, seed) {
  const length = Math.floor(context.sampleRate * seconds);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  let state = seed;
  for (let i = 0; i < length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    data[i] = state / 2147483648 - 1;
  }
  return buffer;
}

/** Sparse random clicks: stones flicked against the floor pan when looped at road speed. */
function createGravelBuffer(context) {
  const length = Math.floor(context.sampleRate * 1.5);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  let state = 99;
  const next = () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let n = 0; n < 260; n++) {
    const at = Math.floor(next() * (length - 400));
    const amplitude = 0.3 + 0.7 * next();
    const decay = 40 + next() * 200;
    for (let i = 0; i < 400; i++) data[at + i] += (next() * 2 - 1) * amplitude * Math.exp(-i / decay);
  }
  return buffer;
}

function createImpulseBuffer(context) {
  const [left, right] = generateImpulseResponse({ sampleRate: context.sampleRate, seconds: 2.6, rt60: 2.2 });
  const buffer = context.createBuffer(2, left.length, context.sampleRate);
  buffer.copyToChannel(left, 0);
  buffer.copyToChannel(right, 1);
  return buffer;
}

function buildGraph(context, engineNode) {
  const g = (value = 0) => {
    const node = context.createGain();
    node.gain.value = value;
    return node;
  };
  const filter = (type, frequency, Q = 0.707, gain = 0) => {
    const node = context.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = Q;
    node.gain.value = gain;
    return node;
  };
  const noiseSource = (buffer, offset) => {
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.loop = true;
    node.start(0, offset);
    return node;
  };

  // ---- Master: buses -> glue compressor -> brick-wall limiter ----
  const master = g(0);
  const glue = context.createDynamicsCompressor();
  glue.threshold.value = -20;
  glue.knee.value = 8;
  glue.ratio.value = 3;
  glue.attack.value = 0.006;
  glue.release.value = 0.18;
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
  master.connect(glue).connect(limiter).connect(context.destination);
  // Output meter for the debug hook, so the mix can be checked without listening.
  const meter = context.createAnalyser();
  meter.fftSize = 2048;
  limiter.connect(meter);

  const engineBus = g(1);
  const effectsBus = g(1);
  const engineVolume = g(1);
  const effectsVolume = g(1);
  engineBus.connect(engineVolume).connect(master);
  effectsBus.connect(effectsVolume).connect(master);

  // ---- Tunnel reverb send ----
  const reverbSend = g(0);
  const convolver = context.createConvolver();
  convolver.buffer = createImpulseBuffer(context);
  const reverbReturn = filter('highpass', 120);
  engineVolume.connect(reverbSend);
  effectsVolume.connect(reverbSend);
  convolver.connect(reverbReturn).connect(master);

  // ---- Engine ----
  const splitter = context.createChannelSplitter(2);
  engineNode.connect(splitter);
  const engineVoice = g(1);
  splitter.connect(engineVoice, 0);

  // Exhaust: body resonance around the muffler and a low-pass that opens with revs and load.
  const exhaustBody = filter('peaking', 160, 1.1, 5);
  const exhaustTone = filter('lowpass', 1500, 0.6);
  const exhaustGain = g(0);
  const engineDry = g(1);
  engineVoice.connect(exhaustBody).connect(exhaustTone).connect(exhaustGain).connect(engineDry).connect(engineBus);

  // Intake howl: a resonant band of the same voice, opened by the throttle.
  const intakeBand = filter('bandpass', 500, 2.4);
  const intakeGain = g(0);
  engineVoice.connect(intakeBand).connect(intakeGain).connect(engineDry);

  // Overrun pops: a bassy bang and a sharp crack from the same bursts.
  const popBang = filter('lowpass', 320, 1.2);
  const popCrack = filter('bandpass', 2100, 0.9);
  const popGain = g(1.2);
  splitter.connect(popBang, 1);
  splitter.connect(popCrack, 1);
  popBang.connect(popGain);
  popCrack.connect(popGain);
  popGain.connect(engineDry);

  // ---- Noise-based layers, each from its own offset into one buffer so they decorrelate ----
  const noise = createNoiseBuffer(context, NOISE_SECONDS, 12345);

  const squealGain = g(0);
  const squealSource = noiseSource(noise, 0);
  const squealA = filter('bandpass', 900, 14);
  const squealB = filter('bandpass', 1330, 18);
  const squealBGain = g(0.5);
  squealSource.connect(squealA).connect(squealGain);
  squealSource.connect(squealB).connect(squealBGain).connect(squealGain);
  squealGain.connect(effectsBus);

  const roadSource = noiseSource(noise, 0.9);
  const asphaltGain = g(0);
  roadSource.connect(filter('lowpass', 420, 0.9)).connect(filter('peaking', 110, 1.4, 6)).connect(asphaltGain).connect(effectsBus);
  const grassGain = g(0);
  roadSource.connect(filter('lowpass', 260, 0.7)).connect(grassGain).connect(effectsBus);
  const swishGain = g(0);
  roadSource.connect(filter('bandpass', 1700, 0.8)).connect(swishGain).connect(effectsBus);
  const gravelGain = g(0);
  roadSource.connect(filter('bandpass', 2300, 0.7)).connect(gravelGain);
  const gravelClicks = context.createBufferSource();
  gravelClicks.buffer = createGravelBuffer(context);
  gravelClicks.loop = true;
  gravelClicks.start();
  const gravelClickGain = g(0);
  gravelClicks.connect(filter('highpass', 900)).connect(gravelClickGain).connect(gravelGain);
  gravelGain.connect(effectsBus);

  const windSource = noiseSource(noise, 1.8);
  const windBand = filter('bandpass', 400, 0.55);
  const windGain = g(0);
  windSource.connect(windBand).connect(windGain).connect(effectsBus);

  return {
    master,
    meter,
    engineVolume,
    effectsVolume,
    reverbSend,
    convolver,
    engineDry,
    exhaustTone,
    exhaustGain,
    intakeBand,
    intakeGain,
    squealGain,
    squealA,
    squealB,
    asphaltGain,
    grassGain,
    swishGain,
    gravelGain,
    gravelClicks,
    gravelClickGain,
    windBand,
    windGain,
    effectsBus,
    noise,
  };
}

function measureOutput(meter) {
  const samples = new Float32Array(meter.fftSize);
  meter.getFloatTimeDomainData(samples);
  let sum = 0;
  let peak = 0;
  for (const x of samples) {
    sum += x * x;
    peak = Math.max(peak, Math.abs(x));
  }
  const db = (x) => (x > 0 ? Math.round(20 * Math.log10(x) * 10) / 10 : -Infinity);
  return { rmsDb: db(Math.sqrt(sum / samples.length)), peakDb: db(peak) };
}

export function createCarAudio() {
  let context = null;
  let engineNode = null;
  let nodes = null;
  let starting = null;
  let userSuspended = false;
  const volume = { master: 0.8, engine: 1, effects: 0.85 };

  // Event tracking across frames.
  let lastShiftEvent = null;
  let lastGear = null;
  let cutTimer = 0;
  let blipTimer = 0;
  let secondsSinceLift = 10;
  let wasOnThrottle = false;
  let impactCooldown = 0;
  let reverbIdle = 0;
  let reverbConnected = false;
  let clock = 0;

  const set = (param, value, tau) => param.setTargetAtTime(value, context.currentTime, tau);

  function applyVolume() {
    if (!nodes) return;
    set(nodes.master.gain, volume.master, 0.15);
    set(nodes.engineVolume.gain, volume.engine, 0.05);
    set(nodes.effectsVolume.gain, volume.effects, 0.05);
  }

  function onVisibility() {
    if (!context || userSuspended) return;
    // The render loop stops in background tabs, so a held engine note would drone on forever.
    if (document.hidden) context.suspend();
    else context.resume();
  }

  async function start() {
    if (starting) return starting;
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContextClass) return Promise.resolve(false);
    // Created and resumed synchronously so the caller's user gesture unlocks it.
    context = new AudioContextClass({ latencyHint: 'interactive' });
    context.resume().catch(() => {});
    starting = (async () => {
      await context.audioWorklet.addModule(new URL('./engineWorklet.js', import.meta.url));
      engineNode = new AudioWorkletNode(context, 'flat-six-engine', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      nodes = buildGraph(context, engineNode);
      applyVolume();
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
      return true;
    })().catch((error) => {
      console.warn('Car audio unavailable:', error);
      return false;
    });
    return starting;
  }

  function triggerImpact(strength) {
    const now = context.currentTime;
    // Low body thump: a sine that drops in pitch as the panels absorb the hit.
    const thump = context.createOscillator();
    thump.frequency.setValueAtTime(95, now);
    thump.frequency.exponentialRampToValueAtTime(38, now + 0.25);
    const thumpGain = context.createGain();
    thumpGain.gain.setValueAtTime(0, now);
    thumpGain.gain.linearRampToValueAtTime(0.9 * strength, now + 0.006);
    thumpGain.gain.setTargetAtTime(0, now + 0.01, 0.07);
    thump.connect(thumpGain).connect(nodes.effectsBus);
    thump.start(now);
    thump.stop(now + 0.6);

    // Crunch: broadband noise with a ragged envelope, brighter for harder hits.
    const crunch = context.createBufferSource();
    crunch.buffer = nodes.noise;
    crunch.playbackRate.value = 0.6 + 0.4 * Math.random();
    const crunchFilter = context.createBiquadFilter();
    crunchFilter.type = 'bandpass';
    crunchFilter.frequency.value = 900 + 1800 * strength;
    crunchFilter.Q.value = 0.6;
    const crunchGain = context.createGain();
    crunchGain.gain.setValueAtTime(0, now);
    crunchGain.gain.linearRampToValueAtTime(0.8 * strength, now + 0.004);
    crunchGain.gain.setTargetAtTime(0.25 * strength, now + 0.02, 0.03);
    crunchGain.gain.setTargetAtTime(0, now + 0.08, 0.06 + 0.1 * strength);
    crunch.connect(crunchFilter).connect(crunchGain).connect(nodes.effectsBus);
    crunch.start(now, Math.random() * 2);
    crunch.stop(now + 0.9);
  }

  function update(state, dt) {
    if (!nodes || context.state !== 'running') return;
    clock += dt;
    const maxRpm = state.maxRpm ?? 9000;
    const rpm = Math.max(0, state.rpm ?? 900);
    const throttle = state.throttle ?? 0;
    const rpmFrac = rpmFraction(rpm, maxRpm);
    const params = engineNode.parameters;

    // ---- Gear changes: an ignition-cut dip with a crack on upshifts, a throttle blip down ----
    if (lastShiftEvent !== null && state.shiftEvent !== lastShiftEvent) {
      const downshift = lastGear !== null && state.gear < lastGear;
      if (downshift) blipTimer = DOWNSHIFT_BLIP_SECONDS;
      else cutTimer = UPSHIFT_CUT_SECONDS;
      if (rpmFrac > 0.35 && (throttle > 0.4 || downshift)) {
        engineNode.port.postMessage({ type: 'crack', amount: downshift ? 0.6 : 0.5 + 0.5 * rpmFrac });
      }
    }
    lastShiftEvent = state.shiftEvent;
    lastGear = state.gear;
    cutTimer = Math.max(0, cutTimer - dt);
    blipTimer = Math.max(0, blipTimer - dt);
    const cut = (state.shifting && !blipTimer) || cutTimer > 0 ? 1 : 0;
    const load = blipTimer > 0 ? 1 : (state.load ?? throttle) * (1 - cut);

    // ---- Lift-off tracking for overrun ----
    const onThrottle = throttle > 0.15;
    if (wasOnThrottle && !onThrottle) secondsSinceLift = 0;
    else secondsSinceLift += dt;
    wasOnThrottle = onThrottle;
    const overrun = blipTimer > 0 ? 0 : overrunIntensity({ rpmFrac, throttle, secondsSinceLift });

    set(params.get('rpm'), rpm, FAST);
    set(params.get('maxRpm'), maxRpm, SLOW);
    set(params.get('load'), load, FAST);
    set(params.get('cut'), cut, 0.008);
    set(params.get('limiter'), limiterEngaged(rpm, maxRpm, throttle) ? 1 : 0, 0.005);
    set(params.get('overrun'), overrun, MEDIUM);

    const tunnel = tunnelMix(state.tunnel ?? 0);
    set(nodes.exhaustGain.gain, engineLoudness(rpmFrac, load), MEDIUM);
    set(nodes.exhaustTone.frequency, exhaustCutoff(rpmFrac, load), MEDIUM);
    set(nodes.engineDry.gain, tunnel.dry, SLOW);
    const intake = intakeHowl(rpmFrac, blipTimer > 0 ? 1 : throttle * (1 - cut));
    set(nodes.intakeGain.gain, intake.gain * 0.9, MEDIUM);
    set(nodes.intakeBand.frequency, intake.frequency, MEDIUM);

    // ---- Tyres, surface and wind ----
    const speed = Math.abs(state.speed ?? 0);
    const surface = state.surface ?? 'asphalt';
    const squeal = tyreSqueal(state.wheelSlip ?? 0, speed, surface);
    // Stick-slip makes a squealing tyre warble rather than whistle at one pitch.
    const warble = 1 + 0.035 * Math.sin(clock * 7.3) + 0.02 * Math.sin(clock * 17.9);
    set(nodes.squealGain.gain, squeal.gain * 0.55, MEDIUM);
    set(nodes.squealA.frequency, squeal.frequency * warble, FAST);
    set(nodes.squealB.frequency, squeal.frequency * 1.48 * warble, FAST);

    const rolling = rollingNoise(speed, surface);
    set(nodes.asphaltGain.gain, rolling.asphalt, MEDIUM);
    set(nodes.grassGain.gain, rolling.grass * 0.9, MEDIUM);
    set(nodes.swishGain.gain, rolling.grass * 0.25, MEDIUM);
    set(nodes.gravelGain.gain, rolling.gravel * 0.5, MEDIUM);
    set(nodes.gravelClickGain.gain, rolling.gravel > 0 ? 1.4 : 0, MEDIUM);
    set(nodes.gravelClicks.playbackRate, 0.5 + speed / 25, MEDIUM);

    const wind = windNoise(speed);
    // Slow gusts so a steady cruise does not sound like a fan.
    const gust = 1 + 0.22 * Math.sin(clock * 0.71) * Math.sin(clock * 0.23 + 1);
    set(nodes.windGain.gain, wind.gain * 0.5 * gust * tunnel.wind, SLOW);
    set(nodes.windBand.frequency, wind.frequency, SLOW);

    // ---- Tunnel reverb, attached only while it can be heard ----
    if (tunnel.wet > 0.001) {
      reverbIdle = 0;
      if (!reverbConnected) {
        nodes.reverbSend.connect(nodes.convolver);
        reverbConnected = true;
      }
    } else if (reverbConnected && (reverbIdle += dt) > REVERB_IDLE_SECONDS) {
      nodes.reverbSend.disconnect(nodes.convolver);
      reverbConnected = false;
    }
    set(nodes.reverbSend.gain, tunnel.wet, SLOW);

    // ---- Impacts ----
    impactCooldown = Math.max(0, impactCooldown - dt);
    const impact = state.impact ?? 0;
    if (impact > 0.05 && impactCooldown === 0) {
      triggerImpact(Math.min(1, impact));
      impactCooldown = IMPACT_COOLDOWN;
    }
  }

  return {
    start,
    update,
    setVolume({ master, engine, effects } = {}) {
      const clamp = (x, fallback) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : fallback);
      volume.master = clamp(master, volume.master);
      volume.engine = clamp(engine, volume.engine);
      volume.effects = clamp(effects, volume.effects);
      applyVolume();
    },
    suspend() {
      userSuspended = true;
      return context?.suspend();
    },
    resume() {
      userSuspended = false;
      return context?.resume();
    },
    get isRunning() {
      return context?.state === 'running' && nodes !== null;
    },
    /** Snapshot for the ?debug hook: graph state without needing to listen. */
    debugInfo() {
      if (!context) return { state: 'not started' };
      const params = engineNode && Object.fromEntries([...engineNode.parameters].map(([name, p]) => [name, p.value]));
      return {
        state: context.state,
        sampleRate: context.sampleRate,
        baseLatency: context.baseLatency,
        graphBuilt: nodes !== null,
        output: nodes && measureOutput(nodes.meter),
        reverbConnected,
        volume: { ...volume },
        engine: params,
        gains: nodes && {
          master: nodes.master.gain.value,
          exhaust: nodes.exhaustGain.gain.value,
          intake: nodes.intakeGain.gain.value,
          squeal: nodes.squealGain.gain.value,
          asphalt: nodes.asphaltGain.gain.value,
          gravel: nodes.gravelGain.gain.value,
          grass: nodes.grassGain.gain.value,
          wind: nodes.windGain.gain.value,
          reverb: nodes.reverbSend.gain.value,
        },
      };
    },
  };
}

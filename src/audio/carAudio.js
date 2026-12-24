// Procedural car audio: a physically modelled engine in an AudioWorklet (engineWorklet.js ->
// engineSynth.js: combustion pulses through exhaust and intake waveguides, voiced for small
// speakers and the camera's perspective by engineVoicing.js) plus tyre, road, wind, scrape and
// impact layers, the reflections of whatever encloses the car (surroundings.js) and a limiter.
// No audio files. Every continuous parameter is ramped with setTargetAtTime so per-frame
// updates never click.

import { TRAFFIC_TYPES } from '../game/trafficTypes.js';
import { createEngineControl } from './engineControl.js';
import { createMenuSoundPlayer } from './menuSounds.js';
import {
  rollingNoise,
  windNoise,
  rainNoise,
  tyreSqueal,
  jointHits,
  jointThump,
  generateJointSound,
  perspectiveMix,
  scrapeNoise,
  softClipCurve,
} from './mixModel.js';
import { createSurroundings, generateEarlyReflections, generateTunnelTail, reflectionMix } from './surroundings.js';

// Time constants (seconds) for parameter smoothing.
// rpm follows the simulation's tachometer as closely as a 60 Hz update allows.
const RPM_TAU = 0.012;
const FAST = 0.02;
const MEDIUM = 0.06;
const SLOW = 0.25;
// Stopping the sound in the middle of a wave clicks, so it fades for this long first.
const FADE_OUT_TAU = 0.012;
const FADE_OUT_SECONDS = 0.08;
const IMPACT_COOLDOWN = 0.15;
// Impacts from this strength on break glass.
const GLASS_BREAK_STRENGTH = 0.35;
// Contact with a barrier comes and goes frame to frame while the body grinds along it; the
// scrape holds this long after the last contact so it reads as one continuous grind.
const SCRAPE_HOLD = 0.12;
// The mix has no compressor: engineModel.outputGain() already keeps the engine's levels in order,
// and one would take back the difference a tunnel makes. Instead the mix is as loud as the open
// road allows: flat out, its peaks end 2 to 4 dB below full scale and the limiter hardly acts. In a
// tunnel, 5 LU louder still, it holds the peaks. Music does not turn any of this down; the music is
// what stays behind (fileSource.js, desktop/musicApps.js).
const MIX_LEVEL = 10 ** (1.5 / 20);
const LIMITER_THRESHOLD_DB = -3;
const LIMITER_RATIO = 20;
// DynamicsCompressorNode turns everything up by 60 % of what it would take off a full-scale peak.
const LIMITER_MAKEUP = 10 ** ((-LIMITER_THRESHOLD_DB * (1 - 1 / LIMITER_RATIO) * 0.6) / 20);
// The soft clipper's curve spans +-2 at its input (see mixModel.softClipCurve).
const CLIP_INPUT_RANGE = 2;
// Tyres, wind and passing cars are spread along the road, so less of them comes back than of the
// engine, which has the walls right beside it.
const EFFECTS_REFLECTED = 0.7;
// A car never keeps its distance to the walls to the centimetre, so what they send back arrives a
// few milliseconds sooner or later all the time. Without this drift a held note would meet its own
// echo at one fixed phase, and be 4 dB louder in a tunnel at some revs and 10 dB at others.
const WALL_DRIFT_SECONDS = 0.003;
const WALL_DRIFT_HZ = 0.45;
// The tunnel's long echo is detached after nothing has been sent into it for this long, so its FFT
// work only runs where it can be heard.
const ECHO_IDLE_SECONDS = 3;
// menuSounds.js keeps its sounds far below full scale; this sets them against the mix.
// Players set the volume by the engine, about 24 LU above these at idle; much lower and the
// softest ticks would be lost on laptop speakers.
const MENU_LEVEL = 10 ** (11.5 / 20);
const NOISE_SECONDS = 3;
// With the game paused only the menus sound. After this long without one the audio stops
// altogether: a running context costs power and keeps the computer from sleeping.
const MENU_IDLE_MS = 10000;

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

function createJointBuffer(context) {
  const data = generateJointSound(context.sampleRate);
  const buffer = context.createBuffer(1, data.length, context.sampleRate);
  buffer.copyToChannel(data, 0);
  return buffer;
}

/** A convolver that plays its input through a stereo impulse response of unit energy. */
function createReflector(context, [left, right]) {
  const buffer = context.createBuffer(2, left.length, context.sampleRate);
  buffer.copyToChannel(left, 0);
  buffer.copyToChannel(right, 1);
  const node = context.createConvolver();
  // The response already has the energy it should; the node's own scaling depends on its length.
  node.normalize = false;
  node.buffer = buffer;
  return node;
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

  // ---- Master: everything -> limiter -> soft clipper. The limiter lets short peaks through while
  // it reacts, so the clipper after it makes sure that the output can never clip. ----
  const master = g(0);
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = LIMITER_THRESHOLD_DB;
  limiter.knee.value = 0;
  limiter.ratio.value = LIMITER_RATIO;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.12;
  const clipDrive = g(1 / CLIP_INPUT_RANGE);
  const clipper = context.createWaveShaper();
  clipper.curve = softClipCurve(2049, { knee: 0.85, inputRange: CLIP_INPUT_RANGE });
  clipper.oversample = '4x';
  master.connect(limiter).connect(clipDrive).connect(clipper).connect(context.destination);
  // Output meter for the debug hook, so the mix can be checked without listening.
  const meter = context.createAnalyser();
  meter.fftSize = 2048;
  clipper.connect(meter);

  // Everything but the menus: silent until driving starts, and again while the game is paused.
  const world = g(0);
  world.connect(master);
  const menuBus = g(MENU_LEVEL);
  menuBus.connect(master);

  const engineBus = g(1);
  const effectsBus = g(1);
  const engineVolume = g(1);
  const effectsVolume = g(1);
  // The direct sound of the engine, which a roof overhead reinforces.
  const engineDirect = g(1);
  engineBus.connect(engineVolume).connect(engineDirect).connect(world);
  effectsBus.connect(effectsVolume).connect(world);

  // ---- What comes back off the walls: the first reflections and, in a tunnel, the long echo. The
  // walls hear one source, wherever it is panned, and answer from both sides. ----
  const reflected = g(1);
  reflected.channelCount = 1;
  reflected.channelCountMode = 'explicit';
  engineVolume.connect(reflected);
  effectsVolume.connect(g(EFFECTS_REFLECTED)).connect(reflected);
  const wallDistance = context.createDelay(4 * WALL_DRIFT_SECONDS);
  wallDistance.delayTime.value = WALL_DRIFT_SECONDS;
  const drift = context.createOscillator();
  drift.frequency.value = WALL_DRIFT_HZ;
  drift.connect(g(WALL_DRIFT_SECONDS)).connect(wallDistance.delayTime);
  drift.start();
  reflected.connect(wallDistance);
  const earlySend = g(0);
  wallDistance.connect(earlySend).connect(createReflector(context, generateEarlyReflections(context))).connect(world);
  const tailSend = g(0);
  wallDistance.connect(tailSend);
  const tunnelTail = createReflector(context, generateTunnelTail(context));
  // Concrete swallows the lowest notes; without this the echo would turn to mud.
  tunnelTail.connect(filter('highpass', 90)).connect(world);

  // ---- Engine: the worklet models the pipes and balances exhaust and bay for the camera; here
  // the two are only summed ----
  const splitter = context.createChannelSplitter(2);
  engineNode.connect(splitter);
  const engineSum = g(1);
  splitter.connect(engineSum, 0);
  splitter.connect(engineSum, 1);
  engineSum.connect(engineBus);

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

  // Rain on the bodywork and road: a broad, bright hiss.
  const rainGain = g(0);
  noiseSource(noise, 1.3).connect(filter('bandpass', 4800, 0.35)).connect(rainGain).connect(effectsBus);
  // From the seat it also drums on the glass, and the wipers' rubber rushes over it.
  const glassRainGain = g(0);
  noiseSource(noise, 0.8).connect(filter('bandpass', 1150, 0.6)).connect(glassRainGain).connect(effectsBus);
  const wiperGain = g(0);
  noiseSource(noise, 0.6).connect(filter('bandpass', 520, 1.1)).connect(wiperGain).connect(effectsBus);

  // Bodywork grinding along a barrier: two resonant bands of the same noise, so it rasps
  // rather than hisses.
  const scrapeSource = noiseSource(noise, 2.4);
  const scrapeGain = g(0);
  const scrapeLow = filter('bandpass', 900, 2.2);
  const scrapeHigh = filter('bandpass', 2300, 3);
  scrapeSource.connect(scrapeLow).connect(scrapeGain);
  scrapeSource.connect(scrapeHigh).connect(scrapeGain);
  scrapeGain.connect(effectsBus);

  return {
    master,
    world,
    menuBus,
    meter,
    engineVolume,
    effectsVolume,
    engineDirect,
    earlySend,
    tailSend,
    tunnelTail,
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
    rainGain,
    glassRainGain,
    wiperGain,
    scrapeGain,
    scrapeLow,
    scrapeHigh,
    effectsBus,
    noise,
    jointSound: createJointBuffer(context),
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

/**
 * road: what the car can drive through and under, for the echo: { tunnels, overpasses, lapLength }
 * as createSurroundings() takes them. Without it everything sounds like the open road.
 */
export function createCarAudio(road) {
  let context = null;
  let engineNode = null;
  let nodes = null;
  let starting = null;
  let userSuspended = false;
  const volume = { master: 0.8, engine: 1, effects: 0.85, menu: 0.7 };
  let menuSounds = null;
  let stopTimer = 0;

  const engineControl = createEngineControl();
  let impactCooldown = 0;
  let scrapeSpeed = 0;
  let scrapeHeld = 0;
  let view = 'chase';
  // The worklet starts out as the flat-six.
  let engineName = 'flatSix';
  const surroundings = createSurroundings(road);
  let echoIdle = 0;
  let echoConnected = false;
  let clock = 0;
  let along = NaN;

  const set = (param, value, tau) => param.setTargetAtTime(value, context.currentTime, tau);

  function applyVolume() {
    if (!nodes) return;
    set(nodes.master.gain, (volume.master * MIX_LEVEL) / LIMITER_MAKEUP, 0.15);
    set(nodes.world.gain, isSilenced() ? 0 : 1, FADE_OUT_TAU);
    set(nodes.engineVolume.gain, volume.engine, 0.05);
    set(nodes.effectsVolume.gain, volume.effects, 0.05);
  }

  /** In a background tab the render loop stops, and a held engine note would drone on forever. */
  const isHidden = () => typeof document !== 'undefined' && document.hidden;
  const isSilenced = () => userSuspended || isHidden();

  /** Starts or stops the sound to match; what has been built so far keeps its state either way. */
  async function applySilence() {
    clearTimeout(stopTimer);
    if (!context) return;
    applyVolume();
    if (isSilenced()) stopTimer = setTimeout(() => context.suspend(), isHidden() ? FADE_OUT_SECONDS * 1000 : MENU_IDLE_MS);
    if (!isHidden()) await context.resume();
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
      engineNode = new AudioWorkletNode(context, 'car-engine', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      nodes = buildGraph(context, engineNode);
      menuSounds = createMenuSoundPlayer(context, nodes.menuBus);
      applySilence().catch(() => {}); // Before the first click a browser may refuse to start.
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', applySilence);
      return true;
    })().catch((error) => {
      console.warn('Car audio unavailable:', error);
      return false;
    });
    return starting;
  }

  /**
   * The driver you just buzzed leans on the horn: two reedy notes that drop in pitch as the
   * car falls behind (Doppler) and fade toward the side it was passed on. Trucks sound deeper.
   */
  function horn(side, model) {
    const now = context.currentTime;
    const [low, high] = TRAFFIC_TYPES[model].heavy ? [185, 233] : model === 'van' ? [350, 440] : [415, 520];
    const out = context.createGain();
    out.gain.setValueAtTime(0, now);
    out.gain.linearRampToValueAtTime(0.2, now + 0.03);
    out.gain.setValueAtTime(0.2, now + 0.38);
    out.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
    const tone = context.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.setValueAtTime(2600, now);
    tone.frequency.exponentialRampToValueAtTime(700, now + 0.75);
    const pan = context.createStereoPanner();
    pan.pan.setValueAtTime(0.5 * side, now);
    pan.pan.linearRampToValueAtTime(0.9 * side, now + 0.5);
    for (const frequency of [low, high]) {
      const reed = context.createOscillator();
      reed.type = 'sawtooth';
      reed.frequency.setValueAtTime(frequency * 1.04, now);
      reed.frequency.exponentialRampToValueAtTime(frequency * 0.9, now + 0.6);
      reed.connect(tone);
      reed.start(now);
      reed.stop(now + 0.8);
    }
    tone.connect(out).connect(pan).connect(nodes.effectsBus);
  }

  function passBy(side, kind, model) {
    if (!nodes || context.state !== 'running') return;
    if (kind === 'Near miss') horn(side, model);
    const now = context.currentTime;
    const wind = context.createBufferSource();
    wind.buffer = nodes.noise;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1350, now);
    filter.frequency.exponentialRampToValueAtTime(235, now + .35);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(kind === 'Pass' ? .16 : .29, now + .045);
    gain.gain.exponentialRampToValueAtTime(.001, now + .43);
    const pan = context.createStereoPanner();
    pan.pan.value = .82 * side;
    wind.connect(filter).connect(gain).connect(pan).connect(nodes.effectsBus);
    wind.start(now, Math.random());
    wind.stop(now + .45);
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
    if (strength > GLASS_BREAK_STRENGTH) triggerGlass(strength);
  }

  /** Lamps and panes go: a hiss of splinters, then bits of glass ringing out on the road. */
  function triggerGlass(strength) {
    const now = context.currentTime;
    const burst = context.createBufferSource();
    burst.buffer = nodes.noise;
    const highs = context.createBiquadFilter();
    highs.type = 'highpass';
    highs.frequency.value = 4200;
    const burstGain = context.createGain();
    burstGain.gain.setValueAtTime(0.22 * strength, now + 0.03);
    burstGain.gain.setTargetAtTime(0, now + 0.05, 0.07);
    burst.connect(highs).connect(burstGain).connect(nodes.effectsBus);
    burst.start(now + 0.03, Math.random());
    burst.stop(now + 0.5);
    for (let i = 0; i < 9; i++) {
      const at = now + 0.06 + 0.75 * Math.random() ** 1.6;
      const bit = context.createOscillator();
      bit.frequency.value = 2600 + 5200 * Math.random();
      const bitGain = context.createGain();
      bitGain.gain.setValueAtTime(0.035 * strength * (0.4 + 0.6 * Math.random()), at);
      bitGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.05 + 0.09 * Math.random());
      bit.connect(bitGain).connect(nodes.effectsBus);
      bit.start(at);
      bit.stop(at + 0.16);
    }
  }

  /** One axle crossing a pour joint, `delay` seconds from now. */
  function playJoint(delay, level) {
    const source = context.createBufferSource();
    source.buffer = nodes.jointSound;
    const gain = context.createGain();
    gain.gain.value = level;
    source.connect(gain).connect(nodes.effectsBus);
    source.start(context.currentTime + delay);
  }

  let boosting = false;
  let boostHiss = null;

  /** One shaped noise burst into the effects bus: a filter sweep from `from` to `to` Hz. */
  function noiseSweep(from, to, seconds, peak, type = 'bandpass', q = 1.2) {
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = nodes.noise;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, now);
    filter.frequency.exponentialRampToValueAtTime(to, now + seconds);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    source.connect(filter).connect(gain).connect(nodes.effectsBus);
    source.start(now, Math.random() * 2);
    source.stop(now + seconds + 0.05);
  }

  /**
   * Boost sound: a rising whoosh and a low thump when it fires, a steady nitrous hiss while it
   * runs, and a blow-off "pssh" when it is released. An electric car has no gas to hiss or blow off.
   */
  function setBoost(active, isElectric = false) {
    if (!nodes || context.state !== 'running' || active === boosting) return;
    boosting = active;
    const now = context.currentTime;
    if (active) {
      noiseSweep(300, 4200, 0.55, 0.42, 'bandpass', 0.9);
      const kick = context.createOscillator();
      kick.frequency.setValueAtTime(70, now);
      kick.frequency.exponentialRampToValueAtTime(32, now + 0.35);
      const kickGain = context.createGain();
      kickGain.gain.setValueAtTime(0.55, now);
      kickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      kick.connect(kickGain).connect(nodes.effectsBus);
      kick.start(now);
      kick.stop(now + 0.45);
      if (isElectric) return;
      if (!boostHiss) {
        const source = context.createBufferSource();
        source.buffer = nodes.noise;
        source.loop = true;
        const filter = context.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.value = 2600;
        const gain = context.createGain();
        gain.gain.value = 0;
        source.connect(filter).connect(gain).connect(nodes.effectsBus);
        source.start();
        boostHiss = gain;
      }
      boostHiss.gain.setTargetAtTime(0.13, now, 0.08);
    } else {
      boostHiss?.gain.setTargetAtTime(0, now, 0.05);
      if (!isElectric) noiseSweep(3200, 900, 0.38, 0.3, 'bandpass', 1.6);
    }
  }

  function update(state, dt) {
    if (!nodes || context.state !== 'running') return;
    clock += dt;
    const params = engineNode.parameters;

    // ---- Engine: rpm, load, shifts, limiter and overrun all come from the simulation ----
    if (state.engine && state.engine !== engineName) {
      engineName = state.engine;
      engineNode.port.postMessage({ type: 'engine', engine: engineName });
    }
    const engine = engineControl.update(
      { ...state, rpm: state.rpm ?? 950, maxRpm: state.maxRpm ?? 9500, throttle: state.throttle ?? 0, load: state.load ?? state.throttle ?? 0 },
      dt,
    );
    if (engine.crack > 0) engineNode.port.postMessage({ type: 'crack', amount: engine.crack });
    set(params.get('rpm'), engine.rpm, RPM_TAU);
    set(params.get('maxRpm'), engine.maxRpm, SLOW);
    set(params.get('load'), engine.load, FAST);
    set(params.get('throttle'), engine.throttle, FAST);
    set(params.get('cut'), engine.cut, 0.004);
    set(params.get('limiter'), engine.limiter, 0.004);
    set(params.get('overrun'), engine.overrun, MEDIUM);
    set(params.get('spool'), state.spool ?? 0, FAST);
    set(params.get('speed'), Math.abs(state.speed ?? 0), FAST);

    // ---- The walls around the car. They are as near as the car is fast, so nothing here is slower
    // than the drive past them ----
    const reflections = reflectionMix(surroundings.at(state.along));
    set(nodes.engineDirect.gain, reflections.direct, FAST);
    set(nodes.earlySend.gain, reflections.early, FAST);
    set(nodes.tailSend.gain, reflections.tail, MEDIUM);
    if (reflections.tail > 0) {
      echoIdle = 0;
      if (!echoConnected) {
        nodes.tailSend.connect(nodes.tunnelTail);
        echoConnected = true;
      }
    } else if (echoConnected && (echoIdle += dt) > ECHO_IDLE_SECONDS) {
      nodes.tailSend.disconnect(nodes.tunnelTail);
      echoConnected = false;
    }

    // ---- Listening perspective of the current camera ----
    if (state.view && state.view !== view) {
      view = state.view;
      engineNode.port.postMessage({ type: 'perspective', view });
    }
    const perspective = perspectiveMix(view);

    // ---- Tyres, surface and wind ----
    const speed = Math.abs(state.speed ?? 0);
    const surface = state.surface ?? 'asphalt';
    const squeal = tyreSqueal(state.wheelSlip ?? 0, speed, surface);
    // Stick-slip makes a squealing tyre warble rather than whistle at one pitch.
    const warble = 1 + 0.035 * Math.sin(clock * 7.3) + 0.02 * Math.sin(clock * 17.9);
    set(nodes.squealGain.gain, squeal.gain, MEDIUM);
    set(nodes.squealA.frequency, squeal.frequency * warble, FAST);
    set(nodes.squealB.frequency, squeal.frequency * 1.48 * warble, FAST);

    const rolling = rollingNoise(speed, surface);
    set(nodes.asphaltGain.gain, rolling.asphalt * perspective.road, MEDIUM);
    set(nodes.grassGain.gain, rolling.grass * 0.9 * perspective.road, MEDIUM);
    set(nodes.swishGain.gain, rolling.grass * 0.25 * perspective.road, MEDIUM);
    set(nodes.gravelGain.gain, rolling.gravel * 0.5 * perspective.road, MEDIUM);
    set(nodes.gravelClickGain.gain, rolling.gravel > 0 ? 1.4 : 0, MEDIUM);
    set(nodes.gravelClicks.playbackRate, 0.5 + speed / 25, MEDIUM);

    if (surface === 'asphalt') {
      const level = jointThump(speed) * perspective.road;
      for (const delay of jointHits(along, state.along, dt, state.wheelbase)) playJoint(delay, level);
    }
    along = state.along;

    const wind = windNoise(speed);
    // Slow gusts so a steady cruise does not sound like a fan.
    const gust = 1 + 0.22 * Math.sin(clock * 0.71) * Math.sin(clock * 0.23 + 1);
    // Quiet enough at 200 km/h to leave the overrun of a lifted throttle audible through it.
    set(nodes.windGain.gain, wind.gain * 0.35 * gust * reflections.wind * perspective.wind, MEDIUM);
    const rain = rainNoise(state.rain ?? 0, state.tunnel ?? 0);
    set(nodes.rainGain.gain, rain * 0.1, SLOW);
    const inCabin = view === 'cockpit';
    set(nodes.glassRainGain.gain, inCabin ? rain * 0.06 : 0, SLOW);
    set(nodes.wiperGain.gain, inCabin ? (state.wipers ?? 0) * 0.05 : 0, FAST);

    // ---- Scraping along a barrier ----
    if ((state.scrape ?? 0) > 0) {
      scrapeSpeed = Math.max(state.scrape, scrapeSpeed * 0.5);
      scrapeHeld = SCRAPE_HOLD;
    } else if ((scrapeHeld -= dt) <= 0) scrapeSpeed = 0;
    const scrape = scrapeNoise(scrapeSpeed);
    // Stick-slip: the grind judders irregularly rather than hissing steadily.
    const judder = 0.7 + 0.6 * Math.random();
    set(nodes.scrapeGain.gain, scrape.gain * 0.6 * judder, scrapeSpeed > 0 ? 0.012 : MEDIUM);
    set(nodes.scrapeLow.frequency, scrape.frequency, FAST);
    set(nodes.scrapeHigh.frequency, scrape.frequency * 2.6, FAST);
    set(nodes.windBand.frequency, wind.frequency * reflections.windPitch, MEDIUM);

    // ---- Impacts ----
    impactCooldown = Math.max(0, impactCooldown - dt);
    const impact = state.impact ?? 0;
    if (impact > 0.05 && impactCooldown === 0) {
      triggerImpact(Math.min(1, impact));
      impactCooldown = IMPACT_COOLDOWN;
    }
  }

  return {
    setBoost,
    start,
    update,
    passBy,
    setVolume({ master, engine, effects, menu } = {}) {
      const clamp = (x, fallback) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : fallback);
      volume.master = clamp(master, volume.master);
      volume.engine = clamp(engine, volume.engine);
      volume.effects = clamp(effects, volume.effects);
      volume.menu = clamp(menu, volume.menu);
      applyVolume();
    },
    /** The game is paused: it falls silent, and only the menus can still be heard. */
    suspend() {
      userSuspended = true;
      return applySilence();
    },
    resume() {
      userSuspended = false;
      return applySilence();
    },
    /** One of MENU_SOUNDS. */
    menuSound(name) {
      applySilence().catch(() => {});
      menuSounds?.play(name, volume.menu);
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
        echoConnected,
        volume: { ...volume },
        engine: params,
        view,
        gains: nodes && {
          master: nodes.master.gain.value,
          scrape: nodes.scrapeGain.gain.value,
          squeal: nodes.squealGain.gain.value,
          asphalt: nodes.asphaltGain.gain.value,
          gravel: nodes.gravelGain.gain.value,
          grass: nodes.grassGain.gain.value,
          wind: nodes.windGain.gain.value,
          early: nodes.earlySend.gain.value,
          tail: nodes.tailSend.gain.value,
        },
      };
    },
  };
}

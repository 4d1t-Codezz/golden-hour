// Pure physical parameters of the procedural engine: crank-angle event timing, combustion pulse
// shapes and strengths, pipe acoustics and the overrun/limiter rules. Shared by the synthesiser
// (engineSynth.js, run inside the audio worklet) and the main-thread mixer, and tested under
// node. What differs from engine to engine is in engineLayouts.js; every function that depends
// on it takes a layout and assumes the GT3 RS's flat-six without one.
//
// The functions that run inside the audio thread write their result into an object the caller keeps
// (`out`), so that the synthesiser leaves no garbage to be collected in the middle of a block.
//
// The engines are four-strokes: one cycle is 720 degrees of crank rotation, so a cylinder fires
// every other turn and N cylinders make a firing frequency of N / 2 times the crank's (order N / 2).

import { DEFAULT_LAYOUT } from './engineLayouts.js';

export const IDLE_RPM = DEFAULT_LAYOUT.idleRpm;

// Valve events in crank degrees after that cylinder's firing TDC.
export const EXHAUST_VALVE_OPENS = 130;
export const EXHAUST_VALVE_CLOSES = 380;
export const INTAKE_VALVE_OPENS = 350;
export const INTAKE_VALVE_CLOSES = 590;

export const EVENT_EXHAUST = 0;
export const EVENT_INTAKE = 1;
export const EVENT_VALVE_SEAT = 2;

// Exhaust gas is hot (~500 m/s sound speed); the intake breathes ambient air.
export const EXHAUST_SOUND_SPEED = 500;
export const INTAKE_SOUND_SPEED = 345;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function firingFrequency(rpm, { banks } = DEFAULT_LAYOUT) {
  return (rpm / 60) * (banks.length / 2);
}

/** Frequency of one full four-stroke cycle: the half-order fundamental. */
export function cycleFrequency(rpm) {
  return rpm / 120;
}

/** 0 at idle, 1 at the redline. */
export function rpmFraction(rpm, maxRpm, { idleRpm } = DEFAULT_LAYOUT) {
  return clamp01((rpm - idleRpm) / Math.max(1, maxRpm - idleRpm));
}

/** Seconds the crank needs to turn `degrees` at `rpm`. */
export function crankSeconds(rpm, degrees) {
  return degrees / (6 * Math.max(rpm, 60));
}

/** Whole-number delay of a pipe of `metres` (one way) at `sampleRate`. */
export function pipeDelaySamples(metres, sampleRate, soundSpeed) {
  return Math.max(1, Math.round((metres / soundSpeed) * sampleRate));
}

/**
 * Every acoustic event of one 720-degree cycle, sorted by crank angle: exhaust blowdown at
 * exhaust valve opening, intake suction at intake valve opening and a valvetrain tick when each
 * valve set seats.
 */
export function cycleEvents({ banks, intervals, offsets } = DEFAULT_LAYOUT) {
  const events = [];
  let crank = 0;
  [...banks].forEach((side, slot) => {
    const firing = crank + offsets[slot];
    crank += intervals[slot % intervals.length];
    const bank = side === 'L' ? 0 : 1;
    const add = (offset, type) => events.push({ angle: (((firing + offset) % 720) + 720) % 720, type, slot, bank });
    add(EXHAUST_VALVE_OPENS, EVENT_EXHAUST);
    add(INTAKE_VALVE_OPENS, EVENT_INTAKE);
    add(EXHAUST_VALVE_CLOSES, EVENT_VALVE_SEAT);
    add(INTAKE_VALVE_CLOSES, EVENT_VALVE_SEAT);
  });
  return events.sort((a, b) => a.angle - b.angle);
}

export function cylinderBalance(slot, rpmFrac, { balance } = DEFAULT_LAYOUT) {
  // Imbalance matters at idle; at speed the mixture and timing even out.
  return 1 + (balance[slot] - 1) * (1 - 0.7 * rpmFrac);
}

/**
 * Throttle-closed fuelling: the engine keeps burning a little fuel to hold idle, and the ECU
 * cuts fuel entirely on the overrun well above it (~1800 rpm in the flat-six).
 */
export function idleCombustion(rpm, { idleRpm } = DEFAULT_LAYOUT) {
  return 0.22 * (1 - smoothstep(idleRpm + 300, idleRpm + 850, rpm));
}

/** Combustion load that sets the cylinder pressure at exhaust valve opening. */
export function combustionLoad(rpm, load, layout) {
  return Math.max(clamp01(load), idleCombustion(rpm, layout));
}

// Blowdown cannot take longer than the cylinder needs to empty through a partly open valve,
// however slowly the crank turns, so low-rpm pulses keep a sharp edge.
const MAX_BLOWDOWN_ATTACK = 0.00055;
const MAX_BLOWDOWN_DECAY = 0.0011;

/**
 * Blowdown pulse of one cylinder. The exhaust valve opens over a fixed crank angle, so the pulse
 * shortens as the revs rise; a fuller cylinder blows down harder and faster.
 */
export function exhaustPulse(rpm, load, maxRpm, layout = DEFAULT_LAYOUT, out = {}) {
  const rpmFrac = rpmFraction(rpm, maxRpm, layout);
  const l = clamp01(load);
  out.attack = (0.00015 + Math.min(MAX_BLOWDOWN_ATTACK, crankSeconds(rpm, 16)) * (1.25 - 0.55 * l)) * layout.softness;
  out.decay = 0.0004 + Math.min(MAX_BLOWDOWN_DECAY, crankSeconds(rpm, 34)) * (1.15 - 0.4 * l);
  // A motored cylinder (no fuel) still pushes out compressed air, so the pulses never vanish.
  out.amplitude = (0.12 + 0.88 * l ** 0.85) * (0.55 + 0.45 * rpmFrac);
  return out;
}

/** Intake suction pulse: slower and softer than blowdown, and only as big as the throttle lets it be. */
export function intakePulse(rpm, throttle, maxRpm, layout, out = {}) {
  const rpmFrac = rpmFraction(rpm, maxRpm, layout);
  out.attack = 0.0003 + crankSeconds(rpm, 30);
  out.decay = 0.0006 + crankSeconds(rpm, 45);
  out.amplitude = -(0.08 + 0.92 * clamp01(throttle) ** 1.3) * (0.35 + 0.65 * rpmFrac);
  return out;
}

/** Cycle-to-cycle combustion variation (relative standard deviation): the lumpy idle. */
export function combustionVariation(rpmFrac, load, { roughness } = DEFAULT_LAYOUT) {
  return (0.03 + 0.28 * (1 - rpmFrac) ** 3 * (1 - 0.6 * clamp01(load))) * roughness;
}

/**
 * Random delay spread (seconds) of each blowdown. The camshaft opens the valve at a crank angle,
 * so the spread is a fraction of a degree: any more and the upper harmonics drown in noise. Only
 * the unsteady crank of an idle wanders further.
 */
export function timingScatter(rpm, rpmFrac) {
  return crankSeconds(rpm, 0.1 + 1.1 * (1 - rpmFrac) ** 4);
}

/**
 * Reflection coefficient of the throttle body seen from the intake runner: a closed plate
 * behaves like a closed pipe end (+), a wide-open bore like an open one (-).
 */
export function throttleReflection(throttle) {
  return 0.75 - 1.45 * clamp01(throttle);
}

/** Low-pass corner of the muffler path in Hz: the sport exhaust's bypass flap opens with flow. */
export function exhaustCutoff(rpmFrac, load, { muffler } = DEFAULT_LAYOUT) {
  return muffler.closed + muffler.opening * rpmFrac * (0.45 + 0.55 * clamp01(load));
}

// The loads and the revs (0 idle .. 1 redline, evenly spaced) a layout's `levels` are given at.
export const LEVEL_LOADS = [0, 0.25, 0.5, 1];
export const LEVEL_REVS = Array.from({ length: 41 }, (_, i) => i / 40);
const mix = (a, b, t) => a + (b - a) * t;

/**
 * Gain of an engine's exhaust at these revs and load: evens out how strongly its pipes happen to
 * resonate, so that every car is as loud as the others in the same driving.
 */
export function outputGain(rpmFrac, load, { levels } = DEFAULT_LAYOUT) {
  const column = clamp01(rpmFrac) * (LEVEL_REVS.length - 1);
  const left = Math.min(Math.floor(column), LEVEL_REVS.length - 2);
  let row = 0;
  while (row < LEVEL_LOADS.length - 2 && load > LEVEL_LOADS[row + 1]) row++;
  const down = clamp01((load - LEVEL_LOADS[row]) / (LEVEL_LOADS[row + 1] - LEVEL_LOADS[row]));
  const less = mix(levels[row][left], levels[row][left + 1], column - left);
  const more = mix(levels[row + 1][left], levels[row + 1][left + 1], column - left);
  return 10 ** (mix(less, more, down) / 20);
}

// Share of the lift-off burst that lingers as a burble while the wheels spin the engine.
const OVERRUN_SUSTAIN = 0.06;

/** Overrun intensity after a lift-off (scales burble and pops): only at high rpm, dying away. */
export function overrunIntensity({ rpmFrac, throttle, secondsSinceLift }) {
  if (throttle > 0.15) return 0;
  const revs = smoothstep(0.3, 0.8, rpmFrac);
  // A burst right after the lift while unburnt fuel is still in the pipes, then a sparse
  // burble for as long as the engine is spun from the wheels.
  const burst = Math.exp(-secondsSinceLift / 0.8);
  return clamp01(revs * (OVERRUN_SUSTAIN + (1 - OVERRUN_SUSTAIN) * burst));
}

export function limiterEngaged(rpm, maxRpm, throttle) {
  return rpm >= maxRpm * 0.985 && throttle > 0.5;
}

/** Gear whine level: a high-rpm effect, present on drive and on the overrun. */
export function gearWhine(rpmFrac, load) {
  return 0.01 * smoothstep(0.35, 1, rpmFrac) * (0.45 + 0.55 * clamp01(load));
}

/** Turbocharger whistle: pitch (Hz) and level, from how far the compressors have spun up (0..1). */
export function turboWhistle(spool, load, { turbo } = DEFAULT_LAYOUT, out = {}) {
  const [slow, fast] = turbo.whistle;
  out.frequency = slow + (fast - slow) * spool;
  out.level = turbo.level * spool * spool * (0.35 + 0.65 * clamp01(load));
  return out;
}

/** Supercharger whine level: its bypass valve lets the air past it until the throttle asks for boost. */
export function superchargerWhine(rpmFrac, load, { supercharger } = DEFAULT_LAYOUT) {
  return supercharger ? supercharger.level * smoothstep(0, 0.7, rpmFrac) * (0.06 + 0.94 * clamp01(load) ** 1.5) : 0;
}

/** Whine of the electric drive motors: geared to the wheels, so its pitch is the road speed. */
export function motorWhine(speed, load, { motors } = DEFAULT_LAYOUT, out = {}) {
  out.frequency = motors.hzPerSpeed * speed;
  out.level = motors.level * smoothstep(1, 12, speed) * (0.3 + 0.7 * clamp01(load));
  return out;
}

/** Small seeded PRNG (mulberry32), so the synthesis and impulse responses are repeatable. */
export function createRandom(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Pure physical parameters of the procedural flat-six: crank-angle event timing, combustion
// pulse shapes and strengths, pipe geometry and the overrun/limiter rules. Shared by the
// synthesiser (engineSynth.js, run inside the audio worklet) and the main-thread mixer, and
// tested under node.
//
// The engine is a four-stroke: one cycle is 720 degrees of crank rotation. Six cylinders fire
// every 120 degrees, so the firing frequency is three times the crank frequency (order 3).
// Cylinders 1-3 sit on the left bank and 4-6 on the right; the firing order 1-6-2-4-3-5
// alternates banks, so each bank's header carries pulses every 240 degrees (order 1.5).

export const IDLE_RPM = 950;
export const CYLINDERS = 6;
export const FIRING_ORDER = [1, 6, 2, 4, 3, 5];
// Small fixed deviations (degrees) from the ideal 120-degree spacing: tolerances in the crank,
// cam timing and ignition differ per cylinder, which is part of what makes an engine sound
// uneven rather than like a pulse generator.
const FIRING_OFFSETS = [0, 2.5, -1.5, 3, 1, -2];
// Per-cylinder charge imbalance (relative strength), strongest at idle.
const CYLINDER_BALANCE = [1, 0.94, 1.05, 0.97, 1.06, 0.95];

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
// Pipe lengths in metres. The two bank headers differ in length, as they do on a real
// flat-six where one bank's primaries must route around the gearbox.
export const PIPES = Object.freeze({
  leftHeader: 0.72,
  rightHeader: 0.86,
  collector: 1.15,
  intakeRunner: 0.4,
});

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function firingFrequency(rpm) {
  return (rpm / 60) * (CYLINDERS / 2);
}

/** Frequency of one full four-stroke cycle: the half-order fundamental. */
export function cycleFrequency(rpm) {
  return rpm / 120;
}

/** 0 at idle, 1 at the redline. */
export function rpmFraction(rpm, maxRpm) {
  return clamp01((rpm - IDLE_RPM) / Math.max(1, maxRpm - IDLE_RPM));
}

/** Seconds the crank needs to turn `degrees` at `rpm`. */
export function crankSeconds(rpm, degrees) {
  return degrees / (6 * Math.max(rpm, 60));
}

export function bankOf(cylinder) {
  return cylinder <= 3 ? 0 : 1;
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
export function cycleEvents() {
  const events = [];
  FIRING_ORDER.forEach((cylinder, slot) => {
    const firing = slot * 120 + FIRING_OFFSETS[slot];
    const bank = bankOf(cylinder);
    const add = (offset, type) => events.push({ angle: (((firing + offset) % 720) + 720) % 720, type, slot, bank });
    add(EXHAUST_VALVE_OPENS, EVENT_EXHAUST);
    add(INTAKE_VALVE_OPENS, EVENT_INTAKE);
    add(EXHAUST_VALVE_CLOSES, EVENT_VALVE_SEAT);
    add(INTAKE_VALVE_CLOSES, EVENT_VALVE_SEAT);
  });
  return events.sort((a, b) => a.angle - b.angle);
}

export function cylinderBalance(slot, rpmFrac) {
  // Imbalance matters at idle; at speed the mixture and timing even out.
  return 1 + (CYLINDER_BALANCE[slot] - 1) * (1 - 0.7 * rpmFrac);
}

/**
 * Throttle-closed fuelling: the engine keeps burning a little fuel to hold idle, and the ECU
 * cuts fuel entirely on the overrun above ~1800 rpm.
 */
export function idleCombustion(rpm) {
  return 0.22 * (1 - smoothstep(1250, 1800, rpm));
}

/** Combustion load that sets the cylinder pressure at exhaust valve opening. */
export function combustionLoad(rpm, load) {
  return Math.max(clamp01(load), idleCombustion(rpm));
}

// Blowdown cannot take longer than the cylinder needs to empty through a partly open valve,
// however slowly the crank turns, so low-rpm pulses keep a sharp edge.
const MAX_BLOWDOWN_ATTACK = 0.0011;
const MAX_BLOWDOWN_DECAY = 0.0026;

/**
 * Blowdown pulse of one cylinder. The exhaust valve opens over a fixed crank angle, so the pulse
 * shortens as the revs rise; a fuller cylinder blows down harder and faster.
 */
export function exhaustPulse(rpm, load, maxRpm) {
  const rpmFrac = rpmFraction(rpm, maxRpm);
  const l = clamp01(load);
  return {
    attack: 0.00015 + Math.min(MAX_BLOWDOWN_ATTACK, crankSeconds(rpm, 16)) * (1.25 - 0.55 * l),
    decay: 0.0004 + Math.min(MAX_BLOWDOWN_DECAY, crankSeconds(rpm, 34)) * (1.15 - 0.4 * l),
    // A motored cylinder (no fuel) still pushes out compressed air, so the pulses never vanish.
    amplitude: (0.12 + 0.88 * l ** 0.85) * (0.55 + 0.45 * rpmFrac),
  };
}

/** Intake suction pulse: slower and softer than blowdown, and only as big as the throttle lets it be. */
export function intakePulse(rpm, throttle, maxRpm) {
  const rpmFrac = rpmFraction(rpm, maxRpm);
  return {
    attack: 0.0003 + crankSeconds(rpm, 30),
    decay: 0.0006 + crankSeconds(rpm, 45),
    amplitude: -(0.08 + 0.92 * clamp01(throttle) ** 1.3) * (0.35 + 0.65 * rpmFrac),
  };
}

/** Cycle-to-cycle combustion variation (relative standard deviation): the lumpy idle. */
export function combustionVariation(rpmFrac, load) {
  return 0.03 + 0.28 * (1 - rpmFrac) ** 3 * (1 - 0.6 * clamp01(load));
}

/** Random delay spread (seconds) of each blowdown: timing scatter is largest at idle. */
export function timingScatter(rpmFrac) {
  return 0.00008 + 0.0004 * (1 - rpmFrac) ** 2;
}

/**
 * Reflection coefficient of the throttle body seen from the intake runner: a closed plate
 * behaves like a closed pipe end (+), a wide-open bore like an open one (-).
 */
export function throttleReflection(throttle) {
  return 0.75 - 1.45 * clamp01(throttle);
}

/** Low-pass corner of the muffler path in Hz: the sport exhaust's bypass flap opens with flow. */
export function exhaustCutoff(rpmFrac, load) {
  // A race exhaust barely muffles: even the idle keeps its 1-2 kHz edge.
  return 1800 + 4800 * rpmFrac * (0.45 + 0.55 * clamp01(load));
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

/** Gearbox input-shaft mesh order: whine at rpm / 60 * this. */
export const GEAR_WHINE_ORDER = 27;

/** Gear whine level: a high-rpm effect, present on drive and on the overrun. */
export function gearWhine(rpmFrac, load) {
  return 0.01 * smoothstep(0.35, 1, rpmFrac) * (0.45 + 0.55 * clamp01(load));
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

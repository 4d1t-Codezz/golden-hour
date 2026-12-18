// Pure acoustic model of a high-revving naturally aspirated flat-six. Shared by the audio
// worklet (which cannot touch the DOM) and the main-thread mixer, and tested under node.
//
// Engine orders are multiples of the crank frequency (rpm / 60). A four-stroke completes one
// cycle every two revolutions, so the periodic waveform's fundamental is order 0.5 and every
// partial k of the cycle is order k / 2. Six cylinders fire three times per revolution, which
// makes order 3 (and its multiples) the dominant firing tone; each bank of three cylinders
// fires 1.5 times per revolution, which gives the flat-six its characteristic 1.5 / 4.5 growl.

export const IDLE_RPM = 900;
export const CYLINDERS = 6;
/** Upper bound on partials; the worklet's wavetable size is chosen to hold this many. */
export const MAX_HARMONICS = 192;
// Above this the stack only adds fizz; the combustion noise covers the real top end.
const PARTIAL_CEILING_HZ = 7000;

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

export function orderOfHarmonic(k) {
  return k / 2;
}

/** How many cycle partials fit below the ceiling and Nyquist at this rpm. */
export function harmonicCount(rpm, sampleRate) {
  const ceiling = Math.min(PARTIAL_CEILING_HZ, sampleRate * 0.45);
  const fundamental = Math.max(cycleFrequency(rpm), 1);
  return Math.max(1, Math.min(MAX_HARMONICS, Math.floor(ceiling / fundamental)));
}

/** 0 at idle, 1 at the redline. */
export function rpmFraction(rpm, maxRpm) {
  return clamp01((rpm - IDLE_RPM) / Math.max(1, maxRpm - IDLE_RPM));
}

/**
 * Amplitude of each cycle partial k = 1..count (index k - 1), normalised to unit energy so the
 * timbre and the loudness are independent controls.
 */
export function orderLevels({ rpm, load, maxRpm }, count, out = new Float32Array(count)) {
  const rpmFrac = rpmFraction(rpm, maxRpm);
  const fundamental = cycleFrequency(rpm);
  // Load and revs both open the spectrum: a pulling engine is far brighter than a coasting one.
  const tiltCorner = 220 + 900 * load + 700 * rpmFrac;
  // The metallic top-end scream only appears near the top of the rev range under load.
  const rasp = 0.5 * load * rpmFrac * rpmFrac;
  let sum = 0;
  for (let k = 1; k <= count; k++) {
    let level;
    if (k % 6 === 0) level = 1;
    else if (k % 3 === 0) level = 0.42 + 0.3 * load;
    // Uneven half orders come from cylinder-to-cylinder imbalance: a lumpy rumble that the
    // ear hears mostly at low revs.
    else if (k <= 2) level = 0.22 + 0.25 * (1 - rpmFrac);
    else level = 0.08 + 0.14 * (1 - rpmFrac) + 0.06 * load;

    const frequency = k * fundamental;
    const tilt = 1 / (1 + (frequency / tiltCorner) ** 1.7);
    const raspBand = Math.exp(-(((frequency - 2600) / 1100) ** 2));
    const amplitude = level * (tilt + rasp * raspBand);
    out[k - 1] = amplitude;
    sum += amplitude * amplitude;
  }
  const norm = sum > 0 ? 1 / Math.sqrt(sum) : 0;
  for (let i = 0; i < count; i++) out[i] *= norm;
  out.fill(0, count);
  return out;
}

/** Overall engine level from 0..1 rpm fraction and load: audible at idle, loud at the top. */
export function engineLoudness(rpmFrac, load) {
  return (0.32 + 0.68 * load) * (0.4 + 0.6 * rpmFrac);
}

/** Intake resonance: opens with the throttle plate, rises with the air speed through it. */
export function intakeHowl(rpmFrac, throttle) {
  return {
    gain: clamp01(throttle) ** 1.5 * (0.25 + 0.75 * rpmFrac),
    frequency: 380 + 1250 * rpmFrac,
  };
}

/** Pop and crackle probability per firing event after a lift-off. */
export function overrunIntensity({ rpmFrac, throttle, secondsSinceLift }) {
  if (throttle > 0.15) return 0;
  const revs = smoothstep(0.4, 0.85, rpmFrac);
  // A burst right after the lift that dies down while the fuelling settles, plus an
  // occasional burble for as long as the engine is spun from the wheels.
  const burst = Math.exp(-secondsSinceLift / 0.9);
  return clamp01(revs * (0.12 + 0.88 * burst));
}

export function limiterEngaged(rpm, maxRpm, throttle) {
  return rpm >= maxRpm * 0.985 && throttle > 0.5;
}

/** Low-pass corner of the exhaust path in Hz. */
export function exhaustCutoff(rpmFrac, load) {
  return 1100 + 5200 * rpmFrac * (0.45 + 0.55 * load);
}

/** Small seeded PRNG (mulberry32), so worklet jitter and impulse responses are repeatable. */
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

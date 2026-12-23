// The sounds of the menus: ticks and muted thuds like good switchgear. Each is a strike or two on
// a few damped modes of a small solid part, plus the dry contact noise of the strike. The modes
// stop within a few turns, so nothing is heard as a note, and all of them reach above the 200 Hz
// or so where a laptop's speakers begin.
import { createRandom } from './engineModel.js';

/**
 * seconds   length
 * peak      loudest sample. The compressors that follow lift such quiet sounds by about 13 dB.
 * strikes   at: seconds from the start; modes: [{ hz, tau (seconds to fall to 37 %), gain }];
 *           contact: { hz (low-pass), tau, gain } of the noise
 */
export const MENU_SOUNDS = Object.freeze({
  // The focus moves on: a camera dial's click, felt more than heard.
  move: {
    seconds: 0.018,
    peak: 0.012,
    strikes: [{ at: 0, modes: [{ hz: 1250, tau: 0.0022, gain: 1 }, { hz: 420, tau: 0.005, gain: 0.5 }], contact: { hz: 3800, tau: 0.0012, gain: 0.7 } }],
  },
  // One step of a slider, a switch or a row of choices.
  detent: {
    seconds: 0.012,
    peak: 0.013,
    strikes: [{ at: 0, modes: [{ hz: 1700, tau: 0.0014, gain: 1 }, { hz: 620, tau: 0.003, gain: 0.45 }], contact: { hz: 4200, tau: 0.0008, gain: 0.8 } }],
  },
  // A firm button: it bottoms out, then comes back up.
  confirm: {
    seconds: 0.062,
    peak: 0.028,
    strikes: [
      { at: 0, modes: [{ hz: 230, tau: 0.011, gain: 1 }, { hz: 560, tau: 0.005, gain: 0.85 }, { hz: 1150, tau: 0.002, gain: 0.4 }], contact: { hz: 2600, tau: 0.0014, gain: 0.6 } },
      { at: 0.03, modes: [{ hz: 520, tau: 0.003, gain: 0.22 }], contact: { hz: 2600, tau: 0.001, gain: 0.16 } },
    ],
  },
  // The same button, let go.
  back: {
    seconds: 0.052,
    peak: 0.024,
    strikes: [{ at: 0, modes: [{ hz: 185, tau: 0.012, gain: 1 }, { hz: 400, tau: 0.006, gain: 0.7 }], contact: { hz: 1500, tau: 0.0014, gain: 0.4 } }],
  },
  // A switch that is locked: padded, no click.
  blocked: {
    seconds: 0.07,
    peak: 0.024,
    strikes: [
      { at: 0, modes: [{ hz: 150, tau: 0.011, gain: 1 }, { hz: 290, tau: 0.007, gain: 0.55 }], contact: { hz: 500, tau: 0.002, gain: 0.2 } },
      { at: 0.034, modes: [{ hz: 140, tau: 0.01, gain: 0.5 }], contact: { hz: 400, tau: 0.002, gain: 0.1 } },
    ],
  },
  // Off you go: a door latch, then the weight behind it.
  drive: {
    seconds: 0.088,
    peak: 0.036,
    strikes: [
      { at: 0, modes: [{ hz: 480, tau: 0.005, gain: 0.8 }], contact: { hz: 2400, tau: 0.0014, gain: 0.4 } },
      { at: 0.016, modes: [{ hz: 105, tau: 0.018, gain: 1 }, { hz: 240, tau: 0.01, gain: 0.95 }], contact: { hz: 900, tau: 0.003, gain: 0.25 } },
    ],
  },
});

const ATTACK = 0.0004;
/** Share of the sound over which it is led to silence. */
const FADE = 0.25;

/** One menu sound as samples. */
export function renderMenuSound(name, sampleRate) {
  const { seconds, peak, strikes } = MENU_SOUNDS[name];
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  const random = createRandom(5);
  for (const { at, modes, contact } of strikes) {
    const smoothing = 1 - Math.exp((-2 * Math.PI * contact.hz) / sampleRate);
    let noise = 0;
    for (let i = Math.round(at * sampleRate); i < samples.length; i++) {
      const t = i / sampleRate - at;
      noise += smoothing * (random() * 2 - 1 - noise);
      let sum = contact.gain * noise * Math.exp(-t / contact.tau);
      for (const { hz, tau, gain } of modes) sum += gain * Math.sin(2 * Math.PI * hz * t) * Math.exp(-t / tau);
      samples[i] += (1 - Math.exp(-t / ATTACK)) * sum;
    }
  }
  const fade = Math.round(FADE * samples.length);
  for (let i = 0; i < fade; i++) samples[samples.length - 1 - i] *= i / fade;
  const loudest = samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  return samples.map((x) => (x * peak) / loudest);
}

/** Milliseconds before a sound may repeat: a held key or a dragged slider must not rattle. */
const MIN_GAP = 60;
const PITCH_SPREAD = 0.05;
const LEVEL_SPREAD = 0.2;

/** Plays menu sounds into `output`; `volume` 0..1. */
export function createMenuSoundPlayer(context, output, { now = () => performance.now() } = {}) {
  const buffers = Object.fromEntries(
    Object.keys(MENU_SOUNDS).map((name) => {
      const samples = renderMenuSound(name, context.sampleRate);
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.copyToChannel(samples, 0);
      return [name, buffer];
    }),
  );
  const lastAt = {};
  return {
    play(name, volume = 1) {
      if (volume === 0 || now() - lastAt[name] < MIN_GAP) return;
      lastAt[name] = now();
      const source = context.createBufferSource();
      source.buffer = buffers[name];
      source.playbackRate.value = 1 + PITCH_SPREAD * (Math.random() - 0.5);
      const level = context.createGain();
      level.gain.value = volume * (1 + LEVEL_SPREAD * (Math.random() - 0.5));
      source.connect(level).connect(output);
      source.start();
    },
  };
}

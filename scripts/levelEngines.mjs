// Measures how loud the synthesis of every engine happens to come out, over the revs and the pedal,
// and writes the gains that make them all equally loud to src/audio/engineLevels.js. Run it again
// after any change to how an engine sounds (tests/engineLayouts.test.js says when it is due).
//   node scripts/levelEngines.mjs
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import { ENGINE_LAYOUTS } from '../src/audio/engineLayouts.js';
import { LEVEL_LOADS, LEVEL_REVS } from '../src/audio/engineModel.js';
import { createSynth } from '../src/audio/createSynth.js';
import { EngineVoicing } from '../src/audio/engineVoicing.js';
import { loudness } from './loudness.mjs';

const RATE = 48000;
const BLOCK = 128;
const SETTLE_SECONDS = 0.3;
const SECONDS = 0.9;
// The revs wander by this fraction while measuring, so that a single resonance of the pipes, which
// a driver passes through in no time, does not decide the figure.
const REV_WANDER = 0.03;
const REV_WANDER_HZ = 2.5;
// The gains only act on the exhaust, so where the engine bay is loud one round corrects too little.
const ROUNDS = 3;

const mix = (a, b, t) => a + (b - a) * t;

/**
 * How loud any engine plays into the mix (LUFS) at these revs (0 idle .. 1 redline) and load. The
 * pedal makes most of the difference, about twice as loud between lifted and flat out; an idle
 * stands out a little, as nothing else is heard then.
 */
export function targetLoudness(revs, load) {
  const closed = revs < 0.2 ? mix(-23.5, -27, revs / 0.2) : mix(-27, -26, (revs - 0.2) / 0.8);
  const cruising = mix(-21, -17.5, revs);
  const open = mix(-18, -12.5, revs);
  return load < 0.25 ? mix(closed, cruising, load / 0.25) : mix(cruising, open, (load - 0.25) / 0.75);
}

/** Loudness (LUFS) of a car's engine, as one of the cameras hears it, held at these revs and load. */
export function engineLoudness(spec, layout, revs, load, view = 'chase') {
  const synth = createSynth(RATE, layout, 7);
  const voicing = new EngineVoicing(RATE);
  voicing.setFrontEngine(layout.frontEngine);
  voicing.setPerspective(view);
  const blocks = Math.ceil((SECONDS * RATE) / BLOCK);
  const out = new Float32Array(blocks * BLOCK);
  const exhaust = new Float32Array(BLOCK);
  const bay = new Float32Array(BLOCK);
  const params = { maxRpm: spec.maxRpm, load, throttle: load, cut: 0, limiter: 0, overrun: 0, spool: load * Math.min(1, 1.3 * revs), speed: 55 * revs };
  const rpm = mix(layout.idleRpm, spec.maxRpm, revs);
  for (let b = 0; b < blocks; b++) {
    params.rpm = rpm * (1 + (revs > 0 ? REV_WANDER : 0) * Math.sin((2 * Math.PI * REV_WANDER_HZ * b * BLOCK) / RATE));
    synth.render(params, exhaust, bay);
    voicing.process(exhaust, bay);
    for (let i = 0; i < BLOCK; i++) out[b * BLOCK + i] = exhaust[i] + bay[i];
  }
  return loudness(out, SETTLE_SECONDS * RATE);
}

/** Gains (dB) by load and revs for one layout, halfway between the cars that share it. */
function measureLevels(layout, specs) {
  let levels = LEVEL_LOADS.map(() => LEVEL_REVS.map(() => 0));
  for (let round = 0; round < ROUNDS; round++) {
    levels = LEVEL_LOADS.map((load, l) => LEVEL_REVS.map((revs, r) => {
      const errors = specs.map((spec) => engineLoudness(spec, { ...layout, levels }, revs, load) - targetLoudness(revs, load));
      return levels[l][r] - (Math.max(...errors) + Math.min(...errors)) / 2;
    }));
  }
  return levels.map((row) => row.map((gain) => Math.round(gain * 10) / 10));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const specs = Object.groupBy(Object.values(CAR_SPECS), ({ engine }) => engine);
  const engines = Object.entries(ENGINE_LAYOUTS).filter(([, layout]) => !layout.isElectric).map(([name, layout]) => {
    const rows = measureLevels(layout, specs[name]).map((row) => `    [${row.join(', ')}],\n`);
    return `  ${name}: [\n${rows.join('')}  ],\n`;
  });
  writeFileSync(new URL('../src/audio/engineLevels.js', import.meta.url), `// Written by scripts/levelEngines.mjs: do not edit by hand.
// Gains (dB) that make every engine as loud as the others: a row for each of engineModel.js's
// LEVEL_LOADS, a column for each of its LEVEL_REVS.
export const ENGINE_LEVELS = {
${engines.join('')}};
`);
}

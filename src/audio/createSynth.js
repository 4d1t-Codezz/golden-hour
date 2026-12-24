import { ElectricSynth } from './electricSynth.js';
import { EngineSynth } from './engineSynth.js';

/** The synthesiser that plays a layout of engineLayouts.js. */
export const createSynth = (sampleRate, layout, seed) =>
  layout.isElectric ? new ElectricSynth(sampleRate, layout, seed) : new EngineSynth(sampleRate, layout, seed);

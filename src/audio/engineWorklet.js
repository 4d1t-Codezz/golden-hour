// AudioWorklet wrapper around the physically modelled engine (engineSynth.js), voiced for
// playback and for the current camera's perspective (engineVoicing.js).
// Output channel 0: exhaust (tailpipes, behind the car). Channel 1: engine bay (intake,
// valvetrain, gearbox). Both are already balanced for the camera; the main thread sums them.

import { createSynth } from './createSynth.js';
import { DEFAULT_LAYOUT, engineLayout } from './engineLayouts.js';
import { EngineVoicing } from './engineVoicing.js';

class CarEngine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 950, minValue: 0, maxValue: 25000, automationRate: 'k-rate' },
      { name: 'maxRpm', defaultValue: 9500, minValue: 1000, maxValue: 25000, automationRate: 'k-rate' },
      // Cylinder filling 0..1 (engine load); the throttle plate opening is separate because the
      // intake hears the plate while the exhaust hears the combustion.
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      // Ignition cut (gear shifts).
      { name: 'cut', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'limiter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      // Afterfire probability scale on the overrun.
      { name: 'overrun', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      // Turbocharger speed 0..1, and the road speed (m/s) electric drive motors turn with.
      { name: 'spool', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'speed', defaultValue: 0, minValue: 0, maxValue: 150, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.synth = createSynth(sampleRate, DEFAULT_LAYOUT);
    // The engine of the car just picked, waiting for the old one to fade out.
    this.nextSynth = null;
    this.gain = 1;
    this.voicing = new EngineVoicing(sampleRate);
    this.params = { rpm: 950, maxRpm: 9500, load: 0, throttle: 0, cut: 0, limiter: 0, overrun: 0, spool: 0, speed: 0 };
    this.port.onmessage = (event) => {
      if (event.data?.type === 'crack') this.synth.crack(event.data.amount ?? 1);
      else if (event.data?.type === 'perspective') this.voicing.setPerspective(event.data.view);
      else if (event.data?.type === 'engine') {
        const layout = engineLayout(event.data.engine);
        this.nextSynth = createSynth(sampleRate, layout);
        this.voicing.setFrontEngine(layout.frontEngine);
      }
    };
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const params = this.params;
    for (const name in params) params[name] = parameters[name][0];
    const bay = output[1] ?? null;
    this.synth.render(params, output[0], bay);
    this.fade(output[0], bay);
    this.voicing.process(output[0], bay);
    return true;
  }

  /** Changing engines dips to silence and back over two blocks, so the swap cannot click. */
  fade(exhaust, bay) {
    if (!this.nextSynth && this.gain === 1) return;
    const from = this.gain;
    this.gain = this.nextSynth ? 0 : 1;
    const step = (this.gain - from) / exhaust.length;
    for (let i = 0; i < exhaust.length; i++) {
      const gain = from + step * (i + 1);
      exhaust[i] *= gain;
      if (bay) bay[i] *= gain;
    }
    if (this.nextSynth) {
      this.synth = this.nextSynth;
      this.nextSynth = null;
    }
  }
}

registerProcessor('car-engine', CarEngine);

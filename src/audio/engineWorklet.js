// AudioWorklet wrapper around the physically modelled flat-six (engineSynth.js), voiced for
// playback and for the current camera's perspective (engineVoicing.js).
// Output channel 0: exhaust (tailpipes, behind the car). Channel 1: engine bay (intake,
// valvetrain, gearbox). Both are already balanced for the camera; the main thread sums them.

import { FlatSixSynth } from './engineSynth.js';
import { EngineVoicing } from './engineVoicing.js';

class FlatSixEngine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 950, minValue: 0, maxValue: 14000, automationRate: 'k-rate' },
      { name: 'maxRpm', defaultValue: 9500, minValue: 1000, maxValue: 14000, automationRate: 'k-rate' },
      // Cylinder filling 0..1 (engine load); the throttle plate opening is separate because the
      // intake hears the plate while the exhaust hears the combustion.
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      // Ignition cut (gear shifts).
      { name: 'cut', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'limiter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      // Afterfire probability scale on the overrun.
      { name: 'overrun', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.synth = new FlatSixSynth(sampleRate);
    this.voicing = new EngineVoicing(sampleRate);
    this.params = { rpm: 950, maxRpm: 9500, load: 0, throttle: 0, cut: 0, limiter: 0, overrun: 0 };
    this.port.onmessage = (event) => {
      if (event.data?.type === 'crack') this.synth.crack(event.data.amount ?? 1);
      else if (event.data?.type === 'perspective') this.voicing.setPerspective(event.data.view);
    };
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const params = this.params;
    for (const name in params) params[name] = parameters[name][0];
    const bay = output[1] ?? null;
    this.synth.render(params, output[0], bay);
    this.voicing.process(output[0], bay);
    return true;
  }
}

registerProcessor('flat-six-engine', FlatSixEngine);

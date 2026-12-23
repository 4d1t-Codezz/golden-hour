// Just enough Web Audio for node tests to build carAudio.js's graph and see how loud each part of
// it reaches the speakers. It makes no sound: parameters jump straight to the value they were last
// asked for, and only gain nodes change the level.

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    /** Every smoothed change: { value, tau }. */
    this.glides = [];
    // A signal can steer a parameter, but it is not heard through it.
    this.inputs = [];
    this.outputs = [];
  }
  setTargetAtTime(value, time, tau) {
    this.value = value;
    this.glides.push({ value, tau });
    return this;
  }
  setValueAtTime(value) {
    this.value = value;
    return this;
  }
  linearRampToValueAtTime(value) {
    return this.setValueAtTime(value);
  }
  exponentialRampToValueAtTime(value) {
    return this.setValueAtTime(value);
  }
}

class FakeNode {
  constructor(context, kind) {
    this.context = context;
    this.kind = kind;
    this.outputs = [];
    this.inputs = [];
    for (const name of ['gain', 'frequency', 'Q', 'threshold', 'knee', 'ratio', 'attack', 'release', 'pan', 'playbackRate', 'delayTime']) {
      this[name] = new FakeParam(name === 'gain' ? 1 : 0);
    }
  }
  connect(node) {
    this.outputs.push(node);
    node.inputs.push(this);
    return node;
  }
  disconnect(node) {
    for (const output of this.outputs) if (!node || output === node) output.inputs = output.inputs.filter((input) => input !== this);
    this.outputs = node ? this.outputs.filter((output) => output !== node) : [];
  }
  start() {}
  stop() {}
  getFloatTimeDomainData() {}
}

export class FakeAudioContext {
  static latest = null;

  constructor() {
    this.sampleRate = 8000;
    this.currentTime = 0;
    this.state = 'running';
    this.destination = new FakeNode(this, 'Destination');
    this.audioWorklet = { addModule: async () => {} };
    /** Every node made, in order. */
    this.nodes = [];
    FakeAudioContext.latest = this;
  }
  async resume() {
    this.state = 'running';
  }
  async suspend() {
    this.state = 'suspended';
  }
  createBuffer(channels, length) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, getChannelData: (i) => data[i], copyToChannel: (source, i) => data[i].set(source) };
  }
}
for (const kind of ['Gain', 'BiquadFilter', 'DynamicsCompressor', 'WaveShaper', 'Analyser', 'Convolver', 'ChannelSplitter', 'ChannelMerger', 'BufferSource', 'Oscillator', 'StereoPanner', 'Delay']) {
  FakeAudioContext.prototype[`create${kind}`] = function create() {
    const node = new FakeNode(this, kind);
    this.nodes.push(node);
    return node;
  };
}

export class FakeWorkletNode extends FakeNode {
  constructor(context) {
    super(context, 'AudioWorklet');
    this.parameters = new Map(
      ['rpm', 'maxRpm', 'load', 'throttle', 'cut', 'limiter', 'overrun', 'spool', 'speed'].map((name) => [name, new FakeParam()]),
    );
    this.port = { messages: [], postMessage: (message) => this.port.messages.push(message) };
    context.nodes.push(this);
  }
}

/** Makes `new AudioContext()` and `new AudioWorkletNode()` build fakes. */
export function installFakeAudio() {
  globalThis.AudioContext = FakeAudioContext;
  globalThis.AudioWorkletNode = FakeWorkletNode;
}

/** Summed gain over every path from `node` to the speakers. */
export function gainToSpeakers(node) {
  if (node.kind === 'Destination') return 1;
  const own = node.kind === 'Gain' ? node.gain.value : 1;
  if (own === 0) return 0;
  return own * node.outputs.reduce((sum, output) => sum + gainToSpeakers(output), 0);
}

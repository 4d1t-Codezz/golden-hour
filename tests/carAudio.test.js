// The Web Audio graph as a whole, built from fakes: what reaches the speakers, and how loud.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createCarAudio } from '../src/audio/carAudio.js';
import { createAudioStateTracker } from '../src/audio/audioState.js';
import { FakeAudioContext, gainToSpeakers, installFakeAudio } from './fakeAudioContext.js';

before(installFakeAudio);

const DRIVING = { rpm: 6000, maxRpm: 9500, throttle: 1, load: 1, speed: 40, surface: 'asphalt' };
const FRAME = 1 / 60;

async function drive(prepare = () => {}, road) {
  const audio = createCarAudio(road);
  prepare(audio);
  await audio.start();
  audio.update(DRIVING, FRAME);
  const { nodes } = FakeAudioContext.latest;
  const engine = nodes.find((node) => node.kind === 'AudioWorklet');
  return { audio, engine };
}

/** Gain from `node` into the convolvers: how much of it the walls get to answer. */
const gainToWalls = (node) => {
  if (node.kind === 'Convolver') return 1;
  const own = node.kind === 'Gain' ? node.gain.value : 1;
  return own && own * node.outputs.reduce((sum, output) => sum + gainToWalls(output), 0);
};

test('in a tunnel the engine and the horn of a passing car come back off the walls', async () => {
  const { audio, engine } = await drive(undefined, { tunnels: [{ start: 1000, end: 1500 }] });
  const { nodes } = FakeAudioContext.latest;
  const hornAt = (along) => {
    audio.update({ ...DRIVING, along }, FRAME);
    audio.passBy(1, 'Near miss', 'sedan');
    const reed = nodes.findLast((node) => node.kind === 'Oscillator');
    // Compared with itself outside, the envelope of the horn cancels out.
    nodes.filter((node) => node.kind === 'Gain' && node.gain.value === 0.001).forEach((node) => (node.gain.value = 1));
    return gainToWalls(reed);
  };
  const horn = [hornAt(100), hornAt(1250)];
  assert.ok(horn[1] > horn[0] * 5, `${horn}`);
  audio.update({ ...DRIVING, along: 100 }, FRAME);
  const outside = [gainToWalls(engine), gainToSpeakers(engine)];
  audio.update({ ...DRIVING, along: 1250 }, FRAME);
  assert.ok(gainToWalls(engine) > outside[0] * 5);
  assert.ok(gainToSpeakers(engine) > outside[1]);
});

test('the long echo rings on after the tunnel and is then switched off to save its cost', async () => {
  const { audio } = await drive(undefined, { tunnels: [{ start: 1000, end: 1500 }] });
  const echoRuns = () => FakeAudioContext.latest.nodes.filter((node) => node.kind === 'Convolver').every((node) => node.inputs.length > 0);
  const roll = (along, seconds) => {
    for (let t = 0; t < seconds; t += FRAME) audio.update({ ...DRIVING, along }, FRAME);
  };
  roll(100, 1);
  assert.equal(echoRuns(), false);
  roll(1250, 1);
  assert.equal(echoRuns(), true);
  roll(1800, 2);
  assert.equal(echoRuns(), true);
  roll(1800, 2);
  assert.equal(echoRuns(), false);
});

const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

test('going to another tab fades the sound out before it stops, so that it cannot click', async () => {
  const { audio, engine } = await drive();
  const playing = gainToSpeakers(engine);
  globalThis.document = { hidden: true };
  try {
    audio.resume();
    assert.equal(gainToSpeakers(engine), 0, 'fading');
    assert.equal(audio.isRunning, true, 'while it can still be heard');
    await wait(0.2);
    assert.equal(audio.isRunning, false);
  } finally {
    delete globalThis.document;
  }
  await audio.resume();
  assert.equal(audio.isRunning, true);
  assert.equal(gainToSpeakers(engine), playing);
});

test('pausing silences the drive at once, echoes included, and leaves the menus their voice', async () => {
  const { audio, engine } = await drive(undefined, { tunnels: [{ start: 1000, end: 1500 }] });
  audio.update({ ...DRIVING, along: 1250 }, FRAME);
  const { nodes } = FakeAudioContext.latest;
  audio.suspend();
  assert.equal(gainToSpeakers(engine), 0);
  for (const echo of nodes.filter((node) => node.kind === 'Convolver')) assert.equal(gainToSpeakers(echo), 0);
  audio.menuSound('confirm');
  assert.ok(gainToSpeakers(nodes.filter((node) => node.kind === 'BufferSource').at(-1)) > 0);
  assert.equal(audio.isRunning, true);
  await audio.resume();
});

test('a menu that is closed again at once does not stop the sound', async () => {
  const { audio, engine } = await drive();
  const playing = gainToSpeakers(engine);
  audio.suspend();
  audio.resume();
  audio.setVolume({});
  await wait(0.2);
  assert.equal(audio.isRunning, true);
  assert.equal(gainToSpeakers(engine), playing);
});

test('changing the volume in the pause menu stays silent until driving goes on', async () => {
  const { audio, engine } = await drive();
  audio.suspend();
  audio.setVolume({ master: 1 });
  assert.equal(gainToSpeakers(engine), 0);
  audio.resume();
  assert.ok(gainToSpeakers(engine) > 0);
});

test('a tunnel roof keeps the rain off the car', async () => {
  const { audio } = await drive();
  const tracker = createAudioStateTracker();
  const car = { rpm: 6000, maxRpm: 9500, gear: 4, speed: 40, wheelSlip: [0, 0, 0, 0] };
  // The rain is the only layer around 4800 Hz.
  const rain = FakeAudioContext.latest.nodes.find((node) => node.kind === 'BiquadFilter' && node.frequency.value === 4800);
  const rainIn = (tunnel) => {
    audio.update(tracker.update(car, { throttle: 1 }, { grip: 1, rain: 1, tunnel }), FRAME);
    return gainToSpeakers(rain);
  };
  const open = rainIn(0);
  assert.ok(open > 0);
  assert.ok(rainIn(1) < open / 4);
});

test('rain drums on the glass and the wipers rush only for a driver in the cabin', async () => {
  const { audio } = await drive();
  const tracker = createAudioStateTracker();
  const car = { rpm: 6000, maxRpm: 9500, gear: 4, speed: 40, wheelSlip: [0, 0, 0, 0] };
  const [glass, rubber] = [1150, 520].map((band) => FakeAudioContext.latest.nodes.find((node) => node.kind === 'BiquadFilter' && node.frequency.value === band));
  const heard = (env) => {
    audio.update(tracker.update(car, { throttle: 1 }, { grip: 1, ...env }), FRAME);
    return [glass, rubber].map(gainToSpeakers);
  };
  assert.ok(heard({ view: 'cockpit', rain: 1, wipers: 1 }).every((gain) => gain > 0));
  assert.deepEqual(heard({ view: 'cockpit', rain: 0, wipers: 0 }), [0, 0]);
  assert.deepEqual(heard({ view: 'chase', rain: 1, wipers: 1 }), [0, 0]);
});

test('a hard hit breaks glass, a light one only thumps', async () => {
  const ringing = async (impact) => {
    const { audio } = await drive();
    const { nodes } = FakeAudioContext.latest;
    const before = nodes.length;
    audio.update({ ...DRIVING, impact }, FRAME);
    return nodes.slice(before).filter((node) => node.kind === 'Oscillator' && node.frequency.value > 2000).length;
  };
  assert.equal(await ringing(0.2), 0);
  assert.ok((await ringing(0.8)) > 3);
});

/** Nodes made while `act` runs. */
const madeDuring = (act) => {
  const { nodes } = FakeAudioContext.latest;
  const before = nodes.length;
  act();
  return nodes.slice(before);
};

test('inside a car the body muffles the tyres and the wind, in the open it does not', async () => {
  const { audio } = await drive();
  const { nodes } = FakeAudioContext.latest;
  // Starts wide open; nothing else in the graph has its corner there.
  const body = nodes.find((node) => node.kind === 'BiquadFilter' && node.frequency.value === 20000);
  const cornerIn = (view) => {
    audio.update({ ...DRIVING, view }, FRAME);
    return body.frequency.value;
  };
  assert.ok(cornerIn('cockpit') < 2000);
  assert.equal(cornerIn('cabin'), cornerIn('cockpit'));
  assert.equal(cornerIn('onboard'), 20000);
  assert.equal(cornerIn('chase'), 20000);
});

test('from the middle of the car everything sounds as it does from the driver\'s seat', async () => {
  const gainsIn = async (view) => {
    const { audio } = await drive();
    audio.update({ ...DRIVING, rain: 1, wipers: 1, view }, FRAME);
    return FakeAudioContext.latest.nodes.filter((node) => node.kind === 'Gain').map((node) => node.gain.value);
  };
  assert.deepEqual(await gainsIn('cabin'), await gainsIn('cockpit'));
  assert.notDeepEqual(await gainsIn('onboard'), await gainsIn('cockpit'));
});

test('a hard bump shakes the trim, once, and only for a listener inside', async () => {
  const ticks = async (view, bump) => {
    const { audio } = await drive();
    audio.update({ ...DRIVING, view }, FRAME);
    return madeDuring(() => {
      for (let i = 0; i < 3; i++) audio.update({ ...DRIVING, view, bump }, FRAME);
    }).filter((node) => node.kind === 'BufferSource').length;
  };
  assert.equal(await ticks('cockpit', 0.5), 1);
  assert.equal(await ticks('cockpit', 0.02), 0);
  assert.equal(await ticks('chase', 0.5), 0);
});

test('the air closes in on the driver at a tunnel mouth', async () => {
  const pushes = async (view) => {
    const { audio } = await drive(undefined, { tunnels: [{ start: 1000, end: 1500 }] });
    audio.update({ ...DRIVING, view, along: 989 }, FRAME);
    return madeDuring(() => {
      for (let along = 990; along < 1060; along += 1) audio.update({ ...DRIVING, view, along }, FRAME);
    }).filter((node) => node.kind === 'BiquadFilter').length;
  };
  assert.equal(await pushes('cockpit'), 1);
  assert.equal(await pushes('chase'), 0);
});

test('an overtaken truck growls past with its diesel, falling in pitch; a car only rushes', async () => {
  const { audio } = await drive();
  const diesel = (model) => madeDuring(() => audio.passBy(1, 'Pass', model)).filter((node) => node.kind === 'Oscillator');
  assert.equal(diesel('sedan').length, 0);
  const [engine] = diesel('semi');
  assert.ok(engine.frequency.value < 0.96 * 88, 'behind the listener by the end');
});

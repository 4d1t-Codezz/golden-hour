import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEngineControl, UPSHIFT_CUT_SECONDS, CRACK_MIN_RPM } from '../src/audio/engineControl.js';
import { createAudioStateTracker } from '../src/audio/audioState.js';
import { createVehicle, stepVehicle } from '../src/game/vehicle.js';

const FRAME = 1 / 120;
const base = { rpm: 6000, maxRpm: 9500, throttle: 1, load: 1, shifting: false };

function run(control, frames, state) {
  const results = [];
  for (let i = 0; i < frames; i++) results.push(control.update(typeof state === 'function' ? state(i) : state, FRAME));
  return results;
}

test('an upshift cuts the ignition for a short, fixed time from its start', () => {
  const control = createEngineControl();
  run(control, 10, base);
  const during = run(control, 40, { ...base, shifting: true, shiftUp: true });
  const cutFrames = during.filter((p) => p.cut === 1).length;
  assert.ok(Math.abs(cutFrames * FRAME - UPSHIFT_CUT_SECONDS) <= FRAME * 1.01, `cut ${cutFrames * FRAME} s`);
  assert.equal(during[0].cut, 1, 'the cut starts with the shift');
  assert.equal(run(control, 1, base)[0].cut, 0);
});

test('a downshift blips the throttle instead of cutting', () => {
  const control = createEngineControl();
  run(control, 10, { ...base, throttle: 0, load: 0 });
  const [blip] = run(control, 1, { ...base, throttle: 0, load: 0, shifting: true, shiftUp: false });
  assert.equal(blip.cut, 0);
  assert.ok(blip.load > 0.5 && blip.throttle > 0.5);
  assert.equal(blip.overrun, 0, 'no afterfire while the blip is fuelling');
  const [after] = run(control, 1, { ...base, throttle: 0, load: 0 });
  assert.equal(after.load, 0);
});

test('rpm is passed straight through from the simulation', () => {
  const control = createEngineControl();
  for (const rpm of [950, 4321, 9100]) assert.equal(control.update({ ...base, rpm }, FRAME).rpm, rpm);
});

test('the limiter plays only while the vehicle cuts at the redline with the throttle down', () => {
  const control = createEngineControl();
  assert.equal(control.update({ ...base, rpm: 9000, limiter: true }, FRAME).limiter, 1);
  assert.equal(control.update({ ...base, rpm: 9000, limiter: true, throttle: 0 }, FRAME).limiter, 0);
  assert.equal(control.update({ ...base, rpm: 9000, limiter: false }, FRAME).limiter, 0);
  // While cutting, the vehicle reports engine braking; the sound still hears the open throttle.
  assert.equal(control.update({ ...base, rpm: 9000, limiter: true, load: 0 }, FRAME).load, 1);
});

test('lift-off afterfires need high revs and fade after the lift', () => {
  const high = createEngineControl();
  run(high, 10, { ...base, rpm: 8500 });
  const [fresh] = run(high, 1, { ...base, rpm: 8500, throttle: 0, load: 0 });
  const later = run(high, 400, { ...base, rpm: 8500, throttle: 0, load: 0 }).at(-1);
  assert.ok(fresh.overrun > 0.5);
  assert.ok(later.overrun < fresh.overrun * 0.1);
  const low = createEngineControl();
  run(low, 10, { ...base, rpm: 3000 });
  assert.equal(run(low, 1, { ...base, rpm: 3000, throttle: 0, load: 0 })[0].overrun, 0);
});

test('driving the real vehicle flat out: every upshift is cut and the rpm matches the tacho', () => {
  const car = createVehicle(0, 0, 0);
  const tracker = createAudioStateTracker();
  const control = createEngineControl();
  const controls = { throttle: 1, brake: 0, steer: 0, handbrake: false };
  let upshifts = 0;
  let cutsStarted = 0;
  let lastGear = car.gear;
  let lastCut = 0;
  for (let t = 0; t < 12; t += FRAME) {
    stepVehicle(car, controls, FRAME, 1);
    const params = control.update(tracker.update(car, controls, { grip: 1 }), FRAME);
    assert.equal(params.rpm, car.rpm);
    if (car.gear > lastGear && lastGear >= 1) upshifts++;
    if (params.cut && !lastCut) cutsStarted++;
    lastGear = car.gear;
    lastCut = params.cut;
  }
  assert.ok(upshifts >= 3, `${upshifts} upshifts`);
  assert.equal(cutsStarted, upshifts);
});

test('the state tracker reports the gearbox direction, the limiter and a free-revving neutral', () => {
  const tracker = createAudioStateTracker();
  const shifting = tracker.update({ rpm: 8000, gear: 2, shifting: true, shiftUp: true, limiterCut: false, engineLoad: 0.9 }, { throttle: 1 }, { grip: 1 });
  assert.equal(shifting.shiftUp, true);
  assert.equal(shifting.limiter, false);
  // In neutral the vehicle reports no load, but the engine revs on the throttle.
  const neutral = tracker.update({ rpm: 5000, gear: 0, engineLoad: 0 }, { throttle: 0.8 }, { grip: 1 });
  assert.equal(neutral.load, 0.8);
});

test('any upshift on power above the crack threshold cracks; gentle or low-rev ones do not', () => {
  const crackAt = (rpm, throttle) => {
    const control = createEngineControl();
    run(control, 10, { ...base, rpm, throttle });
    return control.update({ ...base, rpm, throttle, shifting: true, shiftUp: true }, FRAME).crack;
  };
  assert.ok(crackAt(CRACK_MIN_RPM + 300, 0.8) > 0.5, 'a quick shift just above the threshold');
  assert.ok(crackAt(8800, 1) > crackAt(CRACK_MIN_RPM + 300, 0.8), 'harder at the top');
  assert.equal(crackAt(CRACK_MIN_RPM - 500, 1), 0);
  assert.equal(crackAt(7000, 0.3), 0, 'a lazy part-throttle shift');
});

test('each engine cracks its upshifts from its own revs: the Corvette V8 tops out where the flat-six starts', () => {
  const crackAt = (rpm, maxRpm, engine) => {
    const control = createEngineControl();
    const pull = { rpm, maxRpm, throttle: 1, load: 1, shifting: false, engine };
    control.update(pull, 1 / 60);
    return control.update({ ...pull, shifting: true, shiftUp: true }, 1 / 60).crack;
  };
  assert.equal(crackAt(5000, 9500, 'flatSix'), 0);
  assert.ok(crackAt(5000, 6900, 'crossPlaneV8') > 0);
  assert.equal(crackAt(6400, 6900, 'crossPlaneV8') > crackAt(5000, 6900, 'crossPlaneV8'), true);
});

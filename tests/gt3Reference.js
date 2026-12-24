// Scripted drives and engine renders whose results are recorded in fixtures/gt3-reference.json.
// The drives were recorded with version 1.12.0, when the 911 GT3 RS was the only car, so replaying
// them proves that giving every car its own specification left the GT3 RS as it was. The two with the
// brake pedal were recorded again when the brakes were made stronger on purpose (1.18.0). The engine was
// recorded again when its sound was reworked for clear harmonics and even levels; it proves that
// work on the other engines leaves this one alone.
// Each function takes the module under test, so the same script can record or replay.

const DT = 1 / 60;
const DRIVE_KEYS = ['x', 'z', 'heading', 'speed', 'lateralSpeed', 'yawRate', 'steerAngle', 'rpm', 'gear', 'shiftEvent', 'engineLoad', 'longG', 'latG', 'boostCharge'];

const snapshot = (car) => [
  ...DRIVE_KEYS.map((key) => car[key]),
  car.body.pitch,
  car.body.roll,
  car.body.heave,
  ...car.wheelLoad,
  ...car.wheelSlip,
];

/** name: [seconds, initial speed (m/s), initial gear, input(t), env(t, car), surface grip, modifiers]. */
const DRIVES = {
  launch: [14, 0, 0, () => ({ throttle: 1 })],
  partThrottle: [12, 0, 0, (t) => ({ throttle: 0.35 + 0.2 * Math.sin(t) })],
  topSpeed: [30, 70, 6, () => ({ throttle: 1 })],
  brake: [4, 60, 6, () => ({ brake: 1 })],
  trailBrake: [4, 45, 5, (t) => ({ brake: t < 1.5 ? 0.7 : 0, steer: 0.5, throttle: t > 2 ? 0.8 : 0 })],
  slalom: [6, 30, 4, (t) => ({ throttle: 0.4, steer: Math.sin(2.4 * t) })],
  liftOff: [4, 25, 3, (t) => ({ throttle: t < 2 ? 0.5 : 0, steer: 0.8 })],
  handbrake: [2, 14, 2, (t) => ({ steer: 1, handbrake: t < 0.5 })],
  reverse: [4, 0, 0, () => ({ brake: 1, steer: 0.2 })],
  boost: [6, 20, 2, () => ({ throttle: 1, boost: true })],
  hills: [6, 25, 4, () => ({ throttle: 0.7, steer: 0.1 }), (t, car) => ({ slope: 0.05 * Math.sin(t), bank: 0.03, height: 0.4 * Math.sin(0.05 * car.z), tarmacGrip: 1.05 })],
  verge: [5, 25, 4, () => ({ throttle: 0.8, steer: 0.2 }), null, 0.45],
  damaged: [5, 20, 3, () => ({ throttle: 1, steer: -0.2 }), null, 1, { powerScale: 0.7, gripScale: [0.8, 1, 0.9, 1], steerPull: 0.1, maxSpeedScale: 0.4, brakeScale: 0.6 }],
};

export function driveTraces({ createVehicle, stepVehicle, applyImpulse }) {
  const traces = {};
  for (const [name, [seconds, speed, gear, input, env = null, grip = 1, modifiers = null]] of Object.entries(DRIVES)) {
    const car = createVehicle(0, 0, 0);
    car.speed = car.vz = speed;
    car.gear = gear;
    if (modifiers) car.modifiers = modifiers;
    const frames = Math.round(seconds / DT);
    traces[name] = [];
    for (let i = 1; i <= frames; i++) {
      const t = i * DT;
      stepVehicle(car, { throttle: 0, brake: 0, steer: 0, handbrake: false, ...input(t) }, DT, grip, env?.(t, car) ?? null);
      if (i % Math.round(frames / 6) === 0) traces[name].push(snapshot(car));
    }
  }
  const hit = createVehicle(0, 0, 0.3);
  hit.speed = 25;
  applyImpulse(hit, { normalX: 1, normalZ: -0.2, contactX: -0.8, contactZ: 2 });
  traces.impact = [[hit.speed, hit.lateralSpeed, hit.yawRate, hit.impactSpeed]];
  return traces;
}

const RATE = 48000;
const BLOCK = 128;
const ENGINE = { rpm: 950, maxRpm: 9500, load: 0, throttle: 0, cut: 0, limiter: 0, overrun: 0 };
const RENDERS = {
  idle: {},
  cruise: { rpm: 3200, load: 0.35, throttle: 0.35 },
  pull: { rpm: 6500, load: 1, throttle: 1 },
  top: { rpm: 8800, load: 1, throttle: 1 },
  limiter: { rpm: 9000, load: 1, throttle: 1, limiter: 1 },
  overrun: { rpm: 7500, overrun: 0.8 },
};

/** createSynth() returns a fresh synthesiser with render(params, exhaust, bay) and crack(). */
export function engineTraces(createSynth) {
  const traces = {};
  for (const [name, params] of Object.entries(RENDERS)) {
    const synth = createSynth();
    const exhaust = new Float32Array(BLOCK);
    const bay = new Float32Array(BLOCK);
    traces[name] = [];
    for (let block = 0; block < (0.5 * RATE) / BLOCK; block++) {
      if (name === 'overrun' && block === 100) synth.crack(1);
      synth.render({ ...ENGINE, ...params }, exhaust, bay);
      if (block % 9 === 0) traces[name].push(exhaust[block % BLOCK], bay[block % BLOCK]);
    }
  }
  return traces;
}

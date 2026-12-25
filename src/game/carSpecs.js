// What each garage car is made of: the numbers vehicle.js simulates, the name of the engine
// audio/engineLayouts.js plays, and the road-test figures the simulation is checked against.
// Units: kilograms, metres, seconds, newton metres, rpm.
//
// Masses, dimensions, tyres, gear ratios, power and torque are the published ones. What makers do
// not publish (yaw inertia, centre-of-gravity height, tyre friction, drag at speed) is chosen so
// that the car reproduces its published figures: scripts/carFigures.mjs measures them and
// tests/carSpecs.test.js holds them.

const GRAVITY = 9.81;

const peakSlip = ({ B, C }) => Math.tan(Math.PI / (2 * C)) / B;

function deepFreeze(value) {
  for (const child of Object.values(value)) if (child && typeof child === 'object') deepFreeze(child);
  return Object.freeze(value);
}

/**
 * Gearbox behaviour, as revs on the way to the redline. The defaults are a dual-clutch box in its
 * sport mapping, scaled from the GT3 RS's 9000 rpm: even gentle driving keeps that engine above
 * ~2300 rpm, where it sounds like what it is.
 */
function shiftMap(redline, overrides = {}) {
  const at = (rpm) => Math.round((rpm * redline) / 9000);
  return {
    upLight: at(3600),
    // How far below the redline a flat-out upshift starts: the revs still climb while it happens.
    upMargin: 250,
    downLight: at(2300),
    downFull: at(3800),
    // Braking downshifts early, one gear at a time with a rev-matching blip, so the engine is in
    // its power band on corner exit and the extra engine braking helps rotate the car on turn-in.
    downBraking: at(5000),
    brakingCeiling: at(7600),
    // First is kept for the slowest hairpins (braking or kicking down into it): a 55 km/h bend
    // sits in the torque of second instead of screaming in first, where every throttle tap is a
    // jolt and the exit needs another shift a second later.
    firstCeiling: at(6000),
    kickdownBelow: at(5000),
    kickdownTarget: at(7300),
    // Highest revs in the gear engaged from neutral while already rolling.
    rollingCeiling: at(6500),
    upTimeLight: 0.15,
    upTimeFull: 0.085,
    downTime: 0.12,
    // Share of the torque left at the middle of a shift.
    upTorqueFloor: 0.1,
    downTorqueFloor: 0.3,
    // How hard an upshift under power nods the body, relative to the GT3 RS.
    kick: 1,
    ...overrides,
  };
}

/** Fills in the defaults and everything that follows from the published numbers. */
function specify({ mass, wheelbase, rearWeight, track, wheelRadius, tyres, torque, redline, shift, topSpeed, ...rest }) {
  const cgToFront = rearWeight * wheelbase;
  const cgToRear = wheelbase - cgToFront;
  const frontAxle = (mass * GRAVITY * cgToRear) / wheelbase;
  const rearAxle = (mass * GRAVITY * cgToFront) / wheelbase;
  return deepFreeze({
    // Front anti-roll bar takes slightly more of the lateral load transfer: mild, predictable understeer.
    frontRollShare: 0.55,
    downforceFrontShare: 0.33,
    drivetrainEfficiency: 0.9,
    // Share of the crankshaft torque that goes to the front wheels.
    frontDrive: 0,
    // Exhaust-driven compressors: { offBoost, lag }, the share of the torque curve there is before
    // they spin up and the seconds they take. null breathes freely.
    turbo: null,
    // For a car without an engine: { regen: { torque, power, fadeRpm } }, how hard its motors brake when the
    // throttle closes (at the motor, watts) and the revs below which that fades out.
    electric: null,
    // Electric motors on the front axle: { power (W), force (N at the road, before power limits) }.
    frontMotors: null,
    launchRpm: 3900,
    steerResponse: 24,
    // Stability control steps in once the rear axle slides past this fraction of its peak slip.
    // The threshold leaves room for a lift-off or trail-braking slide before it does.
    slideAllowance: 1.6,
    // Brakes: more force than the tyres can take, so the ABS (axle grip limit) decides.
    brakeForcePerWeight: 1.6,
    // Rear brakes that ask for more than the unloaded rear tyres can give cost the car its stability.
    brakeFrontBias: 0.62,
    // Share of a tyre's grip the ABS and the traction control get out of it.
    absEfficiency: 0.94,
    tractionEfficiency: 0.9,
    ...rest,
    mass,
    wheelbase,
    track,
    wheelRadius,
    torque,
    redline,
    topSpeed,
    shift: shiftMap(redline, shift),
    gears: rest.ratios.length,
    peakTorque: Math.max(...torque.map(([, newtonMetres]) => newtonMetres)),
    peakPower: Math.max(...torque.map(([rpm, newtonMetres]) => (newtonMetres * rpm * Math.PI) / 30)),
    cgToFront,
    cgToRear,
    staticFrontAxle: frontAxle,
    staticRearAxle: rearAxle,
    nominalWheelLoad: (mass * GRAVITY) / 4,
    staticLoads: [frontAxle / 2, frontAxle / 2, rearAxle / 2, rearAxle / 2],
    // FL, FR, RL, RR in the body frame (x forward, y right).
    wheels: [
      { x: cgToFront, y: -track / 2, front: true },
      { x: cgToFront, y: track / 2, front: true },
      { x: -cgToRear, y: -track / 2, front: false },
      { x: -cgToRear, y: track / 2, front: false },
    ],
    tyres: {
      front: { ...tyres.front, peakSlip: peakSlip(tyres.front) },
      rear: { ...tyres.rear, peakSlip: peakSlip(tyres.rear) },
    },
    rpmPerMetrePerSecond: 60 / (2 * Math.PI * wheelRadius),
  });
}

/** Torque of electric motors: all of it from rest, then as much as their power allows. */
function motorTorque({ torque, power, maxRpm }) {
  const baseRpm = (power / torque) * (30 / Math.PI);
  const steps = 24;
  const falling = Array.from({ length: steps + 1 }, (_, i) => baseRpm * (maxRpm / baseRpm) ** (i / steps));
  return [[0, torque], ...falling.map((rpm) => [rpm, (power * 30) / Math.PI / rpm])];
}

// Tyres: Pacejka-style lateral curve sin(C * atan(B * slip)). The wider rear tyres are stiffer and
// grip a little more, which gives a car a small understeer gradient and a well-damped yaw
// response; past the peak (~6 deg front, ~5 deg rear) grip falls away gently (~6-11 % at 15 deg),
// so the limit is progressive rather than a cliff. `cornering` is how much more force a tyre carries
// sideways on pavement than mu gives it for braking; it is below zero for the cars whose road
// tests show the opposite.
// Half the weight of the others with their power, on slicks, and wings that press it onto the road
// harder the faster it goes: grip grows with speed instead of running out.
const FORMULA_ONE = Object.freeze({
  engine: 'v6Formula',
  // The least the 2026 rules allow, driver included, and some fuel.
  mass: 800,
  yawInertia: 1050,
  wheelbase: 3.4,
  track: 1.51,
  rearWeight: 0.54,
  cgHeight: 0.28,
  // 18-inch wheels, 0.72 m over the tyre.
  wheelRadius: 0.355,
  brakeFrontBias: 0.58,
  // Carbon brakes for the grip that the wings add at speed.
  brakeForcePerWeight: 4.5,
  // On the straights the 2026 cars lay both wings flat.
  dragArea: 0.7,
  drivetrainEfficiency: 0.92,
  downforce: 2.6,
  downforceFrontShare: 0.44,
  tyres: {
    front: { B: 18, C: 1.5, mu: 1.75, cornering: 0 },
    rear: { B: 28, C: 1.35, mu: 1.9, cornering: 0 },
  },
  // A 1.6 l turbo V6 of about 400 kW and, new in 2026, almost as much again from the motor on its crankshaft.
  displacement: 1.6,
  torque: [
    [0, 260],
    [3000, 420],
    [5000, 560],
    [7000, 660],
    [9000, 680],
    [10500, 670],
    [11500, 610],
    [12500, 540],
    [13000, 300],
  ],
  // The motor fills in for the turbocharger.
  turbo: { offBoost: 0.8, lag: 0.12 },
  idleRpm: 4000,
  redline: 12500,
  maxRpm: 13000,
  launchRpm: 8500,
  // Eight gears are the rule; the ratios are not published: spaced for 400 km/h in eighth.
  ratios: [3.7, 2.86, 2.29, 1.89, 1.6, 1.38, 1.19, 1.03],
  reverseRatio: 3.6,
  finalDrive: 4,
  // Seamless shifts: the next gear is in before the last one lets go.
  shift: { upMargin: 300, upTimeFull: 0.05, upTimeLight: 0.07, downTime: 0.07, upTorqueFloor: 0.5, kick: 1.1 },
  steerResponse: 32,
  topSpeed: 111.8,
  body: { pitchPerG: 0.005, rollPerG: 0.007, rollHz: 4, rollDamping: 0.8, pitchHz: 3.8, pitchDamping: 0.75 },
  // Teams publish no road tests: these are the figures commonly given for the 2026 cars, but for the
  // top speed: about 217 mph on their tracks, and raised for a freeway that never ends.
  published: { hp: 1000, zeroTo100: 2.6, zeroTo200: 4.9, topMph: 250 },
});

export const CAR_SPECS = Object.freeze({
  // Rear-engined and naturally aspirated: traction off the corner, a light nose, 9000 rpm.
  gt3: specify({
    name: '911 GT3 RS',
    engine: 'flatSix',
    mass: 1450,
    yawInertia: 2250,
    // Matches the glTF model (car.js WHEELBASE_HALF / TRACK_HALF) so tyre forces act where the wheels are.
    wheelbase: 2.456,
    track: 1.56,
    rearWeight: 0.61,
    cgHeight: 0.46,
    wheelRadius: 0.352,
    dragArea: 0.95,
    // A big rear wing: ~0.55 of the car's weight at 300 km/h. The rear-biased balance (the static
    // weight is 39 % front) keeps the car stable at speed.
    downforce: 1.1,
    tyres: {
      front: { B: 15, C: 1.55, mu: 1.26, cornering: 0.075 },
      rear: { B: 26, C: 1.35, mu: 1.42, cornering: 0.145 },
    },
    // 4.0 l flat-six, ~465 Nm at 6300 rpm and ~520 hp at 8500 rpm.
    displacement: 4,
    torque: [
      [0, 200],
      [1000, 250],
      [2000, 330],
      [3000, 380],
      [4000, 410],
      [5000, 435],
      [6300, 465],
      [7000, 462],
      [8000, 450],
      [8500, 435],
      [9000, 405],
      [9500, 300],
    ],
    idleRpm: 950,
    redline: 9000,
    maxRpm: 9500,
    ratios: [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84],
    reverseRatio: 3.4,
    finalDrive: 4.47,
    // Never reached at full power on the flat; the damage system lowers it with maxSpeedScale.
    topSpeed: 88,
    // A stiff track car, not a limousine: ~2.3 deg of roll and ~1.1 deg of pitch per g.
    body: { pitchPerG: 0.019, rollPerG: 0.04, rollHz: 1.9, rollDamping: 0.7, pitchHz: 1.8, pitchDamping: 0.6 },
    published: { hp: 518, zeroToSixty: 3.0, topMph: 184 },
  }),

  // Front-engined, rear-driven and soft: a nose to wait for, then torque from 2750 rpm that wants
  // to swing the tail. A torque-converter gearbox that hardly interrupts the push.
  m4: specify({
    name: 'BMW M4 Competition (G82, rear-wheel drive, M Driver\'s Package)',
    engine: 'inlineSixTurbo',
    mass: 1760,
    yawInertia: 2950,
    wheelbase: 2.857,
    track: 1.611,
    rearWeight: 0.47,
    cgHeight: 0.51,
    // 275/35 R19 and 285/30 R20.
    wheelRadius: 0.33,
    brakeFrontBias: 0.8,
    dragArea: 0.72,
    drivetrainEfficiency: 0.83,
    absEfficiency: 0.985,
    tractionEfficiency: 0.94,
    downforce: 0.08,
    frontRollShare: 0.53,
    tyres: {
      front: { B: 15, C: 1.5, mu: 1.2, cornering: -0.06 },
      rear: { B: 20, C: 1.38, mu: 1.3, cornering: -0.07 },
    },
    // S58: 510 PS at 6250 rpm, 650 Nm from 2750 to 5500 rpm.
    displacement: 3,
    torque: [
      [0, 200],
      [1000, 310],
      [2000, 510],
      [2750, 650],
      [5500, 650],
      [6250, 573],
      [7200, 480],
      [7600, 300],
    ],
    turbo: { offBoost: 0.5, lag: 0.3 },
    idleRpm: 750,
    redline: 7200,
    maxRpm: 7600,
    launchRpm: 3000,
    ratios: [5, 3.2, 2.143, 1.72, 1.313, 1, 0.823, 0.64],
    reverseRatio: 3.478,
    finalDrive: 3.154,
    shift: {
      upLight: 2600,
      downLight: 1500,
      upTimeLight: 0.22,
      upTimeFull: 0.12,
      downTime: 0.18,
      upTorqueFloor: 0.55,
      downTorqueFloor: 0.5,
      kick: 0.5,
    },
    slideAllowance: 2,
    steerResponse: 20,
    topSpeed: 80.5,
    body: { pitchPerG: 0.026, rollPerG: 0.05, rollHz: 1.6, rollDamping: 0.6, pitchHz: 1.5, pitchDamping: 0.52 },
    published: { hp: 503, zeroToSixty: 3.8, zeroTo100: 3.9, zeroTo200: 11.9, quarterMile: 12, trapMph: 121, topMph: 180, brakingMetres: 31.2, lateralG: 1 },
  }),

  // A big, wide, heavy V12 with all four wheels driven: immovable grip, and a single-clutch
  // gearbox that punches through every upshift.
  svj: specify({
    name: 'Lamborghini Aventador SVJ',
    engine: 'v12',
    mass: 1700,
    yawInertia: 2900,
    wheelbase: 2.7,
    track: 1.7,
    rearWeight: 0.57,
    cgHeight: 0.45,
    // 255/30 R20 and 355/25 R21.
    wheelRadius: 0.345,
    brakeFrontBias: 0.73,
    absEfficiency: 0.94,
    dragArea: 0.75,
    drivetrainEfficiency: 0.8,
    downforce: 0.75,
    downforceFrontShare: 0.36,
    tyres: {
      front: { B: 16, C: 1.5, mu: 1.36, cornering: -0.11 },
      rear: { B: 26, C: 1.35, mu: 1.5, cornering: -0.11 },
    },
    // L539: 770 PS at 8500 rpm, 720 Nm at 6750 rpm.
    displacement: 6.5,
    torque: [
      [0, 300],
      [1000, 420],
      [2000, 520],
      [3000, 570],
      [4000, 610],
      [5000, 665],
      [6000, 700],
      [6750, 720],
      [7500, 700],
      [8500, 636],
      [8700, 615],
      [9100, 400],
    ],
    frontDrive: 0.35,
    idleRpm: 1000,
    redline: 8700,
    maxRpm: 9100,
    launchRpm: 5000,
    ratios: [3.909, 2.438, 1.81, 1.458, 1.185, 0.967, 0.844],
    reverseRatio: 2.929,
    finalDrive: 2.867,
    shift: {
      downLight: 2000,
      // Seventh is an overdrive: at full throttle it belongs in sixth, where it reaches its top speed.
      kickdownBelow: 6300,
      kickdownTarget: 7300,
      upTimeLight: 0.32, upTimeFull: 0.13, downTime: 0.2, upTorqueFloor: 0, kick: 1.7 },
    topSpeed: 97.5,
    body: { pitchPerG: 0.017, rollPerG: 0.034, rollHz: 2, rollDamping: 0.72, pitchHz: 1.9, pitchDamping: 0.65 },
    published: { hp: 759, zeroToSixty: 2.5, zeroTo100: 2.8, zeroTo200: 8.6, quarterMile: 10.3, trapMph: 136.4, topMph: 217, brakingMetres: 28.7, lateralG: 1.1 },
  }),

  // Light, stiff and very fast once the turbochargers wake: a pause, then a shove that does not end.
  '720s': specify({
    name: 'McLaren 720S',
    engine: 'flatPlaneV8Turbo',
    mass: 1419,
    yawInertia: 2050,
    wheelbase: 2.67,
    track: 1.652,
    rearWeight: 0.58,
    cgHeight: 0.43,
    // 245/35 R19 and 305/30 R20.
    wheelRadius: 0.336,
    brakeFrontBias: 0.73,
    absEfficiency: 0.96,
    dragArea: 0.72,
    drivetrainEfficiency: 0.82,
    tractionEfficiency: 0.96,
    downforce: 0.4,
    downforceFrontShare: 0.4,
    tyres: {
      front: { B: 17, C: 1.5, mu: 1.3, cornering: -0.06 },
      rear: { B: 26, C: 1.35, mu: 1.45, cornering: -0.06 },
    },
    // M840T: 720 PS at 7500 rpm, 770 Nm at 5500 rpm.
    displacement: 4,
    torque: [
      [0, 220],
      [1000, 300],
      [2000, 480],
      [3000, 640],
      [4000, 710],
      [5500, 770],
      [6500, 745],
      [7500, 674],
      [8200, 590],
      [8600, 350],
    ],
    turbo: { offBoost: 0.4, lag: 0.45 },
    idleRpm: 900,
    redline: 8200,
    maxRpm: 8600,
    launchRpm: 3200,
    ratios: [3.98, 2.61, 1.91, 1.48, 1.16, 0.91, 0.69],
    reverseRatio: 2.8,
    finalDrive: 3.31,
    shift: { upLight: 3000, downLight: 1700, upTimeFull: 0.075, kick: 1.1 },
    steerResponse: 27,
    topSpeed: 96,
    body: { pitchPerG: 0.019, rollPerG: 0.026, rollHz: 1.7, rollDamping: 0.75, pitchHz: 1.6, pitchDamping: 0.6 },
    published: { hp: 710, zeroToSixty: 2.7, zeroTo100: 2.9, zeroTo200: 7.8, quarterMile: 10.1, trapMph: 144, topMph: 212, brakingMetres: 29.3, lateralG: 1.1 },
  }),

  // Quick-witted: the fastest steering here and a turbo V8 that answers almost like a big
  // naturally aspirated one.
  488: specify({
    name: 'Ferrari 488 GTB',
    engine: 'flatPlaneV8Turbo',
    mass: 1540,
    yawInertia: 2100,
    wheelbase: 2.65,
    track: 1.663,
    rearWeight: 0.585,
    cgHeight: 0.45,
    // 245/35 R20 and 305/30 R20.
    wheelRadius: 0.336,
    brakeFrontBias: 0.73,
    absEfficiency: 0.95,
    dragArea: 0.8,
    drivetrainEfficiency: 0.81,
    tractionEfficiency: 0.95,
    // 325 kg at 250 km/h.
    downforce: 0.66,
    downforceFrontShare: 0.38,
    tyres: {
      front: { B: 17, C: 1.5, mu: 1.32, cornering: -0.11 },
      rear: { B: 25, C: 1.36, mu: 1.46, cornering: -0.11 },
    },
    // F154: 670 PS at 8000 rpm. The full 760 Nm is held back for seventh gear; the lower gears get
    // a curve that keeps climbing, so it pulls like an engine without turbochargers.
    displacement: 3.9,
    torque: [
      [0, 230],
      [1000, 340],
      [2000, 560],
      [3000, 670],
      [4000, 695],
      [5500, 705],
      [6500, 690],
      [7500, 625],
      [8000, 588],
      [8400, 350],
    ],
    turbo: { offBoost: 0.6, lag: 0.22 },
    idleRpm: 900,
    redline: 8000,
    maxRpm: 8400,
    launchRpm: 3300,
    ratios: [3.33, 2.29, 1.73, 1.37, 1.11, 0.88, 0.64],
    reverseRatio: 2.98,
    finalDrive: 4.38,
    shift: { upLight: 3000, downLight: 1800, upTimeFull: 0.07, kick: 1.1 },
    slideAllowance: 1.8,
    steerResponse: 30,
    topSpeed: 93,
    body: { pitchPerG: 0.02, rollPerG: 0.036, rollHz: 1.8, rollDamping: 0.65, pitchHz: 1.7, pitchDamping: 0.58 },
    published: { hp: 661, zeroToSixty: 2.7, zeroTo100: 3, zeroTo200: 8.6, quarterMile: 10.6, trapMph: 135.2, topMph: 205, brakingMetres: 29, lateralG: 1.05 },
  }),

  // Electric motors drive the front wheels and fill the turbocharger's gaps, so it never waits;
  // the little V6 behind lives above 7000 rpm.
  amgone: specify({
    name: 'Mercedes-AMG ONE',
    engine: 'v6Hybrid',
    mass: 1770,
    yawInertia: 2550,
    wheelbase: 2.72,
    track: 1.695,
    rearWeight: 0.59,
    cgHeight: 0.42,
    // 285/35 R19 and 335/30 R20.
    wheelRadius: 0.344,
    brakeFrontBias: 0.69,
    absEfficiency: 0.94,
    dragArea: 0.92,
    drivetrainEfficiency: 0.8,
    downforce: 1.1,
    downforceFrontShare: 0.4,
    tyres: {
      front: { B: 17, C: 1.5, mu: 1.3, cornering: 0 },
      rear: { B: 27, C: 1.35, mu: 1.38, cornering: 0.03 },
    },
    // The 1.6 l V6 (574 PS at 9000 rpm) with the 120 kW motor on its crankshaft.
    displacement: 1.6,
    torque: [
      [0, 280],
      [1200, 330],
      [3000, 420],
      [5000, 500],
      [7000, 590],
      [9000, 575],
      [10000, 535],
      [11000, 484],
      [11500, 300],
    ],
    // An electric motor on the compressor shaft leaves almost no lag.
    turbo: { offBoost: 0.75, lag: 0.12 },
    frontMotors: { power: 170000, force: 3000 },
    idleRpm: 1200,
    redline: 11000,
    maxRpm: 11500,
    launchRpm: 6000,
    // Not published: spaced for 352 km/h just short of the redline in seventh.
    ratios: [4.45, 3.1, 2.3, 1.8, 1.45, 1.175, 0.968],
    reverseRatio: 3.4,
    finalDrive: 4,
    shift: { upMargin: 350, upTimeFull: 0.1, kick: 0.9 },
    steerResponse: 27,
    topSpeed: 97.8,
    body: { pitchPerG: 0.014, rollPerG: 0.024, rollHz: 2.2, rollDamping: 0.75, pitchHz: 2.1, pitchDamping: 0.65 },
    published: { hp: 1049, zeroTo100: 2.9, zeroTo200: 7, zeroTo300: 15.6, topMph: 219 },
  }),

  // Lazy, broad torque from a big pushrod V8 and short gears: the easy, loping one.
  c8: specify({
    name: 'Chevrolet Corvette Stingray Z51 (C8)',
    engine: 'crossPlaneV8',
    mass: 1650,
    yawInertia: 2550,
    wheelbase: 2.722,
    track: 1.617,
    rearWeight: 0.605,
    cgHeight: 0.45,
    // 245/35 R19 and 305/30 R20.
    wheelRadius: 0.336,
    brakeFrontBias: 0.76,
    dragArea: 0.9,
    drivetrainEfficiency: 0.88,
    absEfficiency: 0.985,
    tractionEfficiency: 0.99,
    // 180 kg at 290 km/h.
    downforce: 0.27,
    tyres: {
      front: { B: 15, C: 1.5, mu: 1.22, cornering: -0.07 },
      rear: { B: 23, C: 1.36, mu: 1.4, cornering: -0.09 },
    },
    // LT2: 495 hp at 6450 rpm, 637 Nm at 5150 rpm.
    displacement: 6.2,
    torque: [
      [0, 320],
      [1000, 430],
      [2000, 530],
      [3000, 570],
      [4000, 610],
      [5150, 637],
      [5800, 602],
      [6450, 546],
      [6600, 525],
      [6900, 300],
    ],
    idleRpm: 600,
    redline: 6600,
    maxRpm: 6900,
    launchRpm: 3400,
    ratios: [2.91, 1.76, 1.22, 0.88, 0.65, 0.51, 0.4, 0.33],
    reverseRatio: 2.64,
    finalDrive: 5.2,
    shift: { upLight: 2300, downLight: 1200, kickdownBelow: 4900, kickdownTarget: 6100, upTimeLight: 0.17, upTimeFull: 0.1, kick: 0.8 },
    slideAllowance: 1.8,
    steerResponse: 23,
    topSpeed: 84,
    body: { pitchPerG: 0.022, rollPerG: 0.04, rollHz: 1.7, rollDamping: 0.6, pitchHz: 1.6, pitchDamping: 0.55 },
    published: { hp: 495, zeroToSixty: 2.8, quarterMile: 11.2, trapMph: 122, topMph: 184, brakingMetres: 32, lateralG: 1.03 },
  }),

  // One kilogram per horsepower. The tyres, not the engine, decide how fast it goes until 200 km/h.
  one1: specify({
    name: 'Koenigsegg One:1',
    engine: 'crossPlaneV8Turbo',
    mass: 1360,
    yawInertia: 2000,
    wheelbase: 2.662,
    track: 1.675,
    rearWeight: 0.56,
    cgHeight: 0.42,
    // 265/35 R19 and 345/30 R20.
    wheelRadius: 0.347,
    brakeFrontBias: 0.68,
    dragArea: 0.64,
    drivetrainEfficiency: 0.78,
    // More engine than any tyre can hold: the traction control works all the way to 200 km/h.
    tractionEfficiency: 0.84,
    // 610 kg at 260 km/h.
    downforce: 1.15,
    downforceFrontShare: 0.4,
    tyres: {
      front: { B: 17, C: 1.5, mu: 1.45, cornering: 0 },
      rear: { B: 27, C: 1.35, mu: 1.6, cornering: 0 },
    },
    // 1000 kW at 7500 rpm, 1371 Nm at 6000 rpm, over 1000 Nm from 3000 to 8000 rpm.
    displacement: 5,
    torque: [
      [0, 280],
      [1000, 420],
      [2000, 700],
      [3000, 1010],
      [4000, 1180],
      [5000, 1300],
      [6000, 1371],
      [7500, 1273],
      [8000, 1130],
      [8250, 1050],
      [8600, 600],
    ],
    turbo: { offBoost: 0.35, lag: 0.55 },
    idleRpm: 900,
    redline: 8250,
    maxRpm: 8600,
    launchRpm: 3000,
    // Not published: spaced for 440 km/h just short of the redline in seventh.
    ratios: [3.94, 2.67, 1.99, 1.54, 1.23, 1.01, 0.82],
    reverseRatio: 3.2,
    finalDrive: 2.92,
    shift: { upLight: 3000, downLight: 1700, upTimeFull: 0.1, kick: 1.2 },
    steerResponse: 27,
    topSpeed: 122.5,
    body: { pitchPerG: 0.015, rollPerG: 0.026, rollHz: 2.1, rollDamping: 0.72, pitchHz: 2, pitchDamping: 0.62 },
    published: { hp: 1341, zeroTo100: 2.8, zeroTo300: 11.9, topMph: 273, brakingMetres: 26.1 },
  }),

  // Two tonnes that every wheel pushes: hardly any wheelspin, then the same shove at 100 and at 300 km/h.
  chiron: specify({
    name: 'Bugatti Chiron',
    engine: 'w16QuadTurbo',
    mass: 1995,
    yawInertia: 3150,
    wheelbase: 2.711,
    track: 1.7,
    rearWeight: 0.57,
    cgHeight: 0.44,
    // 285/30 R20 and 355/25 R21.
    wheelRadius: 0.348,
    brakeFrontBias: 0.7,
    absEfficiency: 0.94,
    // 0.38 in its normal mode on some 2.07 square metres.
    dragArea: 0.79,
    drivetrainEfficiency: 0.78,
    // Lift coefficients of -0.09 in front and -0.26 behind.
    downforce: 0.72,
    downforceFrontShare: 0.26,
    tyres: {
      front: { B: 16, C: 1.5, mu: 1.3, cornering: 0 },
      rear: { B: 27, C: 1.35, mu: 1.42, cornering: 0 },
    },
    // 8.0 l W16: 1500 PS at 6700 rpm, 1600 Nm from 2000 to 6000 rpm.
    displacement: 8,
    torque: [
      [0, 350],
      [1000, 700],
      [2000, 1600],
      [6000, 1600],
      [6700, 1572],
      [6900, 1450],
      [7200, 700],
    ],
    frontDrive: 0.38,
    turbo: { offBoost: 0.35, lag: 0.4 },
    idleRpm: 750,
    redline: 6900,
    maxRpm: 7200,
    launchRpm: 3000,
    // Not published: spaced for 420 km/h just short of the redline in seventh.
    ratios: [3.18, 2.26, 1.68, 1.3, 1.06, 0.88, 0.745],
    reverseRatio: 2.8,
    finalDrive: 2.75,
    shift: { upLight: 2500, downLight: 1400, upTimeFull: 0.1 },
    topSpeed: 116.7,
    body: { pitchPerG: 0.017, rollPerG: 0.03, rollHz: 1.9, rollDamping: 0.75, pitchHz: 1.8, pitchDamping: 0.65 },
    published: { hp: 1479, zeroTo100: 2.4, zeroTo200: 6.1, zeroTo300: 13.1, topMph: 261, brakingMetres: 29.2 },
  }),

  // As light as a hot hatchback, with a thousand newton metres for the rear wheels alone: traction, not power, sets its times.
  huayra: specify({
    name: 'Pagani Huayra Roadster',
    engine: 'v12Turbo',
    // 1280 kg dry.
    mass: 1420,
    yawInertia: 2300,
    wheelbase: 2.795,
    track: 1.7,
    rearWeight: 0.56,
    cgHeight: 0.43,
    // 255/30 R20 and 355/25 R21.
    wheelRadius: 0.345,
    brakeFrontBias: 0.7,
    absEfficiency: 0.9,
    dragArea: 0.74,
    drivetrainEfficiency: 0.84,
    downforce: 0.7,
    downforceFrontShare: 0.4,
    tyres: {
      front: { B: 16, C: 1.5, mu: 1.27, cornering: 0 },
      rear: { B: 27, C: 1.35, mu: 1.53, cornering: 0 },
    },
    // Mercedes-AMG M158, 6.0 l V12: 764 PS at 6200 rpm, 1000 Nm at 2400 rpm.
    displacement: 6,
    torque: [
      [0, 250],
      [1000, 480],
      [1700, 800],
      [2400, 1000],
      [4300, 1000],
      [5500, 955],
      [6200, 865],
      [6500, 800],
      [6800, 400],
    ],
    turbo: { offBoost: 0.4, lag: 0.45 },
    idleRpm: 750,
    redline: 6500,
    maxRpm: 6800,
    launchRpm: 2600,
    // Not published: spaced for 360 km/h just short of the redline in seventh.
    ratios: [3.07, 2.22, 1.69, 1.34, 1.1, 0.93, 0.785],
    reverseRatio: 2.8,
    finalDrive: 2.9,
    // One clutch, not two: each shift is a push in the back.
    shift: { upLight: 2400, downLight: 1350, upTimeFull: 0.12, kick: 1.2 },
    topSpeed: 100,
    body: { pitchPerG: 0.016, rollPerG: 0.027, rollHz: 2, rollDamping: 0.72, pitchHz: 1.9, pitchDamping: 0.62 },
    published: { hp: 754, zeroTo100: 3, topMph: 224 },
  }),

  // The prototype of 2017: one motor in front and two behind, a single gear and no engine. Tesla has given its
  // sprints, its top speed (over 250 mph) and 10,000 Nm at the wheels, but neither its mass nor its power:
  // those are what the sprints need.
  roadster: specify({
    name: 'Tesla Roadster',
    engine: 'electric',
    mass: 2000,
    yawInertia: 2900,
    wheelbase: 2.92,
    track: 1.6,
    // The battery lies flat under the floor.
    rearWeight: 0.52,
    cgHeight: 0.4,
    wheelRadius: 0.335,
    brakeFrontBias: 0.72,
    absEfficiency: 0.93,
    tractionEfficiency: 0.96,
    dragArea: 0.5,
    drivetrainEfficiency: 0.95,
    downforce: 0.25,
    downforceFrontShare: 0.42,
    tyres: {
      front: { B: 16, C: 1.5, mu: 1.34, cornering: -0.05 },
      rear: { B: 24, C: 1.35, mu: 1.42, cornering: -0.05 },
    },
    frontDrive: 0.33,
    torque: motorTorque({ torque: 1650, power: 760e3, maxRpm: 21500 }),
    electric: { regen: { torque: 270, power: 90e3, fadeRpm: 700 } },
    idleRpm: 0,
    launchRpm: 0,
    redline: 21000,
    maxRpm: 21500,
    ratios: [1],
    reverseRatio: 1,
    finalDrive: 6.3,
    topSpeed: 112.5,
    body: { pitchPerG: 0.014, rollPerG: 0.026, rollHz: 1.9, rollDamping: 0.75, pitchHz: 1.8, pitchDamping: 0.7 },
    published: { wheelTorque: 10000, zeroToSixty: 1.9, zeroToHundredMph: 4.2, quarterMile: 8.8, topMph: 250 },
  }),
  // Heavy, but every number is made to be used: a twin-turbo V6 in front, the gearbox at the back, and four
  // driven wheels that send most of it rearward until those slip.
  gtr: specify({
    name: 'Nissan GT-R (R35, 2017)',
    engine: 'v6Turbo',
    mass: 1780,
    yawInertia: 2850,
    wheelbase: 2.78,
    track: 1.595,
    rearWeight: 0.46,
    cgHeight: 0.49,
    // 255/40 R20 and 285/35 R20.
    wheelRadius: 0.354,
    brakeFrontBias: 0.78,
    dragArea: 0.62,
    drivetrainEfficiency: 0.82,
    downforce: 0.3,
    downforceFrontShare: 0.45,
    tyres: {
      front: { B: 16, C: 1.5, mu: 1.24, cornering: -0.05 },
      rear: { B: 22, C: 1.37, mu: 1.36, cornering: -0.05 },
    },
    frontDrive: 0.35,
    // VR38DETT: 573 PS at 6800 rpm, 633 Nm from 3300 to 5800 rpm.
    displacement: 3.8,
    torque: [
      [0, 190],
      [1000, 280],
      [2000, 440],
      [3300, 633],
      [5800, 633],
      [6800, 592],
      [7000, 565],
      [7200, 300],
    ],
    turbo: { offBoost: 0.5, lag: 0.32 },
    idleRpm: 750,
    redline: 7000,
    maxRpm: 7200,
    launchRpm: 3800,
    ratios: [4.056, 2.301, 1.595, 1.248, 1.001, 0.796],
    reverseRatio: 3.383,
    finalDrive: 3.7,
    shift: { upLight: 2500, downLight: 1450, upTimeFull: 0.1, kick: 0.5 },
    topSpeed: 87.6,
    body: { pitchPerG: 0.02, rollPerG: 0.036, rollHz: 1.75, rollDamping: 0.65, pitchHz: 1.65, pitchDamping: 0.58 },
    published: { hp: 565, zeroToSixty: 2.9, quarterMile: 11.1, trapMph: 125, topMph: 196, brakingMetres: 31.5, lateralG: 1.04 },
  }),
  rb22: specify({ ...FORMULA_ONE, name: 'Red Bull RB22 (2026 Formula One car)' }),
  sf26: specify({
    ...FORMULA_ONE,
    name: 'Ferrari SF-26 (2026 Formula One car)',
    wheelRadius: 0.346,
    finalDrive: 3.9,
    // Its smaller turbocharger is up to speed sooner, which is why it is off the line so well.
    turbo: { offBoost: 0.86, lag: 0.08 },
    launchRpm: 9000,
  }),

  // Nearly two tonnes with most of it on the front wheels, and 847 Nm for the rear ones.
  gt500: specify({
    name: 'Ford Mustang Shelby GT500',
    engine: 'crossPlaneV8Supercharged',
    mass: 1890,
    yawInertia: 3150,
    wheelbase: 2.72,
    track: 1.62,
    rearWeight: 0.45,
    cgHeight: 0.5,
    // 305/30 and 315/30 R20.
    wheelRadius: 0.345,
    brakeFrontBias: 0.72,
    dragArea: 1,
    drivetrainEfficiency: 0.84,
    // 250 kg at 290 km/h with the big wing.
    downforce: 0.38,
    tyres: {
      front: { B: 15, C: 1.5, mu: 1.22, cornering: -0.03 },
      rear: { B: 23, C: 1.36, mu: 1.5, cornering: -0.12 },
    },
    // Predator, 5.2 l V8 with a 2.65 l supercharger: 760 hp at 7300 rpm, 847 Nm at 5000 rpm. The
    // compressor hangs on the crankshaft, so there is no lag.
    displacement: 5.2,
    torque: [
      [0, 350],
      [1000, 520],
      [2000, 680],
      [3000, 770],
      [4000, 825],
      [5000, 847],
      [6000, 815],
      [7000, 758],
      [7300, 741],
      [7500, 715],
      [7650, 380],
    ],
    idleRpm: 750,
    redline: 7500,
    maxRpm: 7650,
    launchRpm: 2200,
    ratios: [3.14, 2.05, 1.43, 1.1, 0.86, 0.68, 0.56],
    reverseRatio: 2.9,
    finalDrive: 3.73,
    shift: { upLight: 2400, downLight: 1300, upTimeFull: 0.08, kick: 1.1 },
    // Held to 180 mph.
    topSpeed: 80.5,
    body: { pitchPerG: 0.024, rollPerG: 0.038, rollHz: 1.7, rollDamping: 0.62, pitchHz: 1.6, pitchDamping: 0.56 },
    published: { hp: 760, zeroToSixty: 3.3, quarterMile: 11.3, trapMph: 132, topMph: 180 },
  }),

  // The nineties' long-legged turbo: a heavy iron six ahead of the driver, a manual gearbox and rear tyres
  // that give up long before the engine does.
  supra: specify({
    name: 'Toyota Supra Turbo (JZA80, six-speed)',
    engine: 'inlineSixIron',
    mass: 1570,
    yawInertia: 2550,
    wheelbase: 2.55,
    track: 1.525,
    rearWeight: 0.47,
    cgHeight: 0.49,
    // 235/45 R17 and 255/40 R17.
    wheelRadius: 0.318,
    brakeFrontBias: 0.8,
    // It stopped as well as far newer cars do.
    absEfficiency: 0.985,
    tractionEfficiency: 0.84,
    dragArea: 0.65,
    drivetrainEfficiency: 0.86,
    downforce: 0.06,
    tyres: {
      front: { B: 14, C: 1.5, mu: 1.19, cornering: -0.1 },
      rear: { B: 19, C: 1.38, mu: 1.28, cornering: -0.1 },
    },
    // 2JZ-GTE, 3.0 l: 330 PS at 5600 rpm, 441 Nm at 4800 rpm. One turbocharger from low revs, the second from 4000 rpm.
    displacement: 3,
    torque: [
      [0, 170],
      [1000, 240],
      [1800, 370],
      [2400, 410],
      [3600, 415],
      [4200, 438],
      [4800, 441],
      [5600, 414],
      [6200, 370],
      [6800, 315],
      [7200, 180],
    ],
    turbo: { offBoost: 0.5, lag: 0.5 },
    idleRpm: 700,
    redline: 6800,
    maxRpm: 7200,
    launchRpm: 3600,
    // Getrag V160.
    ratios: [3.827, 2.36, 1.685, 1.312, 1, 0.793],
    reverseRatio: 3.28,
    finalDrive: 3.266,
    // A clutch pedal and a lever: the push stops for as long as a quick hand needs.
    shift: { upLight: 2500, downLight: 1400, upTimeLight: 0.36, upTimeFull: 0.24, downTime: 0.26, upTorqueFloor: 0, kick: 1.3 },
    slideAllowance: 2,
    steerResponse: 19,
    // Limited to 250 km/h.
    topSpeed: 69.7,
    body: { pitchPerG: 0.029, rollPerG: 0.056, rollHz: 1.5, rollDamping: 0.58, pitchHz: 1.4, pitchDamping: 0.5 },
    published: { hp: 326, zeroToSixty: 4.6, zeroTo100: 5.1, quarterMile: 13.1, trapMph: 109, topMph: 155, lateralG: 0.95 },
  }),

  // The first R8: no great power, but light over the front, hard to provoke and happy to rev.
  r8: specify({
    name: 'Audi R8 4.2 FSI quattro',
    engine: 'crossPlaneV8HighRev',
    mass: 1650,
    yawInertia: 2450,
    wheelbase: 2.65,
    track: 1.615,
    rearWeight: 0.56,
    cgHeight: 0.46,
    // 235/35 and 295/30 R19.
    wheelRadius: 0.33,
    brakeFrontBias: 0.75,
    absEfficiency: 0.96,
    dragArea: 0.65,
    drivetrainEfficiency: 0.8,
    // One clutch for all four wheels, which it must not burn: it lets go of the line gently.
    tractionEfficiency: 0.59,
    downforce: 0.2,
    tyres: {
      front: { B: 15, C: 1.5, mu: 1.2, cornering: -0.04 },
      rear: { B: 23, C: 1.36, mu: 1.34, cornering: -0.06 },
    },
    // 4.2 l V8: 420 PS at 7800 rpm, 430 Nm from 4500 to 6000 rpm.
    displacement: 4.2,
    torque: [
      [0, 210],
      [1000, 290],
      [2000, 355],
      [3500, 395],
      [4500, 430],
      [6000, 430],
      [7000, 408],
      [7800, 378],
      [8250, 345],
      [8500, 180],
    ],
    frontDrive: 0.2,
    idleRpm: 800,
    redline: 8250,
    maxRpm: 8500,
    launchRpm: 1500,
    ratios: [4.37, 2.71, 1.88, 1.41, 1.15, 0.93],
    reverseRatio: 3.7,
    finalDrive: 3.46,
    // R tronic, a manual gearbox with one clutch that hydraulics work: slow, with a push at each shift.
    shift: { upTimeLight: 0.24, upTimeFull: 0.16, downTime: 0.17, upTorqueFloor: 0, kick: 1.3 },
    topSpeed: 83.6,
    body: { pitchPerG: 0.02, rollPerG: 0.034, rollHz: 1.8, rollDamping: 0.64, pitchHz: 1.7, pitchDamping: 0.58 },
    published: { hp: 414, zeroTo100: 4.6, zeroTo200: 14.9, topMph: 187 },
  }),

  // A V8 with a motor on its gearbox behind, two more motors that pull the front wheels: nothing to wait for.
  sf90: specify({
    name: 'Ferrari SF90 Stradale',
    engine: 'flatPlaneV8Hybrid',
    mass: 1745,
    yawInertia: 2450,
    wheelbase: 2.65,
    track: 1.665,
    rearWeight: 0.55,
    cgHeight: 0.43,
    // 255/35 R20 and 315/30 R20.
    wheelRadius: 0.345,
    brakeFrontBias: 0.7,
    absEfficiency: 0.95,
    dragArea: 0.84,
    drivetrainEfficiency: 0.75,
    tractionEfficiency: 0.92,
    // 390 kg at 250 km/h.
    downforce: 0.79,
    downforceFrontShare: 0.4,
    tyres: {
      front: { B: 17, C: 1.5, mu: 1.36, cornering: -0.05 },
      rear: { B: 26, C: 1.36, mu: 1.48, cornering: -0.05 },
    },
    // 780 PS at 7500 rpm and 800 Nm at 6000 rpm; at low revs with the motor on the gearbox.
    displacement: 4,
    torque: [
      [0, 380],
      [1000, 500],
      [2000, 700],
      [3000, 785],
      [6000, 800],
      [7000, 775],
      [7500, 731],
      [8000, 670],
      [8200, 350],
    ],
    turbo: { offBoost: 0.8, lag: 0.15 },
    // The battery gives 220 PS, all of it here.
    frontMotors: { power: 162000, force: 3400 },
    idleRpm: 900,
    redline: 8000,
    maxRpm: 8200,
    launchRpm: 4000,
    // Not published: spaced for 340 km/h just short of the redline in eighth.
    ratios: [3.2, 2.2, 1.65, 1.32, 1.11, 0.95, 0.82, 0.7],
    reverseRatio: 3.2,
    finalDrive: 4.3,
    shift: { upMargin: 200, upTimeFull: 0.07, kick: 1 },
    steerResponse: 28,
    topSpeed: 94.4,
    body: { pitchPerG: 0.015, rollPerG: 0.026, rollHz: 2.2, rollDamping: 0.72, pitchHz: 2, pitchDamping: 0.63 },
    // It stops from 100 km/h in 29.5 m, which is 27.5 m from 60 mph.
    published: { hp: 986, zeroTo100: 2.5, zeroTo200: 6.7, topMph: 211, brakingMetres: 27.5 },
  }),
});

export const DEFAULT_SPEC = CAR_SPECS.gt3;

/** The specification of a garage car; one that has none yet drives like the GT3 RS. */
export const carSpec = (id) => (Object.hasOwn(CAR_SPECS, id ?? '') ? CAR_SPECS[id] : DEFAULT_SPEC);

// What makes each engine sound like itself: how many cylinders fire, in what rhythm, into which
// exhaust bank, through what pipes, and what whistles or whines along. engineModel.js and
// engineSynth.js turn a layout into sound; carSpecs.js names the one each car has.
//
//   banks      the exhaust bank each successive firing goes to, one letter per cylinder
//   intervals  crank degrees between firings, repeated around the 720-degree cycle
//   offsets    small fixed deviations from those angles (degrees): tolerances in the crank, cam
//              timing and ignition differ per cylinder, which is part of what makes an engine
//              sound uneven rather than like a pulse generator
//   balance    per-cylinder charge (relative), strongest at idle
//   bankLevel  how loud each bank is where the listener stands: the difference is what lets the
//              slower note of a single bank be heard under the firing order
//   primaries  extra header length per firing (m): unequal pipes arrive out of step
//   pipes      header, collector and intake runner lengths (m)
//   muffler    low-pass corner (Hz) closed, and how much it opens with revs and load
//   softness   stretches the exhaust pulses: a turbine takes the edge off them
//   turbulence how rough the exhaust flow is: more cylinders share it out more smoothly
//   rasp       tailpipe shock rasp: centre (Hz) and amount
//   airbox     intake resonance (Hz)
//   roughness  cycle-to-cycle combustion variation, relative to the flat-six
//   mechanical loudness of the valvetrain and block clatter
//   overrun    how much it burbles and pops off the throttle
//   crack      rpm from which an upshift under power cracks, and where it is loudest; level: how much louder
//              than the flat-six's, 1 if left out
//   gearWhine  gearbox mesh order and loudness
//   turbo      whistle (Hz, slow to fast), its loudness and that of the blow-off; surge: 1 if the boost
//              flutters back through the compressors when the throttle closes; null without
//   supercharger  whine of a compressor geared to the crankshaft: its order and loudness; null without
//   motors     electric motor whine: Hz per m/s of road speed, and loudness; null without
//   isElectric whether there is no engine at all; electricSynth.js then plays the motors: { hzPerSpeed (turns
//              of the shaft per m/s), polePairs, orders ([order of the shaft, loudness] of each tone), rush
//              (loudness of the noise around them), inverter { hz, level }, level }. It needs nothing else
//              from this list but idleRpm, crack and frontEngine
//   frontEngine  whether it sits ahead of the driver, for the onboard cameras
//   levels     output gains (dB) over load and revs that make every engine as loud as the others
//              in the same driving, measured by scripts/levelEngines.mjs

import { ENGINE_LEVELS } from './engineLevels.js';

const FLAT_SIX = {
  // Firing order 1-6-2-4-3-5 alternates the banks, so each header carries a pulse every 240
  // degrees (order 1.5) under the firing order of 3.
  idleRpm: 950,
  banks: 'LRLRLR',
  intervals: [120],
  offsets: [0, 2.5, -1.5, 3, 1, -2],
  balance: [1, 0.94, 1.05, 0.97, 1.06, 0.95],
  bankLevel: [1, 1],
  primaries: null,
  // The two bank headers differ in length, as they do on a real flat-six where one bank's
  // primaries must route around the gearbox.
  pipes: { leftHeader: 0.72, rightHeader: 0.86, collector: 1.15, intakeRunner: 0.4 },
  // A race exhaust barely muffles: even the idle keeps its 1-2 kHz edge.
  muffler: { closed: 1800, opening: 4800, body: 88 },
  softness: 1,
  turbulence: 1,
  rasp: { frequency: 2600, amount: 1 },
  airbox: 520,
  roughness: 1,
  mechanical: 1,
  overrun: 1,
  crack: { from: 5500, full: 9000 },
  gearWhine: { order: 27, level: 1 },
  turbo: null,
  supercharger: null,
  motors: null,
  frontEngine: false,
  levels: ENGINE_LEVELS.flatSix,
};

export const ENGINE_LAYOUTS = Object.freeze({
  flatSix: FLAT_SIX,

  // BMW S58: 1-5-3-6-2-4, two turbochargers with three cylinders each. The same rhythm as the
  // flat-six, but muffled by the turbines: a hard metallic drone with whistle and burble.
  inlineSixTurbo: {
    ...FLAT_SIX,
    idleRpm: 750,
    offsets: [0, 1, -1.5, 1.5, -0.5, 1],
    balance: [1, 0.97, 1.03, 0.98, 1.03, 0.97],
    pipes: { leftHeader: 0.42, rightHeader: 0.47, collector: 1.45, intakeRunner: 0.33 },
    muffler: { closed: 1100, opening: 3300, body: 105 },
    softness: 1.45,
    turbulence: 0.8,
    rasp: { frequency: 2100, amount: 0.75 },
    airbox: 380,
    roughness: 0.8,
    mechanical: 0.75,
    overrun: 1.5,
    crack: { from: 4200, full: 7000 },
    gearWhine: { order: 23, level: 0.3 },
    turbo: { whistle: [2600, 7200], level: 0.014, blowOff: 0.45 },
    frontEngine: true,
    levels: ENGINE_LEVELS.inlineSixTurbo,
  },

  // Lamborghini L539: 1-12-4-9-2-11-6-7-3-10-5-8, a pulse every 60 degrees and each bank an
  // even-firing six of its own. Smooth low down, a howl at order 6 on top.
  v12: {
    ...FLAT_SIX,
    idleRpm: 1000,
    banks: 'LRLRLRLRLRLR',
    intervals: [60],
    offsets: [0, 1.5, -1, 1, 0.5, -1.5, 1, -0.5, 1.5, 0, -1, 0.5],
    balance: [1, 0.96, 1.04, 0.98, 1.03, 0.95, 1.02, 1.05, 0.97, 1, 1.04, 0.96],
    bankLevel: [1, 0.68],
    pipes: { leftHeader: 0.42, rightHeader: 0.46, collector: 0.9, intakeRunner: 0.3 },
    muffler: { closed: 1700, opening: 6200, body: 120 },
    turbulence: 0.35,
    rasp: { frequency: 3100, amount: 0.7 },
    airbox: 640,
    roughness: 0.8,
    mechanical: 0.95,
    overrun: 1.3,
    crack: { from: 5000, full: 8500 },
    gearWhine: { order: 24, level: 1.2 },
    levels: ENGINE_LEVELS.v12,
  },

  // Ferrari F154 and McLaren M840T: a flat crank fires left, right, left, right every 90 degrees,
  // so each bank is an even four (order 2) and there is no American burble, only a hard blare.
  flatPlaneV8Turbo: {
    ...FLAT_SIX,
    idleRpm: 900,
    banks: 'LRLRLRLR',
    intervals: [90],
    offsets: [0, 1.5, -1, 2, 0.5, -1.5, 1, -0.5],
    balance: [1, 0.95, 1.04, 0.97, 1.05, 0.96, 1.02, 0.99],
    bankLevel: [1, 0.62],
    pipes: { leftHeader: 0.5, rightHeader: 0.56, collector: 1.6, intakeRunner: 0.28 },
    muffler: { closed: 1300, opening: 4300, body: 110 },
    softness: 1.3,
    turbulence: 0.7,
    rasp: { frequency: 2400, amount: 0.9 },
    airbox: 460,
    roughness: 0.9,
    mechanical: 0.85,
    overrun: 1.2,
    crack: { from: 4800, full: 8000 },
    gearWhine: { order: 25, level: 0.7 },
    turbo: { whistle: [3000, 8600], level: 0.016, blowOff: 0.6 },
    levels: ENGINE_LEVELS.flatPlaneV8Turbo,
  },

  // Chevrolet LT2: 1-8-7-2-6-5-4-3 on a cross-plane crank. The sum is even, but each bank fires
  // in an uneven rhythm of 90, 180 and 270 degrees, and pipes of different lengths let the ear
  // hear it: the burble at orders 1.5 and 2.5 under the firing order of 4.
  crossPlaneV8: {
    ...FLAT_SIX,
    idleRpm: 600,
    banks: 'LRLRRLRL',
    intervals: [90],
    offsets: [0, 2, -2, 1.5, -1, 2, 0.5, -1.5],
    balance: [1, 0.92, 1.07, 0.95, 1.06, 0.93, 1.04, 0.97],
    bankLevel: [1, 0.72],
    primaries: [0, 0.12, 0.05, 0.2, 0.03, 0.16, 0.1, 0.22],
    pipes: { leftHeader: 0.62, rightHeader: 0.78, collector: 1.25, intakeRunner: 0.24 },
    muffler: { closed: 1300, opening: 3000, body: 72 },
    softness: 1.1,
    rasp: { frequency: 1900, amount: 0.7 },
    airbox: 330,
    roughness: 1.5,
    mechanical: 0.8,
    overrun: 0.9,
    crack: { from: 4200, full: 6500 },
    gearWhine: { order: 23, level: 0.5 },
    levels: ENGINE_LEVELS.crossPlaneV8,
  },

  // Koenigsegg's 5.0 l V8: the same uneven banks, two big turbochargers and hardly a muffler.
  crossPlaneV8Turbo: {
    ...FLAT_SIX,
    idleRpm: 900,
    banks: 'LRLRRLRL',
    intervals: [90],
    offsets: [0, 1.5, -1.5, 1, -1, 1.5, 0.5, -1],
    balance: [1, 0.93, 1.06, 0.96, 1.05, 0.94, 1.03, 0.98],
    bankLevel: [1, 0.76],
    primaries: [0, 0.06, 0.03, 0.1, 0.02, 0.08, 0.05, 0.11],
    pipes: { leftHeader: 0.5, rightHeader: 0.62, collector: 0.85, intakeRunner: 0.26 },
    muffler: { closed: 1500, opening: 4600, body: 90 },
    softness: 1.2,
    turbulence: 0.8,
    rasp: { frequency: 2200, amount: 1.05 },
    airbox: 400,
    roughness: 1.2,
    mechanical: 0.9,
    overrun: 1.6,
    crack: { from: 4500, full: 8000 },
    gearWhine: { order: 25, level: 0.9 },
    turbo: { whistle: [2400, 8200], level: 0.024, blowOff: 0.8 },
    levels: ENGINE_LEVELS.crossPlaneV8Turbo,
  },

  // Bugatti's 8.0 l W16: 1-14-9-4-7-12-15-6-13-8-3-16-11-2-5-10, a pulse every 45 degrees, so close
  // that they melt into a hum. Cylinders 1 to 8 are one bank, and each bank fires unevenly, 45, 90 and
  // 135 degrees apart: the beat under the hum. Four turbochargers take the edge off it and breathe
  // louder than the exhaust.
  w16QuadTurbo: {
    ...FLAT_SIX,
    idleRpm: 750,
    banks: 'LRRLLRRLRLLRRLLR',
    intervals: [45],
    offsets: [0, 1, -1, 0.5, -0.5, 1.5, 0, -1, 1, -0.5, 0.5, -1.5, 1, 0, -1, 0.5],
    balance: [1, 0.96, 1.04, 0.98, 1.03, 0.95, 1.02, 0.99, 1.05, 0.97, 1, 1.03, 0.96, 1.02, 0.98, 1.01],
    bankLevel: [1, 0.72],
    pipes: { leftHeader: 0.52, rightHeader: 0.6, collector: 1.7, intakeRunner: 0.27 },
    muffler: { closed: 1000, opening: 3000, body: 68 },
    softness: 1.5,
    turbulence: 0.4,
    rasp: { frequency: 1800, amount: 0.75 },
    airbox: 300,
    mechanical: 0.7,
    crack: { from: 4000, full: 6700 },
    gearWhine: { order: 24, level: 0.5 },
    turbo: { whistle: [2000, 6800], level: 0.026, blowOff: 1 },
    levels: ENGINE_LEVELS.w16QuadTurbo,
  },

  // Pagani's Mercedes-AMG M158, a 6.0 l V12: 1-12-5-8-3-10-6-7-2-11-4-9, a pulse every 60 degrees. The rhythm
  // of Lamborghini's V12, but two turbochargers swallow the howl: a deep, even roar under the hiss of
  // their intakes behind the driver's head, and a loud gasp when the throttle closes.
  v12Turbo: {
    ...FLAT_SIX,
    idleRpm: 750,
    banks: 'LRLRLRLRLRLR',
    intervals: [60],
    offsets: [0, 1, -1, 1.5, -0.5, 0.5, -1.5, 1, 0, -1, 0.5, -0.5],
    balance: [1, 0.97, 1.03, 0.98, 1.04, 0.96, 1.01, 1.04, 0.97, 1.02, 0.96, 1.02],
    bankLevel: [1, 0.7],
    pipes: { leftHeader: 0.5, rightHeader: 0.57, collector: 1.35, intakeRunner: 0.3 },
    muffler: { closed: 900, opening: 2400, body: 82 },
    softness: 1.6,
    turbulence: 0.4,
    rasp: { frequency: 2100, amount: 0.75 },
    airbox: 340,
    roughness: 0.85,
    mechanical: 0.75,
    overrun: 1.4,
    crack: { from: 3800, full: 6300 },
    gearWhine: { order: 24, level: 1 },
    turbo: { whistle: [2200, 7000], level: 0.026, blowOff: 1.1 },
    levels: ENGINE_LEVELS.v12Turbo,
  },

  // Mercedes-AMG's Formula 1 derived 1.6 l V6: 90 degrees between the banks but three crank throws, so
  // it fires 90 and 150 degrees apart, a buzz at order 1.5 under order 3, up to 11,000 rpm.
  v6Hybrid: {
    ...FLAT_SIX,
    idleRpm: 1200,
    banks: 'LRLRLR',
    intervals: [90, 150],
    offsets: [0, 1, -1, 1.5, 0.5, -1],
    bankLevel: [1, 0.85],
    pipes: { leftHeader: 0.4, rightHeader: 0.44, collector: 0.9, intakeRunner: 0.2 },
    muffler: { closed: 1700, opening: 4800, body: 130 },
    softness: 1.25,
    turbulence: 0.7,
    rasp: { frequency: 2700, amount: 0.9 },
    airbox: 600,
    roughness: 1.1,
    mechanical: 1.2,
    overrun: 0.8,
    crack: { from: 6000, full: 10500 },
    gearWhine: { order: 21, level: 2 },
    turbo: { whistle: [4000, 9500], level: 0.012, blowOff: 0.2 },
    motors: { hzPerSpeed: 42, level: 0.02 },
    levels: ENGINE_LEVELS.v6Hybrid,
  },

  // Tesla's three permanent-magnet motors, 6.3 turns to one of the wheels: a growl that leaps off the line and
  // climbs into a howl. Poles at 3 and 6, the second gear's teeth at 8.6, slots at 18, the first gear's at 25.
  electric: {
    isElectric: true,
    idleRpm: 0,
    crack: { from: Infinity, full: Infinity },
    motors: {
      hzPerSpeed: 3,
      polePairs: 3,
      orders: [[1, 0.35], [2, 0.3], [3, 0.6], [6, 1], [8.6, 0.55], [12, 0.4], [18, 0.5], [25, 0.22], [36, 0.12]],
      rush: 0.35,
      inverter: { hz: 4200, level: 0.5 },
      level: 0.074,
    },
    frontEngine: false,
  },

  // Nissan VR38DETT, a 3.8 l V6 of 60 degrees with a turbocharger on each bank: 1-2-3-4-5-6, a pulse every 120
  // degrees from alternate banks. A hard, hollow growl through titanium pipes, with whistle and blow-off.
  v6Turbo: {
    ...FLAT_SIX,
    idleRpm: 750,
    offsets: [0, 1.5, -1, 1, -1.5, 0.5],
    balance: [1, 0.96, 1.04, 0.97, 1.03, 0.98],
    bankLevel: [1, 0.8],
    pipes: { leftHeader: 0.36, rightHeader: 0.42, collector: 1.6, intakeRunner: 0.28 },
    muffler: { closed: 1050, opening: 2900, body: 92 },
    softness: 1.5,
    turbulence: 0.85,
    rasp: { frequency: 1850, amount: 0.85 },
    airbox: 330,
    roughness: 0.95,
    mechanical: 1,
    overrun: 1.1,
    crack: { from: 4200, full: 6800 },
    gearWhine: { order: 21, level: 1.1 },
    turbo: { whistle: [2900, 8200], level: 0.018, blowOff: 0.7 },
    frontEngine: true,
    levels: ENGINE_LEVELS.v6Turbo,
  },

  // The same kind of engine without a road car's silencers: straight-cut gears howl along with it, and the
  // overrun crackles into every corner. Every cylinder's pipe reaches the one turbine by a way of its own, so
  // the pulses arrive out of step: every half order sounds, close together and rough, where even pipes would
  // leave three clean notes. The turbine swallows the edge of it, which is why the car growls and does not scream.
  v6Formula: {
    ...FLAT_SIX,
    idleRpm: 4000,
    banks: 'LRLRLR',
    intervals: [90, 150],
    offsets: [0, 1, -1, 1.5, 0.5, -1],
    bankLevel: [1, 0.66],
    primaries: [0.09, 0.13, 0.27, 0.1, 0.21, 0.2],
    pipes: { leftHeader: 0.37, rightHeader: 0.4, collector: 1.24, intakeRunner: 0.16 },
    muffler: { closed: 2300, opening: 3900, body: 180 },
    softness: 1.1,
    turbulence: 1.1,
    rasp: { frequency: 2700, amount: 0.42 },
    airbox: 700,
    roughness: 1.4,
    mechanical: 1.1,
    overrun: 1.3,
    crack: { from: 6500, full: 11500, level: 2 },
    // The gear train sits on shafts slower than the crank, so its whine falls between the engine's orders.
    gearWhine: { order: 11.7, level: 3 },
    turbo: { whistle: [5000, 11000], level: 0.014, blowOff: 0.15 },
    motors: { hzPerSpeed: 31, level: 0.018 },
    levels: ENGINE_LEVELS.v6Formula,
  },

  // Ford's 5.2 l Predator: 1-5-4-8-6-3-7-2 on a cross-plane crank, the uneven banks of the Corvette's V8 but
  // through valves in the exhaust that open wide. A 2.65 l compressor of four-lobed rotors sits in the V, geared
  // 2.6 to 1, and howls over it all as soon as the throttle opens.
  crossPlaneV8Supercharged: {
    ...FLAT_SIX,
    idleRpm: 750,
    banks: 'LRLRRLRL',
    intervals: [90],
    offsets: [0, 1.5, -2, 1.5, -1, 1.5, 1, -1],
    balance: [1, 0.93, 1.06, 0.95, 1.05, 0.94, 1.04, 0.96],
    bankLevel: [1, 0.72],
    primaries: [0, 0.1, 0.04, 0.17, 0.03, 0.14, 0.08, 0.19],
    pipes: { leftHeader: 0.56, rightHeader: 0.7, collector: 1.4, intakeRunner: 0.2 },
    muffler: { closed: 1250, opening: 3900, body: 78 },
    softness: 1.05,
    turbulence: 0.95,
    rasp: { frequency: 2000, amount: 0.95 },
    airbox: 360,
    roughness: 1.4,
    mechanical: 0.85,
    overrun: 1.5,
    crack: { from: 4000, full: 7000 },
    gearWhine: { order: 23, level: 0.4 },
    supercharger: { order: 10.4, level: 0.045 },
    frontEngine: true,
    levels: ENGINE_LEVELS.crossPlaneV8Supercharged,
  },

  // Toyota 2JZ-GTE: 1-5-3-6-2-4 in a cast-iron block, two turbochargers that wake one after the other and
  // a long pipe to the tail. Slower and hoarser than BMW's six, and it chatters when the throttle closes.
  inlineSixIron: {
    ...FLAT_SIX,
    idleRpm: 700,
    offsets: [0, 1.5, -2, 2, -1, 1.5],
    balance: [1, 0.95, 1.04, 0.96, 1.05, 0.97],
    bankLevel: [1, 0.8],
    pipes: { leftHeader: 0.5, rightHeader: 0.6, collector: 1.95, intakeRunner: 0.42 },
    muffler: { closed: 1000, opening: 3600, body: 84 },
    softness: 1.35,
    turbulence: 0.9,
    rasp: { frequency: 1800, amount: 0.95 },
    airbox: 310,
    roughness: 0.95,
    mechanical: 0.95,
    overrun: 1.2,
    crack: { from: 4500, full: 6800 },
    gearWhine: { order: 22, level: 0.6 },
    turbo: { whistle: [2400, 6600], level: 0.024, blowOff: 1, surge: 1 },
    frontEngine: true,
    levels: ENGINE_LEVELS.inlineSixIron,
  },

  // Audi's 4.2 l FSI: 1-5-4-8-6-3-7-2, a cross-plane V8 like the American ones but with small, light pistons, a
  // variable intake on short runners and 8250 rpm: the burble low down hardens into a bright, metallic howl.
  crossPlaneV8HighRev: {
    ...FLAT_SIX,
    idleRpm: 800,
    banks: 'LRLRRLRL',
    intervals: [90],
    offsets: [0, 1.5, -1, 1, -1, 1.5, 0.5, -1],
    balance: [1, 0.95, 1.04, 0.97, 1.04, 0.95, 1.03, 0.98],
    bankLevel: [1, 0.74],
    primaries: [0, 0.07, 0.03, 0.12, 0.02, 0.1, 0.06, 0.13],
    pipes: { leftHeader: 0.45, rightHeader: 0.54, collector: 1, intakeRunner: 0.25 },
    muffler: { closed: 1500, opening: 5000, body: 96 },
    softness: 1.05,
    turbulence: 0.8,
    rasp: { frequency: 2500, amount: 0.85 },
    airbox: 480,
    roughness: 1.1,
    mechanical: 0.9,
    overrun: 1.1,
    crack: { from: 5000, full: 8000 },
    gearWhine: { order: 24, level: 0.9 },
    levels: ENGINE_LEVELS.crossPlaneV8HighRev,
  },

  // Ferrari F154 of the SF90: the flat-plane V8 of the 488 with more boost, a filter that takes the edge off
  // the exhaust, and three electric motors that sing along.
  flatPlaneV8Hybrid: {
    ...FLAT_SIX,
    idleRpm: 900,
    banks: 'LRLRLRLR',
    intervals: [90],
    offsets: [0, 1.5, -1, 1.5, 0.5, -1.5, 1, -0.5],
    balance: [1, 0.96, 1.04, 0.97, 1.04, 0.97, 1.02, 0.99],
    bankLevel: [1, 0.66],
    pipes: { leftHeader: 0.44, rightHeader: 0.5, collector: 1.2, intakeRunner: 0.26 },
    muffler: { closed: 1200, opening: 4400, body: 118 },
    softness: 1.35,
    turbulence: 0.7,
    rasp: { frequency: 2500, amount: 0.85 },
    airbox: 480,
    roughness: 0.9,
    mechanical: 0.85,
    overrun: 1.1,
    crack: { from: 4800, full: 7800 },
    gearWhine: { order: 25, level: 1 },
    turbo: { whistle: [3200, 9000], level: 0.018, blowOff: 0.5 },
    motors: { hzPerSpeed: 38, level: 0.018 },
    levels: ENGINE_LEVELS.flatPlaneV8Hybrid,
  },
});

export const DEFAULT_LAYOUT = ENGINE_LAYOUTS.flatSix;

export const engineLayout = (name) => (Object.hasOwn(ENGINE_LAYOUTS, name ?? '') ? ENGINE_LAYOUTS[name] : DEFAULT_LAYOUT);

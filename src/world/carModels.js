// The garage's cars, in the order it lists them. Everything that differs from car to car is here,
// so adding one means adding its GLB to assets/car and an entry below:
//   label    name in the garage and the credits
//   file     GLB in assets/car, loaded when the car is first picked (the 911 is always loaded)
//   exhaust  boost flame position in car space, metres: the tips sit at -x and +x; null for an electric car
//   onePipe  true if there is only the tip at +x
//   plate    rear number plate, if it has one, metres and radians: its size [width, height], the middle of its face
//            at [y, z], its lean (positive tips the top forward) and how deep its mount is
//   mirror   what a side blow takes off: everything farther out than x, higher than y and between two z;
//            null for a car without door mirrors
//   wing     rear wing, if a hard blow can take one off: everything higher than y and behind z
//   printed  true for a racing car in its team's livery, which the garage cannot repaint
//   credit   the model's source, shown in the credits
//   wheelCredit  the source of the steering wheel in the cockpit, if it is not the car's own;
//                its parts say what comes from there instead of or besides the wheel
//   driver   who sits in an open racing car: { file, a GLB of scripts/prepare-helmet.py; at, the place of the eyes }
// car.js draws each mesh by its role: 'paint', 'accent', the 'gap' and 'accent_gap' between panels of
// each, 'glass', 'lens' or a PART name; 'printed-' before a name of its own, or a wheel's part, draws its picture. GLBs from scripts/prepare-car.py are already in car space and
// name every material after its role. The others say how to get there: roles(material, node) reads the
// role from the model's own lower-case material name and node name (null leaves the mesh out), scale
// and shift place it.

const CC_BY = 'CC BY 4.0';
const CC_BY_NC = 'CC BY-NC 4.0';

/** Where each licence a car model may have is explained. */
export const LICENCE_URLS = Object.freeze({
  [CC_BY]: 'https://creativecommons.org/licenses/by/4.0/',
  [CC_BY_NC]: 'https://creativecommons.org/licenses/by-nc/4.0/',
});

// 12 by 6 inches. Cars with a recess too low for it wear a long European plate.
const US_PLATE = [0.305, 0.152];

const helmetCredit = (changes) => ({
  parts: "driver's helmet",
  title: 'Helmet Redbull - Max Verstappen',
  author: 'Maubian',
  url: 'https://sketchfab.com/3d-models/helmet-redbull-max-verstappen-87eee96938ae415281a8aa8233eefba8',
  licence: CC_BY,
  changes,
});

function svjRole(material, node) {
  if (material === 'undercarriage') return null;
  if (/tires|hubcap|wheel_screw|brake_/.test(material) || /Wheels_|Brake_|Tires_/.test(node)) {
    if (/caliper|brake_2|brake_wire/.test(material)) return 'CALIPER';
    if (material.includes('tires')) return 'TYRE';
    return material.includes('disk') ? 'DISC' : 'RIM';
  }
  // The flares over the wheels are carbon in the model, but in the colour of the body on the real car.
  if (node.startsWith('Caps_')) return 'paint';
  const exact = {
    body: 'paint',
    mirror: 'MIRROR_GLASS',
    window_glass: 'glass',
    red_lights: 'TAIL_LIGHT',
    front_light: 'DRL',
    gold: 'DARK_CHROME',
    aluminum: 'DARK_CHROME',
    emblem: 'BADGE',
    exhaust: 'EXHAUST',
  };
  if (exact[material]) return exact[material];
  if (/glass|lens/.test(material)) return 'lens';
  return material.includes('carbon') ? 'GLOSS_BLACK' : 'SATIN_BLACK';
}

export const CAR_MODELS = Object.freeze({
  // First because JavaScript lists whole-number keys before all others, wherever they stand.
  '488': {
    label: '488 GTB',
    file: 'ferrari-488.glb',
    exhaust: [0.345, 0.35, -2.06],
    plate: { size: [0.45, 0.102], at: [0.533, -2.107], lean: -0.236 },
    mirror: [0.88, 0.78, 0.4, 0.95],
    credit: {
      title: 'Ferrari 488GTB 2015',
      author: 'Jayakrishnan Marath',
      url: 'https://sketchfab.com/3d-models/ferrari-488gtb-2015-f523b51c1c4a4a8d8b04773aa54efde9',
      licence: CC_BY,
      changes: 'New materials, wheel rig and cabin, simplified.',
    },
  },
  gt3: {
    label: '911 GT3 RS',
    exhaust: [0.125, 0.25, -2.26],
    plate: { size: [0.51, 0.116], at: [0.552, -2.285], depth: 0.038 },
    mirror: [0.84, 0.88, 0.1, 0.65],
    wing: [0.99, -1.75],
    // Along the foot of the doors, from wheel to wheel: middle (z, y) and size.
    lettering: { word: 'GT3 RS', at: [-0.06, 0.375], size: [1.44, 0.16] },
    // The garage may paint them (car_carbon in car.js).
    carbonPanels: true,
    // Across the wing's blade: the middle of its chord (z) and size.
    wingLettering: { word: 'PORSCHE', at: -1.965, size: [1.18, 0.15] },
    credit: {
      title: 'Porsche 911 GT3 RS',
      author: 'musiss',
      url: 'https://sketchfab.com/3d-models/porsche-911-gt3-rs-73a595bff7d5498fa1891c4a78787d26',
      licence: CC_BY,
      changes: 'New materials, a lower wing and a registration plate.',
    },
    wheelCredit: {
      title: '911 porsche Steering Wheel',
      author: 'Rom.design',
      url: 'https://sketchfab.com/3d-models/911-porsche-steering-wheel-6978746af2c6493abf7d90920dc51d20',
      licence: CC_BY,
      changes: 'New materials and paddles, simplified.',
    },
  },
  m4: {
    label: 'M4 Competition',
    file: 'bmw-m4-g82.glb',
    exhaust: [0.335, 0.33, -2.48],
    plate: { size: US_PLATE, at: [0.797, -2.39], lean: 0.05 },
    mirror: [0.85, 0.95, 0.15, 0.7],
    credit: {
      title: '2021 BMW M4 Competition',
      author: 'Ricy',
      url: 'https://sketchfab.com/3d-models/2021-bmw-m4-competition-d3f07b471d9f4a2c9a2acf79d88a3645',
      licence: CC_BY_NC,
      changes: 'New materials and wheel rig, rounded body, hidden parts removed.',
    },
  },
  svj: {
    label: 'Aventador SVJ',
    file: 'aventador-svj.glb',
    scale: [1, 1, 0.934],
    shift: [0, -0.006, 0.1215],
    roles: svjRole,
    exhaust: [0.21, 0.49, -2.26],
    // It hangs from the lip under the exhausts, clear of the slats below.
    plate: { size: US_PLATE, at: [0.43, -2.164], depth: 0.09 },
    mirror: [0.85, 0.78, 0.5, 0.9],
    wing: [0.95, -1.75],
    // Over the rear wheels.
    lettering: { word: 'SVJ', at: [-1.49, 0.825], size: [0.78, 0.19] },
    credit: {
      title: 'Aventador SVJ Black-Ghost',
      author: 'SDC Performance, cleaned up by BlackCube',
      url: 'https://sketchfab.com/3d-models/aventador-svj-black-ghosttm-412e5ba4c1264a4fab97660ebc0695a4',
      licence: CC_BY_NC,
      changes: 'New materials and wheel rig.',
    },
    wheelCredit: {
      title: 'Lamborghini-Steering wheel',
      author: 'integrart',
      url: 'https://sketchfab.com/3d-models/lamborghini-steering-wheel-8ae26f1177f84bf3800e6b588d74b46a',
      licence: CC_BY,
      changes: 'New materials and paddles, simplified.',
    },
  },
  '720s': {
    label: '720S',
    file: 'mclaren-720s.glb',
    exhaust: [0.29, 0.75, -2.06],
    plate: { size: US_PLATE, at: [0.548, -2.131], lean: 0.2 },
    mirror: [0.9, 0.86, 0.5, 0.9],
    credit: {
      title: 'McLaren 720S',
      author: 'def_someone',
      url: 'https://sketchfab.com/3d-models/mclaren-720s-c22330a0fe1b415d878a3b55f64d41c1',
      licence: CC_BY_NC,
      changes: 'New materials, wheel rig and cabin, simplified.',
    },
    wheelCredit: {
      title: 'McLaren Steering Wheel Set',
      author: 'jsa201077',
      url: 'https://sketchfab.com/3d-models/mclaren-steering-wheel-set-ebd2e0bbc690496f8b2e33d52b12c99e',
      licence: CC_BY,
      changes: 'New materials, paddles and sign, rounded.',
    },
  },
  amgone: {
    label: 'AMG Project ONE',
    file: 'mercedes-amg-one.glb',
    exhaust: [0.02, 0.36, -2.34],
    plate: { size: US_PLATE, at: [0.585, -2.24], lean: 0.267 },
    mirror: [0.74, 0.75, 0.4, 0.8],
    credit: {
      title: 'Mercedes AMG Project ONE',
      author: 'hashikemu',
      url: 'https://sketchfab.com/3d-models/mercedes-amg-project-one-287716b5aeb24b0b934452526827eb52',
      licence: CC_BY_NC,
      changes: 'New materials and wheel rig, hidden parts removed.',
    },
  },
  chiron: {
    label: 'Bugatti Chiron',
    file: 'bugatti-chiron.glb',
    exhaust: [0.1, 0.33, -2.16],
    plate: { size: US_PLATE, at: [0.568, -2.125], depth: 0.055 },
    mirror: [0.93, 0.845, 0.5, 0.9],
    credit: {
      title: 'Free Bugatti Chiron',
      author: 'ALIEEEN',
      url: 'https://sketchfab.com/3d-models/free-bugatti-chiron-374890e62c5a44e9a739ca638b6e0a18',
      licence: CC_BY,
      changes: 'New materials and wheel rig, rounded body.',
    },
  },
  huayra: {
    label: 'Pagani Huayra',
    file: 'pagani-huayra.glb',
    // Four pipes in a square above the tail.
    exhaust: [0.047, 0.72, -2.16],
    plate: { size: US_PLATE, at: [0.515, -2.172], lean: 0.05, depth: 0.03 },
    mirror: [0.86, 0.9, 1.1, 1.45],
    credit: {
      title: 'Pagani Huayra Roadster 2017',
      author: 'chrisaelus',
      url: 'https://sketchfab.com/3d-models/pagani-huayra-roadster-2017-29b7b5e907bc41faa8d216e0e779d1fc',
      licence: CC_BY,
      changes: 'New materials and wheel rig, badges removed, simplified.',
    },
  },
  c8: {
    label: 'Corvette C8',
    file: 'corvette-c8.glb',
    exhaust: [0.75, 0.3, -2.12],
    plate: { size: US_PLATE, at: [0.64, -2.223], lean: 0.331 },
    mirror: [0.91, 0.78, 0.4, 0.8],
    wing: [0.93, -2],
    credit: {
      title: 'Chevrolet Corvette',
      author: 'Waven',
      url: 'https://sketchfab.com/3d-models/chevrolet-corvette-1069578531e441fd895f919487eaf4f3',
      licence: CC_BY,
      changes: 'New materials, wheel rig and cabin, simplified.',
    },
    wheelCredit: {
      title: '2019 Chevrolet Corvette C8 Stingray',
      author: 'Hari',
      url: 'https://sketchfab.com/3d-models/2019-chevrolet-corvette-c8-stingray-790c40ccff6843eab0b7b4bd18421ff8',
      licence: CC_BY,
      parts: 'steering wheel and interior',
      changes: 'Only its steering wheel and interior, with new materials.',
    },
  },
  rb22: {
    label: 'Red Bull RB22',
    file: 'red-bull-rb22.glb',
    exhaust: [0.01, 0.55, -2.3],
    mirror: [0.5, 0.68, 0.5, 0.8],
    wing: [0.6, -1.9],
    printed: true,
    driver: { file: 'driver-verstappen.glb', at: [0, 0.83, 0.13] },
    wheelCredit: helmetCredit('With shoulders added, simplified.'),
    credit: {
      title: '2026 Redbull RB22',
      author: 'Tyler_Dave',
      url: 'https://sketchfab.com/3d-models/2026-redbull-rb22-0a3d24a58e0549d591a5a48c22eec383',
      licence: CC_BY,
      changes: 'New materials and wheel rig, simplified.',
    },
  },
  sf26: {
    label: 'Ferrari SF-26',
    file: 'ferrari-sf26.glb',
    exhaust: [0.01, 0.55, -2.3],
    mirror: [0.5, 0.68, 0.5, 0.8],
    wing: [0.6, -1.9],
    printed: true,
    driver: { file: 'driver-hamilton.glb', at: [0, 0.83, 0.13] },
    wheelCredit: helmetCredit('Repainted for another driver, with shoulders added, simplified.'),
    credit: {
      title: '2026 Ferrari SF-26',
      author: 'Tyler_Dave',
      url: 'https://sketchfab.com/3d-models/2026-ferrari-sf-26-e5ca6cecdc42449283f4bed27360f2a7',
      licence: CC_BY,
      changes: 'New materials and wheel rig, simplified.',
    },
  },
  gt500: {
    label: 'Shelby GT500',
    file: 'ford-mustang-gt500.glb',
    exhaust: [0.63, 0.305, -2.37],
    plate: { size: US_PLATE, at: [0.592, -2.404], lean: 0.27, depth: 0.03 },
    mirror: [0.88, 0.88, 0.15, 0.5],
    wing: [0.94, -1.75],
    credit: {
      title: 'Ford Mustang Shelby GT500',
      author: 'Jiaxing',
      url: 'https://sketchfab.com/3d-models/ford-mustang-shelby-gt500-0eaa7a16796540f29461ddae05ecdeb3',
      licence: CC_BY,
      changes: 'New materials and wheel rig, roll cage removed, simplified.',
    },
  },
  roadster: {
    label: 'Tesla Roadster',
    file: 'tesla-roadster.glb',
    exhaust: null,
    plate: { size: US_PLATE, at: [0.588, -2.258], lean: 0.05, depth: 0.018 },
    mirror: null,
    credit: {
      title: 'Tesla Roadster 2020',
      author: 'metarex.4d',
      url: 'https://sketchfab.com/3d-models/tesla-roadster-2020-1fbf29e297bd4a17ac39a00a378441d8',
      licence: CC_BY,
      changes: 'New materials and wheel rig, hidden parts removed, simplified.',
    },
  },
  gtr: {
    label: 'Nissan GT-R',
    file: 'nissan-gtr.glb',
    exhaust: [0.62, 0.32, -2.28],
    plate: { size: US_PLATE, at: [0.598, -2.339], lean: 0.2 },
    mirror: [0.83, 0.85, 0.18, 0.42],
    wing: [1.0, -1.78],
    credit: {
      title: 'Nissan GTR R35',
      author: 'Ciasny',
      url: 'https://sketchfab.com/3d-models/nissan-gtr-r35-51c912a8310c4e00a82ad7673d84228a',
      licence: CC_BY,
      changes: 'New materials, wheel rig and cabin, simplified.',
    },
  },
  supra: {
    label: 'Supra Turbo',
    file: 'toyota-supra.glb',
    exhaust: [0.507, 0.266, -2.24],
    onePipe: true,
    plate: { size: US_PLATE, at: [0.576, -2.218], depth: 0.03 },
    mirror: [0.78, 0.76, 0.1, 0.5],
    wing: [0.99, -1.6],
    credit: {
      title: 'TOON Japan : Toyota Supra MK4',
      author: 'LePoint_BAT',
      url: 'https://sketchfab.com/3d-models/toon-japan-toyota-supra-mk4-0efd9e771bcc4b78b4065a46c54acb2a',
      licence: CC_BY,
      changes: 'New materials, wheel rig and cabin, rounded body.',
    },
  },
  r8: {
    label: 'Audi R8',
    file: 'audi-r8.glb',
    exhaust: [0.66, 0.346, -1.99],
    plate: { size: US_PLATE, at: [0.606, -2.012], lean: 0.1, depth: 0.03 },
    mirror: [0.8, 0.76, 0.6, 0.83],
    credit: {
      title: 'Audi R8 3D MODEL',
      author: 'IPfuentes',
      url: 'https://sketchfab.com/3d-models/audi-r8-3d-model-d999506c52cf4313aad5220f4af2da6c',
      licence: CC_BY,
      changes: 'New materials, wheel rig and cabin, number plates removed, simplified.',
    },
  },
  sf90: {
    label: 'SF90 Stradale',
    file: 'ferrari-sf90.glb',
    exhaust: [0.26, 0.6, -2.19],
    plate: { size: [0.45, 0.102], at: [0.42, -2.2] },
    mirror: [0.95, 0.76, 0.4, 0.85],
    credit: {
      title: 'Detailed SF90 Stradale with accurate interior',
      author: 'emmanuelgtaa',
      url: 'https://sketchfab.com/3d-models/detailed-sf90-stradale-with-accurate-interior-78854fdeb93146c4953b0bc095f8330c',
      licence: CC_BY,
      changes: 'New materials, wheel rig and cabin, simplified.',
    },
  },
});

export const DEFAULT_CAR = 'gt3';

/** The named car if the garage has it, else the default: saved names can outlive their car. */
export const carModelOrDefault = (name) => (Object.hasOwn(CAR_MODELS, name ?? '') ? name : DEFAULT_CAR);

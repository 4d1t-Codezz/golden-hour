import { FINISH } from './facadeRecords.js';
import { SURFACE } from './facadeSurfaces.js';
import { contrast } from './contrast.js';

/**
 * What the city is built of. Each look draws the colours and proportions of one building from a
 * range that real buildings of its kind fall in. Colours are linear average albedo.
 */
const PRECAST = [[0.46, 0.42, 0.35], [0.53, 0.51, 0.47], [0.37, 0.34, 0.3], [0.3, 0.235, 0.19], [0.44, 0.36, 0.3], [0.4, 0.39, 0.38]];
const STONE = [[0.2, 0.105, 0.085], [0.13, 0.13, 0.135], [0.34, 0.26, 0.225], [0.33, 0.33, 0.33], [0.45, 0.4, 0.34], [0.24, 0.2, 0.18]];
const BRICKS = [[0.32, 0.17, 0.12], [0.28, 0.15, 0.11], [0.37, 0.24, 0.17], [0.44, 0.34, 0.25], [0.26, 0.165, 0.13], [0.34, 0.2, 0.145]];
const RENDER = [[0.56, 0.5, 0.4], [0.6, 0.57, 0.52], [0.5, 0.39, 0.27], [0.42, 0.24, 0.15], [0.36, 0.38, 0.33], [0.6, 0.6, 0.58], [0.47, 0.44, 0.4], [0.3, 0.33, 0.36]];
const LIMESTONES = [[0.54, 0.47, 0.35], [0.5, 0.45, 0.37]];
const PANELS = [[0.5, 0.51, 0.52], [0.14, 0.16, 0.19], [0.56, 0.55, 0.51], [0.27, 0.13, 0.08], [0.33, 0.35, 0.36], [0.2, 0.24, 0.27]];
const BOARDS = [[0.6, 0.59, 0.55], [0.38, 0.42, 0.45], [0.5, 0.45, 0.35], [0.36, 0.38, 0.3], [0.52, 0.5, 0.47], [0.3, 0.22, 0.17]];
/** Render on a stair tower, and stone at the foot of a building. */
const CORE_TONES = [[0.085, 0.087, 0.092], [0.05, 0.075, 0.125], [0.2, 0.075, 0.05], [0.56, 0.54, 0.5], [0.33, 0.18, 0.09], [0.5, 0.42, 0.31]];
const FOOT_TONES = [...STONE, [0.5, 0.47, 0.42]];
const DARK_METAL = [0.075, 0.078, 0.082];
const BRONZE = [0.09, 0.065, 0.045];
const ALUMINIUM = [0.42, 0.43, 0.44];
const WHITE_PAINT = [0.6, 0.6, 0.58];
/** What glass fronts are framed in. */
const METALWORK = [DARK_METAL, BRONZE, ALUMINIUM, WHITE_PAINT];

/** Coated glass: colour of the reflection, share reflected square on, colour of the panel between floors. */
const COATED = [
  { glass: [0.62, 0.8, 1], reflectance: 0.3, spandrel: [0.05, 0.085, 0.125], frame: ALUMINIUM },
  { glass: [0.66, 0.92, 0.86], reflectance: 0.2, spandrel: [0.05, 0.1, 0.09], frame: DARK_METAL },
  { glass: [1, 0.76, 0.5], reflectance: 0.24, spandrel: [0.1, 0.06, 0.035], frame: BRONZE },
  { glass: [0.9, 0.95, 1], reflectance: 0.38, spandrel: [0.16, 0.18, 0.2], frame: ALUMINIUM },
  { glass: [0.72, 0.78, 0.9], reflectance: 0.13, spandrel: [0.022, 0.024, 0.028], frame: DARK_METAL },
  { glass: [0.7, 0.86, 1], reflectance: 0.16, spandrel: [0.3, 0.33, 0.35], frame: WHITE_PAINT },
];
const CLEAR = { glass: [0.88, 0.96, 1], reflectance: 0.085 };

/** A tone that nobody takes for a stained patch of `wall`. */
const unlike = (wall, tones, random) => random.pick(tones.filter((tone) => contrast(tone, wall) > 1.6));

function masonry(random) {
  return random.pick([
    { wall: random.pick(PRECAST), surface: SURFACE.FORMED, joints: 1 },
    { wall: random.pick(PRECAST), surface: SURFACE.PLASTER, joints: 1 },
    { wall: random.pick(STONE), surface: SURFACE.GRANITE, joints: 1, soil: 0.25 },
    { wall: random.pick(BRICKS), surface: random.pick([SURFACE.BRICK, SURFACE.RED_BRICK]) },
    { wall: random.pick(LIMESTONES), surface: SURFACE.LIMESTONE },
  ]);
}

/** How plainly the panels of a wall without windows show: bricks are laid, sheet metal is lapped, the rest is cast and stood up. */
const panelJoints = (surface) => ({ [SURFACE.BRICK]: 0.4, [SURFACE.RED_BRICK]: 0.4, [SURFACE.METAL]: 0.6 })[surface] ?? 2;

/** A wall like that of `record` without windows, in the cladding given if any. */
export function blankRecord(record, cladding = {}) {
  const walls = { ...record, ...cladding };
  return { ...walls, presence: 0, inlayShare: 0, joints: panelJoints(walls.surface) };
}

/** Another cladding for the parts of a building that stand forward, near enough in tone to belong to it. */
export function secondCladding(random, { wall }) {
  if (METALWORK.includes(wall)) return { wall: random.pick(METALWORK.filter((metal) => contrast(metal, wall) > 1.3)) };
  const claddings = [
    ...BRICKS.map((tone) => ({ wall: tone, surface: SURFACE.BRICK })),
    ...RENDER.map((tone) => ({ wall: tone, surface: SURFACE.STUCCO })),
    ...PRECAST.map((tone) => ({ wall: tone, surface: SURFACE.PLASTER, joints: 1 })),
  ];
  return { joints: 0, ...random.pick(claddings.filter((cladding) => { const step = contrast(cladding.wall, wall); return step > 1.3 && step < 3.2; })) };
}

const render = (random) => ({ wall: random.pick(RENDER), surface: random.pick([SURFACE.STUCCO, SURFACE.PLASTER]) });
const tinted = (random) => (random.chance(0.6) ? random.pick(COATED) : { ...CLEAR, frame: DARK_METAL });

/**
 * Each look returns { bay, storey, base, record }: target bay width and storey height in metres
 * (stretched to fit the wall exactly), the height of the ground floor, and the record options.
 * `core` and `foot` are other walls for the stair tower and the ground floor, where a look has them.
 */
export const LOOKS = {
  curtainWall(random) {
    const coated = random.pick(COATED);
    const fins = random.chance(0.3);
    return {
      bay: random.between(1.45, 1.9),
      storey: random.between(3.8, 4.2),
      base: random.between(6, 9),
      record: {
        ...coated,
        wall: coated.frame,
        surface: SURFACE.STUCCO,
        opening: fins ? [0.07, 0.93, 0, 1] : [0.025, 0.975, 0, 1],
        recess: fins ? random.between(0.3, 0.55) : 0.07,
        panes: 1,
        frameWidth: 0.05,
        spandrelTop: random.between(0.2, 0.36),
        roomBays: 4,
        roomDepth: 9,
        lit: random.between(0.3, 0.58),
        warmth: random.between(0.1, 0.45),
        blinds: 0.22,
        soil: 0,
      },
    };
  },
  stripWindow(random) {
    const bands = random.chance(0.25)
      ? { wall: random.pick(PANELS), surface: SURFACE.STUCCO, gloss: 0.4, joints: 1, soil: 0.2 }
      : masonry(random);
    const sill = random.between(0.28, 0.4);
    return {
      bay: random.between(2.8, 3.4),
      storey: random.between(3.7, 4),
      base: random.between(4.5, 6),
      record: {
        ...tinted(random),
        ...bands,
        opening: [0, 1, sill, random.between(0.8, 0.88)],
        recess: random.between(0.12, 0.35),
        panes: 2,
        roomBays: 2,
        roomDepth: 8,
        lit: random.between(0.28, 0.52),
        warmth: random.between(0.15, 0.5),
        blinds: 0.45,
      },
    };
  },
  punched(random) {
    const side = random.between(0.14, 0.27);
    return {
      bay: random.between(2.9, 4.2),
      storey: random.between(3.4, 3.8),
      base: random.between(4.2, 5.4),
      record: {
        ...tinted(random),
        ...masonry(random),
        opening: [side, 1 - side, random.between(0.22, 0.32), random.between(0.76, 0.84)],
        recess: random.between(0.22, 0.42),
        panes: 2,
        transom: random.chance(0.4) ? 0.72 : 0,
        roomBays: 1,
        roomDepth: 5.5,
        lit: random.between(0.22, 0.42),
        warmth: random.between(0.35, 0.7),
        blinds: 0.55,
      },
    };
  },
  piers(random) {
    const side = random.between(0.13, 0.24);
    const glazing = random.pick(COATED);
    const walls = masonry(random);
    return {
      bay: random.between(2.2, 3.4),
      storey: random.between(3.8, 4.1),
      base: random.between(6, 8),
      record: {
        ...glazing,
        ...walls,
        joints: 0,
        opening: [side, 1 - side, 0, 1],
        recess: random.between(0.45, 0.85),
        panes: random.pick([1, 2]),
        spandrel: random.chance(0.5) ? walls.wall.map((c) => c * 0.8) : glazing.spandrel,
        spandrelTop: random.between(0.25, 0.4),
        roomBays: 2,
        roomDepth: 8,
        lit: random.between(0.3, 0.52),
        warmth: random.between(0.2, 0.5),
        blinds: 0.35,
      },
    };
  },
  apartments(random) {
    const walls = random.chance(0.35) ? { wall: random.pick(BRICKS), surface: SURFACE.BRICK } : render(random);
    return {
      bay: random.between(3.3, 4),
      storey: random.between(3, 3.25),
      base: 0,
      balconies: true,
      record: {
        ...CLEAR,
        ...walls,
        frame: random.pick([DARK_METAL, WHITE_PAINT, BRONZE]),
        opening: [random.between(0.14, 0.24), random.between(0.74, 0.86), 0.04, 0.8],
        recess: random.between(0.14, 0.26),
        panes: 2,
        roomBays: 1,
        roomDepth: 4.5,
        lit: random.between(0.35, 0.55),
        warmth: random.between(0.6, 0.85),
        blinds: 0.6,
        curtains: true,
        joints: walls.surface === SURFACE.BRICK ? 0 : 0.5,
        soil: 0.45,
      },
    };
  },
  hotel(random) {
    const walls = render(random);
    return {
      bay: random.between(3.6, 4.1),
      storey: random.between(2.9, 3.1),
      base: random.between(4.4, 5.4),
      hotelSign: true,
      core: { wall: unlike(walls.wall, CORE_TONES, random), surface: SURFACE.STUCCO },
      foot: { wall: unlike(walls.wall, FOOT_TONES, random), surface: SURFACE.GRANITE },
      record: {
        ...CLEAR,
        ...walls,
        frame: DARK_METAL,
        opening: [0.26, 0.74, 0.14, 0.78],
        recess: 0.18,
        panes: 2,
        // The unit under each window that heats and cools the room.
        spandrel: [0.2, 0.19, 0.17],
        spandrelTop: 0.27,
        roomBays: 1,
        roomDepth: 5,
        lit: random.between(0.35, 0.55),
        warmth: random.between(0.6, 0.8),
        blinds: 0.75,
        curtains: true,
        joints: 0.6,
        soil: 0.35,
      },
    };
  },
  garage(random) {
    return {
      bay: random.between(7.8, 9),
      storey: random.between(3, 3.3),
      base: 0,
      record: {
        wall: random.pick(PRECAST),
        surface: random.pick([SURFACE.FORMED, SURFACE.AGED]),
        reflectance: 0,
        opening: [0.045, 0.955, 0.36, 0.86],
        recess: 0.4,
        panes: 1,
        frameWidth: 0,
        roomBays: 3,
        roomDepth: 17,
        lit: 1,
        warmth: random.between(0.1, 0.85),
        blinds: 0,
        joints: 1,
        soil: 0.8,
      },
    };
  },
  warehouse(random) {
    const metal = random.chance(0.35);
    return {
      bay: metal ? 6 : random.between(6.5, 8),
      storey: 40,
      base: 0,
      docks: true,
      record: {
        ...CLEAR,
        ...(metal
          ? { wall: random.pick(PANELS), surface: SURFACE.METAL, gloss: 0.25 }
          : { wall: random.pick([...PRECAST, ...RENDER]), surface: SURFACE.FORMED }),
        joints: metal ? 0.6 : 2,
        frame: DARK_METAL,
        opening: [0.3, 0.7, 0.72, 0.84],
        recess: 0.1,
        panes: 3,
        presence: random.pick([0, 0, 1]),
        roomBays: 3,
        roomDepth: 14,
        lit: 0.5,
        blinds: 0,
        soil: 0.7,
      },
    };
  },
  retail(random) {
    const walls = random.pick([render(random), masonry(random), { wall: random.pick(LIMESTONES), surface: SURFACE.LIMESTONE }]);
    return {
      bay: random.between(4.5, 6),
      storey: 40,
      base: 0,
      shops: true,
      record: blankRecord({ ...CLEAR, ...walls, frame: DARK_METAL, soil: 0.5 }),
    };
  },
  lowOffice(random) {
    const walls = random.chance(0.6) ? masonry(random) : render(random);
    const side = random.pick([0.02, 0.18, 0.25]);
    return {
      bay: random.between(2.8, 3.8),
      storey: random.between(3.6, 4),
      base: 0,
      record: {
        ...tinted(random),
        ...walls,
        opening: [side, 1 - side, random.pick([0.05, 0.25]), 0.76],
        recess: random.between(0.15, 0.35),
        panes: 2,
        roomBays: 2,
        lit: 0.3,
        warmth: 0.4,
        blinds: 0.5,
      },
    };
  },
  house(random) {
    const walls = random.chance(0.4)
      ? { wall: random.pick(BRICKS), surface: SURFACE.BRICK }
      : { wall: random.pick(BOARDS), surface: SURFACE.SIDING };
    return {
      bay: random.between(2.6, 3.6),
      storey: 3,
      base: 0,
      pitchedRoof: random.pick([[0.075, 0.07, 0.068], [0.13, 0.1, 0.08], [0.16, 0.155, 0.15], [0.1, 0.055, 0.04]]),
      record: {
        ...CLEAR,
        ...walls,
        frame: WHITE_PAINT,
        opening: [0.28, 0.72, 0.28, 0.76],
        recess: 0.07,
        panes: 2,
        frameWidth: 0.09,
        transom: 0.5,
        presence: 0.55,
        roomBays: 1,
        roomDepth: 4,
        lit: 0.4,
        warmth: 0.85,
        blinds: 0.7,
        curtains: true,
        soil: 0.35,
      },
    };
  },
};

/** Colours of wall lamps, on the scale of `warmth`: white LEDs, and the sodium lamps they have not replaced yet. */
const LAMP_COLOURS = [0.3, 0.4, 0.5, 0.95];

/** Lamps between the windows of every few bays, if there is room for them. */
const pierLamps = (random, { bay, record }, height, bays, power) => (record.opening[0] * bay > 0.4
  ? { lampHeight: height, lampEvery: -random.pick(bays), lampWarmth: random.pick(LAMP_COLOURS), lampPower: power }
  : {});

/** Floodlights along a ledge at `height` that shine up every pier. */
const floodlights = (random, height) => ({ lampHeight: -height, lampEvery: -1, lampWarmth: random.between(0.45, 0.8), lampPower: random.between(0.35, 0.7) });

/** Another finish between the windows: in columns for `share` 1, in bands for -1. */
function inlay(random, { wall }, share) {
  const tones = [...PRECAST, ...PANELS, ...RENDER, ...BRICKS].filter((tone) => { const step = contrast(tone, wall); return step > 1.25 && step < 2.8; });
  return { inlay: random.pick(tones), inlayShare: share };
}

/**
 * What an owner adds to a building of this look once it stands: lamps on its walls, and a second
 * finish between its windows. Record options that go over those of the look.
 */
const DRESSINGS = {
  warehouse: (random) => ({ lampHeight: random.between(4.3, 5.4), lampEvery: random.between(12, 17), lampWarmth: random.pick(LAMP_COLOURS) }),
  retail: (random) => ({ lampHeight: 3, lampEvery: random.between(9, 13), lampWarmth: random.pick(LAMP_COLOURS), lampPower: 0.8 }),
  apartments: (random, look) => ({ ...pierLamps(random, look, 2.6, [2, 3], 0.45), ...(random.chance(0.45) && inlay(random, look.record, 1)) }),
  lowOffice: (random, look) => ({ ...pierLamps(random, look, 2.9, [2, 3, 4], 0.6), ...(random.chance(0.5) && look.record.opening[0] > 0.1 && inlay(random, look.record, random.pick([-1, 1]))) }),
  hotel: (random, look) => ({ ...(random.chance(0.6) && floodlights(random, look.base + 0.15)), ...(random.chance(0.6) && inlay(random, look.record, 1)) }),
  punched: (random, look) => ({ ...(random.chance(0.35) && floodlights(random, look.base + 0.15)), ...(random.chance(0.5) && inlay(random, look.record, random.pick([-1, 1, 1]))) }),
  house: (random, look) => (random.chance(0.6) ? pierLamps(random, look, 2.3, [4, 5], 0.3) : {}),
};

export const dressing = (name, look, random) => DRESSINGS[name]?.(random, look) ?? {};

/** The glazed ground floor of an office or hotel: tall panes, a bright lobby. */
export function lobbyRecord(random, record) {
  return {
    ...CLEAR,
    wall: record.wall,
    surface: record.surface,
    gloss: record.gloss ?? 0,
    frame: DARK_METAL,
    seed: record.seed,
    opening: [0.08, 0.92, 0.04, 0.82],
    recess: 0.5,
    panes: 3,
    transom: 0.66,
    roomBays: 3,
    roomDepth: 9,
    lit: 0.68,
    warmth: random.between(0.35, 0.75),
    blinds: 0.12,
    soil: 0.3,
    scale: 0.08,
    // Lamps on the piers of most of them.
    lampHeight: record.seed % 5 < 3 ? 2.7 : 0,
    lampEvery: -1,
    lampWarmth: 0.55,
    lampPower: 0.3,
  };
}

/** The glass in front of a stairwell, where the light is always on: a floor's edge shows at every landing. */
export function stairRecord(random, record) {
  return {
    ...lobbyRecord(random, record),
    opening: [0.05, 0.95, 0, 1],
    recess: 0.06,
    panes: 2,
    transom: 0,
    spandrel: [0.12, 0.125, 0.13],
    spandrelTop: 0.12,
    roomBays: 1,
    roomDepth: 3,
    lit: 0.92,
    blinds: 0,
    lampHeight: 0,
  };
}

/** Shop windows under a canopy. */
export function shopFrontRecord(random, record) {
  return {
    ...lobbyRecord(random, record),
    opening: [0.05, 0.95, 0.08, 0.92],
    recess: 0.25,
    panes: 3,
    transom: 0.74,
    roomBays: 2,
    roomDepth: 11,
    lit: 0.74,
    warmth: random.between(0.15, 0.6),
    blinds: 0.2,
    scale: 0.9,
    lampHeight: 0,
  };
}

/** Roll-up doors along a loading side: solid panels, so the "panel" fills the whole opening. */
export function dockRecord(random, record) {
  return {
    ...record,
    opening: [0.16, 0.84, 0.1, 0.86],
    spandrel: random.pick([[0.55, 0.55, 0.52], [0.4, 0.41, 0.42], [0.05, 0.085, 0.15]]),
    spandrelTop: 0.86,
    reflectance: 0,
    presence: 0.85,
    recess: 0.3,
    panes: 1,
    frameWidth: 0.12,
    frame: [0.07, 0.07, 0.07],
    joints: 0,
    // Between the doors, for whoever loads at night.
    lampHeight: record.lampHeight && 3.4,
    lampEvery: -1,
    lampPower: 0.8,
  };
}

/** The wall without openings: parapets, short returns, blind gables. */
export const plainRecord = ({ wall, surface, gloss = 0, seed, soil = 0.5 }) => ({
  finish: FINISH.PLAIN, wall, surface, seed, soil, frame: [0, 0, 0], gloss: gloss * 0.5,
});

export const LOUVRE_WALL = Object.freeze({ finish: FINISH.LOUVRE, wall: [0.3, 0.3, 0.3], surface: SURFACE.STUCCO, scale: 5, soil: 0.4 });
export const METAL_TRIM = Object.freeze({ finish: FINISH.PLAIN, wall: [0.34, 0.345, 0.35], surface: SURFACE.STUCCO, gloss: 0.4, soil: 0.1 });
export const STEEL = Object.freeze({ finish: FINISH.PLAIN, wall: [0.13, 0.135, 0.14], surface: SURFACE.STUCCO, gloss: 0.3, soil: 0.2 });
export const PICKETS = Object.freeze({ finish: FINISH.LOUVRE, wall: [0.16, 0.165, 0.17], surface: SURFACE.STUCCO, scale: -9, soil: 0 });
export const FLAT_ROOF = Object.freeze({ finish: FINISH.PLAIN, wall: [0.3, 0.29, 0.27], surface: SURFACE.GRAVEL, soil: 0 });
export const ASPHALT_LOT = Object.freeze({ finish: FINISH.LOT, wall: [0.085, 0.084, 0.085], surface: SURFACE.ASPHALT, soil: 0 });
export const LAWN = Object.freeze({ finish: FINISH.PLAIN, wall: [0.07, 0.085, 0.035], surface: SURFACE.LAWN, soil: 0 });
export const HEDGE = Object.freeze({ finish: FINISH.PLAIN, wall: [0.042, 0.06, 0.022], surface: SURFACE.LAWN, soil: 0 });
export const CONCRETE_APRON = Object.freeze({ finish: FINISH.PLAIN, wall: [0.3, 0.285, 0.26], surface: SURFACE.PAVING, soil: 0 });

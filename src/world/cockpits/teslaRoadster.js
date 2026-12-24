import * as THREE from 'three';
import { DIM, FACE, WHITE, background, readoutAt, write } from '../cockpitDisplays.js';
import { COCKPIT_PART as PART, DISPLAY, dashboard, displayFace, facing, moved, onBand, range, trimLine, vector } from '../cockpitParts.js';
import { oval, plate, rectangle, sweep } from '../cockpitShapes.js';

// Tesla Roadster, the prototype of 2017: a yoke, nothing behind it, and one sheet of glass that runs from the
// top of the dashboard down the middle into the console. Speed, gear and power stand along its upper edge,
// navigation and music below them. The air comes out of a slot across the dashboard.

const WIDTH = 0.236;
const STRIP = Object.freeze({ width: WIDTH, height: 0.046 });
const SCREEN = Object.freeze({ width: WIDTH, height: 0.172 });
// From the upper edge of the glass.
const STRIP_AT = 0.03;
const SCREEN_AT = 0.142;
const GLASS = Object.freeze({ width: WIDTH + 0.014, height: 0.47 });
const STRIP_SHARE = (FACE.width * STRIP.height) / STRIP.width / FACE.height;
const STRIP_PIXELS = STRIP_SHARE * FACE.height;
const BAR = Object.freeze([0.03, 1 - STRIP_SHARE * 0.94, 0.94, STRIP_SHARE * 0.07]);

/** The middle of the glass's upper edge. */
const glassTop = ({ fit: { dash }, shape }) => facing([0, dash.y + 0.03, shape.edge(0) - 0.012], 0.5);

function middleConsole(space) {
  const top = glassTop(space);
  const middle = -GLASS.height / 2;
  return [
    plate(rectangle(GLASS.width, GLASS.height, 0.012), { depth: 0.012, bevel: 0.003, reach: GLASS.width / 2 }, PART.GLOSS, moved(top, 0, middle, -0.0008)),
    // The console that carries it, broader and in the light leather of the seats.
    plate(rectangle(GLASS.width + 0.075, GLASS.height, 0.03), { depth: 0.09, bevel: 0.014, reach: GLASS.width / 2 }, PART.SECOND, moved(top, 0, middle - 0.045, -0.014)),
    ...[-1, 1].map((side) => sweep(range(12, (t) => vector(side * (GLASS.width / 2 + 0.004), -0.012 - (GLASS.height - 0.024) * t, -0.004)),
      () => oval(0.0022, 0.0026, 8), PART.METAL, vector(0, 0, 1)).applyMatrix4(top)),
  ];
}

/** The slot for the air: dark, with a line of light under it. */
const airSlots = ({ shape }) => [-1, 1].map((side) => {
  const x = side * (shape.half + GLASS.width / 2) / 2;
  return plate(rectangle(shape.half - GLASS.width / 2 - 0.07, 0.013, 0.004), { depth: 0.002, bevel: 0.0005, reach: 0.0065 }, PART.HOLLOW, moved(onBand(shape, x, 0.072), 0, 0, 0.0012));
});

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const top = glassTop(space);
  return {
    cabin: [...dashboard(space, { band: PART.SUEDE, lower: PART.SECOND }), ...middleConsole(space), ...airSlots(space), ...trimLine(space, 0.088, PART.LIGHT), ...trimLine(space, 0.148)],
    displays: [
      displayFace({ ...STRIP, radius: 0.004, shows: DISPLAY.CLUSTER, area: [0, 1 - STRIP_SHARE, 1, STRIP_SHARE] }, moved(top, 0, -STRIP_AT, 0.0004)),
      displayFace({ ...SCREEN, radius: 0.004, shows: DISPLAY.CENTRE }, moved(top, 0, -SCREEN_AT, 0.0004)),
    ],
  };
}

/** The strip along the top: speed and gear lie over it, the charge at its end, and the power fills the bar. */
function drawStrip(ctx) {
  const y = STRIP_PIXELS * 0.45;
  write(ctx, 'mph', 326, y + 26, 34, DIM, { align: 'left' });
  write(ctx, '82 %', 906, y, 44, WHITE, { align: 'right' });
  ctx.strokeStyle = DIM;
  ctx.lineWidth = 4;
  ctx.strokeRect(924, y - 17, 56, 34);
  ctx.fillStyle = DIM;
  ctx.fillRect(982, y - 8, 6, 16);
  ctx.fillStyle = '#4cd964';
  ctx.fillRect(929, y - 12, 38, 24);
  ctx.fillStyle = '#1d242c';
  ctx.fillRect(BAR[0] * FACE.width, STRIP_PIXELS * 0.87, BAR[2] * FACE.width, BAR[3] * FACE.height);
}

/** The big screen without a song: the climate under the navigation. */
function drawClimate(ctx, { width, height }) {
  background(ctx, { width, height });
  const y = height - 25;
  write(ctx, '70°', 52, y, 27, WHITE, { weight: 600 });
  write(ctx, 'AUTO', width / 2, y, 20, DIM, { weight: 600 });
  write(ctx, '70°', width - 52, y, 27, WHITE, { weight: 600 });
}

export default Object.freeze({
  fit: {
    eye: [0.35, 0.985, -0.14],
    screen: { base: [0.767, 1.255], baseSide: [0.635, 0.777, 0.97], top: [1.135, 0.165], topSide: [0.565, 1.09, 0.13] },
    belt: [0.725, 0.777, 0.812],
    mirror: 0.03,
    dash: { y: 0.775, z: 0.62, hood: 0 },
    // Four centimetres higher than the source has it, where the driver of a game sees the yoke and its sign.
    wheel: { at: [0.742, 0.345], radius: 0.195, lean: 0.157, held: -0.38 },
    trim: 'METAL',
    colors: { leather: '#38383b', second: '#c9c5bd', stitching: '#8f8c86', accent: '#e8e8ea', light: '#cfd6de' },
  },
  interior,
  wheel: 'tesla-roadster-wheel.glb',
  badge: { width: 0.032, at: [0, -0.034, -0.0163] },
  // The bar shows the share of the power, which has no red end.
  dialRpm: 1,
  face: {
    draw: drawStrip,
    bar: BAR,
    speed: { at: readoutAt(0.17, 1 - STRIP_SHARE * 0.45, 0.36) },
    gear: { at: readoutAt(0.52, 1 - STRIP_SHARE * 0.45, 0.3) },
  },
  centre: { ...SCREEN, navigation: ({ width, height }) => [0, 0, width, height - 50], draw: drawClimate },
});

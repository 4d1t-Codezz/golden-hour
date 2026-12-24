import { DIM, FACE, RED, WHITE, background, dialOn, drawScale, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import { COCKPIT_PART as PART, DISPLAY, displayFace, facing, moved } from '../cockpitParts.js';
import { plate, rectangle } from '../cockpitShapes.js';

// Pagani Huayra: the cabin is modelled after the real one, made like a watch. Two round dials in turned aluminium
// with a small screen between them, and the middle screen in a sculpted aluminium console.

const SWEEP = Object.freeze([(Math.PI * 5) / 4, -Math.PI / 4]);
const RADIUS = 0.0377;
// Each dial takes the full height of the picture, the screen between them what is left of its width.
const DIAL_WIDTH = FACE.height / FACE.width;
const SPEED_DIAL = Object.freeze({ at: [DIAL_WIDTH / 2, 0.5], share: 0.5, sweep: SWEEP });
const REV_DIAL = Object.freeze({ at: [1 - DIAL_WIDTH / 2, 0.5], share: 0.5, sweep: SWEEP });
const LAST_MPH = 240;
const BETWEEN = Object.freeze({ width: 0.047, height: 0.074 });
const BETWEEN_WIDTH = FACE.width - 2 * FACE.height;
const BETWEEN_HEIGHT = (BETWEEN_WIDTH * BETWEEN.height) / BETWEEN.width;
const SCREEN = Object.freeze({ width: 0.187, height: 0.1165 });
/** Metres at the left of the screen that lie behind the wheel. */
const HIDDEN = 0.058;
const BLUE = '#8fc4ff';
const NEEDLE = Object.freeze({ radius: 0.5, sweep: SWEEP, from: 0.1, to: 0.84, width: 0.02, color: '#ff5a36', hasBand: false });

/** interior(space) of cockpits/index.js. */
function interior() {
  const LEAN = 0.28;
  const dialFace = ({ at: [x] }, across) =>
    displayFace({ width: 2 * RADIUS, height: 2 * RADIUS, radius: RADIUS, shows: DISPLAY.CLUSTER, area: [x - DIAL_WIDTH / 2, 0, DIAL_WIDTH, 1] },
      facing([across, 0.7805, 0.68], LEAN));
  const screen = facing([0.0048, 0.6738, 0.8205], LEAN);
  return {
    // The console has an opening where the screen belongs.
    cabin: [plate(rectangle(0.192, 0.13, 0.003), { depth: 0.004, bevel: 0.0005, reach: 0.06 }, PART.GLOSS, moved(screen, 0, 0, -0.0006))],
    displays: [
      dialFace(SPEED_DIAL, 0.377),
      displayFace({ ...BETWEEN, radius: 0.002, shows: DISPLAY.CLUSTER,
        area: [DIAL_WIDTH, 0.5 - BETWEEN_HEIGHT / FACE.height / 2, BETWEEN_WIDTH / FACE.width, BETWEEN_HEIGHT / FACE.height] }, facing([0.3088, 0.7915, 0.675], LEAN)),
      dialFace(REV_DIAL, 0.2413),
      displayFace({ ...SCREEN, radius: 0.003, shows: DISPLAY.CENTRE }, screen),
    ],
  };
}

function drawDial(ctx, dial, unit, scale) {
  const { x, y, radius } = dialOn(dial);
  fillDisc(ctx, x, y, radius, '#0c0e12');
  drawScale(ctx, dial, scale);
  write(ctx, unit, x, y + radius * 0.5, 25, DIM);
  fillDisc(ctx, x, y, 21, '#c9ced4');
}

/** The small screen's frame; speed and gear lie over it. */
function drawBetween(ctx) {
  const middle = FACE.width / 2;
  write(ctx, 'mph', middle, 180, 24, DIM);
  ctx.fillStyle = '#26303b';
  ctx.fillRect(middle - 70, 204, 140, 2);
}

/** The middle screen without a song: a line about the car, under the navigation. */
function drawState(ctx, { width, height }) {
  background(ctx, { width, height });
  [['OIL', '96°'], ['BOOST', '16 psi'], ['FUEL', '¾']].forEach(([label, value], i) => {
    const x = width * (0.41 + 0.22 * i);
    write(ctx, label, x, height - 36, 15, DIM, { weight: 600 });
    write(ctx, value, x, height - 17, 20, WHITE, { weight: 600 });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.31, 1.01, 0.1],
    screen: { base: [0.838, 1.378], baseSide: [0.62, 0.852, 1.02], top: [1.135, 0.61], topSide: [0.436, 1.135, 0.55] },
    belt: [0.67, 0.853, 0.9],
    mirror: 0.06,
    wipers: 'single',
    dash: { y: 0.87, z: 0.67, hood: 0.18 },
    wheel: { at: [0.735, 0.55], radius: 0.175, lean: 0.3, held: 0.08 },
    trim: 'CARBON',
    colors: { leather: '#8a7458', second: '#cdb294', stitching: '#d9bd92', accent: BLUE, light: '#a08a68' },
  },
  interior,
  wheel: 'pagani-huayra-wheel.glb',
  cabin: 'pagani-huayra-cabin.glb',
  badge: { width: 0.054, height: 0.029, at: [0, 0.0135, 0.0129] },
  face: {
    draw(ctx, { redline, dialRpm }) {
      drawDial(ctx, SPEED_DIAL, 'mph', { end: LAST_MPH, steps: [5, 10, 40], figure: String, size: 36, colorAt: () => WHITE });
      drawDial(ctx, REV_DIAL, '×1000', { end: dialRpm, steps: [200, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 44, colorAt: (rpm) => (rpm >= redline ? RED : WHITE) });
      drawBetween(ctx);
    },
    needle: [
      { ...NEEDLE, at: SPEED_DIAL.at, shows: 'mph', end: LAST_MPH },
      { ...NEEDLE, at: REV_DIAL.at, shows: 'revs' },
    ],
    speed: { at: readoutAt(0.5, 0.67, 0.2) },
    gear: { at: readoutAt(0.5, 0.41, 0.24) },
  },
  centre: { ...SCREEN, hidden: HIDDEN, navigation: ({ width, height }) => [width * (HIDDEN / SCREEN.width), 0, width * (1 - HIDDEN / SCREEN.width), height - 50], draw: drawState },
});

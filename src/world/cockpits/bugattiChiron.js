import { DIM, FACE, WHITE, background, dialOn, drawScale, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import { DISPLAY, displayFace, facing } from '../cockpitParts.js';

// Bugatti Chiron: the cabin is modelled after the real one. A mechanical speedometer to 310 mph stands between
// two small screens, the trip or the music on the left, the navigation on the right, and there is no
// screen in the middle: instead a narrow spine with four round knobs runs down between the seats.

const DIAL = Object.freeze({ radius: 0.0395, at: [0.753, 0.5], share: 0.5, sweep: [(Math.PI * 5) / 4, -Math.PI / 4] });
const LAST_MPH = 310;
const SCREEN = Object.freeze({ width: 0.066, height: 0.07 });
const REV_BAR = Object.freeze([0.693, 0.06, 0.12, 0.035]);
const BLUE = '#5aa9ea';

/** interior(space) of cockpits/index.js. */
function interior() {
  const { radius, at: [dialX, dialY], share } = DIAL;
  const dialWidth = (2 * share * FACE.height) / FACE.width;
  const left = facing([0.4645, 0.7855, 0.7785], 0.2142);
  const right = facing([0.3225, 0.7855, 0.7785], 0.213);
  return {
    displays: [
      displayFace({ width: 2 * radius, height: 2 * radius, radius, shows: DISPLAY.CLUSTER, area: [dialX - dialWidth / 2, dialY - share, dialWidth, 2 * share] },
        facing([0.3936, 0.7968, 0.7607])),
      displayFace({ ...SCREEN, radius: 0.016, shows: DISPLAY.CENTRE, area: [0, 0.5, 1, 0.5] }, right),
      displayFace({ ...SCREEN, radius: 0.016, shows: DISPLAY.CENTRE, area: [0, 0, 1, 0.5] }, left),
      displayFace({ width: 0.138, height: 0.031, radius: 0.014, shows: DISPLAY.MIRROR }, facing([0.0025, 1.0486, 0.5327], -0.2797, -0.3183)),
    ],
  };
}

function drawSpeedometer(ctx) {
  const { x, y, radius } = dialOn(DIAL);
  fillDisc(ctx, x, y, radius, '#0b0c0f');
  drawScale(ctx, DIAL, {
    end: LAST_MPH, steps: [5, 10, 50], figure: String, size: 38, colorAt: (mph) => (mph === LAST_MPH ? BLUE : WHITE),
  });
  write(ctx, 'mph', x, y + radius * 0.24, 22, DIM);
  fillDisc(ctx, x, y, 20, '#c9ced4');
}

/** The revs, a line at the foot of the speedometer. */
function drawEngine(ctx, { redline, dialRpm }) {
  const [left, bottom, width, height] = [REV_BAR[0] * FACE.width, REV_BAR[1] * FACE.height, REV_BAR[2] * FACE.width, REV_BAR[3] * FACE.height];
  const top = FACE.height - bottom - height;
  ctx.fillStyle = '#151a20';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(left + (width * redline) / dialRpm, top, width * (1 - redline / dialRpm), height);
}

/** The left screen without a song: the trip. */
function drawTrip(ctx, { width, height }) {
  background(ctx, { width, height });
  write(ctx, 'TRIP', width / 2, height * 0.15, 20, BLUE, { weight: 600 });
  [['Range', '214 mi'], ['Fuel', '¾'], ['Tyres', '39 psi']].forEach(([label, value], i) => {
    const y = height * (0.36 + 0.21 * i);
    write(ctx, label, 16, y, 19, DIM, { align: 'left' });
    write(ctx, value, width - 14, y, 21, WHITE, { weight: 600, align: 'right' });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.39, 1, 0.13],
    screen: { base: [0.855, 1.28], baseSide: [0.735, 0.87, 0.94], top: [1.145, 0.47], topSide: [0.6, 1.1, 0.44] },
    belt: [0.8, 0.87, 0.875],
    mirror: 0.01,
    wipers: 'single',
    dash: { y: 0.9, z: 0.6, hood: 0.195 },
    wheel: { at: [0.735, 0.635], radius: 0.18, lean: 0.2 },
    trim: 'SECOND',
    colors: { leather: '#38383b', second: '#8a4b26', stitching: '#c98a55', accent: '#3f8fd6', light: '#5f86b8' },
  },
  interior,
  wheel: 'bugatti-chiron-wheel.glb',
  cabin: 'bugatti-chiron-cabin.glb',
  face: {
    draw(ctx, car) {
      drawSpeedometer(ctx);
      drawEngine(ctx, car);
    },
    needle: { at: DIAL.at, radius: DIAL.share, sweep: DIAL.sweep, shows: 'mph', end: LAST_MPH, from: 0.08, to: 0.86, width: 0.018, color: '#ff4a30', hasBand: false },
    bar: REV_BAR,
    speed: { at: readoutAt(DIAL.at[0], 0.66, 0.22) },
    gear: { at: readoutAt(DIAL.at[0], 0.25, 0.17) },
  },
  centre: { width: SCREEN.width, height: 2 * SCREEN.height, apart: SCREEN.height, draw: drawTrip },
});

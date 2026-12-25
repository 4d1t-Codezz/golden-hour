import { DIM, FACE, RED, WHITE, background, drawTyres, readoutAt, write } from '../cockpitDisplays.js';
import { DISPLAY, displayFace, facing } from '../cockpitParts.js';

// BMW M4 (G82): the cabin is modelled after the real one. The instruments stand under a hood of their own, the
// middle screen leans back over the vents.

const CLUSTER = Object.freeze({ width: 0.282, height: 0.096 });
const SCREEN = Object.freeze({ width: 0.27, height: 0.0815 });
/** Metres at the left of the screen that lie behind the wheel. */
const HIDDEN = 0.008;
const CLUSTER_SHARE = (FACE.width * CLUSTER.height) / CLUSTER.width / FACE.height;
const CLUSTER_PIXELS = CLUSTER_SHARE * FACE.height;
const BAR = Object.freeze([0.05, 1 - CLUSTER_SHARE * 0.24, 0.9, CLUSTER_SHARE * 0.15]);
const BLUE = '#5b8fd9';

/** interior(space) of cockpits/index.js. */
const interior = () => ({
  displays: [
    displayFace({ ...CLUSTER, radius: 0.004, shows: DISPLAY.CLUSTER, area: [0, 1 - CLUSTER_SHARE, 1, CLUSTER_SHARE] }, facing([0.379, 0.9205, 0.6445], 0.079)),
    displayFace({ ...SCREEN, radius: 0.002, shows: DISPLAY.CENTRE }, facing([-0.0379, 0.9095, 0.4938], 0.4126)),
    displayFace({ width: 0.24, height: 0.048, radius: 0.012, shows: DISPLAY.MIRROR }, facing([0.0226, 1.2275, 0.188])),
  ],
});

/** The view for the track: revs across the top, the gear in the middle. */
function drawInstruments(ctx, { redline, dialRpm }) {
  const [left, bottom, width, height] = [BAR[0] * FACE.width, BAR[1] * FACE.height, BAR[2] * FACE.width, BAR[3] * FACE.height];
  const top = FACE.height - bottom - height;
  ctx.fillStyle = '#151a20';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(left + (width * redline) / dialRpm, top, width * (1 - redline / dialRpm), height);
  for (let rpm = 0; rpm <= dialRpm; rpm += 1000) {
    write(ctx, String(rpm / 1000), left + (width * rpm) / dialRpm, top + height + 24, 30, rpm >= redline ? RED : WHITE, { weight: 600 });
  }
  // The two wings that hold the gear.
  ctx.lineWidth = 5;
  for (const side of [-1, 1]) {
    const across = (value) => FACE.width / 2 + side * value;
    ctx.strokeStyle = side < 0 ? BLUE : RED;
    ctx.beginPath();
    ctx.moveTo(across(150), CLUSTER_PIXELS * 0.42);
    ctx.lineTo(across(96), CLUSTER_PIXELS * 0.66);
    ctx.lineTo(across(150), CLUSTER_PIXELS * 0.92);
    ctx.stroke();
  }
  write(ctx, 'mph', 232, CLUSTER_PIXELS * 0.88, 28, DIM);
  drawTyres(ctx, 838, CLUSTER_PIXELS * 0.68, 0.94, { tyre: BLUE, pressures: [33, 33, 35, 35] });
}

/** The middle screen without a song: tiles beside the navigation, over the climate. */
function drawTiles(ctx, { width, height }) {
  background(ctx, { width, height });
  [['MEDIA', '—'], ['TRIP', '42 mi']].forEach(([label, value], i) => {
    const y = 34 + 70 * i;
    write(ctx, label, width * 0.75, y, 18, DIM, { weight: 600, align: 'left' });
    write(ctx, value, width * 0.75, y + 26, 26, WHITE, { weight: 600, align: 'left' });
  });
  ['70°', 'A/C', 'AUTO', '70°'].forEach((label, i) => write(ctx, label, width * (0.42 + 0.17 * i), height - 18, 21, i % 3 ? DIM : WHITE, { weight: 600 }));
}

export default Object.freeze({
  fit: {
    eye: [0.39, 1.158, -0.26],
    screen: { base: [0.985, 0.8], baseSide: [0.7, 0.985, 0.62], top: [1.265, 0.27], topSide: [0.57, 1.265, 0.17] },
    belt: [0.78, 0.965, 0.985],
    mirror: 0.01,
    dash: { y: 1.0, z: 0.4, hood: 0 },
    wheel: { at: [0.911, 0.239], radius: 0.185, lean: 0.256 },
    trim: 'CARBON',
    // Along the upper edge of the carbon.
    lightLine: [0.853, 0.04],
    colors: { leather: '#4f4e51', second: '#a8a49d', stitching: '#3b78c4', accent: '#e23a2e', light: '#ff1408' },
  },
  interior,
  wheel: 'bmw-m4-wheel.glb',
  cabin: 'bmw-m4-cabin.glb',
  face: {
    draw: drawInstruments,
    bar: BAR,
    speed: { at: readoutAt(232 / FACE.width, 1 - CLUSTER_SHARE * 0.62, 0.36) },
    gear: { at: readoutAt(0.5, 1 - CLUSTER_SHARE * 0.67, 0.46) },
  },
  centre: { ...SCREEN, hidden: HIDDEN, navigation: ({ width, height }) => [(width * HIDDEN) / SCREEN.width, 0, width * (0.73 - HIDDEN / SCREEN.width), height - 38], draw: drawTiles },
});

import { DIM, RED, WHITE, background, dialOn, drawScale, drawTyres, readoutAt, write } from '../cockpitDisplays.js';
import { DISPLAY, displayFace, facing } from '../cockpitParts.js';

// Chevrolet Corvette C8: the cabin is modelled after the real one. The driver sits in a cell of their own, the
// middle screen leans toward a wheel that is nearly square and has two low spokes.

const CLUSTER = Object.freeze({ width: 0.249, height: 0.1 });
const SCREEN = Object.freeze({ width: 0.168, height: 0.09 });
/** Metres at the left of the screen that lie behind the wheel. */
const HIDDEN = 0.01;
const DIAL = Object.freeze({ at: [0.5, 0.57], share: 0.42, sweep: [(Math.PI * 5) / 4, -Math.PI / 4] });
const ACCENT = '#e8262a';

/** interior(space) of cockpits/index.js. */
const interior = () => ({
  displays: [
    displayFace({ ...CLUSTER, radius: 0.008, shows: DISPLAY.CLUSTER }, facing([0.355, 0.747, 0.6876], 0.1552)),
    displayFace({ ...SCREEN, radius: 0.004, shows: DISPLAY.CENTRE }, facing([0.0328, 0.7406, 0.5516], 0.1357, -0.4173)),
    displayFace({ width: 0.22, height: 0.052, radius: 0.02, shows: DISPLAY.MIRROR }, facing([0, 1.0149, 0.3692])),
  ],
});

function drawInstruments(ctx, { redline, dialRpm }) {
  const { x, y, radius, angleOf } = dialOn(DIAL);
  ctx.strokeStyle = RED;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(x, y, radius - 8, angleOf(redline / dialRpm), angleOf(1));
  ctx.stroke();
  drawScale(ctx, DIAL, {
    end: dialRpm, steps: [250, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 34, weight: 700, colorAt: (rpm) => (rpm >= redline ? RED : WHITE),
  });
  drawTyres(ctx, 152, 236, 0.9, { tyre: '#9aa6b2', pressures: [32, 32, 34, 34] });
  write(ctx, 'SPORT', 152, 78, 30, ACCENT, { weight: 700 });
  [['OIL', '98°'], ['COOLANT', '90°'], ['TRANS', '84°'], ['FUEL', '¾']].forEach(([label, value], i) => {
    write(ctx, label, 752, 96 + 74 * i, 28, DIM, { align: 'left' });
    write(ctx, value, 990, 96 + 74 * i, 36, WHITE, { weight: 600, align: 'right' });
  });
}

/** The middle screen without a song: large tiles beside the navigation. */
function drawTiles(ctx, { width, height }) {
  background(ctx, { width, height });
  [['Audio', '#b3541e'], ['Phone', '#2f7d4f'], ['Apps', '#2c5d9c']].forEach(([label, color], i) => {
    const top = 14 + i * ((height - 14) / 3);
    ctx.fillStyle = color;
    ctx.fillRect(width * 0.72, top, 8, height / 3 - 20);
    write(ctx, label, width * 0.72 + 24, top + height / 6 - 10, 25, WHITE, { weight: 600, align: 'left' });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.355, 0.962, 0],
    screen: { base: [0.8, 1.2], baseSide: [0.705, 0.815, 0.92], top: [1.095, 0.49], topSide: [0.56, 1.075, 0.4] },
    belt: [0.77, 0.83, 0.88],
    mirror: 0.01,
    dash: { y: 0.855, z: 0.55 },
    wheel: { at: [0.734, 0.4], radius: 0.18, lean: 0.239, held: 0.08 },
    trim: 'METAL',
    colors: { leather: '#38383b', second: '#5c1012', stitching: '#c9322f', accent: ACCENT, light: '#b0473c' },
  },
  interior,
  wheel: 'corvette-c8-wheel.glb',
  cabin: 'corvette-c8-cabin.glb',
  face: {
    draw: drawInstruments,
    needle: { at: DIAL.at, radius: DIAL.share, sweep: DIAL.sweep, shows: 'revs', from: 0.6, to: 0.98, width: 0.02, color: '#ff553a', hasBand: true },
    // The hub hides what lies further down.
    speed: { at: readoutAt(0.5, 0.4, 0.19) },
    gear: { at: readoutAt(0.5, 0.64, 0.33) },
  },
  centre: { ...SCREEN, hidden: HIDDEN, navigation: ({ width, height }) => [(width * HIDDEN) / SCREEN.width, 0, width * (0.7 - HIDDEN / SCREEN.width), height], draw: drawTiles },
});

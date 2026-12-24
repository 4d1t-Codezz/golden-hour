import { DIM, FACE, WHITE, background, dialOn, drawScale, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import { DISPLAY, displayFace, facing, moved } from '../cockpitParts.js';

// Ferrari SF90 Stradale: the cabin is modelled after the real one. One wide screen under a hood does it all: the
// rev counter fills its middle, the navigation its left and the music its right, all between the spokes and the
// rim of the wheel.

/** The screen's own plane, and the three pictures on it: metres across and up from its middle. */
const SCREEN = Object.freeze({ at: [0.3997, 0.7824, 0.8164], lean: 0.282 });
const DIAL_SIZE = 0.13;
const SIDE = Object.freeze({ width: 0.094, height: 0.078, x: 0.119, y: -0.004 });
const DIAL_UP = 0.018;
/** What the left hand covers of the navigation, metres. */
const HIDDEN = 0.016;
// The middle's part of the picture is as square as the dial.
const DIAL_SHARE = FACE.height / FACE.width;
const DIAL = Object.freeze({ at: [0.5, 0.5], share: 0.48, sweep: [(Math.PI * 5) / 4, -Math.PI / 4] });
const LAST_RPM = 10000;
const ROSSO = '#e0161f';
const GIALLO = '#f2c200';

/** interior(space) of cockpits/index.js. */
function interior() {
  const screen = facing(SCREEN.at, SCREEN.lean);
  const side = (x, area) => displayFace({ width: SIDE.width, height: SIDE.height, radius: 0.006, shows: DISPLAY.CENTRE, area }, moved(screen, x, SIDE.y, 0.001));
  return {
    displays: [
      displayFace({ width: DIAL_SIZE, height: DIAL_SIZE, radius: DIAL_SIZE * 0.49, shows: DISPLAY.CLUSTER, area: [0.5 - DIAL_SHARE / 2, 0, DIAL_SHARE, 1] }, moved(screen, 0, DIAL_UP, 0.0012)),
      side(-SIDE.x, [0, 0.5, 1, 0.5]),
      side(SIDE.x, [0, 0, 1, 0.5]),
      displayFace({ width: 0.268, height: 0.066, radius: 0.026, shows: DISPLAY.MIRROR }, facing([0.002, 1.0327, 0.4092])),
    ],
  };
}

function drawInstruments(ctx, { redline }) {
  const { x, y, radius, angleOf } = dialOn(DIAL);
  fillDisc(ctx, x, y, radius, '#0b0c0f');
  ctx.strokeStyle = ROSSO;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(x, y, radius - 12, angleOf(redline / LAST_RPM), angleOf(1));
  ctx.stroke();
  drawScale(ctx, DIAL, { end: LAST_RPM, steps: [250, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 38, weight: 700, colorAt: () => WHITE });
  fillDisc(ctx, x, y, radius * 0.5, '#050608');
  ctx.strokeStyle = GIALLO;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  write(ctx, 'mph', x, y + radius * 0.62, 22, DIM);
}

/** The right of the screen without a song: what battery and engine say. */
function drawGauges(ctx, { width, height }) {
  background(ctx, { width, height });
  write(ctx, 'HYBRID', width / 2, height * 0.12, 20, GIALLO, { weight: 700 });
  [['BATTERY', '82%', 0.82], ['OIL', '98°', 0.55], ['WATER', '90°', 0.5]].forEach(([label, value, share], i) => {
    const y = height * (0.32 + 0.23 * i);
    write(ctx, label, 22, y, 19, DIM, { align: 'left' });
    write(ctx, value, width - 22, y, 25, WHITE, { weight: 600, align: 'right' });
    ctx.fillStyle = '#222a33';
    ctx.fillRect(22, y + 17, width - 44, 5);
    ctx.fillStyle = i ? ROSSO : '#3ecf6a';
    ctx.fillRect(22, y + 17, (width - 44) * share, 5);
  });
}

export default Object.freeze({
  fit: {
    eye: [0.395, 0.98, 0.1],
    screen: { base: [0.722, 1.44], baseSide: [0.65, 0.765, 1.165], top: [1.125, 0.405], topSide: [0.53, 1.09, 0.38] },
    belt: [0.765, 0.812, 0.9],
    mirror: 0.01,
    dash: { y: 0.848, z: 0.75, hood: 0.215 },
    wheel: { at: [0.763, 0.6], radius: 0.185, lean: 0.262 },
    trim: 'CARBON',
    colors: { leather: '#38383b', stitching: '#c9b81e', accent: '#d9c61c' },
  },
  interior,
  dialRpm: LAST_RPM,
  wheel: 'ferrari-sf90-wheel.glb',
  cabin: 'ferrari-sf90-cabin.glb',
  badge: { width: 0.046, at: [0, -0.003, 0.0042] },
  face: {
    draw: drawInstruments,
    needle: { at: DIAL.at, radius: DIAL.share, sweep: DIAL.sweep, shows: 'revs', from: 0.52, to: 0.9, width: 0.026, color: ROSSO, hasBand: false },
    speed: { at: readoutAt(DIAL.at[0], 0.42, 0.21) },
    gear: { at: readoutAt(DIAL.at[0], 0.61, 0.2) },
  },
  centre: { width: SIDE.width, height: 2 * SIDE.height, apart: SIDE.height, navigation: ({ width, height }) => [(width * HIDDEN) / SIDE.width, 0, width * (1 - HIDDEN / SIDE.width), height], draw: drawGauges },
});

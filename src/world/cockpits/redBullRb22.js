import { DIM, FACE, RED, WHITE, background, readoutAt, write } from '../cockpitDisplays.js';
import { COCKPIT_PART as PART, DISPLAY, displayFace, facing, moved, wheelPlace } from '../cockpitParts.js';
import { plate, rectangle } from '../cockpitShapes.js';

// Red Bull RB22: the driver sits in the open between the walls of the tub, under the halo, and sees the
// car's own nose, mirrors and front wheels. All instruments are on the steering wheel and turn with it. The
// screen for navigation and music is not on the real car: it stands on the edge of the tub, ahead of the wheel.

// The screen in the middle of the wheel, in its frame; as scripts/prepare-car.py prints it.
const CLUSTER = Object.freeze({ width: 0.093, height: 0.054, at: [0, 0.0438, 0.0182] });
const SCREEN = Object.freeze({ width: 0.222, height: 0.046 });
const CLUSTER_SHARE = Math.min((FACE.width * CLUSTER.height) / CLUSTER.width / FACE.height, 1);
const BAR = Object.freeze([0.03, 0.86, 0.94, 0.09]);

const screenPlace = ({ screenAt: [y, z] }) => facing([0, y, z], 0.2);

/** interior(space) of cockpits/index.js. */
function interior({ fit }) {
  const screen = screenPlace(fit);
  return {
    cabin: [plate(rectangle(SCREEN.width + 0.008, SCREEN.height + 0.008, 0.006), { depth: 0.012, bevel: 0.002, reach: 0.025 }, PART.CARBON, moved(screen, 0, 0, -0.0008))],
    displays: [
      displayFace({ ...CLUSTER, radius: 0.002, shows: DISPLAY.CLUSTER, area: [0, 1 - CLUSTER_SHARE, 1, CLUSTER_SHARE] }, moved(wheelPlace(fit), ...CLUSTER.at)),
      displayFace({ ...SCREEN, radius: 0.003, shows: DISPLAY.CENTRE }, moved(screen, 0, 0, 0.0004)),
    ],
  };
}

function drawInstruments(ctx, { redline, dialRpm }) {
  const top = (1 - BAR[1] - BAR[3]) * FACE.height;
  const [left, width, height] = [BAR[0] * FACE.width, BAR[2] * FACE.width, BAR[3] * FACE.height];
  ctx.fillStyle = '#10151c';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(left + (width * redline) / dialRpm, top, width * (1 - redline / dialRpm), height);
  // Boxes left and right of the gear, as the teams lay them out.
  ctx.strokeStyle = '#2c3540';
  ctx.lineWidth = 4;
  for (const [x, y, across] of [[30, 96, 330], [30, 252, 330], [664, 96, 330], [664, 252, 330]]) ctx.strokeRect(x, y, across, 132);
  write(ctx, 'MPH', 195, 118, 30, DIM, { weight: 700 });
  write(ctx, 'SOC', 195, 274, 30, DIM, { weight: 700 });
  write(ctx, '86%', 195, 330, 74, '#35d07f', { weight: 700 });
  write(ctx, 'BBAL', 829, 118, 30, DIM, { weight: 700 });
  write(ctx, '56.5', 829, 174, 74, WHITE, { weight: 700 });
  write(ctx, 'MODE', 829, 274, 30, DIM, { weight: 700 });
  write(ctx, 'RACE', 829, 330, 68, RED, { weight: 700 });
}

/** The middle screen without a song: the driver's name beside the navigation. */
function drawName(ctx, { width, height }) {
  background(ctx, { width, height });
  write(ctx, 'VER', width * 0.13, height * 0.38, 44, WHITE, { weight: 800 });
  write(ctx, 'Red Bull Racing', width * 0.13, height * 0.72, 13, DIM, { weight: 600 });
}

export default Object.freeze({
  fit: {
    open: { edge: [0.25, 0.72, 0.95] },
    eye: [0, 0.83, 0.2],
    screenAt: [0.716, 0.75],
    wheel: { at: [0.613, 0.66], radius: 0.134, lean: 0, held: 0 },
    colors: { leather: '#17181a', stitching: '#c8102e', accent: '#f5b335' },
  },
  interior,
  wheel: 'red-bull-rb22-wheel.glb',
  face: {
    draw: drawInstruments,
    bar: BAR,
    speed: { at: readoutAt(195 / FACE.width, 1 - 178 / FACE.height, 0.24) },
    gear: { at: readoutAt(0.5, 0.42, 0.72) },
  },
  centre: { ...SCREEN, navigation: ({ width, height }) => [width * 0.27, 0, width * 0.73, height], draw: drawName },
});

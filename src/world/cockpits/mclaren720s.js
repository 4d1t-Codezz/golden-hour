import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, dashboard, displayFace, facing, hub, key, lit, moved, onBand, paddle, range, rim, roundKey, slatVent, spoke,
  tipped, trimLine, vector, wheelPlace,
} from '../cockpitParts.js';
import { disc, oval, plate, rectangle, sweep } from '../cockpitShapes.js';

// McLaren 720S: as little as possible before the driver. The display behind the wheel is folded down to a
// strip with revs, gear and speed; the wheel has no button at all; an upright screen stands in the middle
// between tall vents, with aluminium switches at its side and the driving modes below.

const STRIP = Object.freeze({ width: 0.216, height: 0.05 });
const SCREEN = Object.freeze({ width: 0.112, height: 0.158 });
const STRIP_SHARE = (FACE.width * STRIP.height) / STRIP.width / FACE.height;
const STRIP_PIXELS = STRIP_SHARE * FACE.height;
const BAR = Object.freeze([0.03, 1 - STRIP_SHARE * 0.27, 0.94, STRIP_SHARE * 0.17]);
const ORANGE = '#ff7a1a';

const stripPlace = ({ eye, dash }) => facing([eye[0], dash.y - 0.03, dash.z - 0.045], 0.28);
const screenPlace = ({ fit: { dash }, shape }) => facing([0.002, dash.y - 0.082, shape.edge(0) - 0.05], 0.2, -0.16);

function driverDisplay(fit) {
  const place = stripPlace(fit);
  const { eye: [x], dash } = fit;
  return [
    plate(rectangle(STRIP.width + 0.01, STRIP.height + 0.01, 0.014), { depth: 0.013, bevel: 0.003, reach: 0.03 }, PART.GLOSS, moved(place, 0, 0, -0.0008)),
    // The slim arch that carries it, and folds it.
    sweep(range(29, (t) => {
      const angle = Math.PI * t;
      return vector(x + 0.128 * Math.cos(angle), dash.y - 0.075 + 0.045 * Math.sin(angle) ** 0.6, dash.z - 0.022);
    }), () => oval(0.0035, 0.007, 10), PART.METAL, ({ x: px, y }) => vector(px - x, y - dash.y + 0.09, 0)),
    plate(rectangle(0.244, 0.05, 0.02), { depth: 0.05, bevel: 0.008, reach: 0.025 }, PART.SOFT, facing([x, dash.y - 0.094, dash.z - 0.03], 0.1)),
  ];
}

function middle(space) {
  const { fit: { dash }, shape } = space;
  const place = screenPlace(space);
  const front = shape.edge(0) - 0.045;
  const modes = facing([0, dash.y - 0.196, front], 0.45, -0.1);
  return [
    plate(rectangle(SCREEN.width + 0.012, SCREEN.height + 0.014, 0.009), { depth: 0.016, bevel: 0.0025, reach: 0.062 }, PART.GLOSS, moved(place, 0, 0, -0.0008)),
    plate(rectangle(0.19, 0.18, 0.02), { depth: 0.05, bevel: 0.008, reach: 0.09 }, PART.SOFT, moved(place, 0, -0.004, -0.018)),
    // The switches on the driver's side of the screen.
    ...range(5, (t, i) => key(0.01, 0.0185, i === 2 ? PART.ACCENT : PART.METAL, moved(place, -0.071, 0.058 - 0.116 * t, 0.001))),
    ...slatVent(moved(place, -0.098, 0.004, -0.012), 0.03, 0.128, { slats: 7 }), ...slatVent(moved(place, 0.09, 0.004, -0.012), 0.03, 0.128, { slats: 7 }),
    // Handling and power, each a ring to turn, with the start button between them.
    plate(rectangle(0.18, 0.05, 0.02), { depth: 0.03, bevel: 0.005, reach: 0.025 }, PART.GLOSS, modes),
    ...[-0.058, 0.058].flatMap((x) => [
      plate(disc(0.0195), { depth: 0.016, bevel: 0.002, hole: 0.0045 }, PART.METAL, moved(modes, x, 0, 0.013)),
      lit(MARK.ARROW, roundKey(0.0145, PART.SOFT, moved(modes, x, 0, 0.007).multiply(new THREE.Matrix4().makeRotationZ(1.2)))),
    ]),
    plate(disc(0.0175), { depth: 0.01, bevel: 0.002, hole: 0.003 }, PART.METAL, moved(modes, 0, 0, 0.007)),
    roundKey(0.0142, PART.RED, moved(modes, 0, 0, 0.005)),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.flatBottomed, cover: PART.SUEDE, marked: false });
  return [
    ...parts,
    ...spoke(place(0.04), 0.024, 0.015, PART.METAL), ...spoke(place(Math.PI - 0.04), 0.024, 0.015, PART.METAL),
    ...spoke(place(-Math.PI / 2), 0.022, 0.026, PART.METAL),
    ...hub(),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  // One rocker behind the wheel: pushing one side pulls the other.
  const rocker = [-1, 1].map((side) => paddle(side, PART.METAL, 0.9));
  return {
    cabin: [
      ...dashboard(space, { band: PART.SUEDE }), ...driverDisplay(fit), ...middle(space), ...trimLine(space, 0.054), ...trimLine(space, 0.148),
      ...slatVent(onBand(shape, shape.half - 0.03, 0.098), 0.04, 0.074, { slats: 4 }), ...slatVent(onBand(shape, 0.04 - shape.half, 0.098), 0.05, 0.074, { slats: 4 }),
      ...[-1, 1].map((side) => plate(rectangle(0.09, 0.02, 0.006), { depth: 0.008, bevel: 0.002, reach: 0.01 }, PART.METAL,
        moved(wheelPlace(fit), side * 0.05, -0.02, -0.052).multiply(tipped(0.1)))),
    ],
    wheel: [...steeringWheel(fit), ...rocker],
    displays: [
      displayFace({ ...STRIP, radius: 0.01, shows: DISPLAY.CLUSTER, area: [0, 1 - STRIP_SHARE, 1, STRIP_SHARE] }, stripPlace(fit)),
      displayFace({ ...SCREEN, radius: 0.005, shows: DISPLAY.CENTRE }, moved(screenPlace(space), 0, 0, 0.0004)),
    ],
  };
}

/** The folded display: revs along its whole length, the speed and the gear below. */
function drawStrip(ctx, { redline, dialRpm }) {
  const [left, bottom, width, height] = [BAR[0] * FACE.width, BAR[1] * FACE.height, BAR[2] * FACE.width, BAR[3] * FACE.height];
  const top = FACE.height - bottom - height;
  ctx.fillStyle = '#151a20';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(left + (width * redline) / dialRpm, top, width * (1 - redline / dialRpm), height);
  for (let rpm = 1000; rpm < dialRpm; rpm += 1000) {
    write(ctx, String(rpm / 1000), left + (width * rpm) / dialRpm, top + height + 20, 26, rpm >= redline ? RED : DIM, { weight: 600 });
  }
  const y = STRIP_PIXELS * 0.68;
  write(ctx, 'mph', 376, y + 24, 32, DIM, { align: 'left' });
  write(ctx, 'TRACK', 742, y - 22, 34, ORANGE, { weight: 600, align: 'left' });
  write(ctx, 'H  P', 742, y + 24, 32, DIM, { align: 'left' });
  write(ctx, '¾', 974, y + 1, 40, WHITE, { align: 'right' });
}

/** The middle screen without a song: the clock over the navigation, the climate below it. */
function drawClimate(ctx, { width, height }) {
  background(ctx, { width, height });
  write(ctx, '22:04', width / 2, 24, 25, WHITE, { weight: 600 });
  const y = height * 0.86;
  write(ctx, '70°', 50, y, 34, WHITE, { weight: 600 });
  write(ctx, 'AUTO', width / 2, y, 24, ORANGE, { weight: 600 });
  write(ctx, '70°', width - 50, y, 34, WHITE, { weight: 600 });
}

export default Object.freeze({
  fit: {
    eye: [0.36, 1.024, -0.105],
    screen: { base: [0.8, 1.39], baseSide: [0.695, 0.82, 1.04], top: [1.18, 0.48], topSide: [0.49, 1.13, 0.47] },
    belt: [0.725, 0.835, 0.9],
    mirror: 0.01,
    dash: { y: 0.86, z: 0.59, hood: 0 },
    wheel: { at: [0.755, 0.36], radius: 0.18, lean: 0.38 },
    trim: 'METAL',
    colors: { leather: '#17181a', stitching: '#e0701c', accent: ORANGE, light: '#a8a39a' },
  },
  interior,
  badge: { width: 0.08, height: 0.02, at: [0, 0.009, 0.0142] },
  face: {
    draw: drawStrip,
    bar: BAR,
    speed: { at: readoutAt(0.255, 1 - STRIP_SHARE * 0.67, 0.29) },
    gear: { at: readoutAt(0.52, 1 - STRIP_SHARE * 0.67, 0.34) },
  },
  centre: { ...SCREEN, navigation: ({ width, height }) => [0, 46, width, height * 0.62], draw: drawClimate },
});

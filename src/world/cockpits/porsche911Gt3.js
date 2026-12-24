import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, dialOn, drawScale, drawTyres, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, at, clusterPlace, dashboard, displayFace, facing, hood, hub, key, lit, moved, onBand, paddle, range, rim,
  roundArch, roundKey, slatVent, spoke, trimLine, turned,
} from '../cockpitParts.js';
import { disc, plate, rectangle } from '../cockpitShapes.js';

// Porsche 911 GT3 RS (992): a needle for the revs in the middle, a flat screen on either side of it, and
// a dashboard drawn as straight lines from door to door with a wide screen in it. The wheel is suede,
// with a yellow mark at its top and a knob for each of four driving modes.

const DIAL = Object.freeze({ radius: 0.058, at: [0.797, 0.5], share: 0.5, sweep: [(Math.PI * 5) / 4, -Math.PI / 4] });
const LAST_RPM = 10000;
const SIDE = Object.freeze({ width: 0.1, height: 0.082 });
const SCREEN = Object.freeze({ width: 0.262, height: 0.104 });
// The two flat screens share what the dial leaves of the picture.
const SIDE_WIDTH = 304;
const SIDE_HEIGHT = (SIDE_WIDTH * SIDE.height) / SIDE.width;
const YELLOW = '#f0b400';

function instrumentPlaces(fit) {
  const middle = clusterPlace(fit);
  const beside = (side) => turned(moved(middle, side * 0.1145, -0.005, 0.004), -side * 0.12);
  return { dial: moved(middle, 0, 0, 0.014), left: beside(-1), right: beside(1) };
}

function instruments(fit) {
  const { dial, left, right } = instrumentPlaces(fit);
  return [
    ...[left, right].map((place) => plate(rectangle(SIDE.width + 0.008, SIDE.height + 0.008, 0.012), { depth: 0.014, bevel: 0.002, reach: 0.045 }, PART.GLOSS, moved(place, 0, 0, -0.0008))),
    plate(disc(DIAL.radius + 0.0055, 48), { depth: 0.034, bevel: 0.0022, hole: 0.0056 }, PART.GLOSS, moved(dial, 0, 0, 0.005)),
    plate(disc(DIAL.radius + 0.001, 48), { depth: 0.006, bevel: 0.0005, hole: 0.0013 }, PART.METAL, moved(dial, 0, 0, 0.0026)),
  ];
}

const screenPlace = ({ fit: { dash }, shape }) => facing([0.004, dash.y - 0.092, shape.edge(0) - 0.006], 0.08, -0.06);

function middle(space) {
  const { fit: { dash }, shape } = space;
  const place = screenPlace(space);
  const front = shape.edge(0) - 0.022;
  return [
    plate(rectangle(SCREEN.width + 0.016, SCREEN.height + 0.014, 0.01), { depth: 0.03, bevel: 0.0025, reach: 0.058 }, PART.GLOSS, moved(place, 0, 0, -0.0008)),
    // Five toggles under the screen, with the vents below them.
    ...range(5, (t, i) => lit(i % 4, key(0.036, 0.015, PART.SOFT, facing([0.1 - 0.2 * t, dash.y - 0.168, front - 0.004], 0.25)))),
    ...[0.062, -0.062].flatMap((x) => slatVent(facing([x, dash.y - 0.206, front + 0.002], 0.05), 0.118, 0.046, { slats: 2, frame: PART.SOFT })),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.round, cover: PART.SUEDE });
  const knob = (x, y, turn) => {
    const base = at(x, y, 0.0085);
    return [
      plate(disc(0.0142), { depth: 0.012, bevel: 0.0016, hole: 0.0026 }, PART.METAL, base),
      lit(MARK.ARROW, roundKey(0.0115, PART.SOFT, moved(base, 0, 0, 0.004).multiply(new THREE.Matrix4().makeRotationZ(turn)), 0.01)),
    ];
  };
  return [
    ...parts,
    ...spoke(place(-0.06), 0.034, 0.02, PART.GLOSS), ...spoke(place(Math.PI + 0.06), 0.034, 0.02, PART.GLOSS),
    ...[-0.16, 0.16].flatMap((off) => spoke(place(off - Math.PI / 2), 0.012, 0.01, PART.METAL)),
    ...hub(),
    ...knob(-0.085, -0.0165, 0.6), ...knob(-0.1185, -0.0105, 1.9), ...knob(0.085, -0.0165, 2.6), ...knob(0.1185, -0.0105, 1.2),
    ...[-1, 1].flatMap((side) => [
      lit(MARK.LINES, key(0.02, 0.011, PART.SOFT, at(side * 0.083, 0.0145, 0.0055))),
      lit(side < 0 ? MARK.RING : MARK.BAR, key(0.02, 0.011, PART.SOFT, at(side * 0.107, 0.0165, 0.0048))),
      paddle(side, PART.CARBON, 0.95),
    ]),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const { dial, left, right } = instrumentPlaces(fit);
  const { radius, at: [dialX, dialY], share } = DIAL;
  const dialWidth = (2 * share * FACE.height) / FACE.width;
  const side = (index) => [(index * SIDE_WIDTH) / FACE.width, 1 - SIDE_HEIGHT / FACE.height, SIDE_WIDTH / FACE.width, SIDE_HEIGHT / FACE.height];
  // Left of the wheel the car is started, by turning.
  const start = onBand(shape, shape.half - 0.045, 0.1);
  return {
    cabin: [
      ...dashboard(space, { band: PART.CARBON }), ...hood(space, { outline: roundArch(0.5) }), ...instruments(fit), ...middle(space), ...trimLine(space, 0.057), ...trimLine(space, 0.144),
      plate(disc(0.0225), { depth: 0.01, bevel: 0.002, hole: 0.004 }, PART.METAL, moved(start, 0, 0, 0.008)),
      lit(MARK.BAR, roundKey(0.017, PART.SOFT, moved(start, 0, 0, 0.014), 0.014)),
      ...slatVent(onBand(shape, 0.12 - shape.half), 0.17, 0.038, { slats: 2, frame: PART.SOFT }),
    ],
    wheel: steeringWheel(fit),
    displays: [
      displayFace({ ...SIDE, radius: 0.01, shows: DISPLAY.CLUSTER, area: side(0) }, left),
      displayFace({ width: 2 * radius, height: 2 * radius, radius, shows: DISPLAY.CLUSTER, area: [dialX - dialWidth / 2, dialY - share, dialWidth, 2 * share] }, dial),
      displayFace({ ...SIDE, radius: 0.01, shows: DISPLAY.CLUSTER, area: side(1) }, right),
      displayFace({ ...SCREEN, radius: 0.006, shows: DISPLAY.CENTRE }, moved(screenPlace(space), 0, 0, 0.0004)),
    ],
  };
}

function drawRevs(ctx, { redline }) {
  const { x, y, radius } = dialOn(DIAL);
  fillDisc(ctx, x, y, radius, '#08090a');
  drawScale(ctx, DIAL, {
    end: LAST_RPM, steps: [200, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 46, colorAt: (rpm) => (rpm >= redline ? RED : WHITE),
  });
  write(ctx, 'GT3 RS', x, y - radius * 0.34, 24, YELLOW, { weight: 700 });
  write(ctx, 'mph', x, y + radius * 0.76, 22, DIM);
  fillDisc(ctx, x, y, 24, '#1a1b1d');
}

/** The left screen: the gear, and what the four knobs are set to. */
function drawModes(ctx) {
  write(ctx, 'TRACK', 72, SIDE_HEIGHT - 28, 25, YELLOW, { weight: 600 });
  [['PASM', '+2'], ['DIFF', '+1'], ['TC', '4'], ['ESC', 'on']].forEach(([label, value], i) => {
    const y = 66 + 46 * i;
    write(ctx, label, 148, y, 25, DIM, { align: 'left' });
    write(ctx, value, 288, y, 28, WHITE, { weight: 600, align: 'right' });
  });
}

/** The middle screen without a song: the menu, beside the navigation. */
function drawMenu(ctx, { width, height }) {
  background(ctx, { width, height });
  // The wheel hides what lies further down.
  ['Map', 'Media', 'Phone'].forEach((label, i) => {
    write(ctx, label, 44, height * (0.14 + 0.18 * i), 24, i === 0 ? WHITE : DIM, { weight: 600, align: 'left' });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.36, 1.15, -0.25],
    screen: { base: [0.925, 0.94], baseSide: [0.7, 0.92, 0.66], top: [1.285, 0.21], topSide: [0.54, 1.245, 0.14] },
    belt: [0.72, 0.945, 0.955],
    mirror: 0.01,
    dash: { y: 0.965, z: 0.44, hood: 0.2 },
    wheel: { at: [0.865, 0.215], radius: 0.18, lean: 0.4 },
    trim: 'CARBON',
    colors: { leather: '#151517', stitching: '#b3b6ba', accent: YELLOW, light: '#8d949c' },
  },
  interior,
  dialRpm: LAST_RPM,
  face: {
    draw(ctx, car) {
      drawModes(ctx);
      drawTyres(ctx, SIDE_WIDTH * 1.5, SIDE_HEIGHT * 0.54, 0.85, { tyre: YELLOW, pressures: [29, 29, 30, 30] });
      drawRevs(ctx, car);
    },
    needle: { at: DIAL.at, radius: DIAL.share, sweep: DIAL.sweep, shows: 'revs', from: 0.1, to: 0.86, width: 0.022, color: YELLOW, hasBand: false },
    speed: { at: readoutAt(DIAL.at[0], 0.235, 0.2) },
    gear: { at: readoutAt(72 / FACE.width, 0.72, 0.38) },
  },
  centre: { ...SCREEN, hidden: 0.012, navigation: ({ width, height }) => [122, 12, width - 134, height - 24], draw: drawMenu },
});

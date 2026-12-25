import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, dialOn, drawScale, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, at, clusterPlace, dashboard, displayFace, facing, hood, hub, key, lit, moved, onBand, paddle, range, rim,
  roundArch, roundKey, slatVent, spoke, trimLine, turned, vector, wheelPlace,
} from '../cockpitParts.js';
import { disc, oval, plate, rectangle, sweep } from '../cockpitShapes.js';

// Audi R8, first generation: an arc runs from the driver's door over the instruments and down beside the middle
// console, as if around a single seat. Under it two white-lit dials with a small screen between them; in the
// middle the screen, a pair of vents and the climate's three knobs.

const SWEEP = Object.freeze([(Math.PI * 5) / 4, -Math.PI / 4]);
const RADIUS = 0.052;
// Each dial takes the full height of the picture, the screen between them what is left of its width.
const DIAL_WIDTH = FACE.height / FACE.width;
const REV_DIAL = Object.freeze({ at: [DIAL_WIDTH / 2, 0.5], share: 0.5, sweep: SWEEP });
const SPEED_DIAL = Object.freeze({ at: [1 - DIAL_WIDTH / 2, 0.5], share: 0.5, sweep: SWEEP });
const LAST_MPH = 200;
const LAST_RPM = 10000;
const BETWEEN = Object.freeze({ width: 0.056, height: 0.078 });
const BETWEEN_WIDTH = FACE.width - 2 * FACE.height;
const BETWEEN_HEIGHT = (BETWEEN_WIDTH * BETWEEN.height) / BETWEEN.width;
const SCREEN = Object.freeze({ width: 0.152, height: 0.086, above: 0.092 });
// The driver's right hand covers this much of the screen's left edge, in metres.
const HIDDEN = 0.026;
const NEEDLE = Object.freeze({ radius: 0.5, sweep: SWEEP, from: 0.12, to: 0.86, width: 0.022, color: '#ff2a1c', hasBand: false });

function instrumentPlaces(fit) {
  const middle = clusterPlace(fit);
  return { left: moved(middle, -0.091, 0, 0.01), right: moved(middle, 0.091, 0, 0.01), between: moved(middle, 0, 0.002, 0.004) };
}

function instruments(fit) {
  const { left, right, between } = instrumentPlaces(fit);
  return [
    ...[left, right].flatMap((place) => [
      plate(disc(RADIUS + 0.0055, 48), { depth: 0.03, bevel: 0.0022, hole: 0.0052 }, PART.METAL, moved(place, 0, 0, 0.0065)),
      plate(disc(RADIUS + 0.003, 32), { depth: 0.03, bevel: 0.001, reach: RADIUS }, PART.GLOSS, moved(place, 0, 0, -0.001)),
    ]),
    plate(rectangle(BETWEEN.width + 0.006, BETWEEN.height + 0.01, 0.006), { depth: 0.03, bevel: 0.002, reach: 0.03 }, PART.GLOSS, moved(between, 0, 0, -0.0008)),
  ];
}

const consolePlace = ({ fit: { dash }, shape }) => facing([0.01, dash.y - 0.146, shape.edge(0) - 0.03], 0.14, -0.1);

function middleConsole(space) {
  const place = consolePlace(space);
  const vent = (x) => slatVent(moved(place, x, 0.012, 0.003), 0.094, 0.036, { slats: 2 });
  const knob = (x, radius, mark) => {
    const base = moved(place, x, -0.052, 0.003);
    return [
      plate(disc(radius), { depth: 0.012, bevel: 0.0016, hole: 0.0026 }, PART.METAL, moved(base, 0, 0, 0.009)),
      lit(mark, roundKey(radius - 0.002, PART.SOFT, moved(base, 0, 0, 0.0078), 0.011)),
    ];
  };
  return [
    plate(rectangle(0.224, 0.31, 0.02), { depth: 0.08, bevel: 0.008, crown: 0.002, reach: 0.11 }, PART.SOFT, place),
    plate(rectangle(SCREEN.width + 0.028, SCREEN.height + 0.02, 0.009), { depth: 0.006, bevel: 0.0015, reach: 0.052 }, PART.GLOSS, moved(place, 0, SCREEN.above, 0.0046)),
    ...vent(-0.05), ...vent(0.05),
    plate(rectangle(0.196, 0.052, 0.012), { depth: 0.005, bevel: 0.0014, reach: 0.026 }, PART.GLOSS, moved(place, 0, -0.052, 0.0034)),
    ...knob(-0.066, 0.0175, MARK.LINES), ...knob(0, 0.0175, MARK.ARROW), ...knob(0.066, 0.0175, MARK.LINES),
    ...range(6, (t, i) => lit(i % 4, key(0.025, 0.012, PART.SOFT, moved(place, 0.165 * (t - 0.5), -0.096, 0.0042)))),
  ];
}

/** The end of the arc: from the hood's right foot down along the console to the seats. */
function arc({ fit: { eye, dash }, shape }) {
  const foot = eye[0] - shape.hood;
  const z = shape.edge(0);
  const line = new THREE.CatmullRomCurve3([
    vector(foot + 0.05, dash.y + 0.018, z + 0.02), vector(foot + 0.012, dash.y - 0.004, z - 0.004), vector(foot - 0.012, dash.y - 0.06, z - 0.03),
    vector(foot - 0.022, dash.y - 0.17, z - 0.06), vector(foot - 0.026, dash.y - 0.29, z - 0.13), vector(foot - 0.026, dash.y - 0.36, z - 0.26),
  ]).getPoints(40);
  return [
    sweep(line, (t) => oval(0.012 + 0.008 * Math.min(t * 4, 1), 0.02, 14), PART.LEATHER, vector(0, 0.3, -1)),
    sweep(line.map((point) => point.clone().add(vector(-0.004, 0, -0.0195))), () => oval(0.0026, 0.0024, 8), PART.METAL, vector(0, 0.3, -1)),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.flatBottomed, cover: PART.LEATHER, marked: false });
  const down = -Math.PI / 2;
  return [
    ...parts,
    ...spoke(place(0.06), 0.025, 0.02, PART.GLOSS), ...spoke(place(Math.PI - 0.06), 0.025, 0.02, PART.GLOSS),
    ...spoke(place(down - 0.17), 0.012, 0.01, PART.METAL), ...spoke(place(down + 0.17), 0.012, 0.01, PART.METAL),
    ...hub(),
    // Two knurled rollers and four keys under the thumbs.
    ...[-1, 1].flatMap((side) => {
      const pad = turned(at(side * 0.1, 0.007, 0.004), -side * 0.12);
      return [
        plate(rectangle(0.046, 0.038, 0.011), { depth: 0.01, bevel: 0.0022, reach: 0.019 }, PART.METAL, pad),
        plate(rectangle(0.01, 0.026, 0.004), { depth: 0.01, bevel: 0.003, reach: 0.005 }, PART.SOFT, moved(pad, -side * 0.012, 0, 0.0036)),
        ...[-0.0085, 0.0085].map((y, i) => lit(i + (side < 0 ? 0 : 2), key(0.017, 0.012, PART.SOFT, moved(pad, side * 0.008, y, 0.0022)))),
      ];
    }),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const { left, right, between } = instrumentPlaces(fit);
  const dialFace = ({ at: [x] }, place) =>
    displayFace({ width: 2 * RADIUS, height: 2 * RADIUS, radius: RADIUS, shows: DISPLAY.CLUSTER, area: [x - DIAL_WIDTH / 2, 0, DIAL_WIDTH, 1] }, place);
  // Fixed to the column, they stay where they are while the wheel turns.
  const paddles = [-1, 1].map((side) => paddle(side, PART.METAL, 0.62).applyMatrix4(wheelPlace(fit)));
  const vent = { slats: 3 };
  return {
    cabin: [
      ...dashboard(space, { band: PART.SOFT }), ...hood(space, { outline: roundArch(0.6) }), ...instruments(fit), ...arc(space), ...middleConsole(space),
      ...paddles, ...trimLine(space, 0.057), ...trimLine(space, 0.146),
      ...slatVent(onBand(shape, shape.half - 0.06, 0.098), 0.08, 0.052, vent), ...slatVent(onBand(shape, 0.075 - shape.half, 0.098), 0.108, 0.052, vent),
    ],
    wheel: steeringWheel(fit),
    displays: [
      dialFace(REV_DIAL, left),
      displayFace({ ...BETWEEN, radius: 0.003, shows: DISPLAY.CLUSTER,
        area: [DIAL_WIDTH, 0.5 - BETWEEN_HEIGHT / FACE.height / 2, BETWEEN_WIDTH / FACE.width, BETWEEN_HEIGHT / FACE.height] }, between),
      dialFace(SPEED_DIAL, right),
      displayFace({ width: SCREEN.width, height: SCREEN.height, radius: 0.003, shows: DISPLAY.CENTRE }, moved(consolePlace(space), 0, SCREEN.above, 0.0052)),
    ],
  };
}

function drawDial(ctx, dial, unit, scale) {
  const { x, y, radius } = dialOn(dial);
  fillDisc(ctx, x, y, radius, '#0b0c0e');
  drawScale(ctx, dial, scale);
  write(ctx, unit, x, y + radius * 0.52, 24, DIM);
  fillDisc(ctx, x, y, 25, '#1b1d20');
}

/** The small screen's frame; speed and gear lie over it. */
function drawBetween(ctx) {
  const middle = FACE.width / 2;
  write(ctx, 'mph', middle, 182, 24, DIM);
  ctx.fillStyle = '#5a1510';
  ctx.fillRect(middle - 70, 204, 140, 2);
  write(ctx, 'R tronic', middle, 306, 22, RED, { weight: 600 });
}

/** The middle screen without a song: the climate, under the navigation. */
function drawClimate(ctx, { width, height }) {
  background(ctx, { width, height });
  const left = (width * HIDDEN) / SCREEN.width;
  ['70°', 'AUTO', 'A/C', '70°'].forEach((label, i) => write(ctx, label, left + (width - left) * (0.125 + 0.25 * i), height - 20, 21, i % 3 ? DIM : WHITE, { weight: 600 }));
}

export default Object.freeze({
  fit: {
    eye: [0.36, 1.0, 0],
    screen: { base: [0.83, 1.24], baseSide: [0.67, 0.84, 0.95], top: [1.15, 0.53], topSide: [0.5, 1.13, 0.47] },
    belt: [0.74, 0.835, 0.86],
    mirror: 0.03,
    dash: { y: 0.855, z: 0.6, hood: 0.19 },
    wheel: { at: [0.765, 0.4], radius: 0.18, lean: 0.4 },
    trim: 'METAL',
    colors: { leather: '#161618', second: '#7c4a2c', stitching: '#8d9197', accent: '#d8261c', light: '#c8ccd2' },
  },
  interior,
  dialRpm: LAST_RPM,
  face: {
    draw(ctx, { redline, dialRpm }) {
      drawDial(ctx, REV_DIAL, '1/min × 1000', { end: dialRpm, steps: [250, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 42, colorAt: (rpm) => (rpm >= redline ? RED : WHITE) });
      drawDial(ctx, SPEED_DIAL, 'mph', { end: LAST_MPH, steps: [5, 10, 20], figure: String, size: 32, colorAt: () => WHITE });
      drawBetween(ctx);
    },
    needle: [
      { ...NEEDLE, at: REV_DIAL.at, shows: 'revs' },
      { ...NEEDLE, at: SPEED_DIAL.at, shows: 'mph', end: LAST_MPH },
    ],
    speed: { at: readoutAt(0.5, 0.67, 0.2) },
    gear: { at: readoutAt(0.5, 0.38, 0.24) },
  },
  badge: { width: 0.056, height: 0.02, at: [0, 0.009, 0.0128] },
  centre: { width: SCREEN.width, height: SCREEN.height, hidden: HIDDEN, navigation: ({ width, height }) => [(width * HIDDEN) / SCREEN.width, 8, width * (1 - HIDDEN / SCREEN.width) - 8, height - 46], draw: drawClimate },
});

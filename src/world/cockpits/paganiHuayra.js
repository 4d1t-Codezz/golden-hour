import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, dialOn, drawMap, drawScale, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, at, clusterPlace, dashboard, displayFace, facing, hood, hub, key, lit, moved, onBand, paddle, range, rim, roundArch,
  roundKey, roundVent, roundedSection, spoke, tipped, trimLine, vector,
} from '../cockpitParts.js';
import { disc, oval, plate, rectangle, sweep } from '../cockpitShapes.js';

// Pagani Huayra: made like a watch. Two round dials in turned aluminium with a small screen between them, a
// carbon spine from the windscreen down to a sculpted aluminium console with the middle screen, a row of
// toggles and three knobs, and round vents that stand on the dashboard like little jet engines.

const SWEEP = Object.freeze([(Math.PI * 5) / 4, -Math.PI / 4]);
const RADIUS = 0.05;
// Each dial takes the full height of the picture, the screen between them what is left of its width.
const DIAL_WIDTH = FACE.height / FACE.width;
const SPEED_DIAL = Object.freeze({ at: [DIAL_WIDTH / 2, 0.5], share: 0.5, sweep: SWEEP });
const REV_DIAL = Object.freeze({ at: [1 - DIAL_WIDTH / 2, 0.5], share: 0.5, sweep: SWEEP });
const LAST_MPH = 240;
const BETWEEN = Object.freeze({ width: 0.058, height: 0.076 });
const BETWEEN_WIDTH = FACE.width - 2 * FACE.height;
const BETWEEN_HEIGHT = (BETWEEN_WIDTH * BETWEEN.height) / BETWEEN.width;
const SCREEN = Object.freeze({ width: 0.142, height: 0.1, above: 0.1 });
const BLUE = '#8fc4ff';
const NEEDLE = Object.freeze({ radius: 0.5, sweep: SWEEP, from: 0.1, to: 0.84, width: 0.02, color: '#ff5a36', hasBand: false });

function instrumentPlaces(fit) {
  const middle = clusterPlace(fit);
  return { left: moved(middle, -0.089, 0, 0.014), right: moved(middle, 0.089, 0, 0.014), between: moved(middle, 0, -0.004, 0.006) };
}

function instruments(fit) {
  const { left, right, between } = instrumentPlaces(fit);
  return [
    ...[left, right].flatMap((place) => [
      plate(disc(RADIUS + 0.0075, 48), { depth: 0.045, bevel: 0.0032, hole: 0.0078 }, PART.METAL, moved(place, 0, 0, 0.0085)),
      plate(disc(RADIUS + 0.003, 32), { depth: 0.03, bevel: 0.001, reach: RADIUS }, PART.GLOSS, moved(place, 0, 0, -0.001)),
    ]),
    plate(rectangle(BETWEEN.width + 0.006, BETWEEN.height + 0.01, 0.008), { depth: 0.03, bevel: 0.002, reach: 0.032 }, PART.GLOSS, moved(between, 0, 0, -0.0008)),
    // The bridge that carries the dials.
    plate(rectangle(0.2, 0.012, 0.005), { depth: 0.008, bevel: 0.002, reach: 0.006 }, PART.METAL, moved(between, 0, -0.05, 0.004)),
  ];
}

/** The console leans toward the driver as it comes down. */
const consolePlace = ({ fit: { dash }, shape }) => facing([0, dash.y - 0.168, shape.edge(0) - 0.036], 0.16, -0.05);

/** Outline of the console: broad shoulders around the screen, then narrower down to a rounded foot. */
const shield = (inset) => range(49, (t) => t * Math.PI * 2).slice(0, -1).map((angle) => {
  const [x, y] = [Math.cos(angle), Math.sin(angle)];
  const [across, up] = [Math.sign(x) * Math.abs(x) ** 0.4, Math.sign(y) * Math.abs(y) ** 0.35];
  const half = 0.094 - 0.03 * THREE.MathUtils.smoothstep(-up, 0.05, 1);
  return [across * Math.max(half - inset, 0), up * Math.max(0.172 - inset, 0)];
});

function middleConsole(space) {
  const place = consolePlace(space);
  const knob = (x, y, radius, mark) => {
    const base = moved(place, x, y, 0.003);
    return [
      plate(disc(radius), { depth: 0.012, bevel: 0.0016, hole: 0.003 }, PART.METAL, moved(base, 0, 0, 0.008)),
      lit(mark, roundKey(radius - 0.0022, PART.SOFT, moved(base, 0, 0, 0.0065), 0.01)),
    ];
  };
  return [
    plate(shield, { depth: 0.07, bevel: 0.007, crown: 0.002, reach: 0.064 }, PART.METAL, place),
    plate(rectangle(SCREEN.width + 0.012, SCREEN.height + 0.012, 0.012), { depth: 0.006, bevel: 0.0015, reach: 0.056 }, PART.GLOSS, moved(place, 0, SCREEN.above, 0.0042)),
    // Seven toggles in a dark tray.
    plate(rectangle(0.132, 0.034, 0.01), { depth: 0.005, bevel: 0.001, reach: 0.017 }, PART.GLOSS, moved(place, 0, 0.015, 0.0032)),
    ...range(7, (t, i) => i === 3
      ? roundKey(0.0068, PART.RED, moved(place, 0, 0.015, 0.0072))
      : key(0.0075, 0.021, PART.METAL, moved(place, 0.108 * (t - 0.5), 0.015, 0.0105).multiply(tipped(-0.35)))),
    ...knob(-0.043, -0.052, 0.0165, MARK.LINES), ...knob(0, -0.058, 0.0205, MARK.ARROW), ...knob(0.043, -0.052, 0.0165, MARK.RING),
  ];
}

/** The carbon spine over the dashboard between two metal lines, which runs into the top of the console. */
function spine({ fit: { dash }, shape }) {
  const [glassY, glassZ] = shape.glass(0);
  const z = shape.edge(0);
  const path = new THREE.CatmullRomCurve3([
    vector(0, glassY + 0.002, glassZ - 0.01), vector(0, dash.y + 0.004, THREE.MathUtils.lerp(glassZ, z, 0.55)), vector(0, dash.y + 0.012, z + 0.07),
    vector(0, dash.y + 0.006, z + 0.008), vector(0, dash.y - 0.024, z - 0.022),
  ]).getPoints(26);
  const up = vector(0, 1, -0.5);
  const half = (t) => 0.034 + 0.046 * THREE.MathUtils.smoothstep(t, 0, 0.75);
  return [
    sweep(path, (t) => roundedSection(0.013, half(t)), PART.CARBON, up),
    ...[-1, 1].map((side) => sweep(path.map(({ y, z: depth }, i) => vector(side * half(i / (path.length - 1)), y + 0.004, depth)), () => oval(0.0024, 0.0022, 8), PART.METAL, up)),
  ];
}

function vents({ fit: { dash }, shape }) {
  const RISE = 0.024;
  const barrel = (radius) => oval(radius, radius, 24);
  const onTop = [-1, 1].flatMap((side) => {
    const place = facing([side * 0.041, dash.y + RISE, shape.edge(0) + 0.026], 0.1);
    return [
      ...roundVent(place, 0.03, { proud: 0.012, barrel: PART.METAL }),
      // The rest of its barrel, tapering forward.
      sweep(range(9, (t) => vector(0, 0, 0.01 - 0.07 * t)), (t) => barrel(0.033 * Math.sqrt(1 - 0.99 * t * t)), PART.METAL, vector(0, 1, 0)).applyMatrix4(place),
    ];
  });
  const atDoors = [0.055 - shape.half, shape.half - 0.05].flatMap((x) => roundVent(onBand(shape, x, 0.088), 0.031, { proud: 0.014, barrel: PART.METAL }));
  return [...onTop, ...atDoors];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.flatBottomed, cover: PART.LEATHER, top: PART.CARBON, marked: false });
  return [
    ...parts,
    ...[0.04, Math.PI - 0.04].flatMap((angle) => spoke(place(angle), 0.024, 0.015, PART.METAL)),
    ...[-0.5, 0.5].flatMap((off) => spoke(place(off - Math.PI / 2), 0.014, 0.01, PART.METAL)),
    ...hub(),
    plate(disc(0.034, 40), { depth: 0.006, bevel: 0.0022, hole: 0.0045 }, PART.METAL, at(0, 0, 0.0128)),
    plate(disc(0.0298, 32), { depth: 0.004, bevel: 0.001, crown: 0.0016, reach: 0.0298 }, PART.CARBON, at(0, 0, 0.0118)),
    ...[-1, 1].flatMap((side) => [
      ...[[0.083, 0.013, MARK.LINES], [0.105, 0.0125, MARK.ARROW], [0.094, -0.0125, side < 0 ? MARK.RING : MARK.BAR]].map(([x, y, mark]) =>
        lit(mark, roundKey(0.0074, PART.SOFT, at(side * x, y, 0.0088)))),
      paddle(side, PART.METAL, 1.05),
    ]),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit } = space;
  const { left, right, between } = instrumentPlaces(fit);
  const dialFace = ({ at: [x] }, place) =>
    displayFace({ width: 2 * RADIUS, height: 2 * RADIUS, radius: RADIUS, shows: DISPLAY.CLUSTER, area: [x - DIAL_WIDTH / 2, 0, DIAL_WIDTH, 1] }, place);
  return {
    cabin: [
      ...dashboard(space, { band: PART.CARBON, lower: PART.SECOND }), ...hood(space, { outline: roundArch(0.72) }), ...instruments(fit),
      ...spine(space), ...middleConsole(space), ...vents(space), ...trimLine(space, 0.057), ...trimLine(space, 0.146),
    ],
    wheel: steeringWheel(fit),
    displays: [
      dialFace(SPEED_DIAL, left),
      displayFace({ ...BETWEEN, radius: 0.004, shows: DISPLAY.CLUSTER,
        area: [DIAL_WIDTH, 0.5 - BETWEEN_HEIGHT / FACE.height / 2, BETWEEN_WIDTH / FACE.width, BETWEEN_HEIGHT / FACE.height] }, between),
      dialFace(REV_DIAL, right),
      displayFace({ width: SCREEN.width, height: SCREEN.height, radius: 0.007, shows: DISPLAY.CENTRE }, moved(consolePlace(space), 0, SCREEN.above, 0.005)),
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
  write(ctx, 'GEAR', middle, 304, 20, BLUE, { weight: 600 });
}

/** The middle screen without a song: the way ahead over a line about the car. */
function drawRoute(ctx, { width, height }) {
  background(ctx, { width, height });
  drawMap(ctx, 12, 12, width - 24, height - 62, BLUE);
  [['OIL', '96°'], ['BOOST', '16 psi'], ['FUEL', '¾']].forEach(([label, value], i) => {
    const x = width * (0.19 + 0.31 * i);
    write(ctx, label, x, height - 36, 15, DIM, { weight: 600 });
    write(ctx, value, x, height - 17, 20, WHITE, { weight: 600 });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.33, 1.01, 0.1],
    screen: { base: [0.838, 1.378], baseSide: [0.62, 0.852, 1.02], top: [1.135, 0.61], topSide: [0.436, 1.135, 0.55] },
    belt: [0.67, 0.853, 0.9],
    mirror: 0.06,
    dash: { y: 0.87, z: 0.67, hood: 0.18 },
    wheel: { at: [0.772, 0.47], radius: 0.175, lean: 0.4 },
    trim: 'CARBON',
    colors: { leather: '#1c1a19', second: '#93704a', stitching: '#d9bd92', accent: BLUE, light: '#a08a68' },
  },
  interior,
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
    gear: { at: readoutAt(0.5, 0.38, 0.24) },
  },
  centre: { width: SCREEN.width, height: SCREEN.height, draw: drawRoute },
});

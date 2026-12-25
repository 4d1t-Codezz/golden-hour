import { DIM, FACE, RED, WHITE, background, dialOn, drawScale, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, clusterPlace, dashboard, displayFace, facing, hood, key, lit, moved, onBand, range, roundArch,
  roundKey, roundVent, slatVent,
} from '../cockpitParts.js';
import { disc, plate, rectangle } from '../cockpitShapes.js';

// Toyota Supra (A80): the dashboard of a fighter aircraft from 1993, all in black plastic. One hood reaches from
// the door to the middle of the car. Under it stand three small dials, a large rev counter straight ahead and the
// speedometer, between round vents; the passenger's half lies lower and apart. The radio was to the right of
// the wheel, turned to the driver. A screen as high as two radios, as many of these cars have today, is there.

const SWEEP = Object.freeze([(Math.PI * 5) / 4, -Math.PI / 4]);
const CLUSTER = Object.freeze({ width: 0.29, height: (0.29 * FACE.height) / FACE.width });
const REV_DIAL = Object.freeze({ at: [0.5, 0.5], share: 0.47, sweep: SWEEP });
const SPEED_DIAL = Object.freeze({ at: [0.842, 0.47], share: 0.38, sweep: SWEEP });
/** What stands at the ends of each small dial and how far its needle is. */
const SMALL = Object.freeze({ share: 0.19, sweep: [(Math.PI * 7) / 6, -Math.PI / 6] });
const SMALL_DIALS = Object.freeze([
  { ...SMALL, at: [0.186, 0.75], name: 'BOOST', ends: ['0', '1'], reads: 0.35 },
  { ...SMALL, at: [0.083, 0.27], name: 'FUEL', ends: ['E', 'F'], reads: 0.7 },
  { ...SMALL, at: [0.24, 0.25], name: 'TEMP', ends: ['C', 'H'], reads: 0.48 },
]);
const LAST_MPH = 180;
const ORANGE = '#ff5a1f';
const NEEDLE = Object.freeze({ sweep: SWEEP, from: 0.08, to: 0.83, width: 0.02, color: ORANGE, hasBand: false });
const SCREEN = Object.freeze({ width: 0.168, height: 0.092 });
/** Metres at the left of the screen that lie behind the driver's hand. */
const HIDDEN = 0.024;
/** The wide hood: where its middle is and half its width. */
const HOOD = Object.freeze({ x: 0.285, half: 0.365 });

/** The panel under the round vent, turned to the driver. */
const panelPlace = ({ fit: { dash }, shape }) => facing([0.024, dash.y - 0.122, shape.edge(0) - 0.05], 0.24, -0.42);
const SCREEN_ABOVE = 0.026;

function middlePanel(space) {
  const place = panelPlace(space);
  const climate = moved(place, 0, -0.057, 0.0045);
  return [
    plate(rectangle(0.2, 0.19, 0.014), { depth: 0.12, bevel: 0.008, crown: 0.002, reach: 0.09 }, PART.SOFT, place),
    plate(rectangle(SCREEN.width + 0.012, SCREEN.height + 0.01, 0.005), { depth: 0.008, bevel: 0.0015, reach: 0.05 }, PART.GLOSS, moved(place, 0, SCREEN_ABOVE, 0.0055)),
    plate(rectangle(0.18, 0.046, 0.007), { depth: 0.006, bevel: 0.0015, reach: 0.023 }, PART.GLOSS, climate),
    ...[[-0.069, MARK.LINES], [0.069, MARK.RING]].flatMap(([x, mark]) => [
      plate(disc(0.0175), { depth: 0.014, bevel: 0.0014, hole: 0.0022 }, PART.SOFT, moved(climate, x, 0, 0.0095)),
      lit(mark, roundKey(0.0152, PART.SOFT, moved(climate, x, 0, 0.012), 0.014)),
    ]),
    ...[-0.0105, 0.0105].flatMap((y, row) => range(4, (t, i) => lit((i + row) % 4, key(0.02, 0.013, PART.SOFT, moved(climate, 0.07 * (t - 0.5), y, 0.002))))),
  ];
}

function instruments(fit) {
  const place = clusterPlace(fit);
  const tube = ({ at: [x, y], share }) => plate(disc(share * CLUSTER.height + 0.0022, 44), { depth: 0.016, bevel: 0.0016, hole: 0.0026 }, PART.SOFT,
    moved(place, (x - 0.5) * CLUSTER.width, (y - 0.5) * CLUSTER.height, 0.011));
  return [
    // One face of plastic from the door to the middle of the car, and the instruments' own on it.
    plate(rectangle(2 * HOOD.half - 0.04, 0.25, 0.04), { depth: 0.01, bevel: 0.003, reach: 0.12 }, PART.SOFT, moved(place, fit.eye[0] - HOOD.x, -0.03, -0.006)),
    plate(rectangle(CLUSTER.width + 0.014, CLUSTER.height + 0.01, 0.03), { depth: 0.01, bevel: 0.003, reach: 0.06 }, PART.GLOSS, place),
    ...[REV_DIAL, SPEED_DIAL, ...SMALL_DIALS].flatMap(tube),
    ...[-0.213, 0.223].flatMap((x) => roundVent(moved(place, x, 0.012, -0.002), 0.029, { proud: 0.004 })),
    // The dimmer below the left vent and the hazard lights below the right one.
    lit(MARK.LINES, roundKey(0.011, PART.SOFT, moved(place, -0.213, -0.05, 0.004), 0.01)),
    key(0.024, 0.013, PART.RED, moved(place, 0.18, -0.045, 0.002)),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const wide = { ...space, fit: { ...fit, eye: [HOOD.x, ...fit.eye.slice(1)] }, shape: { ...shape, hood: HOOD.half } };
  return {
    cabin: [
      ...dashboard(space, { band: PART.SOFT }), ...hood(wide, { outline: roundArch(0.5) }), ...instruments(fit), ...middlePanel(space),
      ...[-0.17, 0.06 - shape.half].flatMap((x) => slatVent(onBand(shape, x, 0.095), 0.07, 0.074, { frame: PART.SOFT })),
    ],
    displays: [
      displayFace({ ...CLUSTER, radius: 0.025, shows: DISPLAY.CLUSTER }, moved(clusterPlace(fit), 0, 0, 0.0006)),
      displayFace({ ...SCREEN, radius: 0.003, shows: DISPLAY.CENTRE }, moved(panelPlace(space), 0, SCREEN_ABOVE, 0.0062)),
    ],
  };
}

function drawSmallDial(ctx, dial) {
  const { x, y, radius, angleOf } = dialOn(dial);
  const line = (share, from, to, color, width) => {
    const [cos, sin] = [Math.cos(angleOf(share)), Math.sin(angleOf(share))];
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x + cos * from, y + sin * from);
    ctx.lineTo(x + cos * to, y + sin * to);
    ctx.stroke();
  };
  fillDisc(ctx, x, y, radius, '#0a0b0d');
  for (const share of [0, 0.25, 0.5, 0.75, 1]) line(share, radius * 0.74, radius * 0.9, WHITE, share % 0.5 ? 3 : 5);
  const [low, high] = dial.ends;
  write(ctx, low, x - radius * 0.5, y + radius * 0.62, 21, WHITE, { weight: 600 });
  write(ctx, high, x + radius * 0.5, y + radius * 0.62, 21, WHITE, { weight: 600 });
  write(ctx, dial.name, x, y - radius * 0.36, 15, DIM, { weight: 600 });
  line(dial.reads, 0, radius * 0.76, ORANGE, 6);
  fillDisc(ctx, x, y, 11, '#26282c');
}

function drawInstruments(ctx, { redline, dialRpm }) {
  for (const dial of [REV_DIAL, SPEED_DIAL]) {
    const { x, y, radius } = dialOn(dial);
    fillDisc(ctx, x, y, radius, '#0a0b0d');
  }
  drawScale(ctx, REV_DIAL, { end: dialRpm, steps: [250, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 40, weight: 700, colorAt: (rpm) => (rpm >= redline ? RED : WHITE) });
  drawScale(ctx, SPEED_DIAL, { end: LAST_MPH, steps: [5, 10, 20], figure: String, size: 25, colorAt: () => WHITE });
  const revs = dialOn(REV_DIAL);
  const speed = dialOn(SPEED_DIAL);
  write(ctx, '×1000 r/min', revs.x, revs.y - 62, 20, DIM);
  write(ctx, 'MPH', speed.x, speed.y - 54, 20, DIM);
  for (const { x, y } of [revs, speed]) fillDisc(ctx, x, y, 18, '#26282c');
  SMALL_DIALS.forEach((dial) => drawSmallDial(ctx, dial));
}

/** The middle screen without a song: a line about the car, under the navigation. */
function drawState(ctx, { width, height }) {
  background(ctx, { width, height });
  [['BOOST', '0.8 bar'], ['OIL', '94°'], ['TRIP', '42 mi']].forEach(([label, value], i) => {
    const x = width * (0.36 + 0.25 * i);
    write(ctx, label, x, height - 34, 15, DIM, { weight: 600 });
    write(ctx, value, x, height - 16, 20, WHITE, { weight: 600 });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.35, 1.046, -0.43],
    screen: { base: [0.85, 0.705], baseSide: [0.668, 0.85, 0.565], top: [1.15, 0.05], topSide: [0.5, 1.13, 0.045] },
    belt: [0.752, 0.857, 0.882],
    mirror: 0.01,
    dash: { y: 0.891, z: 0.18, hood: 0.3 },
    wheel: { at: [0.793, 0], radius: 0.185, lean: 0.4, held: 0 },
    trim: 'SOFT',
    colors: { leather: '#38383b', second: '#7a1c1e', stitching: '#4a4a4e', accent: '#ff8b2e' },
  },
  interior,
  wheel: 'toyota-supra-wheel.glb',
  badge: { width: 0.044, height: 0.03, at: [0, -0.005, 0.0233] },
  face: {
    draw: drawInstruments,
    needle: [
      { ...NEEDLE, at: REV_DIAL.at, radius: REV_DIAL.share, shows: 'revs' },
      { ...NEEDLE, at: SPEED_DIAL.at, radius: SPEED_DIAL.share, shows: 'mph', end: LAST_MPH },
    ],
    speed: { at: readoutAt(SPEED_DIAL.at[0], 0.26, 0.14) },
    gear: { at: readoutAt(REV_DIAL.at[0], 0.23, 0.2) },
  },
  centre: { ...SCREEN, hidden: HIDDEN, navigation: ({ width, height }) => [(width * HIDDEN) / SCREEN.width, 0, width * (1 - HIDDEN / SCREEN.width), height - 50], draw: drawState },
});

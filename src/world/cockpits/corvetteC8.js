import { DIM, RED, WHITE, background, dialOn, drawScale, drawTyres, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, at, clusterPlace, dashboard, displayFace, facing, hood, hub, key, lit, moved, onBand, paddle, range, rim,
  roundArch, roundedSection, slatVent, spoke, trimLine, turned, vector,
} from '../cockpitParts.js';
import { plate, rectangle, sweep } from '../cockpitShapes.js';

// Chevrolet Corvette C8: the driver sits in a cell of their own. From the top of the dashboard a long ridge
// runs down between the seats, one row of climate keys on its back, and fences the passenger off; the
// middle screen leans toward the wheel, which is nearly square and has two low spokes.

const CLUSTER = Object.freeze({ width: 0.284, height: 0.112 });
const SCREEN = Object.freeze({ width: 0.182, height: 0.104 });
/** Metres at the left of the screen that lie behind the wheel. */
const HIDDEN = 0.026;
const DIAL = Object.freeze({ at: [0.5, 0.5], share: 0.48, sweep: [(Math.PI * 5) / 4, -Math.PI / 4] });
const ACCENT = '#e8262a';

const screenPlace = ({ fit: { dash }, shape }) => facing([0.065, dash.y - 0.044, shape.edge(0) - 0.036], 0.16, -0.3);

function ridge({ fit: { dash }, shape }) {
  const z = shape.edge(0);
  // From behind the screen down beside the passenger.
  const KEYS = 17;
  const line = range(3 * KEYS + 3, (t) => vector(-0.058 + 0.012 * t, dash.y + 0.01 - 0.27 * t ** 1.2, z + 0.03 - 0.34 * t));
  return [
    sweep(line, () => roundedSection(0.021, 0.022), PART.LEATHER, vector(0, 1, -0.45)),
    ...[-1, 1].map((side) => sweep(line.map((point) => point.clone().add(vector(side * 0.0185, 0.011, -0.006))), () => roundedSection(0.0022, 0.0018), PART.METAL, vector(0, 1, -0.45))),
    ...range(KEYS, (_, i) => {
      const step = 3 * i + 3;
      const [before, here, after] = [line[step - 1], line[step], line[step + 1]];
      const lean = Math.atan2(before.z - after.z, before.y - after.y);
      const place = moved(facing(here.toArray(), lean), 0, 0, 0.0235);
      return i % 4 === 1 ? key(0.024, 0.0105, PART.METAL, place) : lit(i % 4, key(0.024, 0.0105, PART.SOFT, place));
    }),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.square, cover: PART.LEATHER, marked: false });
  return [
    ...parts,
    // The spokes leave the hub level and run down to the lower corners.
    ...spoke(place(-0.13), 0.03, 0.022, PART.GLOSS), ...spoke(place(Math.PI + 0.13), 0.03, 0.022, PART.GLOSS),
    ...hub(),
    ...[-1, 1].flatMap((side) => {
      const pad = turned(at(side * 0.095, -0.0035, 0.0045), -side * 0.14);
      return [
        plate(rectangle(0.052, 0.04, 0.01), { depth: 0.012, bevel: 0.0025, reach: 0.02 }, PART.GLOSS, pad),
        ...[-0.0125, 0.0125].flatMap((x, i) => [
          lit(i + (side < 0 ? 0 : 2), key(0.021, 0.0135, PART.SOFT, moved(pad, x, 0.0085, 0.003))),
          lit(MARK.ARROW - i, key(0.021, 0.0135, PART.SOFT, moved(pad, x, -0.0085, 0.003))),
        ]),
        paddle(side, PART.METAL, 0.68),
      ];
    }),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const cluster = clusterPlace(fit);
  const screen = screenPlace(space);
  return {
    cabin: [
      ...dashboard(space, { band: PART.SECOND }), ...hood(space, { outline: roundArch(0.42) }), ...ridge(space),
      ...trimLine(space, 0.056), ...trimLine(space, 0.146),
      ...slatVent(onBand(shape, shape.half - 0.06, 0.09), 0.076, 0.05, { slats: 3, frame: PART.SOFT }),
      ...slatVent(turned(facing([0.1, fit.dash.y - 0.128, shape.edge(0) - 0.022], 0.1), -0.2), 0.108, 0.03, { slats: 2, frame: PART.SOFT }),
      ...slatVent(onBand(shape, 0.11 - shape.half, 0.09), 0.15, 0.03, { slats: 2, frame: PART.SOFT }),
      plate(rectangle(CLUSTER.width + 0.016, CLUSTER.height + 0.014, 0.012), { depth: 0.02, bevel: 0.004, reach: 0.06 }, PART.GLOSS, cluster),
      plate(rectangle(SCREEN.width + 0.018, SCREEN.height + 0.016, 0.012), { depth: 0.022, bevel: 0.003, reach: 0.058 }, PART.GLOSS, moved(screen, 0, 0, -0.0008)),
    ],
    wheel: steeringWheel(fit),
    displays: [
      displayFace({ ...CLUSTER, radius: 0.008, shows: DISPLAY.CLUSTER }, moved(cluster, 0, 0, 0.0006)),
      displayFace({ ...SCREEN, radius: 0.004, shows: DISPLAY.CENTRE }, moved(screen, 0, 0, 0.0004)),
    ],
  };
}

function drawInstruments(ctx, { redline, dialRpm }) {
  const { x, y, radius, angleOf } = dialOn(DIAL);
  ctx.strokeStyle = RED;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(x, y, radius - 8, angleOf(redline / dialRpm), angleOf(1));
  ctx.stroke();
  drawScale(ctx, DIAL, {
    end: dialRpm, steps: [250, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 38, weight: 700, colorAt: (rpm) => (rpm >= redline ? RED : WHITE),
  });
  write(ctx, 'mph', x, y + radius * 0.86, 24, DIM);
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
    eye: [0.37, 0.991, 0],
    screen: { base: [0.8, 1.2], baseSide: [0.705, 0.815, 0.92], top: [1.095, 0.49], topSide: [0.56, 1.075, 0.4] },
    belt: [0.77, 0.83, 0.88],
    mirror: 0.01,
    dash: { y: 0.855, z: 0.55 },
    wheel: { at: [0.755, 0.38], radius: 0.177, lean: 0.4 },
    trim: 'METAL',
    colors: { leather: '#1a1a1d', second: '#5c1012', stitching: '#c9322f', accent: ACCENT, light: '#b0473c' },
  },
  interior,
  badge: { width: 0.042, at: [0, 0.0125, 0.0129] },
  face: {
    draw: drawInstruments,
    needle: { at: DIAL.at, radius: DIAL.share, sweep: DIAL.sweep, shows: 'revs', from: 0.6, to: 0.98, width: 0.02, color: '#ff553a', hasBand: true },
    speed: { at: readoutAt(0.5, 0.25, 0.2) },
    gear: { at: readoutAt(0.5, 0.53, 0.38) },
  },
  centre: { ...SCREEN, hidden: HIDDEN, navigation: ({ width, height }) => [(width * HIDDEN) / SCREEN.width, 0, width * (0.7 - HIDDEN / SCREEN.width), height], draw: drawTiles },
});

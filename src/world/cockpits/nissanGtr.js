import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, dialOn, drawScale, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, clusterPlace, dashboard, displayFace, facing, hood, hub, key, lit, moved, onBand, paddle, range, rim, roundArch,
  roundKey, roundVent, spoke, tipped, trimLine,
} from '../cockpitParts.js';
import { disc, plate, rectangle } from '../cockpitShapes.js';

// Nissan GT-R (R35, from 2017 on): three round instruments under one hood, the rev counter in the middle and
// the largest. The dashboard runs level across the car with the screen in it, round vents under the screen and
// at the doors, and below them the three switches for gearbox, dampers and stability control.

const SWEEP = Object.freeze([(Math.PI * 5) / 4, -Math.PI / 4]);
const PANEL = Object.freeze({ width: 0.29, height: (0.29 * FACE.height) / FACE.width });
const REV_DIAL = Object.freeze({ at: [0.5, 0.5], share: 0.48, sweep: SWEEP });
const SPEED_DIAL = Object.freeze({ at: [0.16, 0.44], share: 0.37, sweep: SWEEP });
const LAST_MPH = 220;
const SMALL = Object.freeze({ x: 868, fuel: 0.7, heat: 0.5 });
const SCREEN = Object.freeze({ width: 0.177, height: 0.1 });
const NEEDLE = Object.freeze({ sweep: SWEEP, from: 0.1, to: 0.8, width: 0.018, color: '#ff3d2e', hasBand: false });

const panelPlace = (fit) => moved(clusterPlace(fit), 0, 0.004, 0);
const screenPlace = ({ fit: { dash }, shape }) => facing([0, dash.y - 0.07, shape.edge(0) - 0.012], 0.16, -0.06);

function instruments(fit) {
  const place = panelPlace(fit);
  const ring = ({ at: [x, y], share }) => {
    const radius = share * PANEL.height;
    return plate(disc(radius + 0.002, 48), { depth: 0.01, bevel: 0.0012, hole: 0.0026 }, PART.METAL, moved(place, (x - 0.5) * PANEL.width, (y - 0.5) * PANEL.height, 0.0042));
  };
  return [
    plate(rectangle(PANEL.width + 0.012, PANEL.height + 0.012, 0.02), { depth: 0.02, bevel: 0.003, reach: 0.06 }, PART.GLOSS, moved(place, 0, 0, -0.0008)),
    ring(REV_DIAL), ring(SPEED_DIAL),
  ];
}

function middle(space) {
  const { fit: { dash }, shape } = space;
  const place = screenPlace(space);
  const front = shape.edge(0);
  const switches = facing([0, dash.y - 0.245, front - 0.03], 0.35, -0.04);
  return [
    plate(rectangle(SCREEN.width + 0.05, SCREEN.height + 0.022, 0.012), { depth: 0.04, bevel: 0.004, reach: 0.06 }, PART.GLOSS, moved(place, 0, 0, -0.0008)),
    // Volume and tuning.
    ...[-1, 1].map((side) => roundKey(0.0095, PART.METAL, moved(place, side * (SCREEN.width / 2 + 0.0125), -0.036, 0.012), 0.013)),
    ...[-0.058, 0.058].flatMap((x) => roundVent(facing([x, dash.y - 0.176, front - 0.016], 0.14), 0.037, { proud: 0.008 })),
    plate(rectangle(0.17, 0.052, 0.012), { depth: 0.03, bevel: 0.004, reach: 0.026 }, PART.CARBON, switches),
    ...range(3, (t) => {
      const x = 0.1 * (t - 0.5);
      return [
        plate(rectangle(0.026, 0.036, 0.005), { depth: 0.006, bevel: 0.0012, hole: 0.0024 }, PART.METAL, moved(switches, x, 0, 0.004)),
        lit(MARK.BAR, key(0.02, 0.03, PART.SOFT, moved(switches, x, 0, 0.0065).multiply(tipped(-0.2)))),
      ];
    }).flat(),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.flatBottomed, cover: PART.LEATHER, marked: false });
  const on = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
  return [
    ...parts,
    ...spoke(place(0.02), 0.027, 0.02, PART.METAL), ...spoke(place(Math.PI - 0.02), 0.027, 0.02, PART.METAL),
    ...spoke(place(-Math.PI / 2 - 0.24), 0.013, 0.012, PART.METAL), ...spoke(place(-Math.PI / 2 + 0.24), 0.013, 0.012, PART.METAL),
    ...hub(),
    ...[-1, 1].flatMap((side) => [
      lit(MARK.ARROW, key(0.017, 0.012, PART.SOFT, on(side * 0.092, 0.012, 0.0085).multiply(new THREE.Matrix4().makeRotationZ(side < 0 ? Math.PI : 0)))),
      lit(MARK.LINES, key(0.017, 0.012, PART.SOFT, on(side * 0.092, -0.006, 0.0085))),
      // They turn with the wheel.
      paddle(side, PART.METAL),
    ]),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  return {
    cabin: [
      ...dashboard(space), ...hood(space, { outline: roundArch(0.7) }), ...instruments(fit), ...middle(space),
      ...[shape.half - 0.05, 0.055 - shape.half].flatMap((x) => roundVent(onBand(shape, x, 0.1), 0.036, { proud: 0.01 })),
      ...trimLine(space, 0.146),
    ],
    wheel: steeringWheel(fit),
    displays: [
      displayFace({ ...PANEL, radius: 0.016, shows: DISPLAY.CLUSTER }, moved(panelPlace(fit), 0, 0, 0.0004)),
      displayFace({ ...SCREEN, radius: 0.004, shows: DISPLAY.CENTRE }, moved(screenPlace(space), 0, 0, 0.0004)),
    ],
  };
}

function drawDial(ctx, dial, unit, scale) {
  const { x, y, radius } = dialOn(dial);
  fillDisc(ctx, x, y, radius, '#0b0c0f');
  drawScale(ctx, dial, scale);
  write(ctx, unit, x, y + radius * 0.44, 22, DIM);
  fillDisc(ctx, x, y, 24, '#17191d');
}

/** Fuel and coolant at the right, each a short row of steps, under the gear. */
function drawSmall(ctx) {
  for (const [label, share, y] of [['FUEL', SMALL.fuel, 268], ['TEMP', SMALL.heat, 338]]) {
    write(ctx, label, SMALL.x - 104, y, 20, DIM, { weight: 600, align: 'left' });
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i < share * 8 ? WHITE : '#262c33';
      ctx.fillRect(SMALL.x - 34 + i * 18, y - 12, 12, 24);
    }
  }
}

/** The screen without a song: the multifunction display's gauges, under the navigation. */
function drawGauges(ctx, { width, height }) {
  background(ctx, { width, height });
  [['BOOST', '0.9 bar'], ['OIL', '100°'], ['GEARBOX', '88°']].forEach(([label, value], i) => {
    const x = width * (0.18 + 0.32 * i);
    write(ctx, label, x, height - 36, 15, DIM, { weight: 600 });
    write(ctx, value, x, height - 17, 20, WHITE, { weight: 600 });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.385, 1.16, -0.3],
    screen: { base: [0.956, 0.91], baseSide: [0.69, 0.955, 0.735], top: [1.289, 0.214], topSide: [0.6, 1.272, 0.08] },
    belt: [0.805, 0.96, 0.975],
    mirror: 0.02,
    dash: { y: 0.995, z: 0.36, hood: 0.185 },
    wheel: { at: [0.904, 0.148], radius: 0.182, lean: 0.4 },
    trim: 'CARBON',
    colors: { leather: '#38383b', second: '#74201c', stitching: '#b4bac2', accent: '#e0262c' },
  },
  interior,
  badge: { width: 0.05, at: [0, 0.006, 0.0128] },
  dialRpm: 9000,
  face: {
    draw(ctx, { redline, dialRpm }) {
      background(ctx, FACE);
      drawDial(ctx, SPEED_DIAL, 'mph', { end: LAST_MPH, steps: [5, 10, 20], figure: (mph) => (mph % 40 ? null : String(mph)), size: 30, colorAt: () => WHITE });
      drawDial(ctx, REV_DIAL, '×1000 r/min', { end: dialRpm, steps: [250, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 46, colorAt: (rpm) => (rpm >= redline ? RED : WHITE) });
      write(ctx, 'mph', 512, 372, 22, DIM);
      drawSmall(ctx);
    },
    needle: [
      { ...NEEDLE, at: SPEED_DIAL.at, radius: SPEED_DIAL.share, shows: 'mph', end: LAST_MPH },
      { ...NEEDLE, at: REV_DIAL.at, radius: REV_DIAL.share, shows: 'revs' },
    ],
    speed: { at: readoutAt(0.5, 0.2, 0.15) },
    gear: { at: readoutAt(SMALL.x / FACE.width, 0.68, 0.36) },
  },
  centre: { ...SCREEN, navigation: ({ width, height }) => [0, 0, width, height - 54], draw: drawGauges },
});

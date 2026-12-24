import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, at, dashboard, displayFace, facing, key, lit, moved, onBand, paddle, range, rim, roundKey, shiftLight,
  slatVent, spoke, vector,
} from '../cockpitParts.js';
import { disc, oval, plate, rectangle, sweep } from '../cockpitShapes.js';

// Mercedes-AMG ONE: a racing car's cockpit. The wheel is a flat rectangle with shift lights in its upper
// edge and two knobs under the thumbs. Two screens stand free on the bare carbon, the instruments seen
// over the wheel instead of through it.

const CLUSTER = Object.freeze({ width: 0.212, height: 0.069 });
const SCREEN = Object.freeze({ width: 0.2, height: 0.08 });
const CLUSTER_SHARE = (FACE.width * CLUSTER.height) / CLUSTER.width / FACE.height;
const CLUSTER_PIXELS = CLUSTER_SHARE * FACE.height;
const BAR = Object.freeze([0.04, 1 - CLUSTER_SHARE * 0.22, 0.92, CLUSTER_SHARE * 0.15]);
const TEAL = '#19c3b2';

const clusterStand = ({ eye, dash }) => facing([eye[0], dash.y + 0.014, dash.z - 0.045], 0.1);
const screenStand = ({ dash }) => facing([0.052, dash.y + 0.004, dash.z - 0.05], 0.1, -0.3);

/** A screen on its foot. */
function standing({ width, height }, place) {
  return [
    plate(rectangle(width + 0.012, height + 0.011, 0.006), { depth: 0.012, bevel: 0.0022, reach: 0.042 }, PART.GLOSS, moved(place, 0, 0, -0.0008)),
    plate(rectangle(width * 0.42, 0.07, 0.012), { depth: 0.03, bevel: 0.005, reach: 0.035 }, PART.CARBON, moved(place, 0, -height / 2 - 0.006, -0.014)),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.rectangle, cover: PART.SUEDE, marked: false });
  const LAMPS = 9;
  const lamps = range(LAMPS, (t) => shiftLight(t, at(...place(Math.PI / 2 + 0.52 * (1 - 2 * t), 0.001, 0.0152))));
  return [
    ...parts, ...lamps,
    ...spoke(place(0), 0.036, 0.03, PART.CARBON), ...spoke(place(Math.PI), 0.036, 0.03, PART.CARBON),
    // One plate of carbon across the middle, with a small pad on it.
    plate(rectangle(0.232, 0.092, 0.02), { depth: 0.014, bevel: 0.004, reach: 0.046 }, PART.CARBON, at(0, 0.009, 0.004)),
    plate(rectangle(0.092, 0.07, 0.02), { depth: 0.03, bevel: 0.008, crown: 0.003, reach: 0.035 }, PART.LEATHER, at(0, 0.014, 0.0092)),
    ...[-1, 1].flatMap((side) => {
      const knob = at(side * 0.079, -0.001, 0.012);
      return [
        plate(disc(0.0185, 32), { depth: 0.012, bevel: 0.002, hole: 0.0042 }, PART.METAL, knob),
        lit(MARK.ARROW, roundKey(0.0135, PART.SOFT, moved(knob, 0, 0, 0.003).multiply(new THREE.Matrix4().makeRotationZ(side < 0 ? 1.1 : 2.2)), 0.012)),
        roundKey(0.0085, side < 0 ? PART.RED : PART.ACCENT, at(side * 0.063, 0.038, 0.0085)),
        lit(MARK.LINES, roundKey(0.0085, PART.SOFT, at(side * 0.0865, 0.037, 0.0085))),
        lit(side < 0 ? MARK.RING : MARK.BAR, roundKey(0.0085, PART.SOFT, at(side * 0.1055, 0.022, 0.0085))),
        paddle(side, PART.CARBON, 0.7),
      ];
    }),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const cluster = clusterStand(fit);
  const screen = screenStand(fit);
  const { dash } = fit;
  // The bare spar that runs down the middle from the dashboard.
  const spar = range(16, (t) => vector(0, dash.y - 0.075 - 0.13 * t, shape.edge(0) - 0.012 - 0.3 * t ** 1.4));
  const vent = { slats: 3, frame: PART.CARBON };
  return {
    cabin: [
      ...dashboard(space, { band: PART.CARBON, lower: PART.CARBON }), ...standing(CLUSTER, cluster), ...standing(SCREEN, screen),
      ...[-1, 1].map((side) => sweep(spar.map((point) => point.clone().setX(side * 0.07)), () => oval(0.008, 0.011, 12), PART.CARBON, vector(0, 0.6, -1))),
      ...[0.128, -0.135].flatMap((x) => slatVent(onBand(shape, x, 0.1), 0.088, 0.05, vent)),
      ...slatVent(onBand(shape, shape.half - 0.06, 0.1), 0.09, 0.05, vent), ...slatVent(onBand(shape, 0.075 - shape.half, 0.1), 0.09, 0.05, vent),
      ...range(4, (t, i) => lit(i, key(0.024, 0.014, PART.SOFT, facing([0.048 - 0.096 * t, dash.y - 0.125, shape.edge(0) - 0.014], 0.1)))),
    ],
    wheel: steeringWheel(fit),
    displays: [
      displayFace({ ...CLUSTER, radius: 0.003, shows: DISPLAY.CLUSTER, area: [0, 1 - CLUSTER_SHARE, 1, CLUSTER_SHARE] }, moved(cluster, 0, 0, 0.0004)),
      displayFace({ ...SCREEN, radius: 0.003, shows: DISPLAY.CENTRE }, moved(screen, 0, 0, 0.0004)),
    ],
  };
}

function drawInstruments(ctx, { redline, dialRpm }) {
  const [left, bottom, width, height] = [BAR[0] * FACE.width, BAR[1] * FACE.height, BAR[2] * FACE.width, BAR[3] * FACE.height];
  const top = FACE.height - bottom - height;
  ctx.fillStyle = '#12181b';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(left + (width * redline) / dialRpm, top, width * (1 - redline / dialRpm), height);
  for (let rpm = 1000; rpm < dialRpm; rpm += 1000) {
    write(ctx, String(rpm / 1000), left + (width * rpm) / dialRpm, top + height + 22, 28, rpm >= redline ? RED : DIM, { weight: 600 });
  }
  write(ctx, 'mph', 780, CLUSTER_PIXELS * 0.9, 28, DIM);
  // What the battery holds, and what it gives.
  [['BATT', '86%', 0.86], ['BOOST', '3.5 bar', 0.7]].forEach(([label, value, share], i) => {
    const y = CLUSTER_PIXELS * (0.5 + 0.27 * i);
    write(ctx, label, 48, y, 28, DIM, { weight: 600, align: 'left' });
    write(ctx, value, 318, y, 34, WHITE, { weight: 600, align: 'right' });
    ctx.fillStyle = '#1c2629';
    ctx.fillRect(48, y + 24, 270, 9);
    ctx.fillStyle = TEAL;
    ctx.fillRect(48, y + 24, 270 * share, 9);
  });
}

/** The middle screen without a song: the driving programme beside the navigation. */
function drawProgramme(ctx, { width, height }) {
  background(ctx, { width, height });
  ['Race Safe', 'Race', 'EV', 'Race Plus', 'Strat 2'].forEach((label, i) => {
    const y = height * (0.13 + 0.185 * i);
    if (i === 3) {
      ctx.fillStyle = TEAL;
      ctx.fillRect(14, y - 14, 5, 28);
    }
    write(ctx, label, 30, y, 23, i === 3 ? WHITE : DIM, { weight: 600, align: 'left' });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.34, 0.91, 0.07],
    screen: { base: [0.77, 1.13], baseSide: [0.68, 0.77, 0.72], top: [1.025, 0.6], topSide: [0.53, 0.975, 0.48] },
    belt: [0.725, 0.76, 0.76],
    mirror: 0.01,
    wipers: 'single',
    dash: { y: 0.785, z: 0.56, hood: 0 },
    wheel: { at: [0.66, 0.44], radius: 0.172, lean: 0.36 },
    trim: 'CARBON',
    colors: { leather: '#151618', stitching: '#e8d32a', accent: TEAL },
  },
  interior,
  badge: { width: 0.037, at: [0, 0.027, 0.0135] },
  face: {
    draw: drawInstruments,
    bar: BAR,
    speed: { at: readoutAt(780 / FACE.width, 1 - CLUSTER_SHARE * 0.62, 0.38) },
    gear: { at: readoutAt(0.5, 1 - CLUSTER_SHARE * 0.67, 0.48) },
  },
  centre: { ...SCREEN, navigation: ({ width, height }) => [width * 0.34, 10, width * 0.66 - 10, height - 20], draw: drawProgramme },
});

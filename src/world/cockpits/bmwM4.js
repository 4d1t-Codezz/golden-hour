import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, drawMap, drawTyres, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, at, dashboard, displayFace, emblem, facing, hub, key, lit, moved, onBand, paddle, range, rim, slatVent, spoke,
  trimLine, turned,
} from '../cockpitParts.js';
import { plate, rectangle } from '../cockpitShapes.js';

// BMW M4 (G82): instruments and middle screen are one long pane of glass, bent toward the driver, that
// stands before a low dashboard of carbon with narrow vents. The wheel is thick, with a red key on either
// side of its hub for the driver's own settings and a red mark at its top.

const CLUSTER = Object.freeze({ width: 0.27, height: 0.092 });
const SCREEN = Object.freeze({ width: 0.286, height: 0.092 });
const BEND = 0.2;
const CLUSTER_SHARE = (FACE.width * CLUSTER.height) / CLUSTER.width / FACE.height;
const CLUSTER_PIXELS = CLUSTER_SHARE * FACE.height;
const BAR = Object.freeze([0.05, 1 - CLUSTER_SHARE * 0.24, 0.9, CLUSTER_SHARE * 0.15]);
const BLUE = '#5b8fd9';

/** Where the two halves of the glass stand. */
function glassPlaces({ eye, dash }) {
  const cluster = facing([eye[0], dash.y - 0.077, dash.z - 0.03], 0.16);
  const bend = turned(moved(cluster, CLUSTER.width / 2 + 0.004, 0, 0), -BEND);
  return { cluster, screen: moved(bend, SCREEN.width / 2 + 0.004, 0, 0) };
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.round, cover: PART.LEATHER });
  return [
    ...parts,
    ...spoke(place(-0.04), 0.034, 0.022, PART.GLOSS), ...spoke(place(Math.PI + 0.04), 0.034, 0.022, PART.GLOSS),
    ...[-0.2, 0.2].flatMap((off) => spoke(place(off - Math.PI / 2), 0.013, 0.011, PART.METAL)),
    ...hub(), ...emblem(),
    ...[-1, 1].flatMap((side) => {
      const pad = turned(at(side * 0.104, -0.006, 0.004), -side * 0.14);
      const red = at(side * 0.0755, 0.0285, 0.0085).multiply(new THREE.Matrix4().makeRotationZ(-side * 0.35));
      return [
        plate(rectangle(0.054, 0.036, 0.012), { depth: 0.012, bevel: 0.0025, crown: 0.0008, reach: 0.018 }, PART.GLOSS, pad),
        ...[-0.0125, 0.0125].flatMap((x, i) => [
          lit(i, key(0.02, 0.0125, PART.SOFT, moved(pad, x, 0.0078, 0.0032))),
          lit(MARK.LINES - i, key(0.02, 0.0125, PART.SOFT, moved(pad, x, -0.0078, 0.0032))),
        ]),
        plate(rectangle(0.026, 0.0155, 0.006), { depth: 0.012, bevel: 0.0028, reach: 0.0077 }, PART.RED, red),
        paddle(side, PART.CARBON, 0.7),
      ];
    }),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const { cluster, screen } = glassPlaces(fit);
  const pane = ({ width, height }, place) => plate(rectangle(width + 0.014, height + 0.012, 0.007), { depth: 0.012, bevel: 0.002, reach: 0.05 }, PART.GLOSS, moved(place, 0, 0, -0.0008));
  const foot = facing([fit.eye[0] - 0.13, fit.dash.y - 0.135, fit.dash.z + 0.012]);
  const vent = { slats: 2, frame: PART.SOFT };
  return {
    cabin: [
      ...dashboard(space, { band: PART.CARBON }), pane(CLUSTER, cluster), pane(SCREEN, screen),
      plate(rectangle(0.5, 0.03, 0.01), { depth: 0.05, bevel: 0.006, reach: 0.015 }, PART.SOFT, foot),
      ...trimLine(space, 0.146),
      ...[0.075, -0.075].flatMap((x) => slatVent(facing([x, fit.dash.y - 0.178, shape.edge(0) - 0.012], 0.12), 0.14, 0.036, vent)),
      ...slatVent(onBand(shape, shape.half - 0.075, 0.098), 0.12, 0.042, vent), ...slatVent(onBand(shape, 0.1 - shape.half, 0.098), 0.15, 0.036, vent),
      // Climate keys under the vents.
      ...range(8, (t, i) => lit(i % 4, key(0.026, 0.0115, PART.SOFT, facing([0.112 - 0.224 * t, fit.dash.y - 0.212, shape.edge(0) - 0.021], 0.05)))),
    ],
    wheel: steeringWheel(fit),
    displays: [
      displayFace({ ...CLUSTER, radius: 0.004, shows: DISPLAY.CLUSTER, area: [0, 1 - CLUSTER_SHARE, 1, CLUSTER_SHARE] }, moved(cluster, 0, 0, 0.0004)),
      displayFace({ ...SCREEN, radius: 0.004, shows: DISPLAY.CENTRE }, moved(screen, 0, 0, 0.0004)),
    ],
  };
}

/** The view for the track: revs across the top, the gear in the middle. */
function drawInstruments(ctx, { redline, dialRpm }) {
  const [left, bottom, width, height] = [BAR[0] * FACE.width, BAR[1] * FACE.height, BAR[2] * FACE.width, BAR[3] * FACE.height];
  const top = FACE.height - bottom - height;
  ctx.fillStyle = '#151a20';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(left + (width * redline) / dialRpm, top, width * (1 - redline / dialRpm), height);
  for (let rpm = 0; rpm <= dialRpm; rpm += 1000) {
    write(ctx, String(rpm / 1000), left + (width * rpm) / dialRpm, top + height + 24, 30, rpm >= redline ? RED : WHITE, { weight: 600 });
  }
  // The two wings that hold the gear.
  ctx.lineWidth = 5;
  for (const side of [-1, 1]) {
    const across = (value) => FACE.width / 2 + side * value;
    ctx.strokeStyle = side < 0 ? BLUE : RED;
    ctx.beginPath();
    ctx.moveTo(across(150), CLUSTER_PIXELS * 0.42);
    ctx.lineTo(across(96), CLUSTER_PIXELS * 0.66);
    ctx.lineTo(across(150), CLUSTER_PIXELS * 0.92);
    ctx.stroke();
  }
  write(ctx, 'mph', 232, CLUSTER_PIXELS * 0.88, 28, DIM);
  drawTyres(ctx, 838, CLUSTER_PIXELS * 0.68, 0.94, { tyre: BLUE, pressures: [33, 33, 35, 35] });
}

/** The middle screen without a song: tiles beside the map, whose left the wheel may hide. */
function drawRoute(ctx, { width, height }) {
  background(ctx, { width, height });
  drawMap(ctx, 0, 0, width * 0.72, height - 38, BLUE);
  [['MEDIA', '—'], ['TRIP', '42 mi'], ['M MODE', 'Track']].forEach(([label, value], i) => {
    const y = 34 + 70 * i;
    write(ctx, label, width * 0.75, y, 18, DIM, { weight: 600, align: 'left' });
    write(ctx, value, width * 0.75, y + 26, 26, WHITE, { weight: 600, align: 'left' });
  });
  ['70°', 'A/C', 'AUTO', '70°'].forEach((label, i) => write(ctx, label, width * (0.42 + 0.17 * i), height - 18, 21, i % 3 ? DIM : WHITE, { weight: 600 }));
}

export default Object.freeze({
  fit: {
    eye: [0.37, 1.158, -0.26],
    screen: { base: [0.985, 0.8], baseSide: [0.7, 0.985, 0.62], top: [1.265, 0.27], topSide: [0.57, 1.265, 0.17] },
    belt: [0.78, 0.965, 0.985],
    mirror: 0.01,
    dash: { y: 1.0, z: 0.4, hood: 0 },
    wheel: { at: [0.895, 0.18], radius: 0.185, lean: 0.4 },
    trim: 'CARBON',
    colors: { leather: '#18181b', stitching: '#3b78c4', accent: '#e23a2e', light: '#3f6fd0' },
  },
  interior,
  face: {
    draw: drawInstruments,
    bar: BAR,
    speed: { at: readoutAt(232 / FACE.width, 1 - CLUSTER_SHARE * 0.62, 0.36) },
    gear: { at: readoutAt(0.5, 1 - CLUSTER_SHARE * 0.67, 0.46) },
  },
  centre: { ...SCREEN, hidden: 0.092, draw: drawRoute },
});

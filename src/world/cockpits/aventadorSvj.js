import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, dialOn, drawScale, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, at, clusterPlace, dashboard, displayFace, facing, hexagonArch, hood, hub, key, lit, moved, onBand, paddle, range, rim,
  roundedSection, spoke, tipped, vector, wheelPlace,
} from '../cockpitParts.js';
import { plate, rectangle, sheet, sweep } from '../cockpitShapes.js';

// Lamborghini Aventador SVJ: everything has six sides, the hood over the one wide screen of the
// instruments, the vents. A console as steep as in a fighter jet climbs up the middle of the
// dashboard with a row of toggles and the red cover over the start button. Suede and bare carbon.

const CLUSTER = Object.freeze({ width: 0.262, height: 0.112 });
const SCREEN = Object.freeze({ width: 0.142, height: 0.072 });
const DIAL = Object.freeze({ at: [0.5, 0.49], share: 0.47, sweep: [(Math.PI * 7) / 6, -Math.PI / 6] });
const LAST_RPM = 10000;
const AMBER = '#ff8a1c';

/** Outline of a hexagon lying on its side, for plate(); slant: how far its points reach out. */
const hexagon = (width, height, slant) => (inset) => {
  const share = Math.max(1 - (2 * inset) / height, 0);
  const [half, up] = [(width / 2) * share, (height / 2) * share];
  const flat = half - slant * share;
  const corners = [[half, 0], [flat, up], [-flat, up], [-half, 0], [-flat, -up], [flat, -up]];
  // Points close to each corner keep the sides between them flat in the light.
  return corners.flatMap(([x, y], i) => {
    const [nextX, nextY] = corners[(i + 1) % 6];
    return [0.04, 0.5, 0.96].map((t) => [x + (nextX - x) * t, y + (nextY - y) * t]);
  });
};

function hexVent(place, width, height) {
  const slant = height * 0.42;
  return [
    plate(hexagon(width - 0.004, height - 0.004, slant), { depth: 0.002, bevel: 0.0005, reach: height / 2 }, PART.HOLLOW, moved(place, 0, 0, 0.0008)),
    plate(hexagon(width + 0.006, height + 0.006, slant), { depth: 0.022, bevel: 0.0025, hole: 0.0065 }, PART.GLOSS, moved(place, 0, 0, 0.014)),
    ...[-0.2, 0.2].map((share) => plate(rectangle(width - 0.034, 0.0045, 0.001), { depth: 0.012, bevel: 0.001, reach: 0.002 }, PART.SOFT, moved(place, 0, share * height, 0.006).multiply(tipped(0.35)))),
    plate(hexagon(0.024, 0.013, 0.005), { depth: 0.006, bevel: 0.0012, reach: 0.0065 }, PART.METAL, moved(place, 0, 0, 0.0105)),
  ];
}

const screenPlace = ({ fit: { dash }, shape }) => facing([0, dash.y - 0.036, shape.edge(0) - 0.032], 0.18, -0.05);

/** The console: from the screen down between the seats, with the toggles and the cover of the start button. */
function console(space) {
  const { fit: { dash }, shape, viewer } = space;
  const z = shape.edge(0);
  const rows = [[0.07, 0], [-0.008, -0.012], [-0.02, -0.004], [-0.034, 0.075], [-0.06, 0.098], [-0.1, 0.125], [-0.16, 0.155], [-0.28, 0.2], [-0.42, 0.25]];
  const HALF = 0.106;
  const body = sheet(range(17, (t) => {
    const x = HALF * (1 - 2 * t);
    const side = THREE.MathUtils.smoothstep(Math.abs(x), HALF * 0.86, HALF);
    return rows.map(([dz, drop]) => [x, dash.y - drop - 0.05 * side, z + dz + 0.03 * side]);
  }), PART.CARBON, { viewer });
  const edges = [-1, 1].map((side) => sweep(rows.slice(1).map(([dz, drop]) => vector(side * HALF * 0.87, dash.y - drop + 0.002, z + dz - 0.003)), () => roundedSection(0.004, 0.0035), PART.METAL, vector(0, 0.5, -1)));
  const row = facing([0, dash.y - 0.085, z - 0.048], 0.8);
  // On the driver's side, within reach of the hand on the wheel.
  const cover = facing([0.064, dash.y - 0.111, z - 0.086], 0.78);
  return [
    body, ...edges,
    plate(rectangle(SCREEN.width + 0.014, SCREEN.height + 0.011, 0.006), { depth: 0.02, bevel: 0.003, reach: 0.055 }, PART.GLOSS, moved(screenPlace(space), 0, 0, -0.0008)),
    // The toggles, each a lever between two guards.
    ...range(6, (t, i) => lit(i % 4, key(0.021, 0.017, PART.SOFT, moved(row, -0.07 + 0.14 * t, 0, 0.004).multiply(tipped(-0.25))))),
    ...range(7, (t) => plate(rectangle(0.0022, 0.024, 0.0008), { depth: 0.012, bevel: 0.0006, reach: 0.001 }, PART.METAL, moved(row, -0.084 + 0.168 * t, 0, 0.008))),
    // The cover flips up; the button lies under it.
    plate(hexagon(0.064, 0.046, 0.013), { depth: 0.014, bevel: 0.002, hole: 0.005 }, PART.GLOSS, moved(cover, 0, 0, 0.002)),
    plate(hexagon(0.052, 0.036, 0.011), { depth: 0.02, bevel: 0.004, crown: 0.002, reach: 0.018 }, PART.RED, moved(cover, 0, 0, 0.012).multiply(tipped(-0.12))),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.flatBottomed, cover: PART.SUEDE, marked: false });
  return [
    ...parts,
    ...spoke(place(0.02), 0.03, 0.018, PART.CARBON), ...spoke(place(Math.PI - 0.02), 0.03, 0.018, PART.CARBON),
    ...[-0.36, 0.36].flatMap((off) => spoke(place(off - Math.PI / 2), 0.014, 0.012, PART.GLOSS)),
    ...hub(),
    ...[-1, 1].flatMap((side) => [
      plate(hexagon(0.05, 0.026, 0.009), { depth: 0.01, bevel: 0.002, reach: 0.013 }, PART.GLOSS, at(side * 0.1, 0.0005, 0.006)),
      lit(MARK.LINES, key(0.012, 0.011, PART.SOFT, at(side * 0.092, 0.0005, 0.0085))),
      lit(MARK.ARROW, key(0.012, 0.011, PART.SOFT, at(side * 0.108, 0.0005, 0.0085).multiply(new THREE.Matrix4().makeRotationZ(side < 0 ? Math.PI : 0)))),
    ]),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const cluster = clusterPlace(fit);
  const vents = [[shape.half - 0.07, 0.1, 0.06], [0.148, 0.062, 0.052], [-0.15, 0.09, 0.056], [0.1 - shape.half, 0.13, 0.062]];
  // Long paddles, fixed to the column.
  const paddles = [-1, 1].map((side) => paddle(side, PART.CARBON, 1.35).applyMatrix4(moved(wheelPlace(fit), 0, -0.02, 0)));
  return {
    cabin: [
      ...dashboard(space, { band: PART.SUEDE, lower: PART.SUEDE }), ...hood(space, { cover: PART.SUEDE, outline: hexagonArch }), ...console(space), ...paddles,
      ...vents.flatMap(([x, width, height]) => hexVent(onBand(shape, x, 0.098), width, height)),
      plate(hexagon(CLUSTER.width + 0.05, CLUSTER.height + 0.016, 0.03), { depth: 0.02, bevel: 0.004, reach: 0.064 }, PART.GLOSS, cluster),
    ],
    wheel: steeringWheel(fit),
    displays: [
      displayFace({ ...CLUSTER, radius: 0.018, shows: DISPLAY.CLUSTER }, moved(cluster, 0, 0, 0.0006)),
      displayFace({ ...SCREEN, radius: 0.003, shows: DISPLAY.CENTRE }, moved(screenPlace(space), 0, 0, 0.0004)),
    ],
  };
}

/** One wide arc of revs with slanted wings beside it. */
function drawInstruments(ctx, { redline }) {
  const { x, y, radius, angleOf } = dialOn(DIAL);
  const colorAt = (rpm) => (rpm >= redline ? RED : WHITE);
  ctx.lineWidth = 12;
  for (const [from, to, color] of [[0, redline, '#5a3310'], [redline, LAST_RPM, RED]]) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius - 6, angleOf(from / LAST_RPM), angleOf(to / LAST_RPM));
    ctx.stroke();
  }
  drawScale(ctx, DIAL, { end: LAST_RPM, steps: [250, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 36, weight: 700, colorAt });
  write(ctx, 'mph', x, FACE.height * 0.84, 24, DIM);
  for (const side of [-1, 1]) {
    const across = (value) => x + side * value;
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(across(478), 74);
    ctx.lineTo(across(262), 74);
    ctx.lineTo(across(222), 208);
    ctx.lineTo(across(262), 342);
    ctx.lineTo(across(478), 342);
    ctx.stroke();
  }
  const rows = [[['OIL', '98°'], ['WATER', '90°'], ['BAR', '5.2']], [['CORSA', ''], ['ALA', 'on'], ['FUEL', '¾']]];
  rows.forEach((side, i) => side.forEach(([label, value], row) => {
    const left = i === 0 ? 46 : 784;
    write(ctx, label, left, 124 + 84 * row, 29, value ? DIM : AMBER, { weight: 600, align: 'left' });
    write(ctx, value, left + 194, 124 + 84 * row, 36, WHITE, { weight: 600, align: 'right' });
  }));
}

/** The middle screen without a song: the tabs, under the navigation. */
function drawTabs(ctx, { width, height }) {
  background(ctx, { width, height });
  ['NAV', 'MEDIA', 'CAR', 'TEL'].forEach((label, i) => write(ctx, label, width * (0.14 + 0.24 * i), height - 20, 20, i === 0 ? AMBER : DIM, { weight: 600 }));
}

export default Object.freeze({
  fit: {
    eye: [0.37, 0.93, 0.064],
    screen: { base: [0.715, 1.44], baseSide: [0.79, 0.75, 1.2], top: [1.035, 0.54], topSide: [0.57, 1.01, 0.47] },
    belt: [0.76, 0.765, 0.86],
    mirror: 0.07,
    dash: { y: 0.785, z: 0.66 },
    wheel: { at: [0.68, 0.47], radius: 0.178, lean: 0.42 },
    trim: 'CARBON',
    colors: { leather: '#141416', stitching: '#d8d8d4', accent: AMBER },
  },
  interior,
  badge: { width: 0.045, at: [0, 0.013, 0.0128] },
  dialRpm: LAST_RPM,
  face: {
    draw: drawInstruments,
    needle: { at: DIAL.at, radius: DIAL.share, sweep: DIAL.sweep, shows: 'revs', from: 0.58, to: 0.98, width: 0.02, color: '#ff4a22', hasBand: true },
    speed: { at: readoutAt(0.5, 0.27, 0.2) },
    gear: { at: readoutAt(0.5, 0.52, 0.36) },
  },
  centre: { ...SCREEN, navigation: ({ width, height }) => [0, 0, width, height - 36], draw: drawTabs },
});

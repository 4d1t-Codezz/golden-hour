import * as THREE from 'three';
import { DIM, FACE, WHITE, background, dialOn, drawScale, fillDisc, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, RIM, clusterPlace, dashboard, displayFace, hood, hub, key, lit, moved, onBand, paddle, range, rim, roundArch, roundKey, roundVent,
  shiftLight, spoke, turned, wheelPlace,
} from '../cockpitParts.js';
import { disc, plate, rectangle } from '../cockpitShapes.js';

// Ferrari 488 GTB: a yellow rev counter stands before two screens, the speed and the navigation on the left
// and the engine's gauges or the music on the right. Pods with their keys flank the wheel, which carries everything else:
// start button, manettino, indicators, shift lights. Round vents stand out of the dashboard, and the
// middle has neither screen nor console.

const DIAL = Object.freeze({ radius: 0.062, at: [0.753, 0.5], share: 0.5, sweep: [(Math.PI * 5) / 4, -Math.PI / 4] });
const SCREEN = Object.freeze({ width: 0.094, height: 0.08 });
// The left screen's part of the picture has the screen's own proportions.
const LEFT_WIDTH = (SCREEN.width / SCREEN.height) * FACE.height;
/** The part of the left screen that shows the navigation, metres high. */
const GUIDE_HEIGHT = 0.05;
const PICTURE_HEIGHT = SCREEN.height + GUIDE_HEIGHT;
const LAST_RPM = 10000;
const ROSSO = '#d3121b';

/** The three instruments: where each stands, seen from the driver. */
function instrumentPlaces(fit) {
  const middle = clusterPlace(fit);
  const beside = (side) => turned(moved(middle, side * 0.1125, -0.001, 0.004), -side * 0.16);
  return { dial: moved(middle, 0, 0.001, 0.022), left: beside(-1), right: beside(1) };
}

function instruments(fit) {
  const { dial, left, right } = instrumentPlaces(fit);
  const frame = (place) => plate(rectangle(SCREEN.width + 0.01, SCREEN.height + 0.01, 0.014), { depth: 0.016, bevel: 0.003, reach: 0.046 }, PART.GLOSS, moved(place, 0, 0, -0.0008));
  return [
    frame(left), frame(right),
    plate(disc(DIAL.radius + 0.0075, 48), { depth: 0.045, bevel: 0.003, hole: 0.0078 }, PART.CARBON, moved(dial, 0, 0, 0.007)),
    plate(disc(DIAL.radius + 0.0022, 48), { depth: 0.008, bevel: 0.0008, hole: 0.0026 }, PART.METAL, moved(dial, 0, 0, 0.0035)),
    plate(disc(DIAL.radius + 0.004, 20), { depth: 0.03, bevel: 0.001, reach: DIAL.radius }, PART.GLOSS, moved(dial, 0, 0, -0.001)),
  ];
}

/** A pod beside the wheel, turned toward the driver, with its keys and a knob. */
function pod(shape, x, side) {
  const place = turned(moved(onBand(shape, x, 0.103), 0, 0, 0.03), side * 0.42);
  return [
    plate(rectangle(0.08, 0.104, 0.024), { depth: 0.06, bevel: 0.01, crown: 0.002, reach: 0.04 }, PART.LEATHER, place),
    plate(rectangle(0.06, 0.082, 0.014), { depth: 0.004, bevel: 0.0015, reach: 0.03 }, PART.GLOSS, moved(place, 0, 0, 0.0025)),
    ...[-1, 1].flatMap((column) => [0.028, 0.013].map((y, row) => lit(column < 0 ? MARK.LINES : row, key(0.022, 0.0105, PART.SOFT, moved(place, column * 0.0135, y, 0.0045))))),
    lit(MARK.BAR, roundKey(0.0155, PART.SOFT, moved(place, 0, -0.018, 0.013), 0.012)),
    plate(disc(0.0162), { depth: 0.004, bevel: 0.0008, hole: 0.0018 }, PART.METAL, moved(place, 0, -0.018, 0.0055)),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.flatBottomed, cover: PART.LEATHER, top: PART.CARBON, marked: false });
  const LAMPS = 5;
  // On the side of the rim that faces the driver.
  const lamps = range(LAMPS, (t) => {
    const angle = Math.PI / 2 + 0.2 * (1 - 2 * t);
    return shiftLight(t, new THREE.Matrix4().makeTranslation(...place(angle, 0.001, 0.0152)).multiply(new THREE.Matrix4().makeRotationZ(angle - Math.PI / 2)));
  });
  const on = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
  const manettino = on(0.0885, -0.027, 0.0125);
  const start = on(-0.0885, -0.027, 0.0125);
  return [
    ...parts, ...lamps,
    ...spoke(place(0.1), 0.026, 0.021, PART.CARBON), ...spoke(place(Math.PI - 0.1), 0.026, 0.021, PART.CARBON),
    ...spoke(place(-Math.PI / 2 - 0.3), 0.014, 0.012, PART.CARBON), ...spoke(place(-Math.PI / 2 + 0.3), 0.014, 0.012, PART.CARBON),
    ...hub(),
    // The apron that carries the start button and the manettino on either side of the hub.
    plate(rectangle(0.224, 0.054, 0.026), { depth: 0.018, bevel: 0.005, crown: 0.001, reach: 0.027 }, PART.CARBON, on(0, -0.028, 0.0035)),
    plate(disc(0.0195), { depth: 0.01, bevel: 0.002, hole: 0.0036 }, PART.METAL, start),
    roundKey(0.0158, PART.RED, start, 0.008),
    plate(disc(0.0195), { depth: 0.01, bevel: 0.002, hole: 0.0036 }, PART.METAL, manettino),
    roundKey(0.0158, PART.GLOSS, manettino, 0.008),
    plate(rectangle(0.0085, 0.03, 0.003), { depth: 0.012, bevel: 0.002, reach: 0.004 }, PART.RED, moved(manettino, 0, 0, 0.0105).multiply(new THREE.Matrix4().makeRotationZ(-0.5))),
    ...[-1, 1].flatMap((side) => [
      // Indicators under the thumbs, and the lights, wipers and dampers over them.
      plate(rectangle(0.026, 0.026, 0.006), { depth: 0.006, bevel: 0.0018, crown: 0.0008, reach: 0.013 }, PART.GLOSS, on(side * 0.116, 0.016, 0.0062)),
      lit(MARK.ARROW, key(0.012, 0.012, PART.ACCENT, on(side * 0.117, 0.016, 0.008).multiply(new THREE.Matrix4().makeRotationZ(side < 0 ? Math.PI : 0)))),
      lit(MARK.RING, roundKey(0.0085, PART.SOFT, on(side * 0.076, 0.022, 0.0095))),
      roundKey(0.0065, side < 0 ? PART.ACCENT : PART.SOFT, on(side * 0.095, 0.0235, 0.0075)),
    ]),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const { dial, left, right } = instrumentPlaces(fit);
  const vents = [[shape.half - 0.042, 0.034], [-0.004, 0.042], [-0.1, 0.042], [0.06 - shape.half, 0.043]];
  // Fixed to the column, they stay where they are while the wheel turns.
  const paddles = [-1, 1].map((side) => paddle(side, PART.CARBON, 1.1).applyMatrix4(moved(wheelPlace(fit), 0, -0.04, 0)));
  const { radius, at: [dialX, dialY], share } = DIAL;
  const dialWidth = (2 * share * FACE.height) / FACE.width;
  return {
    cabin: [
      ...dashboard(space, { band: PART.CARBON }), ...hood(space, { cover: PART.LEATHER, outline: roundArch(0.72) }), ...instruments(fit),
      ...vents.flatMap(([x, size]) => roundVent(onBand(shape, x, 0.094), size, { proud: 0.022 })),
      ...pod(shape, 0.094, 1), ...pod(shape, 0.571, -1), ...paddles,
    ],
    wheel: steeringWheel(fit),
    displays: [
      displayFace({ ...SCREEN, radius: 0.01, shows: DISPLAY.CLUSTER, area: [0, 0, LEFT_WIDTH / FACE.width, 1] }, left),
      displayFace({ width: 2 * radius, height: 2 * radius, radius, shows: DISPLAY.CLUSTER, area: [dialX - dialWidth / 2, dialY - share, dialWidth, 2 * share] }, dial),
      displayFace({ width: SCREEN.width, height: GUIDE_HEIGHT, radius: 0.01, shows: DISPLAY.CENTRE, area: [0, SCREEN.height / PICTURE_HEIGHT, 1, GUIDE_HEIGHT / PICTURE_HEIGHT] },
        moved(left, 0, (GUIDE_HEIGHT - SCREEN.height) / 2, 0.0005)),
      displayFace({ ...SCREEN, radius: 0.01, shows: DISPLAY.CENTRE, area: [0, 0, 1, SCREEN.height / PICTURE_HEIGHT] }, right),
    ],
  };
}

function drawDial(ctx, { redline }) {
  const { x, y, radius, angleOf } = dialOn(DIAL);
  fillDisc(ctx, x, y, radius, '#e2ab00');
  ctx.strokeStyle = ROSSO;
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.arc(x, y, radius - 14, angleOf(redline / LAST_RPM), angleOf(1));
  ctx.stroke();
  drawScale(ctx, DIAL, { end: LAST_RPM, steps: [250, 500, 1000], figure: (rpm) => String(rpm / 1000), size: 44, weight: 700, colorAt: () => '#0a0a0a' });
  write(ctx, 'rpm x1000', x, y - radius * 0.34, 20, '#2a2000', { weight: 600 });
  fillDisc(ctx, x, y, 26, '#0c0c0d');
  // The window with the gear.
  ctx.fillStyle = '#060607';
  ctx.fillRect(x - 44, y + radius * 0.4, 88, 90);
}

/** The left screen: the speed; the navigation lies over the rest. */
const drawSpeed = (ctx) => write(ctx, 'mph', LEFT_WIDTH / 2 + 112, 94, 30, DIM, { align: 'left' });

/** The right screen without a song: what the engine's gauges say. */
function drawGauges(ctx, { width, height }) {
  background(ctx, { width, height });
  [['OIL', '98°', 0.55], ['WATER', '90°', 0.5], ['OIL BAR', '5.2', 0.65], ['FUEL', '¾', 0.75]].forEach(([label, value, share], i) => {
    const y = height * (0.17 + 0.21 * i);
    write(ctx, label, 22, y, 19, DIM, { align: 'left' });
    write(ctx, value, width - 22, y, 25, WHITE, { weight: 600, align: 'right' });
    ctx.fillStyle = '#222a33';
    ctx.fillRect(22, y + 17, width - 44, 5);
    ctx.fillStyle = '#e2ab00';
    ctx.fillRect(22, y + 17, (width - 44) * share, 5);
  });
}

const speedAt = readoutAt(LEFT_WIDTH / 2 / FACE.width, 0.81, 0.31);
const gearAt = readoutAt(DIAL.at[0], 0.192, 0.2);

export default Object.freeze({
  fit: {
    eye: [0.37, 1.003, -0.1],
    screen: { base: [0.78, 1.42], baseSide: [0.735, 0.775, 1.14], top: [1.125, 0.42], topSide: [0.55, 1.09, 0.36] },
    belt: [0.72, 0.815, 0.86],
    mirror: 0.01,
    dash: { y: 0.845, z: 0.56, hood: 0.2 },
    wheel: { at: [0.757, 0.34], radius: 0.178, lean: 0.4 },
    trim: 'CARBON',
    colors: { leather: '#38383b', second: '#7d1a14', stitching: '#c4161c', accent: '#f2c200' },
  },
  interior,
  dialRpm: LAST_RPM,
  face: {
    draw(ctx, car) {
      drawSpeed(ctx);
      drawDial(ctx, car);
    },
    needle: { at: DIAL.at, radius: DIAL.share, sweep: DIAL.sweep, shows: 'revs', from: 0.1, to: 0.86, width: 0.024, color: '#c40f16', hasBand: false },
    speed: { at: speedAt },
    gear: { at: gearAt },
  },
  badge: { width: 0.047, at: [0, 0.011, 0.0128] },
  centre: { width: SCREEN.width, height: PICTURE_HEIGHT, apart: GUIDE_HEIGHT, draw: drawGauges },
});

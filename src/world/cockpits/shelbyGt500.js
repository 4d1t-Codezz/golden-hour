import { DIM, FACE, RED, WHITE, background, drawTyres, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, MARK, clusterPlace, dashboard, displayFace, facing, hood, key, lit, moved, onBand, range, roundArch,
  roundKey, roundVent, slatVent, tipped, trimLine, vector,
} from '../cockpitParts.js';
import { oval, plate, rectangle, sweep } from '../cockpitShapes.js';

// Ford Mustang Shelby GT500: two brows like the first Mustang's, one over a wide screen with the instruments and
// one before the passenger, carbon between them, and a middle tower with three round vents, the screen, the
// radio's knobs and a row of toggles.

const CLUSTER = Object.freeze({ width: 0.276, height: (0.276 * FACE.height) / FACE.width });
const SCREEN = Object.freeze({ width: 0.182, height: 0.103 });
// The driver's right hand covers this much of the screen's left edge, in metres.
const HIDDEN = 0.028;
// Top, middle and lower part of the tower, metres above its middle.
const TOWER = Object.freeze({ vents: 0.122, screen: 0.034, radio: -0.044, climate: -0.078, toggles: -0.112 });
const BAR = Object.freeze([0.05, 0.835, 0.9, 0.1]);
const BLUE = '#4f8fe0';

const instrumentPlace = (fit) => moved(clusterPlace(fit), 0, 0.004, 0);
/** The tower's face, upright and turned a little toward the driver. */
const towerPlace = ({ fit: { dash }, shape }) => facing([0, dash.y - 0.142, shape.edge(0) - 0.022], 0.12, -0.04);

function tower(space) {
  const place = towerPlace(space);
  const knob = (x, y, radius, mark) => [
    roundKey(radius, PART.METAL, moved(place, x, y, 0.012), 0.012),
    lit(mark, roundKey(radius - 0.003, PART.SOFT, moved(place, x, y, 0.0135), 0.012)),
  ];
  return [
    plate(rectangle(0.246, 0.31, 0.022), { depth: 0.08, bevel: 0.007, crown: 0.002, reach: 0.12 }, PART.SOFT, place),
    ...[-0.076, 0, 0.076].flatMap((x) => roundVent(moved(place, x, TOWER.vents, 0.002), 0.0305, { proud: 0.004, barrel: PART.METAL })),
    // Screen and radio share one frame.
    plate(rectangle(SCREEN.width + 0.034, 0.158, 0.012), { depth: 0.006, bevel: 0.002, reach: 0.078 }, PART.METAL, moved(place, 0, 0.008, 0.004)),
    plate(rectangle(SCREEN.width + 0.024, 0.148, 0.009), { depth: 0.006, bevel: 0.0014, reach: 0.073 }, PART.GLOSS, moved(place, 0, 0.008, 0.0052)),
    ...knob(-0.082, TOWER.radio, 0.0125, MARK.RING), ...knob(0.082, TOWER.radio, 0.0125, MARK.ARROW),
    ...range(5, (t, i) => lit(i % 4, key(0.0225, 0.0115, PART.SOFT, moved(place, 0.1 * (t - 0.5), TOWER.radio, 0.0076)))),
    ...range(7, (t, i) => lit(i % 4, key(0.0235, 0.013, PART.SOFT, moved(place, 0.17 * (t - 0.5), TOWER.climate, 0.0046)))),
    // The start button and four toggles that flip like in an aeroplane.
    roundKey(0.0115, PART.RED, moved(place, 0.082, TOWER.toggles, 0.006), 0.01),
    ...range(4, (t) => key(0.017, 0.022, PART.METAL, moved(place, 0.035 - 0.108 * t, TOWER.toggles, 0.0085).multiply(tipped(-0.3)))),
  ];
}

/** The passenger's brow: the crest over the carbon that answers the hood on the driver's side. */
function brow({ shape }) {
  const from = -0.135;
  const path = range(28, (t) => from + (0.03 - shape.half - from) * t).map((x) => vector(x, shape.top(x) + 0.002, shape.edge(x) + 0.03));
  return sweep(path, (t) => oval(0.026, 0.017 * Math.sqrt(Math.sin(Math.PI * Math.min(Math.max(t, 0.02), 0.98))) + 0.002, 14), PART.LEATHER, vector(0, 0, 1));
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const cluster = instrumentPlace(fit);
  const vent = { slats: 3 };
  return {
    cabin: [
      ...dashboard(space, { band: PART.CARBON }), ...hood(space, { outline: roundArch(0.5) }), brow(space),
      plate(rectangle(CLUSTER.width + 0.016, CLUSTER.height + 0.014, 0.012), { depth: 0.02, bevel: 0.002, reach: 0.06 }, PART.GLOSS, moved(cluster, 0, 0, -0.0008)),
      ...tower(space), ...trimLine(space, 0.057), ...trimLine(space, 0.146),
      ...slatVent(onBand(shape, shape.half - 0.07, 0.096), 0.1, 0.05, vent), ...slatVent(onBand(shape, 0.075 - shape.half, 0.096), 0.11, 0.05, vent),
    ],
    displays: [
      displayFace({ ...CLUSTER, radius: 0.008, shows: DISPLAY.CLUSTER }, moved(cluster, 0, 0, 0.0004)),
      displayFace({ ...SCREEN, radius: 0.004, shows: DISPLAY.CENTRE }, moved(towerPlace(space), 0, TOWER.screen, 0.0058)),
    ],
  };
}

/** The view for the track: revs across the top, the gear in the middle between speed and tyres. */
function drawInstruments(ctx, { redline, dialRpm }) {
  const [left, bottom, width, height] = [BAR[0] * FACE.width, BAR[1] * FACE.height, BAR[2] * FACE.width, BAR[3] * FACE.height];
  const top = FACE.height - bottom - height;
  const at = (rpm) => left + (width * rpm) / dialRpm;
  ctx.fillStyle = '#131920';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#54150f';
  ctx.fillRect(at(redline), top, at(dialRpm) - at(redline), height);
  for (let rpm = 0; rpm <= dialRpm; rpm += 500) {
    const isLarge = rpm % 1000 === 0;
    const color = rpm >= redline ? RED : WHITE;
    ctx.fillStyle = color;
    ctx.fillRect(at(rpm) - 1.5, top + height, 3, isLarge ? 16 : 9);
    if (isLarge) write(ctx, String(rpm / 1000), at(rpm), top + height + 38, 36, color, { weight: 600 });
  }
  // The gear's frame, two lines that lean outward.
  ctx.strokeStyle = BLUE;
  ctx.lineWidth = 5;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(FACE.width / 2 + side * 92, 330);
    ctx.lineTo(FACE.width / 2 + side * 116, 160);
    ctx.stroke();
  }
  write(ctx, 'mph', 230, 322, 32, DIM);
  write(ctx, 'TRACK', FACE.width / 2, 384, 26, BLUE, { weight: 600 });
  drawTyres(ctx, 772, 238, 0.86, { tyre: BLUE, pressures: [32, 32, 31, 31] });
}

/** The middle screen without a song: the gauges a Shelby adds, under the navigation. */
function drawGauges(ctx, { width, height }) {
  background(ctx, { width, height });
  const left = (width * HIDDEN) / SCREEN.width;
  [['BOOST', '12 psi'], ['OIL', '212°'], ['AIR', '68°'], ['FUEL', '¾']].forEach(([label, value], i) => {
    const x = left + (width - left) * (0.125 + 0.25 * i);
    write(ctx, label, x, height - 36, 15, DIM, { weight: 600 });
    write(ctx, value, x, height - 17, 20, WHITE, { weight: 600 });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.363, 1.115, -0.3],
    screen: { base: [0.961, 0.754], baseSide: [0.66, 0.957, 0.605], top: [1.268, 0.14], topSide: [0.6, 1.24, 0.1] },
    belt: [0.78, 0.95, 0.96],
    mirror: 0.02,
    dash: { y: 0.955, z: 0.37 },
    wheel: { at: [0.859, 0.178], radius: 0.185, lean: 0.3 },
    trim: 'CARBON',
    colors: { leather: '#17181a', second: '#4a4d54', stitching: '#c9ccd1', accent: '#2f6fd0', light: '#4a7fd6' },
  },
  interior,
  wheel: 'ford-mustang-gt500-wheel.glb',
  badge: { width: 0.052, at: [0, -0.019, 0.0075] },
  face: {
    draw: drawInstruments,
    bar: BAR,
    speed: { at: readoutAt(230 / FACE.width, 0.47, 0.4) },
    gear: { at: readoutAt(0.5, 0.48, 0.42) },
  },
  centre: { ...SCREEN, hidden: HIDDEN, navigation: ({ width, height }) => [(width * HIDDEN) / SCREEN.width, 10, width * (1 - HIDDEN / SCREEN.width) - 10, height - 60], draw: drawGauges },
});

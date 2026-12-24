import * as THREE from 'three';
import { DIM, FACE, WHITE, background, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, RIM, at, clusterPlace, dashboard, displayFace, facing, hood, hub, moved, onBand, paddle, range, rim, roundKey, roundedSection,
  slatVent, spoke, vector,
} from '../cockpitParts.js';
import { disc, oval, plate, rectangle, sweep } from '../cockpitShapes.js';

// Bugatti Chiron: a mechanical speedometer to 310 mph between two small screens, and no screen in the
// middle. Instead a narrow aluminium spine with four round knobs runs down between the seats, edged by the
// line of light that comes over the roof: together the C of the car's flank. Dark leather above, cognac below.

const DIAL = Object.freeze({ radius: 0.0615, at: [0.753, 0.5], share: 0.5, sweep: [(Math.PI * 5) / 4, -Math.PI / 4] });
const LAST_MPH = 310;
const SCREEN = Object.freeze({ width: 0.09, height: 0.084 });
// The left screen's part of the picture has the screen's own proportions.
const LEFT_WIDTH = (SCREEN.width / SCREEN.height) * FACE.height;
const REV_BAR = Object.freeze([0.03, 0.78, LEFT_WIDTH / FACE.width - 0.06, 0.1]);
const BLUE = '#5aa9ea';

const turned = (place, yaw) => place.clone().multiply(new THREE.Matrix4().makeRotationY(yaw));

function instrumentPlaces(fit) {
  const middle = clusterPlace(fit);
  const beside = (side) => turned(moved(middle, side * 0.114, -0.001, 0.004), -side * 0.14);
  return { dial: moved(middle, 0, 0, 0.018), left: beside(-1), right: beside(1) };
}

function instruments(fit) {
  const { dial, left, right } = instrumentPlaces(fit);
  const frame = (place) => [
    plate(rectangle(SCREEN.width + 0.011, SCREEN.height + 0.011, 0.024), { depth: 0.016, bevel: 0.003, reach: 0.046 }, PART.GLOSS, moved(place, 0, 0, -0.0008)),
    plate(rectangle(SCREEN.width + 0.014, SCREEN.height + 0.014, 0.025), { depth: 0.006, bevel: 0.0008, hole: 0.0022 }, PART.METAL, moved(place, 0, 0, 0.0012)),
  ];
  return [
    ...frame(left), ...frame(right),
    // Turned from solid aluminium, like a watch.
    plate(disc(DIAL.radius + 0.0085, 48), { depth: 0.04, bevel: 0.0035, hole: 0.0088 }, PART.METAL, moved(dial, 0, 0, 0.0075)),
    plate(disc(DIAL.radius + 0.004, 32), { depth: 0.03, bevel: 0.001, reach: DIAL.radius }, PART.GLOSS, moved(dial, 0, 0, -0.001)),
  ];
}

/** The spine down the middle of the dashboard with its knobs, and the line of light along it and the roof. */
function spine({ fit: { dash, screen }, shape }) {
  const z = shape.edge(0);
  const curve = new THREE.CatmullRomCurve3(
    [[0.004, 0.2], [0.009, 0.07], [-0.002, -0.004], [-0.035, -0.024], [-0.12, -0.034], [-0.2, -0.046], [-0.29, -0.078], [-0.38, -0.15]]
      .map(([up, along]) => vector(0, dash.y + up, z + along)));
  const path = curve.getPoints(44);
  const out = vector(0, 0.45, -1);
  const alongside = (side) => path.map(({ x, y, z: depth }) => vector(x + side * 0.0475, y, depth - 0.002));
  const knob = (drop) => {
    const { y, z: depth } = path.find((point) => point.y < dash.y - drop);
    const place = facing([0, y, depth - 0.012], 0.1);
    return [
      plate(disc(0.0235, 32), { depth: 0.022, bevel: 0.0022, hole: 0.0052 }, PART.METAL, moved(place, 0, 0, 0.017)),
      plate(disc(0.0188, 28), { depth: 0.01, bevel: 0.001, crown: 0.0012, reach: 0.0188 }, PART.GLOSS, moved(place, 0, 0, 0.0145)),
      plate(rectangle(0.011, 0.0022, 0.001), { depth: 0.002, bevel: 0.0004, reach: 0.001 }, PART.LIGHT, moved(place, 0, 0.0035, 0.0172)),
    ];
  };
  const [roofY, roofZ] = screen.top;
  return [
    sweep(path, () => roundedSection(0.012, 0.045), PART.METAL, out),
    ...[-1, 1].map((side) => sweep(alongside(side), () => oval(0.0022, 0.0018, 8), PART.LIGHT, out)),
    ...[0.062, 0.121, 0.18, 0.239].flatMap(knob),
    sweep(range(12, (t) => vector(0, roofY - 0.012 + 0.044 * THREE.MathUtils.smoothstep(t, 0, 0.5), roofZ - 0.012 - 0.6 * t)), () => oval(0.003, 0.004, 8), PART.LIGHT, vector(0, -1, 0)),
  ];
}

function steeringWheel({ wheel }) {
  const { place, parts } = rim({ radius: wheel.radius, outline: RIM.flatBottomed, cover: PART.LEATHER, marked: false });
  // The middle takes up the shape of the radiator grille.
  const horseshoe = range(30, (t) => {
    const angle = THREE.MathUtils.lerp(-0.36, 1.36, t) * Math.PI;
    return vector(0.036 * Math.cos(angle), 0.041 * Math.sin(angle) + 0.002, 0.0088);
  });
  return [
    ...parts,
    ...[0.08, Math.PI - 0.08].flatMap((angle) => spoke(place(angle), 0.027, 0.02, PART.METAL)),
    ...[-0.42, 0.42].flatMap((off) => spoke(place(off - Math.PI / 2), 0.015, 0.012, PART.METAL)),
    ...hub(),
    sweep(horseshoe, () => oval(0.0028, 0.0026, 10), PART.METAL, vector(0, 0, 1)),
    ...[-1, 1].flatMap((side) => {
      // The engine starts on the left; the key on the right is for a standing start.
      const blue = at(side * 0.106, 0.011, 0.0095);
      return [
        plate(disc(0.0165), { depth: 0.014, bevel: 0.002, hole: 0.003 }, PART.METAL, blue),
        roundKey(0.0135, PART.ACCENT, blue, 0.008),
        plate(disc(0.0125), { depth: 0.012, bevel: 0.002, crown: 0.001, reach: 0.0125 }, PART.METAL, at(side * 0.092, -0.03, 0.013)),
        roundKey(0.0062, PART.SOFT, at(side * 0.079, 0.013, 0.0072)),
        paddle(side, PART.METAL, 0.9),
      ];
    }),
  ];
}

/** interior(space) of cockpits/index.js. */
function interior(space) {
  const { fit, shape } = space;
  const { dial, left, right } = instrumentPlaces(fit);
  const { radius, at: [dialX, dialY], share } = DIAL;
  const dialWidth = (2 * share * FACE.height) / FACE.width;
  const vents = [[shape.half - 0.075, 0.105], [0.112, 0.1], [-0.12, 0.115], [0.09 - shape.half, 0.13]];
  return {
    cabin: [
      ...dashboard(space, { band: PART.SECOND, lower: PART.SECOND }), ...hood(space, { square: 0.8 }), ...instruments(fit), ...spine(space),
      ...vents.flatMap(([x, width]) => slatVent(onBand(shape, x, 0.09), width, 0.034, { slats: 2 })),
    ],
    wheel: steeringWheel(fit),
    displays: [
      displayFace({ ...SCREEN, radius: 0.02, shows: DISPLAY.CLUSTER, area: [0, 0, LEFT_WIDTH / FACE.width, 1] }, left),
      displayFace({ width: 2 * radius, height: 2 * radius, radius, shows: DISPLAY.CLUSTER, area: [dialX - dialWidth / 2, dialY - share, dialWidth, 2 * share] }, dial),
      displayFace({ ...SCREEN, radius: 0.02, shows: DISPLAY.CENTRE }, right),
    ],
  };
}

function drawSpeedometer(ctx) {
  const [x, y, radius] = [DIAL.at[0] * FACE.width, (1 - DIAL.at[1]) * FACE.height, DIAL.share * FACE.height];
  const [from, to] = DIAL.sweep;
  ctx.fillStyle = '#0b0c0f';
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  for (let mph = 0; mph <= LAST_MPH; mph += 5) {
    const angle = -(from + ((to - from) * mph) / LAST_MPH);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const major = mph % 50 === 0 || mph === LAST_MPH;
    ctx.strokeStyle = mph === LAST_MPH ? BLUE : WHITE;
    ctx.lineWidth = major ? 6 : 2.5;
    const inner = radius - (major ? 36 : mph % 10 === 0 ? 26 : 18);
    ctx.beginPath();
    ctx.moveTo(x + cos * (radius - 8), y + sin * (radius - 8));
    ctx.lineTo(x + cos * inner, y + sin * inner);
    ctx.stroke();
    if (mph % 50 === 0) write(ctx, String(mph), x + cos * (radius - 66), y + sin * (radius - 62), 38, WHITE, { weight: 600 });
  }
  write(ctx, 'mph', x, y - radius * 0.32, 24, DIM);
  ctx.fillStyle = '#c9ced4';
  ctx.beginPath();
  ctx.arc(x, y, 20, 0, Math.PI * 2);
  ctx.fill();
}

/** The left screen: revs over the speed in figures. */
function drawEngine(ctx, { redline, dialRpm }) {
  const [left, bottom, width, height] = [REV_BAR[0] * FACE.width, REV_BAR[1] * FACE.height, REV_BAR[2] * FACE.width, REV_BAR[3] * FACE.height];
  const top = FACE.height - bottom - height;
  ctx.fillStyle = '#151a20';
  ctx.fillRect(left, top, width, height);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(left + (width * redline) / dialRpm, top, width * (1 - redline / dialRpm), height);
  for (let rpm = 0; rpm <= dialRpm; rpm += 1000) write(ctx, String(rpm / 1000), left + (width * rpm) / dialRpm, top + height + 26, 28, DIM);
  write(ctx, 'mph', LEFT_WIDTH / 2, 284, 30, DIM);
  write(ctx, 'OIL 98°', left, 350, 32, WHITE, { align: 'left' });
  write(ctx, '16.8 psi', left + width, 350, 32, WHITE, { align: 'right' });
}

/** The right screen without a song: the trip. */
function drawTrip(ctx, { width, height }) {
  background(ctx, { width, height });
  write(ctx, 'TRIP', width / 2, height * 0.15, 20, BLUE, { weight: 600 });
  [['Range', '214 mi'], ['Fuel', '¾'], ['Tyres', '39 psi']].forEach(([label, value], i) => {
    const y = height * (0.36 + 0.21 * i);
    write(ctx, label, 24, y, 21, DIM, { align: 'left' });
    write(ctx, value, width - 24, y, 24, WHITE, { weight: 600, align: 'right' });
  });
}

export default Object.freeze({
  fit: {
    eye: [0.37, 1.04, 0.03],
    screen: { base: [0.855, 1.28], baseSide: [0.735, 0.87, 0.94], top: [1.145, 0.47], topSide: [0.6, 1.1, 0.44] },
    belt: [0.8, 0.87, 0.875],
    mirror: 0.01,
    dash: { y: 0.9, z: 0.6, hood: 0.195 },
    wheel: { at: [0.803, 0.4], radius: 0.178, lean: 0.4 },
    trim: 'SECOND',
    colors: { leather: '#19181a', second: '#8a4b26', stitching: '#c98a55', accent: '#3f8fd6' },
  },
  interior,
  face: {
    draw(ctx, car) {
      drawEngine(ctx, car);
      drawSpeedometer(ctx);
    },
    needle: { at: DIAL.at, radius: DIAL.share, sweep: DIAL.sweep, shows: 'mph', end: LAST_MPH, from: 0.08, to: 0.86, width: 0.018, color: '#ff4a30', hasBand: false },
    bar: REV_BAR,
    speed: { at: readoutAt(LEFT_WIDTH / 2 / FACE.width, 0.46, 0.3) },
    gear: { at: readoutAt(DIAL.at[0], 0.2, 0.2) },
  },
  centre: { ...SCREEN, draw: drawTrip },
});

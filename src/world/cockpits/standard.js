import * as THREE from 'three';
import { DIM, FACE, RED, WHITE, background, gauge, readoutAt, write } from '../cockpitDisplays.js';
import {
  COCKPIT_PART as PART, DISPLAY, at, clusterPlace, dashboard, displayFace, emblem, facing, hood, hub, key, moved, onBand, paddle, range, rim, roundVent, slatVent,
  spoke, vector,
} from '../cockpitParts.js';
import { disc, oval, plate, rectangle, sheet, sweep } from '../cockpitShapes.js';

// The interior of the cars that have none of their own yet: a dashboard, wheel and instruments that suit
// any of them. A car leaves this file as soon as its module composes what the real one has.

const { lerp, smoothstep } = THREE.MathUtils;
const CLUSTER = Object.freeze({ width: 0.29, height: 0.118 });

/** The screen in the middle of the dashboard: it stands on it, lies in it, or runs down the centre stack. */
export const CENTRE_SCREENS = Object.freeze({
  tablet: { width: 0.235, height: 0.118, place: ({ fit: { dash }, shape }) => facing([0.005, dash.y + 0.012, shape.edge(0) - 0.028], 0.12, 0.16) },
  flush: { width: 0.225, height: 0.098, place: ({ fit: { dash }, shape }) => facing([0, dash.y - 0.1, shape.edge(0) + 0.002], 0.05, 0.06) },
  portrait: { width: 0.142, height: 0.205, place: ({ fit: { dash }, shape }) => facing([0, dash.y - 0.105, shape.edge(0) - 0.032], 0.2, 0.12) },
});

function vents(shape, kind, screen) {
  const left = onBand(shape, shape.half - 0.075);
  const right = onBand(shape, 0.065 - shape.half);
  const middle = [onBand(shape, 0.078), onBand(shape, -0.078)];
  if (kind === 'round') return [left, ...middle, right].flatMap((place) => roundVent(place, 0.04));
  // A screen in the middle of the band leaves the vents there no room.
  const free = screen === CENTRE_SCREENS.flush ? [] : middle;
  return [...slatVent(left, 0.1, 0.062), ...free.flatMap((place) => slatVent(place, 0.13, 0.058)), ...slatVent(right, 0.15, 0.062)];
}

/** The panel under the middle of the dashboard, with its keys and two knobs. */
function centreStack({ fit, shape, viewer }) {
  const { y } = fit.dash;
  const z = shape.edge(0);
  const rows = [[0.03, 0.15], [-0.012, 0.153], [-0.03, 0.163], [-0.037, 0.18], [-0.04, 0.215], [-0.048, 0.26], [-0.07, 0.32], [-0.11, 0.37], [-0.17, 0.41]];
  const parts = [sheet(range(15, (t) => {
    const x = lerp(0.135, -0.135, t);
    return rows.map(([dz, drop]) => [x, y - drop, z + dz + 0.05 * smoothstep(Math.abs(x), 0.105, 0.135)]);
  }), PART.GLOSS, { viewer })];
  const CONTROLS = 0.205;
  const front = z - 0.0395;
  for (const side of [-1, 1]) {
    // The metal edges that run down into the console, and a knob beside the buttons.
    parts.push(
      sweep(rows.slice(2).map(([dz, drop]) => vector(side * 0.118, y - drop, z + dz + 0.004)), () => oval(0.004, 0.003, 8), PART.METAL, vector(0, 0.3, -1)),
      plate(disc(0.0165), { depth: 0.02, bevel: 0.0022, crown: 0.0005, reach: 0.0165 }, PART.METAL, moved(facing([side * 0.086, y - CONTROLS, front], 0.1), 0, 0, 0.018)),
    );
  }
  for (let i = -2; i <= 2; i++) {
    parts.push(plate(rectangle(0.0225, 0.016, 0.003), { depth: 0.006, bevel: 0.0016, reach: 0.008 }, i === 0 ? PART.ACCENT : PART.SOFT,
      facing([i * 0.0255, y - CONTROLS, front - 0.004], 0.1)));
  }
  return parts;
}

/** Buttons and a dial within the thumb's reach, and the shift paddle behind the rim. */
function controls(side, paddlePart) {
  const pod = at(side * 0.0925, 0, 0.0015).multiply(new THREE.Matrix4().makeRotationY(-side * 0.16));
  return [
    plate(rectangle(0.047, 0.052, 0.012), { depth: 0.012, bevel: 0.003, crown: 0.001, reach: 0.0235 }, PART.GLOSS, moved(pod, 0, 0.002, 0)),
    ...[[-0.0105, 0.0155, 0.0175, 0.012], [0.0105, 0.0155, 0.0175, 0.012], [0, -0.0015, 0.0385, 0.011]].map(([x, y, width, height]) =>
      key(width, height, PART.SOFT, moved(pod, x, y, 0.0036))),
    plate(disc(0.0068, 18), { depth: 0.006, bevel: 0.0012, reach: 0.0068 }, side < 0 ? PART.METAL : PART.ACCENT, moved(pod, 0, -0.0155, 0.0062)),
    paddle(side, paddlePart),
  ];
}

function steeringWheel({ wheel }, { outline, cover, lowerSpokes, trim }) {
  const { place, parts } = rim({ radius: wheel.radius, outline, cover });
  const [atHub, atRim] = lowerSpokes.length > 1 ? [0.014, 0.011] : [0.03, 0.02];
  return [
    ...parts, ...spoke(place(-0.06), 0.036, 0.021, PART.GLOSS), ...spoke(place(Math.PI + 0.06), 0.036, 0.021, PART.GLOSS),
    ...lowerSpokes.flatMap((off) => spoke(place(off - Math.PI / 2), atHub, atRim, PART.METAL)),
    ...hub(), ...emblem(), ...controls(-1, trim), ...controls(1, trim),
  ];
}

/**
 * Makes interior(space) for a car. outline (RIM) and cover (PART) of the wheel's rim; lowerSpokes: their
 * angles from straight down; screen: one of CENTRE_SCREENS; ventKind: 'round' or 'slats'; trim (PART) of
 * the band across the dashboard and of the shift paddles.
 */
export const standardInterior = ({ outline, cover, lowerSpokes = [0], screen, ventKind, trim }) => (space) => {
  const { fit, shape } = space;
  const cluster = clusterPlace(fit);
  const screenPlace = screen.place(space);
  return {
    cabin: [
      ...dashboard(space, { band: trim }), ...hood(space), ...vents(shape, ventKind, screen), ...centreStack(space),
      plate(rectangle(CLUSTER.width + 0.018, CLUSTER.height + 0.018, 0.02), { depth: 0.02, bevel: 0.004, reach: 0.06 }, PART.GLOSS, cluster),
      plate(rectangle(screen.width + 0.014, screen.height + 0.014, 0.009), { depth: 0.012, bevel: 0.0025, reach: screen.height / 2 }, PART.GLOSS, moved(screenPlace, 0, 0, -0.0006)),
    ],
    wheel: steeringWheel(fit, { outline, cover, lowerSpokes, trim }),
    displays: [
      displayFace({ ...CLUSTER, radius: 0.014, shows: DISPLAY.CLUSTER }, moved(cluster, 0, 0, 0.0006)),
      displayFace({ width: screen.width, height: screen.height, radius: 0.005, shows: DISPLAY.CENTRE }, moved(screenPlace, 0, 0, 0.0008)),
    ],
  };
};

// ---------------------------------------------------------------------------------------------
// Faces

const DIAL = Object.freeze({ at: [0.5, 0.5], radius: 0.455, sweep: [(Math.PI * 5) / 4, -Math.PI / 4] });
const BAR = Object.freeze([0.05, 0.8, 0.9, 0.11]);

// Upper end of the small gauges, clear of the figures of the rev counter.
const DIAL_GAUGES = 150;
const BAR_GAUGES = 206;

function drawDial(ctx, { redline, dialRpm, accent }) {
  const { at: [cx, cy], radius: share, sweep: [from, to] } = DIAL;
  const [x, y, radius] = [cx * FACE.width, (1 - cy) * FACE.height, share * FACE.height];
  const angleOf = (rpm) => -(from + (to - from) * (rpm / dialRpm));
  const arc = (r, start, end, width, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(x, y, r, angleOf(start), angleOf(end));
    ctx.stroke();
  };
  arc(radius - 3, 0, dialRpm, 4, accent);
  arc(radius - 14, redline, dialRpm, 16, RED);
  for (let rpm = 0; rpm <= dialRpm; rpm += 250) {
    const major = rpm % 1000 === 0;
    const angle = angleOf(rpm);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    ctx.strokeStyle = rpm >= redline ? RED : WHITE;
    ctx.lineWidth = major ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(x + cos * (radius - 8), y + sin * (radius - 8));
    ctx.lineTo(x + cos * (radius - (major ? 30 : 19)), y + sin * (radius - (major ? 30 : 19)));
    ctx.stroke();
    if (major) write(ctx, String(rpm / 1000), x + cos * (radius - 52), y + sin * (radius - 52), 32, rpm >= redline ? RED : WHITE, { weight: 600 });
  }
  write(ctx, 'rpm ×1000', x, y + radius * 0.8, 20, DIM);
  write(ctx, 'mph', x + 61, FACE.height * 0.69, 23, DIM, { align: 'left' });
  gauge(ctx, FACE.width * 0.09, DIAL_GAUGES, 'FUEL', '¾', 0.75, accent);
  gauge(ctx, FACE.width * 0.18, DIAL_GAUGES, 'OIL', '98°', 0.55, accent);
  gauge(ctx, FACE.width * 0.82, DIAL_GAUGES, 'WATER', '90°', 0.5, accent);
  gauge(ctx, FACE.width * 0.91, DIAL_GAUGES, 'BAR', '5.2', 0.65, accent);
}

function drawBar(ctx, { redline, dialRpm, accent }) {
  const [left, bottom, width, height] = BAR;
  const [x, y, w, h] = [left * FACE.width, (1 - bottom - height) * FACE.height, width * FACE.width, height * FACE.height];
  ctx.fillStyle = '#151a20';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(x + (w * redline) / dialRpm, y, w * (1 - redline / dialRpm), h);
  for (let rpm = 0; rpm <= dialRpm; rpm += 1000) {
    const at = x + (w * rpm) / dialRpm;
    ctx.fillStyle = rpm >= redline ? RED : WHITE;
    ctx.fillRect(at - 1.5, y + h + 5, 3, 10);
    write(ctx, String(rpm / 1000), at, y + h + 32, 26, rpm >= redline ? RED : WHITE, { weight: 600 });
  }
  write(ctx, 'gear', FACE.width / 2 + 61, FACE.height * 0.79, 23, DIM, { align: 'left' });
  gauge(ctx, FACE.width * 0.1, BAR_GAUGES, 'FUEL', '¾', 0.75, accent);
  gauge(ctx, FACE.width * 0.21, BAR_GAUGES, 'OIL', '98°', 0.55, accent);
  gauge(ctx, FACE.width * 0.79, BAR_GAUGES, 'WATER', '90°', 0.5, accent);
  gauge(ctx, FACE.width * 0.9, BAR_GAUGES, 'BAR', '5.2', 0.65, accent);
}

/** A page with the car seen from above and its tyre pressures. */
export function drawTyrePage(ctx, { width, height }, { label, accent }) {
  background(ctx, { width, height });
  write(ctx, label, 24, 34, 28, WHITE, { weight: 600, align: 'left' });
  write(ctx, 'psi', width - 24, 34, 22, DIM, { align: 'right' });
  ctx.fillStyle = accent;
  ctx.fillRect(24, 58, width - 48, 3);
  const size = Math.min((height - 90) / 372, 1);
  const [x, y] = [width / 2, (height + 62) / 2];
  const outline = (scale) => {
    ctx.beginPath();
    ctx.moveTo(x - 46 * scale, y - 168 * scale);
    ctx.bezierCurveTo(x - 20 * scale, y - 186 * scale, x + 20 * scale, y - 186 * scale, x + 46 * scale, y - 168 * scale);
    ctx.bezierCurveTo(x + 84 * scale, y - 140 * scale, x + 70 * scale, y - 50 * scale, x + 74 * scale, y);
    ctx.bezierCurveTo(x + 92 * scale, y + 70 * scale, x + 84 * scale, y + 140 * scale, x + 64 * scale, y + 168 * scale);
    ctx.bezierCurveTo(x + 30 * scale, y + 178 * scale, x - 30 * scale, y + 178 * scale, x - 64 * scale, y + 168 * scale);
    ctx.bezierCurveTo(x - 84 * scale, y + 140 * scale, x - 92 * scale, y + 70 * scale, x - 74 * scale, y);
    ctx.bezierCurveTo(x - 70 * scale, y - 50 * scale, x - 84 * scale, y - 140 * scale, x - 46 * scale, y - 168 * scale);
    ctx.closePath();
  };
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#aab4bf';
  outline(size);
  ctx.fillStyle = '#141a21';
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#06080a';
  ctx.beginPath();
  ctx.ellipse(x, y + 14 * size, 48 * size, 86 * size, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const [side, end, pressure] of [[-1, -1, 32], [1, -1, 32], [-1, 1, 34], [1, 1, 34]]) {
    ctx.fillStyle = accent;
    const [tyreX, tyreY] = [x + side * 84 * size, y + end * 104 * size];
    ctx.fillRect(tyreX - 7 * size, tyreY - 28 * size, 14 * size, 56 * size);
    write(ctx, String(pressure), tyreX + side * 56, tyreY, 44, WHITE, { weight: 600 });
  }
}

/** A round rev counter between small gauges. */
export const DIAL_FACE = Object.freeze({
  draw: drawDial,
  needle: { ...DIAL, shows: 'revs', from: 0.62, to: 1, width: 0.018, color: '#ff553a', hasBand: true },
  speed: { at: readoutAt(0.5, 0.31, 0.168) },
  gear: { at: readoutAt(0.5, 0.552, 0.363) },
});

/** A flat screen with a rev bar over the speed. */
export const BAR_FACE = Object.freeze({
  draw: drawBar,
  bar: BAR,
  speed: { at: readoutAt(0.5, 0.474, 0.397) },
  gear: { at: readoutAt(0.5, 0.21, 0.183) },
});

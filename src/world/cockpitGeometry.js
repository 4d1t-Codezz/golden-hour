import * as THREE from 'three';
import { screenBaseAt } from './cockpitFits.js';
import { disc, merge, oval, plate, rectangle, sheet, stitches, sweep } from './cockpitShapes.js';

// One cockpit, shaped to each car by its entry in cockpitFits.js: dashboard with instrument hood and
// vents, centre stack, door tops, windscreen pillars, roof edge with sun visors, rear-view mirror and
// steering wheel. Only what the driver can see is built: nothing below the knees or behind the seat.

/** What a surface is made of; cockpit.js draws each. */
export const COCKPIT_PART = Object.freeze({
  SOFT: 0, // grained plastic
  LEATHER: 1,
  SUEDE: 2,
  CARBON: 3,
  METAL: 4, // brushed aluminium
  GLOSS: 5, // black lacquer
  STITCHING: 6,
  HOLLOW: 7, // openings that let no light back out
  ACCENT: 8,
  LINING: 9, // grey cloth of the roof and the pillars
});
const PART = COCKPIT_PART;
/** What each face of the displays shows. */
export const DISPLAY = Object.freeze({ CLUSTER: 0, CENTRE: 1, MIRROR: 2 });

/** Size of the screen in the middle of the dashboard, metres, by its kind (cockpitFits.js). */
export const CENTRE_SCREENS = Object.freeze({
  tablet: { width: 0.235, height: 0.118 },
  flush: { width: 0.225, height: 0.098 },
  portrait: { width: 0.142, height: 0.205 },
});

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const vector = (x, y, z) => new THREE.Vector3(x, y, z);
const range = (count, value) => Array.from({ length: count }, (_, i) => value(i / (count - 1), i));
const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
const tipped = (angle) => new THREE.Matrix4().makeRotationX(angle);
/** `place` moved within its own frame. */
const moved = (place, x, y, z) => place.clone().multiply(at(x, y, z));
/** A circle's cosine or sine pushed toward a square's: the smaller the power, the squarer. */
const squared = (value, power) => Math.sign(value) * Math.abs(value) ** power;

/** Frame of a part that faces the driver: x to the driver's right, y up, z toward the driver. */
const facing = ([x, y, z], lean = 0, yaw = 0) =>
  at(x, y, z).multiply(new THREE.Matrix4().makeRotationY(Math.PI + yaw)).multiply(tipped(-lean));

const HOOD_HALF_WIDTH = 0.185;
const CLUSTER = Object.freeze({ width: 0.29, height: 0.118, below: 0.085, behind: 0.075, lean: 0.3 });
const MIRROR = Object.freeze({ width: 0.225, height: 0.056 });

/** The dashboard's outline: where it meets the glass and where its face stands, for any x. */
function dashShape(fit) {
  const { screen, dash, belt, eye } = fit;
  const half = belt[0] - 0.045;
  // The ends come back to meet the doors, and behind the instruments the face makes room for them.
  const edge = (x) => dash.z - 0.075 * smoothstep(Math.abs(x) / half, 0.68, 1.02);
  const recess = (x) => 0.13 * (1 - smoothstep(Math.abs(x - eye[0]), HOOD_HALF_WIDTH - 0.04, HOOD_HALF_WIDTH + 0.012));
  return {
    half,
    edge,
    glass: (x) => screenBaseAt(screen, x),
    face: (x) => edge(x) + recess(x),
    top: (x) => dash.y - 0.014 * (x / half) ** 2,
  };
}

function dashboard(fit, shape, viewer) {
  const xs = range(73, (t) => lerp(shape.half, -shape.half, t));
  const strip = (part, profile) => sheet(xs.map((x) => profile(x).map(([z, y]) => [x, y, z])), part, { viewer });
  const above = (x) => {
    const [glassY, glassZ] = shape.glass(x);
    const z = shape.face(x);
    const y = shape.top(x);
    const slope = [0.12, 0.28, 0.45, 0.62, 0.78, 0.9].map((t) => [lerp(glassZ, z + 0.06, t), lerp(glassY, y, smoothstep(t, 0, 0.9))]);
    return [[glassZ + 0.12, glassY - 0.09], [glassZ + 0.03, glassY - 0.02], [glassZ, glassY - 0.006], ...slope,
      [z + 0.045, y], [z + 0.024, y - 0.003], [z + 0.01, y - 0.009], [z + 0.002, y - 0.019], [z, y - 0.031],
      [z + 0.004, y - 0.042], [z + 0.014, y - 0.05], [z + 0.032, y - 0.053]];
  };
  const band = (x) => {
    const z = shape.face(x) + 0.03;
    const y = shape.top(x);
    return [[z + 0.004, y - 0.052], [z - 0.004, y - 0.055], [z - 0.008, y - 0.063], [z - 0.011, y - 0.085],
      [z - 0.011, y - 0.12], [z - 0.008, y - 0.14], [z - 0.002, y - 0.147], [z + 0.008, y - 0.149]];
  };
  const below = (x) => {
    const z = shape.face(x);
    const y = shape.top(x);
    return [[z + 0.036, y - 0.146], [z + 0.014, y - 0.149], [z - 0.002, y - 0.156], [z - 0.013, y - 0.17], [z - 0.019, y - 0.195],
      [z - 0.017, y - 0.23], [z - 0.002, y - 0.275], [z + 0.03, y - 0.33], [z + 0.09, y - 0.39], [z + 0.17, y - 0.44],
      // Closes the footwell, through which the road would show.
      [z + 0.17, y - 0.9]];
  };
  // The seams stop short of the instruments on either side.
  const seam = (dz, dy, side) => stitches(
    xs.filter((x) => (x - fit.eye[0]) * side > HOOD_HALF_WIDTH + 0.025).map((x) => vector(x, shape.top(x) + dy, shape.face(x) + dz)),
    PART.STITCHING, vector(0, 1, -0.2));
  return [
    strip(PART.LEATHER, above),
    strip(PART[fit.trim], band),
    strip(PART.LEATHER, below),
    ...[-1, 1].flatMap((side) => [seam(0.05, 0.0006, side), seam(-0.0125, -0.17, side)]),
    // The slot that blows air at the windscreen.
    sheet(xs.slice(8, -8).map((x) => {
      const [glassY, glassZ] = shape.glass(x);
      const y = lerp(glassY, shape.top(x), 0.16) + 0.004;
      return [[x, y - 0.0015, glassZ - 0.05], [x, y, glassZ - 0.058], [x, y + 0.001, glassZ - 0.07], [x, y, glassZ - 0.078]];
    }), PART.HOLLOW, { viewer }),
  ];
}

const clusterPlace = ({ eye, dash }) => facing([eye[0], dash.y - CLUSTER.below, dash.z + CLUSTER.behind], CLUSTER.lean);

/** The hood over the instruments, its lining, and the frame of the display at its far end. */
function instruments(fit, viewer) {
  const { dash, eye } = fit;
  // Along the hood toward the driver and, round its lip, back in: z from the dashboard's edge, half
  // width, height over the dashboard's top.
  const stations = [
    [0.27, 0.15, -0.012], [0.21, 0.165, 0.004], [0.15, 0.175, 0.016], [0.09, 0.181, 0.024], [0.03, 0.185, 0.03], [-0.02, 0.187, 0.033],
    [-0.034, 0.1865, 0.0325], [-0.04, 0.184, 0.03], [-0.043, 0.18, 0.026], [-0.04, 0.1755, 0.0215], [-0.032, 0.173, 0.019],
    [0, 0.17, 0.016], [0.05, 0.166, 0.013], [0.1, 0.162, 0.011],
  ];
  const LIP = 8;
  const arch = ([dz, half, rise]) => {
    const foot = dash.y - 0.12;
    const loop = range(33, (t) => {
      const angle = t * Math.PI;
      return [eye[0] + half * squared(Math.cos(angle), 0.645), foot + (dash.y + rise - foot) * squared(Math.sin(angle), 0.645), dash.z + dz];
    });
    const down = ([x, , z]) => [x, dash.y - 0.24, z + 0.03];
    return [down(loop[0]), ...loop, down(loop.at(-1))];
  };
  const seam = arch([-0.012, 0.1885, 0.0342]).slice(5, -5).map((point) => vector(...point));
  return [
    sheet(stations.slice(0, LIP + 1).map(arch), PART.LEATHER, { viewer }),
    sheet(stations.slice(LIP).map(arch), PART.SOFT, { viewer }),
    stitches(seam, PART.STITCHING, vector(0, 1, 0)),
    plate(rectangle(0.36, 0.26, 0.02), { depth: 0.002, bevel: 0.001, reach: 0.13 }, PART.HOLLOW, facing([eye[0], dash.y - 0.09, dash.z + 0.1], 0.1)),
    plate(rectangle(CLUSTER.width + 0.018, CLUSTER.height + 0.018, 0.02), { depth: 0.02, bevel: 0.004, reach: 0.06 }, PART.GLOSS, clusterPlace(fit)),
  ];
}

function slatVent(place, width, height) {
  return [
    plate(rectangle(width - 0.004, height - 0.004, 0.01), { depth: 0.002, bevel: 0.0005, reach: height / 2 }, PART.HOLLOW, moved(place, 0, 0, 0.0008)),
    plate(rectangle(width, height, 0.012), { depth: 0.01, bevel: 0.0022, hole: 0.0055 }, PART.METAL, moved(place, 0, 0, 0.009)),
    ...range(4, (t) => plate(rectangle(width - 0.014, 0.0042, 0.002), { depth: 0.012, bevel: 0.0012, reach: 0.002 }, PART.SOFT,
      moved(place, 0, lerp(0.013 - height / 2, height / 2 - 0.013, t), 0.005).multiply(tipped(0.35)))),
    plate(rectangle(0.007, 0.016, 0.003), { depth: 0.006, bevel: 0.0015, reach: 0.0035 }, PART.METAL, moved(place, 0, 0, 0.0085)),
  ];
}

function roundVent(place, radius) {
  return [
    plate(disc(radius - 0.002), { depth: 0.002, bevel: 0.0005, reach: radius - 0.002 }, PART.HOLLOW, moved(place, 0, 0, 0.0008)),
    plate(disc(radius + 0.004), { depth: 0.022, bevel: 0.004, hole: 0.0085 }, PART.SOFT, moved(place, 0, 0, 0.02)),
    plate(disc(radius - 0.003), { depth: 0.012, bevel: 0.0012, hole: 0.0028 }, PART.METAL, moved(place, 0, 0, 0.0165)),
    ...[-0.5, 0, 0.5].map((share) => plate(rectangle(2 * radius * Math.sqrt(1 - share * share) - 0.012, 0.0045, 0.002),
      { depth: 0.01, bevel: 0.0012, reach: 0.002 }, PART.SOFT, moved(place, 0, share * radius, 0.006).multiply(tipped(0.35)))),
    plate(disc(0.008), { depth: 0.01, bevel: 0.002, crown: 0.001, reach: 0.008 }, PART.METAL, moved(place, 0, 0, 0.011)),
  ];
}

function vents(fit, shape) {
  // A place on the band across the dashboard, turned the way the dashboard is there.
  const onBand = (x) => {
    const yaw = Math.atan2(shape.edge(x + 0.02) - shape.edge(x - 0.02), 0.04);
    return facing([x, shape.top(x) - 0.1, shape.edge(x) + 0.019], 0, -yaw);
  };
  const left = onBand(shape.half - 0.075);
  const right = onBand(0.065 - shape.half);
  if (fit.vents === 'round') return [left, onBand(0.078), onBand(-0.078), right].flatMap((place) => roundVent(place, 0.04));
  // A screen in the middle of the band leaves the vents there no room.
  const middle = fit.screen2 === 'flush' ? [] : [onBand(0.078), onBand(-0.078)];
  return [...slatVent(left, 0.1, 0.062), ...middle.flatMap((place) => slatVent(place, 0.13, 0.058)), ...slatVent(right, 0.15, 0.062)];
}

/** The screen in the middle of the dashboard, or null. */
function centreScreen(fit, shape) {
  const size = CENTRE_SCREENS[fit.screen2];
  if (!size) return null;
  const { y } = fit.dash;
  const z = shape.edge(0);
  const place = {
    tablet: () => facing([0.005, y + 0.012, z - 0.028], 0.12, 0.16),
    flush: () => facing([0, y - 0.1, z + 0.002], 0.05, 0.06),
    portrait: () => facing([0, y - 0.105, z - 0.032], 0.2, 0.12),
  }[fit.screen2]();
  return { ...size, place };
}

function centreStack(fit, shape, viewer) {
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
  const screen = centreScreen(fit, shape);
  if (screen) {
    parts.push(plate(rectangle(screen.width + 0.014, screen.height + 0.014, 0.009), { depth: 0.012, bevel: 0.0025, reach: screen.height / 2 }, PART.GLOSS, moved(screen.place, 0, 0, -0.0006)));
  }
  return parts;
}

function doorTop(fit, side, viewer) {
  const { belt: [beltX, front, back], dash, screen } = fit;
  // From the foot of the pillar to behind the seat.
  const stations = range(30, (t) => lerp(screen.baseSide[2], -0.62, t));
  const height = (z) => lerp(front, back, clamp((dash.z - z) / (dash.z + 0.4), 0, 1.2));
  // Points as [distance in from the window, height over its lower edge].
  const strip = (part, profile) =>
    sheet(stations.map((z) => profile.map(([inward, dy]) => [side * (beltX - inward), height(z) + dy, z])), part, { viewer });
  return [
    strip(PART.SOFT, [[-0.05, -0.05], [-0.01, 0.002], [0, 0.006], [0.006, 0.004]]),
    strip(PART.LEATHER, [[0.006, 0], [0.009, 0.008], [0.018, 0.0125], [0.032, 0.014], [0.045, 0.0125], [0.055, 0.007], [0.061, -0.003], [0.063, -0.016], [0.06, -0.028], [0.052, -0.036]]),
    strip(PART[fit.trim], [[0.052, -0.035], [0.047, -0.04], [0.045, -0.06], [0.046, -0.085], [0.05, -0.095]]),
    strip(PART.LEATHER, [[0.05, -0.094], [0.058, -0.098], [0.066, -0.11], [0.07, -0.13], [0.082, -0.15], [0.105, -0.163], [0.12, -0.175], [0.124, -0.195], [0.112, -0.22], [0.08, -0.26], [0.066, -0.33], [0.066, -0.45]]),
    stitches(stations.map((z) => vector(side * (beltX - 0.0415), height(z) + 0.0135, z)), PART.STITCHING, vector(0, 1, 0)),
  ];
}

const roundedSection = (a, b) => range(17, (t) => t * Math.PI * 2).slice(0, -1)
  .map((angle) => [a * squared(Math.cos(angle), 0.7), b * squared(Math.sin(angle), 0.7)]);

// The lining and the pillars' upper ends stand this far (metres) above the edge of the car's own glass. A
// screen shows less than a driver sees, who would look past a roof edge just over the eyes.
const HEADROOM = 0.045;

/** A fit with that headroom. */
function withHeadroom(fit) {
  const { top: [topY, topZ], topSide: [sideX, sideY, sideZ] } = fit.screen;
  return { ...fit, screen: { ...fit.screen, top: [topY + HEADROOM, topZ], topSide: [sideX, sideY + HEADROOM, sideZ] } };
}

/** The windscreen's upper edge at x. */
function roofEdge({ top, topSide }, x) {
  const share = Math.min(Math.abs(x) / topSide[0], 1) ** 2.2;
  return vector(x, lerp(top[0], topSide[1], share), lerp(top[1], topSide[2], share));
}

function pillarsAndRoof(fit, viewer) {
  const { baseSide, topSide } = fit.screen;
  const inside = vector(0, fit.eye[1] - 0.1, 0.1);
  const parts = [];
  for (const side of [-1, 1]) {
    const near = ([x, y, z], dx, dy, dz) => vector(side * (x + dx), y + dy, z + dz);
    const line = new THREE.CatmullRomCurve3([
      near(baseSide, 0.035, -0.07, 0.1), near(baseSide, 0.004, 0, 0),
      vector(side * lerp(baseSide[0], topSide[0], 0.5), lerp(baseSide[1], topSide[1], 0.5) + 0.006, lerp(baseSide[2], topSide[2], 0.5)),
      near(topSide, 0, 0, 0), near(topSide, 0.012, 0.022, -0.2), near(topSide, 0.01, 0.026, -0.45), near(topSide, -0.02, 0.01, -0.8),
    ], false, 'centripetal');
    // Slim toward the eye, deep along the glass, wider where it stands on the dashboard.
    const section = (t) => {
      const foot = 1 - smoothstep(t, 0.08, 0.3);
      return roundedSection(0.018 + 0.004 * foot, 0.027 + 0.01 * foot);
    };
    parts.push(sweep(line.getPoints(44), section, PART.LINING, (point) => inside.clone().sub(point)));

    const visor = roofEdge(fit.screen, side * topSide[0] * 0.55);
    parts.push(plate(rectangle(topSide[0] * 0.72, 0.11, 0.018), { depth: 0.012, bevel: 0.005, crown: 0.001, reach: 0.055 }, PART.LINING,
      facing([visor.x, visor.y + 0.002, visor.z - 0.09]).multiply(tipped(Math.PI / 2 - 0.22))));
  }
  const across = range(25, (t) => roofEdge(fit.screen, lerp(topSide[0], -topSide[0], t) * 1.01));
  parts.push(
    // Thinner at its ends, where it runs into the pillars.
    sweep(across, (t) => {
      const size = 0.7 + 0.3 * smoothstep(Math.min(t, 1 - t), 0, 0.1);
      return roundedSection(0.012 * size, 0.024 * size);
    }, PART.LINING, vector(0, -1, -0.45)),
    sheet(across.map(({ x, y, z }) => range(9, (t) =>
      [x * 1.04, y + 0.004 + 0.04 * smoothstep(t, 0, 0.5) * (1 - 0.5 * (x / topSide[0]) ** 2), lerp(z - 0.01, topSide[2] - 0.8, t)])), PART.LINING, { viewer }),
  );
  return parts;
}

/** The rear-view mirror hangs from the top of the windscreen and is turned toward the driver. */
function mirrorPlace({ eye, screen }) {
  const place = vector(0.03, screen.top[0] - 0.054, screen.top[1] + 0.05);
  const normal = vector(...eye).sub(place).normalize().add(vector(0, 0.02, -1)).normalize();
  const right = vector(0, 1, 0).cross(normal).normalize();
  return new THREE.Matrix4().makeBasis(right, normal.clone().cross(right), normal).setPosition(place);
}

function mirrorBody(fit) {
  const place = mirrorPlace(fit);
  const top = roofEdge(fit.screen, 0);
  const back = vector(0, 0, -0.018).applyMatrix4(place);
  return [
    plate(rectangle(MIRROR.width + 0.009, MIRROR.height + 0.009, 0.026), { depth: 0.02, bevel: 0.006, reach: MIRROR.height / 2 }, PART.GLOSS, place),
    sweep([top.clone().add(vector(0, 0.01, 0.02)), top.clone().lerp(back, 0.5).add(vector(0, 0, 0.012)), back],
      (t) => oval(0.012 - 0.004 * t, 0.016 - 0.006 * t, 10), PART.SOFT, vector(0, 0, 1)),
  ];
}

/** A flat face with round corners whose uv run from 0 to 1, marked with what it shows. */
function displayFace(width, height, radius, shows, place) {
  const outline = rectangle(width, height, radius);
  const loops = [0, 0.5, 1].map((t) => outline((t * Math.min(width, height)) / 2).map(([x, y]) => [x, y, 0]));
  const geometry = sheet(loops, shows, { closed: true, viewer: vector(0, 0, 10) });
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i) / width + 0.5, position.getY(i) / height + 0.5);
  return geometry.applyMatrix4(place);
}

function displayFaces(fit, shape) {
  const faces = [
    displayFace(CLUSTER.width, CLUSTER.height, 0.014, DISPLAY.CLUSTER, moved(clusterPlace(fit), 0, 0, 0.0006)),
    displayFace(MIRROR.width, MIRROR.height, 0.022, DISPLAY.MIRROR, moved(mirrorPlace(fit), 0, 0, 0.0006)),
  ];
  const screen = centreScreen(fit, shape);
  if (screen) faces.push(displayFace(screen.width, screen.height, 0.005, DISPLAY.CENTRE, moved(screen.place, 0, 0, 0.0008)));
  return faces;
}

// ---------------------------------------------------------------------------------------------
// Steering wheel, in its own frame: x to the driver's right, y up, z toward the driver.

/** Distance of the rim's middle from the hub, as a share of the radius, in each direction. */
function rimReach(outline, angle) {
  const across = Math.abs(Math.cos(angle));
  const along = Math.sin(angle);
  if (outline === 'round') return 1;
  if (outline === 'flat') return (1 + (Math.max(-along, 0) / 0.8) ** 16) ** (-1 / 16);
  return ((across / 1.04) ** 4 + (Math.abs(along) / (along > 0 ? 0.88 : 0.8)) ** 4) ** (-1 / 4);
}

function rim({ radius, outline, cover }) {
  const STEPS = 120;
  const place = (angle, inset = 0, z = 0) => {
    const reach = radius * rimReach(outline, angle) - inset;
    return vector(Math.cos(angle) * reach, Math.sin(angle) * reach, z);
  };
  const outward = (point) => point.clone().setZ(0).normalize();
  // Thicker where the hands hold it.
  const section = (angle, extra = 0) => {
    const swell = Math.exp(-(((Math.abs(Math.cos(angle)) - 0.93) / 0.12) ** 2)) * smoothstep(Math.sin(angle), -0.5, -0.1);
    return oval(0.0158 + 0.0022 * swell + extra, 0.0142 + 0.0028 * swell + extra, 16);
  };
  const loop = range(STEPS + 1, (t) => t * Math.PI * 2).slice(0, -1);
  const TOP_MARK = 0.045;
  const mark = range(8, (t) => Math.PI / 2 + TOP_MARK * (2 * t - 1));
  return {
    place,
    parts: [
      sweep(loop.map((angle) => place(angle)), (t) => section(loop[Math.round(t * (STEPS - 1))]), PART[cover], outward, { ring: true }),
      sweep(mark.map((angle) => place(angle)), () => section(Math.PI / 2, 0.0004), PART.ACCENT, outward),
      // Along the inside, where the cover is sewn together.
      stitches([...loop, loop[0]].map((angle) => place(angle, 0.0152, 0.0052)), PART.STITCHING, vector(0, 0, 1)),
    ],
  };
}

/** A spoke from the hub into the rim, `atHub` and `atRim` half as wide there. */
function spoke(end, atHub, atRim, facePart) {
  const reach = end.length() - 0.006;
  const along = end.clone().normalize();
  const side = vector(-along.y, along.x, 0);
  const depth = (share) => lerp(-0.016, -0.001, smoothstep(share, 0, 0.9));
  const width = (share) => lerp(atHub, atRim, smoothstep(share, 0, 0.8)) + 0.006 * smoothstep(share, 0.82, 1);
  const bar = (half, lift, part) => sheet(range(9, (share) => {
    const middle = along.clone().multiplyScalar(lerp(0.045, reach, share)).setZ(depth(share) + lift);
    return range(15, (t) => t * Math.PI * 2).slice(0, -1).map((angle) => middle.clone()
      .addScaledVector(side, half(share) * squared(Math.cos(angle), 0.6)).add(vector(0, 0, 0.0055 * squared(Math.sin(angle), 0.6))).toArray());
  }), part, { closed: true });
  const edges = [-1, 1].map((edge) => sweep(
    range(12, (t) => along.clone().multiplyScalar(lerp(0.055, reach, t)).addScaledVector(side, edge * (width(t) - 0.0015)).setZ(depth(t) + 0.0042)),
    () => oval(0.0022, 0.0018, 8), PART.METAL, vector(0, 0, 1)));
  return [bar(width, 0, PART.GLOSS), bar((share) => width(share) * 0.45, 0.0018, facePart), ...edges];
}

function hub() {
  const outline = (inset) => range(41, (t) => t * Math.PI * 2).slice(0, -1).map((angle) => [
    Math.max(0.064 - inset, 0) * squared(Math.cos(angle), 0.72) * (1 - 0.1 * Math.max(-Math.sin(angle), 0)),
    Math.max(0.054 - inset, 0) * squared(Math.sin(angle), 0.72) - 0.002,
  ]);
  const seam = outline(0.014).map(([x, y]) => vector(x, y, 0.0062));
  return [
    plate(outline, { depth: 0.045, bevel: 0.012, crown: 0.007, reach: 0.054 }, PART.LEATHER, at(0, 0, 0.004)),
    stitches([...seam, seam[0]], PART.STITCHING, vector(0, 0, 1)),
    plate(disc(0.0175), { depth: 0.004, bevel: 0.0015, hole: 0.0032 }, PART.METAL, at(0, 0.004, 0.0132)),
    plate(disc(0.0148), { depth: 0.003, bevel: 0.001, crown: 0.0012, reach: 0.0148 }, PART.GLOSS, at(0, 0.004, 0.0126)),
    plate(rectangle(0.0045, 0.015, 0.0015), { depth: 0.002, bevel: 0.0006, reach: 0.002 }, PART.ACCENT, at(0, 0.004, 0.0146)),
  ];
}

/** Buttons and a dial within the thumb's reach, and the shift paddle behind the rim. */
function controls(side, trim) {
  const pod = at(side * 0.0925, 0, 0.0015).multiply(new THREE.Matrix4().makeRotationY(-side * 0.16));
  const paddle = (inset) => {
    const share = inset / 0.026;
    return [[0, -0.045], [0.036, -0.06], [0.05, -0.052], [0.054, 0], [0.052, 0.056], [0.04, 0.072], [0.004, 0.05], [-0.004, 0]]
      .map(([x, y]) => [side * lerp(x, 0.026, share), lerp(y, 0.004, share)]);
  };
  return [
    plate(rectangle(0.047, 0.052, 0.012), { depth: 0.012, bevel: 0.003, crown: 0.001, reach: 0.0235 }, PART.GLOSS, moved(pod, 0, 0.002, 0)),
    ...[[-0.0105, 0.0155, 0.0175, 0.012], [0.0105, 0.0155, 0.0175, 0.012], [0, -0.0015, 0.0385, 0.011]].map(([x, y, width, height]) =>
      plate(rectangle(width, height, 0.003), { depth: 0.004, bevel: 0.001, reach: height / 2 }, PART.SOFT, moved(pod, x, y, 0.0036))),
    plate(disc(0.0068, 18), { depth: 0.006, bevel: 0.0012, reach: 0.0068 }, side < 0 ? PART.METAL : PART.ACCENT, moved(pod, 0, -0.0155, 0.0062)),
    plate(paddle, { depth: 0.004, bevel: 0.0015, reach: 0.026 }, PART[trim],
      at(side * 0.088, 0.02, -0.038).multiply(new THREE.Matrix4().makeRotationY(side * 0.12))),
  ];
}

function steeringWheel({ wheel, trim }) {
  const { place, parts } = rim(wheel);
  const lower = wheel.outline === 'square'
    ? [-0.62, 0.62].flatMap((off) => spoke(place(off - Math.PI / 2), 0.014, 0.011, PART.METAL))
    : spoke(place(-Math.PI / 2), 0.03, 0.02, PART.METAL);
  return merge([
    ...parts, ...spoke(place(-0.06), 0.036, 0.021, PART.GLOSS), ...spoke(place(Math.PI + 0.06), 0.036, 0.021, PART.GLOSS), ...lower,
    ...hub(), ...controls(-1, trim), ...controls(1, trim),
  ]);
}

/** Frame of the steering wheel at rest. */
export const wheelPlace = ({ eye, wheel }) => facing([eye[0], wheel.at[0], wheel.at[1]], wheel.lean);

function column(fit) {
  const place = wheelPlace(fit);
  const start = vector(0, -0.018, -0.045).applyMatrix4(place);
  // Low enough to leave the instruments in view.
  const end = vector(fit.eye[0], fit.dash.y - 0.215, fit.dash.z + 0.12);
  const line = (from, to) => range(10, (t) => from.clone().lerp(to, t));
  const stalk = (side) => sweep(line(vector(side * 0.035, 0, -0.075).applyMatrix4(place), vector(side * 0.155, 0.012, -0.06).applyMatrix4(place)), (t) => {
    const knob = smoothstep(t, 0.55, 0.75);
    return oval(0.0045 + 0.0035 * knob, 0.004 + 0.0025 * knob, 10);
  }, PART.SOFT, vector(0, 1, 0));
  return [sweep(line(start, end), (t) => roundedSection(0.034 + 0.012 * t, 0.036 + 0.014 * t), PART.SOFT, vector(0, 1, 0)), stalk(-1), stalk(1)];
}

// ---------------------------------------------------------------------------------------------
// Light through the windows

/** The openings daylight comes in through, each a flat four-cornered pane in car space. */
function windowPanes({ screen: { baseSide, topSide }, belt }) {
  const mirrored = ([x, y, z]) => [-x, y, z];
  const side = [[belt[0], belt[1], baseSide[2] - 0.08], [topSide[0] + 0.02, topSide[1] - 0.02, topSide[2] - 0.05], [topSide[0], topSide[1] - 0.02, -0.55], [belt[0], belt[2], -0.6]];
  return [[baseSide, topSide, mirrored(topSide), mirrored(baseSide)], side, side.map(mirrored)]
    .map((corners) => corners.map((corner) => vector(...corner)));
}

/**
 * A pane as five planes (normal, distance): its own, then its four edges looking inward. The shader
 * and leavesThrough() test rays against them alike.
 */
function panePlanes(corners) {
  const middle = corners.reduce((sum, corner) => sum.add(corner), vector(0, 0, 0)).multiplyScalar(0.25);
  const normal = corners[2].clone().sub(corners[0]).cross(corners[3].clone().sub(corners[1])).normalize();
  const plane = (n, through) => new THREE.Vector4(n.x, n.y, n.z, -n.dot(through));
  return [plane(normal, middle), ...corners.map((corner, i) => {
    const inward = normal.clone().cross(corners[(i + 1) % 4].clone().sub(corner)).normalize();
    if (inward.dot(middle.clone().sub(corner)) < 0) inward.negate();
    return plane(inward, corner);
  })];
}

/** Whether a ray from `p` along `d` leaves the cabin through one of the panes. */
export function leavesThrough(panes, p, d) {
  for (const planes of panes) {
    const own = planes[0];
    const toward = own.x * d.x + own.y * d.y + own.z * d.z;
    if (Math.abs(toward) < 1e-6) continue;
    const travel = -(own.x * p.x + own.y * p.y + own.z * p.z + own.w) / toward;
    if (travel <= 0) continue;
    const x = p.x + d.x * travel;
    const y = p.y + d.y * travel;
    const z = p.z + d.z * travel;
    let edge = 1;
    while (edge < planes.length && planes[edge].x * x + planes[edge].y * y + planes[edge].z * z + planes[edge].w > 0) edge++;
    if (edge === planes.length) return true;
  }
  return false;
}

/** Tells whether the dashboard or the hood over the instruments stands in the way of a ray. */
function blockers({ dash, eye, screen }, { half }) {
  const profile = [[screen.base[1] - 0.02, screen.base[0] - 0.02], [dash.z + 0.05, dash.y - 0.006], [dash.z + 0.012, dash.y - 0.03], [dash.z + 0.045, dash.y - 0.16], [dash.z + 0.1, dash.y - 0.4]];
  const hitsDash = (p, d) => {
    for (let i = 0; i + 1 < profile.length; i++) {
      const [z0, y0] = profile[i];
      const [z1, y1] = profile[i + 1];
      const across = d.z * (y1 - y0) - d.y * (z1 - z0);
      if (Math.abs(across) < 1e-9) continue;
      const travel = ((z0 - p.z) * (y1 - y0) - (y0 - p.y) * (z1 - z0)) / across;
      const share = ((z0 - p.z) * d.y - (y0 - p.y) * d.z) / across;
      if (travel > 0.012 && share >= 0 && share <= 1 && Math.abs(p.x + d.x * travel) < half) return true;
    }
    return false;
  };
  const hoodTop = dash.y + 0.024;
  const hitsHood = (p, d) => {
    if (d.y <= 0 || p.y > hoodTop) return false;
    const travel = (hoodTop - p.y) / d.y;
    const z = p.z + d.z * travel;
    return Math.abs(p.x + d.x * travel - eye[0]) < HOOD_HALF_WIDTH - 0.01 && z > dash.z - 0.04 && z < dash.z + 0.2;
  };
  return (p, d) => {
    if (hitsHood(p, d)) return true;
    // The recess of the instruments lies inside the plain body tested here: it is open only backward.
    const inRecess = Math.abs(p.x - eye[0]) < HOOD_HALF_WIDTH - 0.004 && p.y < hoodTop - 0.006 && p.z > dash.z - 0.036;
    return inRecess ? d.z > 0.1 : hitsDash(p, d);
  };
}

// Spread over a hemisphere around z, denser near its pole, as a matt surface weighs the light.
const SKY_RAYS = range(28, (_, i) => {
  const angle = i * 2.399963;
  const out = Math.sqrt((i + 0.5) / 28);
  return vector(Math.cos(angle) * out, Math.sin(angle) * out, Math.sqrt(1 - out * out));
});

/**
 * Adds aOpen: xyz the mean direction in which a vertex sees out of the windows (car space), w the share
 * of the light in the open that still arrives. place: the geometry's frame in the car.
 */
function bakeOpenness(geometry, panes, blocked, place = new THREE.Matrix4()) {
  const { position, normal } = geometry.attributes;
  const open = new Float32Array(position.count * 4);
  const [p, n, tangent, side, ray, sum] = Array.from({ length: 6 }, () => new THREE.Vector3());
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i).transformDirection(place);
    p.fromBufferAttribute(position, i).applyMatrix4(place).addScaledVector(n, 0.004);
    if (Math.abs(n.y) < 0.9) tangent.set(0, 1, 0);
    else tangent.set(1, 0, 0);
    tangent.cross(n).normalize();
    side.crossVectors(n, tangent);
    sum.set(0, 0, 0);
    let seen = 0;
    for (const { x, y, z } of SKY_RAYS) {
      ray.set(0, 0, 0).addScaledVector(tangent, x).addScaledVector(side, y).addScaledVector(n, z);
      if (!leavesThrough(panes, p, ray) || blocked(p, ray)) continue;
      seen++;
      sum.add(ray);
    }
    if (seen) sum.normalize();
    else sum.copy(n);
    open.set([sum.x, sum.y, sum.z, seen / SKY_RAYS.length], i * 4);
  }
  geometry.setAttribute('aOpen', new THREE.BufferAttribute(open, 4));
  return geometry;
}

/** What a car's fit makes: geometries for the cabin, the wheel (in its own frame) and the displays, and its window panes. */
export function buildCockpit(carFit) {
  const fit = withHeadroom(carFit);
  const viewer = vector(...fit.eye);
  const shape = dashShape(fit);
  const panes = windowPanes(fit).map(panePlanes);
  const blocked = blockers(fit, shape);
  const cabin = merge([
    ...dashboard(fit, shape, viewer), ...instruments(fit, viewer), ...vents(fit, shape), ...centreStack(fit, shape, viewer),
    ...doorTop(fit, -1, viewer), ...doorTop(fit, 1, viewer), ...pillarsAndRoof(fit, viewer), ...mirrorBody(fit), ...column(fit),
  ]);
  return {
    panes,
    cabin: bakeOpenness(cabin, panes, blocked),
    wheel: bakeOpenness(steeringWheel(fit), panes, blocked, wheelPlace(fit)),
    displays: bakeOpenness(merge(displayFaces(fit, shape)), panes, blocked),
  };
}

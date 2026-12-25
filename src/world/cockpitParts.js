import * as THREE from 'three';
import { screenBaseAt } from './cockpitFits.js';
import { disc, oval, plate, rectangle, sheet, stitches, sweep } from './cockpitShapes.js';

// The parts that the cars' interiors (cockpits/*.js) are put together from: dashboard, hood, vents, screens
// and the pieces of a steering wheel. Every function returns one geometry of cockpitShapes.js or a list.
// `space` is what buildCockpit() hands to a car: { fit, shape (dashShape), viewer (the driver's eyes) }.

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
  SECOND: 10, // leather in the interior's second colour
  RED: 11, // start buttons and the like
  LIGHT: 12, // a line of light
  LED: 13, // a shift light, see shiftLight()
  KEY: 14, // black plastic with a symbol that is lit at night, see lit()
  SIGN: 15, // the raised sign on a modelled wheel, in the same metal as badge()
  PICTURE: 16, // of a modelled cabin: looks as its texture does, whose bright symbols are lit at night
  GRILLE: 17, // plastic full of small holes, over a loudspeaker
  GLOVE: 18, // grey leather of the driver's gloves
  SLEEVE: 19, // ribbed grey cloth
});
/** The symbols on lit keys. */
export const MARK = Object.freeze({ BAR: 0, RING: 1, ARROW: 2, LINES: 3 });
const PART = COCKPIT_PART;
/** What each face of the displays shows: instruments, navigation and music, the mirror, the sign on the wheel. */
export const DISPLAY = Object.freeze({ CLUSTER: 0, CENTRE: 1, MIRROR: 2, BADGE: 3 });

const { lerp, smoothstep } = THREE.MathUtils;
export const vector = (x, y, z) => new THREE.Vector3(x, y, z);
export const range = (count, value) => Array.from({ length: count }, (_, i) => value(i / (count - 1), i));
export const at = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
export const tipped = (angle) => new THREE.Matrix4().makeRotationX(angle);
/** `place` moved within its own frame. */
export const moved = (place, x, y, z) => place.clone().multiply(at(x, y, z));
/** `place` turned about its own upright axis; at a positive angle it looks further to the driver's right. */
export const turned = (place, yaw) => place.clone().multiply(new THREE.Matrix4().makeRotationY(yaw));
/** A circle's cosine or sine pushed toward a square's: the smaller the power, the squarer. */
const squared = (value, power) => Math.sign(value) * Math.abs(value) ** power;

/** Frame of a part that faces the driver: x to the driver's right, y up, z toward the driver. A negative yaw turns it to the driver's seat. */
export const facing = ([x, y, z], lean = 0, yaw = 0) =>
  at(x, y, z).multiply(new THREE.Matrix4().makeRotationY(Math.PI + yaw)).multiply(tipped(-lean));

export const roundedSection = (a, b) => range(17, (t) => t * Math.PI * 2).slice(0, -1)
  .map((angle) => [a * squared(Math.cos(angle), 0.7), b * squared(Math.sin(angle), 0.7)]);

/** What a car's lower dashboard and doors are covered in: leather in its second colour, if it has one. */
export const secondLeather = ({ colors: { second } }) => (second ? PART.SECOND : PART.LEATHER);

/** The dashboard's outline: where it meets the glass and where its face stands, for any x. */
export function dashShape(fit) {
  const { screen, dash, belt, eye } = fit;
  // Half the width of the hood over the instruments, 0 for a dashboard that runs on straight behind them.
  const { hood = 0.185 } = dash;
  const half = belt[0] - 0.045;
  // The ends come back to meet the doors, and behind the instruments the face makes room for them.
  const edge = (x) => dash.z - 0.075 * smoothstep(Math.abs(x) / half, 0.68, 1.02);
  const recess = (x) => hood === 0 ? 0 : 0.13 * (1 - smoothstep(Math.abs(x - eye[0]), hood - 0.04, hood + 0.012));
  return {
    half,
    hood,
    edge,
    glass: (x) => screenBaseAt(screen, x),
    face: (x) => edge(x) + recess(x),
    top: (x) => dash.y - 0.014 * (x / half) ** 2,
  };
}

/**
 * Top, front and lower part of the dashboard with its seams and the slot that clears the windscreen.
 * band: what the strip across its front is made of; lower: the part under it.
 */
export function dashboard({ fit, shape, viewer }, { band: bandPart = PART.LEATHER, lower = secondLeather(fit) } = {}) {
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
    xs.filter((x) => (x - fit.eye[0]) * side > shape.hood + 0.025).map((x) => vector(x, shape.top(x) + dy, shape.face(x) + dz)),
    PART.STITCHING, vector(0, 1, -0.2));
  return [
    strip(PART.LEATHER, above),
    strip(bandPart, band),
    strip(lower, below),
    ...[-1, 1].flatMap((side) => [seam(0.05, 0.0006, side), seam(-0.0125, -0.17, side)]),
    ...[-1, 1].map((side) => loudspeaker(shape, side * (shape.half - 0.14))),
    ...glovebox(shape),
    // The slot that blows air at the windscreen.
    sheet(xs.slice(8, -8).map((x) => {
      const [glassY, glassZ] = shape.glass(x);
      const y = lerp(glassY, shape.top(x), 0.16) + 0.004;
      return [[x, y - 0.0015, glassZ - 0.05], [x, y, glassZ - 0.058], [x, y + 0.001, glassZ - 0.07], [x, y, glassZ - 0.078]];
    }), PART.HOLLOW, { viewer }),
  ];
}

/** The grille of a loudspeaker in the top of the dashboard, half way to the glass. */
function loudspeaker(shape, x) {
  const [glassY, glassZ] = shape.glass(x);
  const [y, z] = [shape.top(x), shape.face(x) + 0.06];
  const slope = Math.atan2(y - glassY, glassZ - z);
  return plate(rectangle(0.13, 0.055, 0.02), { depth: 0.004, bevel: 0.0015, reach: 0.027 }, PART.GRILLE,
    at(x, lerp(glassY, y, smoothstep(0.5, 0, 0.9)) + 0.004, lerp(glassZ, z, 0.5)).multiply(tipped(slope - Math.PI / 2)));
}

/** The gap around the lid in front of the passenger, on the lower part of the dashboard. */
function glovebox(shape) {
  const across = range(12, (t) => lerp(-0.2, 0.07 - shape.half, t));
  // Points of that part's profile, as dashboard() has them: [z from its face, y from its top].
  const [top, ...down] = [[-0.0115, -0.166], [-0.019, -0.195], [-0.017, -0.23], [-0.002, -0.275], [0.03, -0.33]];
  const on = (x, [dz, dy]) => vector(x, shape.top(x) + dy, shape.face(x) + dz);
  const groove = (path) => sweep(path, () => oval(0.0016, 0.0012, 4), PART.HOLLOW, vector(0, 0, -1));
  return [groove(across.map((x) => on(x, top))), ...[across[0], across.at(-1)].map((x) => groove([top, ...down].map((point) => on(x, point))))];
}

/** Where the instruments stand under their hood, facing the driver. */
export const clusterPlace = ({ eye, dash }) => facing([eye[0], dash.y - 0.085, dash.z + 0.075], 0.3);

/** Outlines of a hood from its left foot over the top to its right, in shares of half its width and of its height. */
export const roundArch = (square) => (t) => [squared(Math.cos(t * Math.PI), square), squared(Math.sin(t * Math.PI), square)];
/** The upper part of a hexagon. */
export function hexagonArch(t) {
  const corners = [[0, 1, 0], [6 / 32, 1, 0.5], [13 / 32, 0.7, 1], [19 / 32, -0.7, 1], [26 / 32, -1, 0.5], [1, -1, 0]];
  const next = Math.max(corners.findIndex(([at]) => at >= t), 1);
  const [[from, x0, y0], [to, x1, y1]] = [corners[next - 1], corners[next]];
  const share = (t - from) / (to - from);
  return [lerp(x0, x1, share), lerp(y0, y1, share)];
}

/** The hood over the instruments, shaped by `outline`, with its lining and the dark wall behind them. */
export function hood({ fit, shape, viewer }, { cover = PART.LEATHER, lining = PART.SOFT, outline = roundArch(0.645) } = {}) {
  const { dash, eye } = fit;
  // Along the hood toward the driver and, round its lip, back in: z from the dashboard's edge, half
  // width, height over the dashboard's top.
  const stations = [
    [0.27, 0.15, -0.012], [0.21, 0.165, 0.004], [0.15, 0.175, 0.016], [0.09, 0.181, 0.024], [0.03, 0.185, 0.03], [-0.02, 0.187, 0.033],
    [-0.034, 0.1865, 0.0325], [-0.04, 0.184, 0.03], [-0.043, 0.18, 0.026], [-0.04, 0.1755, 0.0215], [-0.032, 0.173, 0.019],
    [0, 0.17, 0.016], [0.05, 0.166, 0.013], [0.1, 0.162, 0.011],
  ];
  const LIP = 8;
  const widen = shape.hood / 0.185;
  const arch = ([dz, half, rise]) => {
    const foot = dash.y - 0.12;
    const loop = range(33, (t) => {
      const [across, up] = outline(t);
      return [eye[0] + half * widen * across, foot + (dash.y + rise - foot) * up, dash.z + dz];
    });
    const down = ([x, , z]) => [x, dash.y - 0.24, z + 0.03];
    return [down(loop[0]), ...loop, down(loop.at(-1))];
  };
  const wall = arch(stations.at(-1));
  const seam = arch([-0.012, 0.1885, 0.0342]).slice(5, -5).map((point) => vector(...point));
  return [
    sheet(stations.slice(0, LIP + 1).map(arch), cover, { viewer }),
    sheet(stations.slice(LIP).map(arch), lining, { viewer }),
    stitches(seam, PART.STITCHING, ({ x, y }) => vector(x - eye[0], y - dash.y + 0.12, 0)),
    // In the outline of the lining's far end, or it would show over the hood.
    sheet([wall, wall.map(() => [eye[0], dash.y - 0.12, dash.z + 0.1])], PART.HOLLOW, { viewer }),
  ];
}

/** A rectangular vent with `slats` bars across it. */
export function slatVent(place, width, height, { slats = 4, frame = PART.METAL } = {}) {
  return [
    plate(rectangle(width - 0.004, height - 0.004, 0.01), { depth: 0.002, bevel: 0.0005, reach: height / 2 }, PART.HOLLOW, moved(place, 0, 0, 0.0008)),
    plate(rectangle(width, height, 0.012), { depth: 0.01, bevel: 0.0022, hole: 0.0055 }, frame, moved(place, 0, 0, 0.009)),
    ...range(slats, (t) => plate(rectangle(width - 0.014, 0.0042, 0.002), { depth: 0.012, bevel: 0.0012, reach: 0.002 }, PART.SOFT,
      moved(place, 0, lerp(0.013 - height / 2, height / 2 - 0.013, t), 0.005).multiply(tipped(0.35)))),
    plate(rectangle(0.007, 0.016, 0.003), { depth: 0.006, bevel: 0.0015, reach: 0.0035 }, PART.METAL, moved(place, 0, 0, 0.0085)),
  ];
}

/** A round vent; proud: how far its barrel stands out of the dashboard. */
export function roundVent(vent, radius, { proud = 0, barrel = PART.SOFT } = {}) {
  const place = moved(vent, 0, 0, proud);
  return [
    plate(disc(radius - 0.002), { depth: 0.002, bevel: 0.0005, reach: radius - 0.002 }, PART.HOLLOW, moved(place, 0, 0, 0.0008)),
    plate(disc(radius + 0.004), { depth: 0.022 + proud, bevel: 0.004, hole: 0.0085 }, barrel, moved(place, 0, 0, 0.02)),
    plate(disc(radius - 0.003), { depth: 0.012, bevel: 0.0012, hole: 0.0028 }, PART.METAL, moved(place, 0, 0, 0.0165)),
    ...[-0.5, 0, 0.5].map((share) => plate(rectangle(2 * radius * Math.sqrt(1 - share * share) - 0.012, 0.0045, 0.002),
      { depth: 0.01, bevel: 0.0012, reach: 0.002 }, PART.SOFT, moved(place, 0, share * radius, 0.006).multiply(tipped(0.35)))),
    plate(disc(0.008), { depth: 0.01, bevel: 0.002, crown: 0.001, reach: 0.008 }, PART.METAL, moved(place, 0, 0, 0.011)),
  ];
}

/** A place on the band across the dashboard, turned the way the dashboard is there. */
export function onBand(shape, x, drop = 0.1) {
  const yaw = Math.atan2(shape.edge(x + 0.02) - shape.edge(x - 0.02), 0.04);
  return facing([x, shape.top(x) - drop, shape.edge(x) + 0.019], 0, -yaw);
}

/** A line of metal along the front of the dashboard, `drop` below its top, on both sides of the instruments. */
export const trimLine = ({ fit, shape }, drop, part = PART.METAL, [a, b] = [0.0016, 0.0014]) => [-1, 1].map((side) => {
  const from = fit.eye[0] + side * (shape.hood + 0.012);
  return sweep(range(side < 0 ? 40 : 12, (t) => lerp(from, side * shape.half, t)).map((x) => vector(x, shape.top(x) - drop, shape.edge(x) + 0.018)),
    () => oval(a, b, 6), part, vector(0, 0, -1));
});

/**
 * A flat face with round corners, marked with what it shows. area: the part of the picture on it, as [x, y,
 * width, height] in shares from the lower left.
 */
export function displayFace({ width, height, radius, shows, area: [left, bottom, across, up] = [0, 0, 1, 1] }, place) {
  const outline = rectangle(width, height, radius);
  const loops = [0, 0.5, 1].map((t) => outline((t * Math.min(width, height)) / 2).map(([x, y]) => [x, y, 0]));
  const geometry = sheet(loops, shows, { closed: true, viewer: vector(0, 0, 10) });
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, left + across * (position.getX(i) / width + 0.5), bottom + up * (position.getY(i) / height + 0.5));
  geometry.userData = { shows, width, height, radius, place };
  return geometry.applyMatrix4(place);
}

// ---------------------------------------------------------------------------------------------
// Steering wheel, in its own frame: x to the driver's right, y up, z toward the driver.

/** Outlines of a rim: how far its middle is from the hub, as a share of the radius, in each direction. */
export const RIM = Object.freeze({
  round: () => 1,
  flatBottomed: (angle) => (1 + (Math.max(-Math.sin(angle), 0) / 0.8) ** 16) ** (-1 / 16),
  rectangle: (angle) => ((Math.abs(Math.cos(angle)) / 1.02) ** 7 + (Math.abs(Math.sin(angle)) / 0.61) ** 7) ** (-1 / 7),
  square(angle) {
    const along = Math.sin(angle);
    return ((Math.abs(Math.cos(angle)) / 1.04) ** 4 + (Math.abs(along) / (along > 0 ? 0.88 : 0.8)) ** 4) ** (-1 / 4);
  },
});

/**
 * The rim: its parts, and place(angle, inset, z), a point on it. cover: what it is wrapped in; top: what
 * the arc at its top is made of, if that is different; marked: whether a coloured mark shows its middle.
 */
export function rim({ radius, outline, cover, top = null, marked = true }) {
  const STEPS = 120;
  const place = (angle, inset = 0, z = 0) => {
    const reach = radius * outline(angle) - inset;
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
  const arc = (half, count) => range(count, (t) => place(Math.PI / 2 + half * (2 * t - 1)));
  return {
    place,
    parts: [
      sweep(loop.map((angle) => place(angle)), (t) => section(loop[Math.round(t * (STEPS - 1))]), cover, outward, { ring: true }),
      ...(top === null ? [] : [sweep(arc(0.62, 28), () => section(Math.PI / 2, 0.0003), top, outward)]),
      ...(marked ? [sweep(arc(TOP_MARK, 8), () => section(Math.PI / 2, 0.0004), PART.ACCENT, outward)] : []),
      // Along the inside, where the cover is sewn together.
      stitches([...loop, loop[0]].map((angle) => place(angle, 0.0152, 0.0052)), PART.STITCHING, vector(0, 0, 1)),
    ],
  };
}

/** A spoke from the hub into the rim, `atHub` and `atRim` half as wide there. */
export function spoke(end, atHub, atRim, facePart) {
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

/** The padded middle of the wheel. */
export function hub() {
  const outline = (inset) => range(41, (t) => t * Math.PI * 2).slice(0, -1).map((angle) => [
    Math.max(0.064 - inset, 0) * squared(Math.cos(angle), 0.72) * (1 - 0.1 * Math.max(-Math.sin(angle), 0)),
    Math.max(0.054 - inset, 0) * squared(Math.sin(angle), 0.72) - 0.002,
  ]);
  const seam = outline(0.014).map(([x, y]) => vector(x, y, 0.0062));
  return [
    plate(outline, { depth: 0.045, bevel: 0.012, crown: 0.007, reach: 0.054 }, PART.LEATHER, at(0, 0, 0.004)),
    stitches([...seam, seam[0]], PART.STITCHING, vector(0, 0, 1)),
  ];
}

/** Where the maker's sign lies on hub(): the width of its square picture and its middle, in the wheel's frame. */
const BADGE = Object.freeze({ width: 0.05, at: [0, 0.009, 0.0128] });

/**
 * The surface of the maker's sign, domed like the hub under it. The shader cuts it out by the picture; height
 * leaves away what is empty above and below a low one.
 */
export function badge({ width, height = width, at: [x, y, z] } = BADGE) {
  const SAG = 0.0022;
  const line = (length) => range(9, (t) => (t - 0.5) * length);
  const geometry = sheet(line(height).map((up) => line(width).map((across) =>
    [x + across, y + up, z - (SAG * (across ** 2 + up ** 2)) / 0.025 ** 2])), DISPLAY.BADGE, { viewer: vector(0, 0, 10) });
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (position.getX(i) - x) / width + 0.5, (position.getY(i) - y) / width + 0.5);
  return geometry;
}

/** The shift paddle behind the rim; size: how much taller than here. */
export function paddle(side, part, size = 1) {
  const outline = (inset) => {
    const share = inset / 0.026;
    return [[0, -0.045], [0.036, -0.06], [0.05, -0.052], [0.054, 0], [0.052, 0.056], [0.04, 0.072], [0.004, 0.05], [-0.004, 0]]
      .map(([x, y]) => [side * lerp(x, 0.026, share), size * lerp(y, 0.004, share)]);
  };
  return plate(outline, { depth: 0.004, bevel: 0.0015, reach: 0.026 }, part,
    at(side * 0.088, 0.02, -0.038).multiply(new THREE.Matrix4().makeRotationY(side * 0.12)));
}

/** A flat key, standing on the surface `place` lies on. */
export const key = (width, height, part, place) =>
  plate(rectangle(width, height, 0.003), { depth: 0.004, bevel: 0.001, reach: height / 2 }, part, place);

/** A round key or knob, `height` deep. */
export const roundKey = (radius, part, place, height = 0.006) =>
  plate(disc(radius, 18), { depth: height, bevel: 0.0012, reach: radius }, part, place);

/** A key or knob with a symbol in its middle that is lit at night. The shader reads which from the uv. */
export function lit(mark, plastic) {
  const { uv, aPart } = plastic.attributes;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + mark);
  aPart.array.fill(PART.KEY);
  return plastic;
}

/** One of the lamps that light up one by one toward the redline; share: 0 for the first, 1 for the last. */
export function shiftLight(share, place) {
  const lamp = plate(rectangle(0.011, 0.0052, 0.002), { depth: 0.003, bevel: 0.0008, reach: 0.0026 }, PART.LED, place);
  const { uv } = lamp.attributes;
  for (let i = 0; i < uv.count; i++) uv.setX(i, share);
  return lamp;
}

/** Frame of the steering wheel at rest. */
export const wheelPlace = ({ eye, wheel }) => facing([eye[0], wheel.at[0], wheel.at[1]], wheel.lean);

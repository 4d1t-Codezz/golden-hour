import { CUT, ROLE, cabin, coachBuilder, curve, doorMirrors, ease, lowerBody, pane, plates, rounded, sweptLamps } from './coachwork.js';
import { TRAFFIC_TYPES } from '../game/trafficTypes.js';

/**
 * Everyday vehicles of the traffic, modelled in code with the tools of coachwork.js. They are nobody's
 * make: proportions and details are typical of their kind. Metres, +z forward, wheels on y = 0.
 */

/** Front end and running gear that the pickup and the large SUV have in common. */
const BIG_WAIST = [[0.35, -0.045], [0.62, -0.012], [0.86, 0], [1.05, -0.006], [1.4, -0.045]];
const bigNose = (halfZ) => (u, v) => halfZ - 0.09 - 0.17 * u ** 4 - 0.06 * v * v;

/** A luggage box, flatter toward its nose, on two footed bars across a roof at height `y`. */
function roofBox(car, y, z) {
  for (const bar of [z - 0.45, z + 0.35]) {
    car.box(ROLE.TRIM, [1.16, 0.03, 0.06], [0, y + 0.055, bar]);
    car.pair(ROLE.TRIM, [0.07, 0.1, 0.09], [0.55, y + 0.01, bar]);
  }
  car.shell(ROLE.TRIM, {
    nose: (across) => z + 0.92 - 0.16 * across ** 2, tail: () => z - 0.88, top: (at) => y + 0.31 - 0.13 * ease(z + 0.1, z + 0.95, at), bottom: () => y + 0.07,
    half: () => 0.38, radius: 0.05, rows: 2,
  });
}

/** `posts` are [x, z, y of the foot]; the rails run at height `top`. */
export function ladderRack(car, { posts, top, from, to, half }) {
  for (const [x, z, foot] of posts) car.rod(ROLE.ALLOY, 0.022, top - foot, 'y', [x, (top + foot) / 2, z]);
  car.rod(ROLE.ALLOY, 0.022, to - from, 'z', [half, top, (from + to) / 2]);
  for (let i = 0; i < 4; i++) car.box(ROLE.ALLOY, [half * 2, 0.035, 0.035], [0, top, from + 0.1 + (i * (to - from - 0.2)) / 3]);
  for (const x of [0.2, 0.58]) car.box(ROLE.AMBER, [0.035, 0.07, to - from + 0.3], [x, top + 0.06, (from + to) / 2]);
  for (let z = from; z < to; z += 0.3) car.box(ROLE.ALLOY, [0.38, 0.028, 0.03], [0.39, top + 0.06, z]);
}

/** The CR-V of the garage model, with a luggage box as an option. */
export function createSuvGeometry(model) {
  const car = coachBuilder();
  car.adopt(model);
  model.computeBoundingBox();
  car.option(1, () => roofBox(car, model.boundingBox.max.y - 0.09, -0.35));
  return car.merge();
}

function bigFace(car, body, { halfX, halfZ }) {
  const front = { both: false };
  car.drape(ROLE.TRIM, body, 'front', rounded([[-0.64, 0.78], [0.64, 0.78], [0.68, 1.13], [-0.68, 1.13]], 0.06), { ...front, ...CUT });
  for (const y of [0.87, 0.96, 1.05]) car.drape(ROLE.CHROME, body, 'front', [[-0.61, y - 0.013], [0.61, y - 0.013], [0.62, y + 0.013], [-0.62, y + 0.013]], { ...front, lift: 0.014 });
  car.drape(ROLE.TRIM, body, 'front', rounded([[0.7, 0.86], [0.955, 0.86], [0.955, 1.13], [0.72, 1.13]], 0.04), CUT);
  car.drape(ROLE.WHITE, body, 'front', rounded([[0.725, 0.96], [0.94, 0.96], [0.94, 1.11], [0.735, 1.11]], 0.03), { lift: 0.012 });
  car.drape(ROLE.WHITE, body, 'side', rounded([[halfZ - 0.4, 0.98], [halfZ - 0.26, 0.96], [halfZ - 0.28, 1.1], [halfZ - 0.38, 1.1]], 0.02), CUT);
  car.drape(ROLE.AMBER, body, 'side', rounded([[halfZ - 0.37, 0.87], [halfZ - 0.25, 0.86], [halfZ - 0.25, 0.93], [halfZ - 0.38, 0.94]], 0.02), CUT);
  car.pad(ROLE.CHROME, [halfX * 2 - 0.1, 0.24, 0.26], [0, 0.6, halfZ - 0.13], 0.05);
  car.pad(ROLE.TRIM, [halfX * 2 - 0.3, 0.2, 0.2], [0, 0.4, halfZ - 0.16], 0.04);
}

export function createPickupGeometry() {
  const type = TRAFFIC_TYPES.pickup;
  const { halfX, halfZ, wheelRadius } = type;
  const axles = [1.92, -1.78];
  const car = coachBuilder();
  const body = lowerBody(car, type, {
    axles,
    waist: BIG_WAIST,
    gap: 0.075,
    nose: bigNose(halfZ),
    tail: () => -halfZ + 0.1,
    top: curve([[-halfZ, 1.38], [-1.05, 1.38], [-0.95, 1.33], [1.2, 1.32], [1.9, 1.29], [2.5, 1.24], [halfZ, 1.17]]),
    bottom: () => 0.36,
    crown: 0.03,
    radius: 0.055,
    stations: [-1.0, -0.5, 0, 0.45, 0.9, 1.3, 2.6],
  });
  const cab = cabin(car, {
    belt: 1.31,
    roof: curve([[-1, 1.89], [-0.2, 1.93], [0.3, 1.92], [0.7, 1.88]]),
    screen: [1.42, 0.56],
    back: [-0.98, -0.88],
    width: [0.945, 0.76],
    stations: [-0.5, 0, 0.3],
  });
  pane(car, cab, 'front', [[-0.8, 1.35], [0.8, 1.35], [0.68, 1.82], [-0.68, 1.82]], { both: false });
  pane(car, cab, 'rear', [[-0.7, 1.43], [0.7, 1.43], [0.64, 1.81], [-0.64, 1.81]], { both: false });
  pane(car, cab, 'side', [[0.2, 1.38], [0.98, 1.38], [0.46, 1.81], [0.2, 1.81]]);
  pane(car, cab, 'side', [[-0.78, 1.38], [0.1, 1.38], [0.1, 1.81], [-0.72, 1.81]]);

  bigFace(car, body, type);
  // The gap between the cab and the bed, and the doors.
  car.line(ROLE.TRIM, body, 'side', [[-0.97, 0.38], [-0.97, 1.33]], 0.03);
  car.line(ROLE.TRIM, body, 'side', [[1.18, 0.42], [1.22, 1.24]]);
  car.line(ROLE.TRIM, body, 'side', [[0.15, 0.42], [0.15, 1.27]]);
  car.line(ROLE.TRIM, body, 'side', [[-0.78, 1.27], [-0.8, 0.95], [-0.92, 0.8]]);
  for (const z of [-0.62, 0.32]) car.pair(ROLE.TRIM, [0.03, 0.035, 0.17], [halfX - 0.035, 1.14, z]);
  car.line(ROLE.TRIM, body, 'side', [[-0.9, 0.44], [1.36, 0.44]], 0.07);
  // A soft cover over the bed.
  car.drape(ROLE.TRIM, body, 'top', rounded([[-0.86, -2.74], [0.86, -2.74], [0.86, -1.06], [-0.86, -1.06]], 0.05), { both: false, lift: 0.012 });

  car.line(ROLE.TRIM, body, 'rear', [[0.77, 0.7], [0.77, 1.32]], 0.012);
  car.drape(ROLE.TRIM, body, 'rear', rounded([[-0.13, 1.16], [0.13, 1.16], [0.13, 1.23], [-0.13, 1.23]], 0.02), { both: false });
  car.drape(ROLE.RED, body, 'rear', rounded([[0.8, 0.88], [0.95, 0.88], [0.945, 1.3], [0.8, 1.3]], 0.03), CUT);
  car.drape(ROLE.RED, body, 'side', rounded([[-halfZ + 0.16, 0.9], [-halfZ + 0.25, 0.92], [-halfZ + 0.25, 1.28], [-halfZ + 0.16, 1.3]], 0.02), CUT);
  car.drape(ROLE.WHITE, body, 'rear', rounded([[0.82, 1.03], [0.93, 1.03], [0.93, 1.1], [0.82, 1.1]], 0.01), { lift: 0.008 });
  car.pad(ROLE.CHROME, [halfX * 2 - 0.12, 0.2, 0.2], [0, 0.6, -halfZ + 0.1], 0.04);
  car.box(ROLE.TRIM, [0.9, 0.012, 0.15], [0, 0.703, -halfZ + 0.1]);
  plates(car, [0.6, halfZ + 0.004], [0.6, -halfZ - 0.003]);

  doorMirrors(car, halfX + 0.09, 1.45, 1.0, [0.2, 0.25]);
  car.option(1, () => {
    // A rack over the cab and the bed, with a ladder on it.
    ladderRack(car, { posts: [[0.86, -2.6, 1.38], [0.86, -1.12, 1.38]], top: 2.06, from: -2.75, to: 0.7, half: 0.86 });
  });
  car.option(2, () => {
    const shell = cabin(car, { belt: 1.37, roof: 1.9, screen: [-1.0, -1.02], back: [-halfZ + 0.12, -halfZ + 0.3], width: [0.94, 0.79], bow: 0, stations: [-2.2, -1.6] });
    car.drape(ROLE.GLASS, shell, 'side', rounded([[-2.42, 1.48], [-1.2, 1.48], [-1.2, 1.78], [-2.34, 1.78]], 0.05));
    car.drape(ROLE.GLASS, shell, 'rear', rounded([[-0.72, 1.46], [0.72, 1.46], [0.66, 1.8], [-0.66, 1.8]], 0.05), { both: false });
  });
  car.box(ROLE.TRIM, [1.5, 0.3, halfZ * 2 - 0.6], [0, 0.52, 0]);
  for (const z of axles) car.wheels({ radius: wheelRadius, rim: 0.255, z, x: halfX - 0.16, width: 0.28, spokes: 6 });
  return car.merge();
}

export function createLargeSuvGeometry() {
  const type = TRAFFIC_TYPES['large-suv'];
  const { halfX, halfZ, wheelRadius } = type;
  const axles = [1.67, -1.4];
  const car = coachBuilder();
  const body = lowerBody(car, type, {
    axles,
    waist: BIG_WAIST,
    gap: 0.065,
    nose: bigNose(halfZ),
    tail: (u, v) => -halfZ + 0.08 + 0.1 * u ** 4 + 0.03 * v,
    top: curve([[-halfZ, 1.24], [0.9, 1.25], [1.7, 1.24], [2.2, 1.21], [halfZ, 1.15]]),
    bottom: () => 0.34,
    crown: 0.03,
    radius: 0.055,
    stations: [-0.8, -0.4, 0, 0.4, 0.8, 1.1, 2.35],
  });
  const cab = cabin(car, {
    belt: 1.23,
    roof: curve([[-2.6, 1.86], [-1.4, 1.9], [-0.2, 1.91], [0.3, 1.89], [0.6, 1.85]]),
    screen: [1.28, 0.42],
    back: [-2.6, -2.34],
    width: [0.95, 0.77],
    stations: [-2, -1.5, -1, -0.5, 0],
  });
  pane(car, cab, 'front', [[-0.8, 1.28], [0.8, 1.28], [0.68, 1.79], [-0.68, 1.79]], { both: false });
  pane(car, cab, 'rear', [[-0.74, 1.27], [0.74, 1.27], [0.66, 1.75], [-0.66, 1.75]], { both: false });
  pane(car, cab, 'side', [[0.04, 1.3], [0.84, 1.3], [0.3, 1.78], [0.04, 1.78]]);
  pane(car, cab, 'side', [[-0.98, 1.3], [-0.06, 1.3], [-0.06, 1.78], [-0.94, 1.78]]);
  pane(car, cab, 'side', [[-2.26, 1.3], [-1.09, 1.3], [-1.05, 1.78], [-2.12, 1.78]]);

  bigFace(car, body, type);
  car.line(ROLE.TRIM, body, 'side', [[1.0, 0.4], [1.04, 1.18]]);
  car.line(ROLE.TRIM, body, 'side', [[-0.01, 0.4], [-0.01, 1.2]]);
  car.line(ROLE.TRIM, body, 'side', [[-1.03, 1.2], [-1.0, 0.98], [-0.86, 0.72]]);
  for (const z of [-0.8, 0.18]) car.pair(ROLE.PAINT, [0.03, 0.035, 0.17], [halfX - 0.03, 1.08, z]);
  car.line(ROLE.TRIM, body, 'side', [[-0.85, 0.42], [1.12, 0.42]], 0.07);
  // Roof rails.
  car.rod(ROLE.ALLOY, 0.017, 2.1, 'z', [0.68, 1.945, -1.05]);
  for (const z of [-2.05, -1.05, -0.05]) car.pair(ROLE.ALLOY, [0.03, 0.05, 0.06], [0.68, 1.92, z]);

  car.line(ROLE.TRIM, body, 'rear', [[0.76, 0.72], [0.79, 1.2]]);
  car.line(ROLE.TRIM, body, 'rear', [[-0.76, 0.72], [0.76, 0.72]], 0.009, { both: false });
  car.drape(ROLE.RED, body, 'rear', rounded([[0.8, 0.78], [0.92, 0.78], [0.92, 1.2], [0.8, 1.2]], 0.03), CUT);
  car.drape(ROLE.RED, body, 'side', rounded([[-halfZ + 0.22, 0.8], [-halfZ + 0.32, 0.82], [-halfZ + 0.32, 1.17], [-halfZ + 0.22, 1.19]], 0.02), CUT);
  car.drape(ROLE.CHROME, body, 'rear', rounded([[-0.36, 1.0], [0.36, 1.0], [0.36, 1.04], [-0.36, 1.04]], 0.01), { both: false, lift: 0.01 });
  car.drape(ROLE.RED, cab, 'rear', [[-0.2, 1.805], [0.2, 1.805], [0.2, 1.825], [-0.2, 1.825]], { both: false, lift: 0.006 });
  car.pad(ROLE.PAINT, [halfX * 2 - 0.1, 0.24, 0.2], [0, 0.56, -halfZ + 0.12], 0.05);
  car.pad(ROLE.TRIM, [halfX * 2 - 0.3, 0.14, 0.18], [0, 0.4, -halfZ + 0.13], 0.03);
  plates(car, [0.6, halfZ + 0.004], [0.86, -halfZ + 0.068]);

  doorMirrors(car, halfX + 0.08, 1.38, 0.86, [0.2, 0.2], ROLE.PAINT);
  // Roadside assistance: a beacon bar and a stripe with lettering.
  car.option(1, () => {
    car.pad(ROLE.TRIM, [1.24, 0.05, 0.26], [0, 1.97, -0.1], 0.02);
    car.pad(ROLE.AMBER, [1.2, 0.1, 0.24], [0, 2.04, -0.1], 0.03);
    car.drape(ROLE.AMBER, body, 'side', [[-0.95, 0.74], [1.12, 0.74], [1.12, 0.8], [-0.95, 0.8]], { lift: 0.006 });
    for (const side of [1, -1]) car.lettering(ROLE.TRIM, 'ROADSIDE', { height: 0.17, at: [side * halfX, 0.95, 0.06], side, onto: body });
  });
  car.box(ROLE.TRIM, [1.5, 0.3, halfZ * 2 - 0.6], [0, 0.48, 0]);
  for (const z of axles) car.wheels({ radius: wheelRadius, rim: 0.27, z, x: halfX - 0.16, width: 0.28, spokes: 5 });
  return car.merge();
}

export function createMinivanGeometry() {
  const type = TRAFFIC_TYPES.minivan;
  const { halfX, halfZ, wheelRadius } = type;
  const axles = [1.64, -1.42];
  const car = coachBuilder();
  const body = lowerBody(car, type, {
    axles,
    waist: [[0.22, -0.07], [0.5, -0.014], [0.76, 0], [0.95, -0.01], [1.15, -0.04]],
    gap: 0.05,
    taper: 0.12,
    nose: (u, v) => halfZ - 0.02 - 0.42 * u ** 3.2 - 0.12 * v * v - 0.05 * (1 - v) ** 2,
    tail: (u, v) => -halfZ + 0.02 + 0.16 * u ** 4 + 0.05 * v,
    top: curve([[-halfZ, 1.12], [-0.6, 1.08], [0.9, 1.05], [1.5, 1.0], [2.1, 0.86], [halfZ, 0.7]]),
    bottom: () => 0.2,
    crown: 0.05,
    radius: 0.06,
    stations: [-0.9, -0.5, 0, 0.4, 0.8, 1.05, 2.3],
  });
  const cab = cabin(car, {
    belt: 1.05,
    roof: curve([[-2.5, 1.7], [-1.4, 1.755], [-0.4, 1.76], [0.1, 1.73], [0.45, 1.67]]),
    screen: [1.62, 0.32],
    back: [-2.52, -2.24],
    width: [0.945, 0.73],
    bow: 0.24,
    crown: 0.04,
    stations: [-2, -1.5, -1, -0.5, 0],
  });
  pane(car, cab, 'front', [[-0.8, 1.11], [0.8, 1.11], [0.64, 1.6], [-0.64, 1.6]], { both: false });
  pane(car, cab, 'rear', [[-0.72, 1.13], [0.72, 1.13], [0.62, 1.58], [-0.62, 1.58]], { both: false });
  pane(car, cab, 'side', [[0.16, 1.1], [1.02, 1.1], [0.28, 1.61], [0.16, 1.61]]);
  pane(car, cab, 'side', [[-1.02, 1.13], [0.07, 1.11], [0.07, 1.62], [-0.98, 1.62]]);
  pane(car, cab, 'side', [[-2.2, 1.17], [-1.11, 1.14], [-1.07, 1.62], [-2.02, 1.6]]);

  // Face: a slim grille over a wide lower one, swept-back lamps.
  const middle = { both: false, ...CUT };
  car.drape(ROLE.TRIM, body, 'front', rounded([[-0.42, 0.66], [0.42, 0.66], [0.5, 0.75], [-0.5, 0.75]], 0.03), middle);
  car.drape(ROLE.CHROME, body, 'front', [[-0.5, 0.757], [0.5, 0.757], [0.5, 0.775], [-0.5, 0.775]], { both: false, lift: 0.008 });
  car.drape(ROLE.TRIM, body, 'front', rounded([[-0.62, 0.3], [0.62, 0.3], [0.54, 0.45], [-0.54, 0.45]], 0.04), middle);
  sweptLamps(car, body, { from: 0.54, to: 0.86, low: 0.665, high: 0.77, rise: 0.05 });
  car.line(ROLE.TRIM, body, 'side', [[1.06, 0.26], [1.18, 0.98]]);
  car.line(ROLE.TRIM, body, 'side', [[0.11, 0.26], [0.11, 1.02]]);
  car.line(ROLE.TRIM, body, 'side', [[-1.06, 1.05], [-1.02, 0.66], [-0.9, 0.52]]);
  // The rail of the sliding door.
  car.line(ROLE.TRIM, body, 'side', [[-2.2, 1.0], [-1.06, 0.98]], 0.016);
  for (const z of [-0.1, 0.32]) car.pair(ROLE.PAINT, [0.03, 0.035, 0.17], [halfX - 0.03, 0.92, z]);

  car.drape(ROLE.RED, body, 'rear', rounded([[0.6, 0.84], [0.84, 0.84], [0.84, 1.07], [0.68, 1.05]], 0.03), CUT);
  car.drape(ROLE.RED, body, 'side', rounded([[-halfZ + 0.22, 0.86], [-halfZ + 0.4, 0.9], [-halfZ + 0.46, 1.04], [-halfZ + 0.24, 1.06]], 0.02), CUT);
  car.drape(ROLE.CHROME, body, 'rear', [[-0.44, 0.965], [0.44, 0.965], [0.44, 0.985], [-0.44, 0.985]], { both: false, lift: 0.01 });
  car.line(ROLE.TRIM, body, 'rear', [[-0.7, 0.58], [0.7, 0.58]], 0.009, { both: false });
  car.drape(ROLE.TRIM, body, 'rear', rounded([[-0.72, 0.22], [0.72, 0.22], [0.66, 0.36], [-0.66, 0.36]], 0.04), { both: false, cut: true });
  car.drape(ROLE.RED, body, 'rear', rounded([[0.56, 0.42], [0.76, 0.42], [0.76, 0.46], [0.56, 0.46]], 0.01));
  car.drape(ROLE.RED, cab, 'rear', [[-0.16, 1.64], [0.16, 1.64], [0.16, 1.66], [-0.16, 1.66]], { both: false, lift: 0.006 });
  plates(car, [0.53, halfZ - 0.02], [0.78, -halfZ + 0.032]);

  doorMirrors(car, halfX + 0.05, 1.16, 0.98, [0.2, 0.14], ROLE.PAINT);
  car.option(1, () => roofBox(car, 1.735, -0.75));
  car.box(ROLE.TRIM, [1.5, 0.2, halfZ * 2 - 0.8], [0, 0.33, 0]);
  for (const z of axles) car.wheels({ radius: wheelRadius, rim: 0.225, z, x: halfX - 0.13, width: 0.22, spokes: 7 });
  return car.merge();
}

/** What a sedan and a hatchback have in common: face, front doors, sills and running gear. */
function smallCarFace(car, body, { halfX, halfZ }) {
  const middle = { both: false, ...CUT };
  car.drape(ROLE.TRIM, body, 'front', rounded([[-0.4, 0.585], [0.4, 0.585], [0.47, 0.67], [-0.47, 0.67]], 0.03), middle);
  car.drape(ROLE.CHROME, body, 'front', [[-0.46, 0.676], [0.46, 0.676], [0.46, 0.69], [-0.46, 0.69]], { both: false, lift: 0.008 });
  car.drape(ROLE.TRIM, body, 'front', rounded([[-0.6, 0.25], [0.6, 0.25], [0.5, 0.41], [-0.5, 0.41]], 0.04), middle);
  sweptLamps(car, body, { from: 0.5, to: 0.8, low: 0.585, high: 0.68, rise: 0.05 });
  car.line(ROLE.TRIM, body, 'side', [[-0.75, 0.24], [0.85, 0.24]], 0.03);
  plates(car, [0.48, halfZ - 0.01], [0.7, -halfZ + 0.016]);
  doorMirrors(car, halfX + 0.06, 1.01, 0.66, [0.17, 0.12], ROLE.PAINT);
  car.box(ROLE.TRIM, [1.36, 0.16, halfZ * 2 - 0.8], [0, 0.27, 0]);
}

const smallNose = (halfZ) => (u, v) => halfZ - 0.02 - 0.4 * u ** 3.2 - 0.13 * v * v - 0.05 * (1 - v) ** 2;
const SMALL_WAIST = [[0.18, -0.08], [0.42, -0.018], [0.62, 0], [0.78, -0.012], [0.98, -0.05]];

function sedan(car) {
  const type = TRAFFIC_TYPES.sedan;
  const { halfX, halfZ, wheelRadius } = type;
  const axles = [1.46, -1.36];
  const body = lowerBody(car, type, {
    axles,
    waist: SMALL_WAIST,
    gap: 0.045,
    taper: 0.12,
    nose: smallNose(halfZ),
    tail: (u, v) => -halfZ + 0.01 + 0.2 * u ** 3.4 + 0.05 * (1 - v) ** 2,
    top: curve([[-halfZ, 0.98], [-1.7, 1.0], [-0.8, 0.96], [0.6, 0.93], [1.2, 0.9], [1.9, 0.79], [halfZ, 0.64]]),
    bottom: () => 0.17,
    crown: 0.045,
    radius: 0.05,
    stations: [-0.8, -0.4, 0, 0.4, 0.8, 2.1, -2.1],
  });
  const cab = cabin(car, {
    belt: 0.93,
    roof: curve([[-1.3, 1.3], [-0.9, 1.4], [-0.35, 1.45], [0.05, 1.44], [0.4, 1.38]]),
    screen: [1.14, 0.22],
    back: [-1.7, -0.92],
    width: [0.86, 0.62],
    bow: 0.2,
    crown: 0.035,
    stations: [-0.7, -0.35, 0],
  });
  pane(car, cab, 'front', [[-0.71, 0.98], [0.71, 0.98], [0.55, 1.345], [-0.55, 1.345]], { both: false });
  pane(car, cab, 'rear', [[-0.66, 1.03], [0.66, 1.03], [0.52, 1.33], [-0.52, 1.33]], { both: false });
  pane(car, cab, 'side', [[-0.12, 0.98], [0.7, 0.97], [0.14, 1.335], [-0.12, 1.345]]);
  pane(car, cab, 'side', [[-1.18, 1.0], [-0.2, 0.98], [-0.2, 1.345], [-0.84, 1.325]]);

  smallCarFace(car, body, type);
  car.line(ROLE.TRIM, body, 'side', [[0.86, 0.24], [0.96, 0.6], [0.93, 0.88]]);
  car.line(ROLE.TRIM, body, 'side', [[-0.16, 0.24], [-0.16, 0.92]]);
  car.line(ROLE.TRIM, body, 'side', [[-1.1, 0.95], [-1.0, 0.66], [-0.86, 0.5]]);
  for (const z of [-0.88, 0.06]) car.pair(ROLE.PAINT, [0.03, 0.03, 0.16], [halfX - 0.03, 0.83, z]);

  car.drape(ROLE.RED, body, 'rear', rounded([[0.46, 0.73], [0.79, 0.75], [0.8, 0.9], [0.5, 0.87]], 0.02), CUT);
  car.drape(ROLE.WHITE, body, 'rear', rounded([[0.52, 0.75], [0.6, 0.755], [0.6, 0.79], [0.525, 0.785]], 0.01), { lift: 0.007 });
  car.drape(ROLE.RED, body, 'side', rounded([[-halfZ + 0.24, 0.77], [-halfZ + 0.46, 0.8], [-halfZ + 0.44, 0.9], [-halfZ + 0.24, 0.91]], 0.02), CUT);
  car.drape(ROLE.CHROME, body, 'rear', [[-0.42, 0.835], [0.42, 0.835], [0.42, 0.852], [-0.42, 0.852]], { both: false, lift: 0.008 });
  car.line(ROLE.TRIM, body, 'rear', [[-0.7, 0.56], [0.7, 0.56]], 0.009, { both: false });
  car.drape(ROLE.TRIM, body, 'rear', rounded([[-0.62, 0.2], [0.62, 0.2], [0.56, 0.33], [-0.56, 0.33]], 0.04), { both: false, ...CUT });
  car.drape(ROLE.RED, cab, 'rear', [[-0.14, 1.355], [0.14, 1.355], [0.14, 1.37], [-0.14, 1.37]], { both: false, lift: 0.006 });
  for (const z of axles) car.wheels({ radius: wheelRadius, rim: 0.215, z, x: halfX - 0.125, width: 0.21, spokes: 5 });
  return body;
}

export function createSedanGeometry() {
  const car = coachBuilder();
  sedan(car);
  return car.merge();
}

/** The sedan with a lit sign on its roof. */
export function createTaxiGeometry() {
  const car = coachBuilder();
  const body = sedan(car);
  car.pad(ROLE.TRIM, [0.7, 0.035, 0.22], [0, 1.5, -0.3], 0.012);
  car.pad(ROLE.WHITE, [0.62, 0.15, 0.17], [0, 1.59, -0.3], 0.03);
  for (const front of [1, -1]) car.lettering(ROLE.TRIM, 'TAXI', { height: 0.09, at: [0, 1.59, -0.3 + front * 0.087], front });
  for (const side of [1, -1]) car.lettering(ROLE.TRIM, 'TAXI', { height: 0.2, at: [side, 0.62, 0.35], side, onto: body });
  return car.merge();
}

export function createHatchbackGeometry() {
  const type = TRAFFIC_TYPES.hatchback;
  const { halfX, halfZ, wheelRadius } = type;
  const axles = [1.27, -1.27];
  const car = coachBuilder();
  const body = lowerBody(car, type, {
    axles,
    waist: SMALL_WAIST,
    gap: 0.045,
    taper: 0.12,
    nose: smallNose(halfZ),
    tail: (u, v) => -halfZ + 0.01 + 0.18 * u ** 3.4 + 0.05 * v,
    top: curve([[-halfZ, 1.0], [-0.8, 0.98], [0.5, 0.95], [1.0, 0.92], [1.6, 0.8], [halfZ, 0.65]]),
    bottom: () => 0.18,
    crown: 0.045,
    radius: 0.05,
    stations: [-0.8, -0.4, 0, 0.4, 0.8, 1.8],
  });
  const cab = cabin(car, {
    belt: 0.95,
    roof: curve([[-1.9, 1.38], [-1.3, 1.45], [-0.5, 1.49], [-0.05, 1.485], [0.3, 1.42]]),
    screen: [1.02, 0.14],
    back: [-1.99, -1.58],
    width: [0.855, 0.64],
    bow: 0.2,
    crown: 0.035,
    stations: [-1.2, -0.8, -0.4, 0],
  });
  pane(car, cab, 'front', [[-0.71, 1.0], [0.71, 1.0], [0.56, 1.385], [-0.56, 1.385]], { both: false });
  pane(car, cab, 'rear', [[-0.62, 1.04], [0.62, 1.04], [0.53, 1.35], [-0.53, 1.35]], { both: false });
  pane(car, cab, 'side', [[-0.18, 1.0], [0.6, 0.99], [0.06, 1.375], [-0.18, 1.385]]);
  pane(car, cab, 'side', [[-1.08, 1.02], [-0.26, 1.0], [-0.26, 1.385], [-1.02, 1.375]]);
  pane(car, cab, 'side', [[-1.52, 1.12], [-1.17, 1.05], [-1.12, 1.37], [-1.3, 1.35]]);

  smallCarFace(car, body, type);
  car.line(ROLE.TRIM, body, 'side', [[0.74, 0.25], [0.84, 0.6], [0.8, 0.9]]);
  car.line(ROLE.TRIM, body, 'side', [[-0.22, 0.25], [-0.22, 0.94]]);
  car.line(ROLE.TRIM, body, 'side', [[-1.12, 0.97], [-1.0, 0.68], [-0.84, 0.52]]);
  for (const z of [-0.9, 0]) car.pair(ROLE.PAINT, [0.03, 0.03, 0.16], [halfX - 0.03, 0.85, z]);

  car.drape(ROLE.RED, body, 'rear', rounded([[0.55, 0.72], [0.8, 0.74], [0.8, 0.96], [0.6, 0.93]], 0.03), CUT);
  car.drape(ROLE.WHITE, body, 'rear', rounded([[0.6, 0.745], [0.68, 0.75], [0.68, 0.79], [0.61, 0.785]], 0.01), { lift: 0.007 });
  car.drape(ROLE.RED, body, 'side', rounded([[-halfZ + 0.22, 0.76], [-halfZ + 0.4, 0.82], [-halfZ + 0.4, 0.93], [-halfZ + 0.24, 0.94]], 0.02), CUT);
  car.line(ROLE.TRIM, body, 'rear', [[-0.66, 0.58], [0.66, 0.58]], 0.009, { both: false });
  car.drape(ROLE.TRIM, body, 'rear', rounded([[-0.62, 0.21], [0.62, 0.21], [0.56, 0.38], [-0.56, 0.38]], 0.04), { both: false, ...CUT });
  // A small spoiler over the rear window.
  car.pad(ROLE.PAINT, [1.12, 0.03, 0.2], [0, 1.405, -1.68], 0.012);
  car.box(ROLE.RED, [0.24, 0.012, 0.01], [0, 1.4, -1.782]);
  for (const z of axles) car.wheels({ radius: wheelRadius, rim: 0.205, z, x: halfX - 0.12, width: 0.2, spokes: 8 });
  return car.merge();
}

/** An old two-door coupe: wheels, tail lamps and shut lines for the model's body. */
export function createClassicGeometry(model) {
  const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES.classic;
  const car = coachBuilder();
  const body = car.adopt(model);
  // A dark surround keeps the lamps apart from red paint.
  car.drape(ROLE.TRIM, body, 'rear', rounded([[0.25, 0.61], [0.7, 0.61], [0.7, 0.75], [0.25, 0.75]], 0.02), { lift: 0.008 });
  for (const x of [0.275, 0.415, 0.555]) {
    car.drape(ROLE.RED, body, 'rear', [[x, 0.64], [x + 0.12, 0.64], [x + 0.12, 0.73], [x, 0.73]], { lift: 0.014 });
  }
  plates(car, [0.42, halfZ - 0.02], [0.42, -halfZ + 0.02]);
  const axles = [1.567, -1.256];
  car.wells(axles, { halfX, radius: wheelRadius });
  for (const z of axles) car.wheels({ radius: wheelRadius, rim: 0.2, z, x: halfX - 0.14, width: 0.2, spokes: 5 });
  return car.merge();
}

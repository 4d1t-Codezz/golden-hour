import { CUT, ROLE, cabin, coachBuilder, curve, doorMirrors, lowerBody, pane, plates, rounded } from './coachwork.js';
import { ladderRack } from './roadVehicles.js';
import { TRAFFIC_TYPES } from '../game/trafficTypes.js';

/**
 * Vehicles that work for a living: van, box truck, semi and coach. Modelled in code with the tools of
 * coachwork.js; the semi's tractor and the coach start from a model's body (scripts/prepare-traffic.py).
 * Metres, +z forward, wheels on y = 0.
 */

export function createVanGeometry() {
  const type = TRAFFIC_TYPES.van;
  const { halfX, halfZ, wheelRadius } = type;
  const axles = [1.95, -1.72];
  const car = coachBuilder();
  const body = lowerBody(car, type, {
    axles,
    waist: [[0.34, -0.04], [0.6, -0.008], [0.9, 0], [1.4, -0.01]],
    gap: 0.06,
    taper: 0.1,
    nose: (u, v) => halfZ - 0.03 - 0.3 * u ** 3.4 - 0.16 * v * v,
    tail: () => -halfZ + 0.04,
    top: curve([[-halfZ, 1.36], [1.6, 1.36], [2.1, 1.31], [2.5, 1.2], [halfZ, 1.02]]),
    bottom: () => 0.34,
    crown: 0.03,
    radius: 0.05,
    stations: [-1, -0.5, 0, 0.5, 1, 1.4, 2.6],
  });
  const cab = cabin(car, {
    belt: 1.34,
    roof: curve([[-2.9, 2.5], [-2.4, 2.56], [0.4, 2.56], [0.8, 2.52], [1.1, 2.44]]),
    screen: [2.28, 1.12],
    back: [-halfZ + 0.04, -halfZ + 0.1],
    width: [0.98, 0.86],
    bow: 0.2,
    stations: [-2, -1, 0, 0.5],
  });
  pane(car, cab, 'front', [[-0.82, 1.42], [0.82, 1.42], [0.72, 2.3], [-0.72, 2.3]], { both: false });
  pane(car, cab, 'side', [[0.62, 1.46], [1.76, 1.42], [1.06, 2.2], [0.62, 2.2]]);
  for (const side of [-1, 1]) {
    pane(car, cab, 'rear', [[0.1, 1.5], [0.76, 1.5], [0.72, 2.16], [0.1, 2.16]].map(([x, y]) => [side * x, y]), { both: false });
  }

  // Face: a black grille over a wide plastic bumper.
  const middle = { both: false, ...CUT };
  car.drape(ROLE.TRIM, body, 'front', rounded([[-0.5, 0.78], [0.5, 0.78], [0.56, 0.99], [-0.56, 0.99]], 0.04), middle);
  for (const y of [0.84, 0.92]) car.drape(ROLE.CHROME, body, 'front', [[-0.48, y - 0.008], [0.48, y - 0.008], [0.48, y + 0.008], [-0.48, y + 0.008]], { both: false, lift: 0.012 });
  car.drape(ROLE.TRIM, body, 'front', rounded([[-0.86, 0.38], [0.86, 0.38], [0.9, 0.68], [-0.9, 0.68]], 0.05), middle);
  car.drape(ROLE.TRIM, body, 'front', rounded([[0.6, 0.78], [0.88, 0.8], [0.86, 1.06], [0.64, 1.0]], 0.04), CUT);
  car.drape(ROLE.WHITE, body, 'front', rounded([[0.63, 0.86], [0.85, 0.88], [0.835, 1.03], [0.66, 0.98]], 0.03), { lift: 0.009 });
  car.drape(ROLE.AMBER, body, 'side', rounded([[halfZ - 0.52, 0.86], [halfZ - 0.36, 0.86], [halfZ - 0.4, 1.02], [halfZ - 0.54, 1.02]], 0.03), CUT);

  // Doors: front, sliding with its rail, and the pair at the rear.
  car.line(ROLE.TRIM, body, 'side', [[1.7, 1.33], [1.46, 0.96], [1.42, 0.42]]);
  car.line(ROLE.TRIM, body, 'side', [[0.5, 0.42], [0.5, 1.35]]);
  car.line(ROLE.TRIM, cab, 'side', [[0.5, 1.37], [0.5, 2.3]]);
  car.line(ROLE.TRIM, body, 'side', [[-0.86, 0.42], [-0.86, 1.35]]);
  car.line(ROLE.TRIM, cab, 'side', [[-0.86, 1.37], [-0.86, 2.3], [0.5, 2.3]]);
  car.line(ROLE.TRIM, body, 'side', [[-2.5, 1.27], [-0.86, 1.27]], 0.03);
  car.line(ROLE.TRIM, body, 'side', [[-1.18, 0.74], [1.4, 0.74]], 0.09);
  for (const z of [0.36, 0.68]) car.pair(ROLE.TRIM, [0.04, 0.045, 0.18], [halfX - 0.02, 1.2, z]);
  car.line(ROLE.TRIM, body, 'rear', [[0, 0.62], [0, 1.35]], 0.014, { both: false });
  car.line(ROLE.TRIM, cab, 'rear', [[0, 1.37], [0, 2.34]], 0.014, { both: false });
  for (const [y, x] of [[0.86, 0.95], [1.42, 0.92], [2.18, 0.83]]) car.pair(ROLE.TRIM, [0.05, 0.1, 0.05], [x, y, -halfZ + 0.05]);
  car.box(ROLE.TRIM, [0.2, 0.045, 0.04], [0.16, 1.14, -halfZ + 0.03]);
  car.drape(ROLE.TRIM, body, 'rear', rounded([[-0.66, 0.84], [-0.18, 0.84], [-0.18, 1.06], [-0.66, 1.06]], 0.02), { both: false });
  car.pad(ROLE.TRIM, [halfX * 2 - 0.1, 0.22, 0.2], [0, 0.49, -halfZ + 0.1], 0.03);
  for (let i = 0; i < 4; i++) car.box(ROLE.ALLOY, [0.86, 0.006, 0.012], [0, 0.602, -halfZ + 0.05 + i * 0.035]);

  car.drape(ROLE.RED, body, 'rear', rounded([[0.84, 0.8], [0.95, 0.8], [0.95, 1.31], [0.84, 1.31]], 0.02), CUT);
  car.drape(ROLE.AMBER, body, 'rear', rounded([[0.85, 0.94], [0.94, 0.94], [0.94, 1.04], [0.85, 1.04]], 0.01), { lift: 0.009 });
  car.drape(ROLE.RED, cab, 'rear', [[-0.18, 2.4], [0.18, 2.4], [0.18, 2.43], [-0.18, 2.43]], { both: false, lift: 0.008 });
  plates(car, [0.52, halfZ - 0.02], [0.95, -halfZ + 0.03, -0.42]);

  doorMirrors(car, halfX + 0.08, 1.62, 1.62, [0.2, 0.32]);
  car.option(1, () => ladderRack(car, { posts: [[0.8, -2.5, 2.5], [0.8, 0.2, 2.5]], top: 2.7, from: -2.7, to: 0.5, half: 0.8 }));
  car.option(2, () => {
    for (const side of [1, -1]) {
      car.lettering(ROLE.TRIM, 'TARNWICK', { height: 0.3, at: [side, 1.86, -1.1], side, onto: cab });
      car.lettering(ROLE.TRIM, 'ELECTRIC', { height: 0.14, at: [side, 1.55, -1.1], side, onto: cab });
    }
  });
  car.box(ROLE.TRIM, [1.56, 0.5, 5.2], [0, 0.6, 0]);
  for (const z of axles) car.wheels({ radius: wheelRadius, rim: 0.215, z, x: halfX - 0.14, width: 0.24, spokes: 0 });
  return car.merge();
}

/** The back of a cargo box: a steel frame and two swing doors with their hinges and lock rods. */
function cargoDoors({ box, pair, rod }, { halfX, floor, roof, back }) {
  const bottom = floor + 0.07;
  const top = roof - 0.17;
  const height = top - bottom;
  const middle = (top + bottom) / 2;
  const leaf = halfX - 0.11;
  // Frame, with a dark seal showing in the gaps between it and the doors.
  box(ROLE.TRIM, [leaf * 2 + 0.03, height + 0.03, 0.02], [0, middle, back - 0.004]);
  box(ROLE.ALLOY, [halfX * 2, 0.16, 0.06], [0, roof - 0.07, back - 0.02]);
  pair(ROLE.ALLOY, [0.1, roof - floor, 0.06], [halfX - 0.05, (roof + floor) / 2, back - 0.02]);
  box(ROLE.ALLOY, [halfX * 2, 0.13, 0.1], [0, floor - 0.01, back - 0.01]);
  box(ROLE.TAPE, [halfX * 2 - 0.02, 0.05, 0.006], [0, floor - 0.01, back - 0.062]);
  // White corners outline the box at night.
  pair(ROLE.PLATE, [0.3, 0.05, 0.006], [halfX - 0.17, roof - 0.12, back - 0.052]);
  pair(ROLE.PLATE, [0.05, 0.3, 0.006], [halfX - 0.045, roof - 0.27, back - 0.052]);

  pair(ROLE.PANEL, [leaf - 0.03, height - 0.03, 0.03], [leaf / 2 - 0.004, middle, back - 0.024]);
  // Edge trim and a kick plate stiffen each door.
  for (const x of [0.03, leaf - 0.035]) pair(ROLE.ALLOY, [0.045, height - 0.03, 0.008], [x, middle, back - 0.042]);
  for (const y of [bottom + 0.16, top - 0.04]) pair(ROLE.ALLOY, [leaf - 0.1, y < middle ? 0.27 : 0.05, 0.006], [leaf / 2, y, back - 0.041]);
  for (let i = 0; i < 4; i++) {
    const y = bottom + 0.22 + (i * (height - 0.4)) / 3;
    pair(ROLE.ALLOY, [0.2, 0.06, 0.016], [leaf - 0.06, y, back - 0.05]);
    rod(ROLE.ALLOY, 0.017, 0.1, 'y', [leaf + 0.005, y, back - 0.062]);
  }
  for (const x of [0.2, 0.74]) {
    rod(ROLE.ALLOY, 0.015, height + 0.1, 'y', [x, middle, back - 0.082]);
    for (const y of [bottom - 0.03, top + 0.03]) pair(ROLE.ALLOY, [0.11, 0.06, 0.05], [x, y, back - 0.075]);
    for (const t of [0.14, 0.38, 0.62, 0.86]) pair(ROLE.ALLOY, [0.075, 0.045, 0.03], [x, bottom + height * t, back - 0.066]);
    // Handles lie flat across the door, held by a catch.
    const y = bottom + 0.62 + (x > 0.5 ? 0.1 : 0);
    rod(ROLE.ALLOY, 0.012, 0.36, 'x', [x + 0.17, y, back - 0.094]);
    pair(ROLE.TRIM, [0.05, 0.09, 0.035], [x + 0.31, y, back - 0.075]);
  }
}

/** A cargo box from `back` to `front` with its doors, tape, marker lamps and under-run bar. */
function cargoBox(car, cargo, { posts }) {
  const { halfX, floor, roof, front, back } = cargo;
  const { box, pair } = car;
  const length = front - back;
  const middle = (front + back) / 2;
  box(ROLE.PANEL, [halfX * 2, roof - floor, length], [0, (roof + floor) / 2, middle]);
  for (const y of [floor, roof]) pair(ROLE.ALLOY, [0.05, 0.09, length + 0.02], [halfX, y, middle]);
  for (const z of posts) pair(ROLE.ALLOY, [0.09, roof - floor, 0.09], [halfX - 0.03, (roof + floor) / 2, z]);
  cargoDoors(car, cargo);
  pair(ROLE.TAPE, [0.012, 0.05, length - 0.2], [halfX + 0.02, floor + 0.1, middle]);

  box(ROLE.ALLOY, [2.24, 0.11, 0.07], [0, 0.5, back + 0.02]);
  box(ROLE.TAPE, [2.2, 0.05, 0.006], [0, 0.5, back - 0.018]);
  pair(ROLE.ALLOY, [0.09, floor - 0.6, 0.07], [0.56, (floor + 0.42) / 2, back + 0.04]);
  const lamps = floor - 0.23;
  pair(ROLE.TRIM, [0.66, 0.19, 0.05], [0.84, lamps, back + 0.02]);
  for (const x of [1.03, 0.81]) pair(ROLE.RED, [0.19, 0.12, 0.05], [x, lamps, back - 0.02]);
  pair(ROLE.PLATE, [0.14, 0.12, 0.05], [0.62, lamps, back - 0.02]);
  for (const x of [-0.16, 0, 0.16]) box(ROLE.RED, [0.07, 0.035, 0.03], [x, roof - 0.05, back - 0.04]);
  pair(ROLE.RED, [0.07, 0.035, 0.03], [halfX - 0.1, roof - 0.05, back - 0.04]);
  box(ROLE.TRIM, [0.38, 0.24, 0.02], [0, lamps - 0.05, back]);
  box(ROLE.PLATE, [0.305, 0.152, 0.02], [0, lamps - 0.06, back - 0.012]);
}

/** What companies paint on their cargo boxes: option 1 a band across it, option 2 a stripe along it. */
function liveries(car, { halfX, floor, roof, front, back }, [first, second]) {
  const height = roof - floor;
  const lean = 0.9;
  const start = back + (front - back) * 0.12;
  const bandEnd = start + 1.11;
  for (const side of [1, -1]) {
    const at = (z, y) => [side * (halfX + 0.004), y, z];
    /** A name in the middle of the wall between two stations, as large as fits. */
    const name = (word, from, to, y) => car.lettering(ROLE.PAINT, word, {
      height: Math.min(height * 0.24, ((to - from) * 0.86 * 6) / (word.length * 6 - 2)), at: at((from + to) / 2, y), side,
    });
    car.option(1, () => {
      for (const [from, to] of [[start, start + 0.75], [start + 0.95, bandEnd]]) {
        car.quad(ROLE.PAINT, [at(from, floor + 0.17), at(to, floor + 0.17), at(to + lean, roof - 0.06), at(from + lean, roof - 0.06)], side);
      }
      name(first, bandEnd + lean, front, floor + height * 0.56);
    });
    car.option(2, () => {
      const [low, high] = [floor + 0.17, floor + height * 0.34];
      car.quad(ROLE.PAINT, [at(back + 0.05, low), at(front - 0.05, low), at(front - 0.05, high), at(back + 0.05, high)], side);
      name(second, back, front, floor + height * 0.64);
    });
  }
}

/** A wide axle with a pair of tyres on each side, its beam and its mudflaps. */
function drivenAxle(car, { radius, z, halfX, flaps }) {
  car.wheels({ radius, rim: radius * 0.6, z, x: halfX - 0.27, width: 0.52, spokes: 0 });
  car.rod(ROLE.TRIM, 0.075, 1.5, 'x', [0, radius, z], 10);
  if (!flaps) return;
  car.pair(ROLE.TRIM, [0.56, 0.6, 0.02], [halfX - 0.3, 0.52, z - radius - 0.16]);
  car.pair(ROLE.ALLOY, [0.56, 0.05, 0.03], [halfX - 0.3, 0.25, z - radius - 0.165]);
}

export function createTruckGeometry() {
  const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES.truck;
  const [front, rear] = [2.72, -2.2];
  const cabHalf = 1.06;
  const car = coachBuilder();
  const cargo = { halfX, floor: 1.02, roof: 3.42, front: 1.62, back: -halfZ + 0.06 };
  cargoBox(car, cargo, { posts: [cargo.back, cargo.front] });
  liveries(car, cargo, ['MOVERS', 'OAKFELD']);
  car.box(ROLE.TRIM, [0.9, 0.24, 6.4], [0, 0.82, -0.6]);

  // Cab: it stands over the engine, with a deep windscreen.
  const lean = curve([[0, 0.02], [0.32, 0], [0.45, 0.03], [0.6, 0.16], [0.95, 0.5], [1, 0.56]]);
  const cab = car.shell(ROLE.PAINT, {
    nose: (u, v) => halfZ - 0.03 - lean(v) - 0.16 * u ** 4,
    tail: () => 1.72,
    top: () => 2.62,
    bottom: () => 0.56,
    half: (y) => cabHalf - 0.1 * Math.max(0, (y - 1.5) / 1.1) ** 1.4 - 0.03 * Math.max(0, (0.9 - y) / 0.4),
    crown: 0.05,
    radius: 0.09,
    arches: [{ z: front, y: wheelRadius, r: 0.57 }],
    stations: [2, 3.35],
    rows: 12,
  });
  pane(car, cab, 'front', [[-0.9, 1.6], [0.9, 1.6], [0.82, 2.42], [-0.82, 2.42]], { both: false });
  pane(car, cab, 'side', [[2.08, 1.62], [3.42, 1.54], [3.16, 2.34], [2.08, 2.34]]);
  car.line(ROLE.TRIM, cab, 'side', [[1.98, 0.7], [1.98, 2.44], [3.2, 2.44]]);
  car.line(ROLE.TRIM, cab, 'side', [[3.52, 1.5], [3.44, 1.06]]);
  car.pair(ROLE.TRIM, [0.05, 0.05, 0.2], [cabHalf, 1.42, 2.16]);
  car.drape(ROLE.TRIM, cab, 'front', rounded([[-0.78, 1.04], [0.78, 1.04], [0.8, 1.34], [-0.8, 1.34]], 0.05), { both: false, ...CUT });
  for (const y of [1.12, 1.19, 1.26]) car.drape(ROLE.ALLOY, cab, 'front', [[-0.7, y - 0.01], [0.7, y - 0.01], [0.7, y + 0.01], [-0.7, y + 0.01]], { both: false, lift: 0.012 });
  car.pad(ROLE.TRIM, [cabHalf * 2 - 0.02, 0.36, 0.26], [0, 0.72, halfZ - 0.12], 0.05);
  for (const [role, x, w] of [[ROLE.WHITE, 0.76, 0.28], [ROLE.AMBER, 0.95, 0.07]]) car.pair(role, [w, 0.15, 0.03], [x, 0.78, halfZ + 0.002]);
  for (const x of [-0.72, 0, 0.72]) car.pad(ROLE.AMBER, [0.12, 0.05, 0.08], [x, 2.68, 3.02], 0.015);
  car.box(ROLE.PLATE, [0.305, 0.152, 0.012], [0, 0.72, halfZ + 0.012]);
  doorMirrors(car, 1.24, 1.98, 3.36, [0.2, 0.46], ROLE.TRIM);
  car.pair(ROLE.TRIM, [0.2, 0.04, 0.05], [1.1, 2.2, 3.36]);
  car.box(ROLE.TRIM, [1.5, 0.5, 1.9], [0, 0.78, 2.72]);

  // Below the box: side guards and the fuel tank.
  for (const y of [0.6, 0.84]) car.pair(ROLE.ALLOY, [0.04, 0.09, 2.3], [halfX - 0.08, y, 0.1]);
  car.rod(ROLE.ALLOY, 0.26, 1.1, 'z', [0.82, 0.68, 0.9], 18);
  car.pair(ROLE.TRIM, [0.09, 0.2, 5.6], [0.42, 0.76, -1]);

  car.wheels({ radius: wheelRadius, rim: 0.27, z: front, x: 0.9, width: 0.28, spokes: 0 });
  drivenAxle(car, { radius: wheelRadius, z: rear, halfX: 1.16, flaps: true });
  return car.merge();
}

/** The semi: a trailer behind the model's `tractor`. */
export function createSemiGeometry(tractor) {
  const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES.semi;
  const car = coachBuilder();
  const cab = car.adopt(tractor);
  const trailer = { halfX, floor: 1.24, roof: 4.05, front: 3.62, back: -halfZ + 0.1 };
  cargoBox(car, trailer, { posts: [trailer.back, trailer.front] });
  liveries(car, trailer, ['HOLLINMERE', 'FARROW LINES']);
  // The frame, the landing gear and the rail that carries the trailer's axles.
  car.pair(ROLE.TRIM, [0.1, 0.24, trailer.front - trailer.back - 0.5], [0.5, 1.08, (trailer.front + trailer.back) / 2]);
  car.pair(ROLE.ALLOY, [0.12, 0.72, 0.12], [0.76, 0.86, 0.2]);
  car.pair(ROLE.ALLOY, [0.3, 0.04, 0.26], [0.76, 0.48, 0.2]);
  for (const z of [-7.0, -8.25]) drivenAxle(car, { radius: wheelRadius, z, halfX, flaps: z < -8 });
  for (const z of [3.43, 2.24]) drivenAxle(car, { radius: wheelRadius, z, halfX, flaps: z < 3 });
  car.wheels({ radius: wheelRadius, rim: 0.3, z: 8.82, x: 1.08, width: 0.3, spokes: 0 });
  // The model has no side windows, no doors, and a hood that covers its grille and its bumper.
  const front = { both: false, ...CUT };
  car.drape(ROLE.CHROME, cab, 'front', rounded([[-0.62, 0.84], [0.62, 0.84], [0.62, 1.86], [-0.62, 1.86]], 0.06), front);
  car.drape(ROLE.TRIM, cab, 'front', rounded([[-0.55, 0.9], [0.55, 0.9], [0.55, 1.79], [-0.55, 1.79]], 0.03), { both: false, lift: 0.014 });
  for (let i = -5; i <= 5; i++) car.box(ROLE.CHROME, [0.03, 0.88, 0.02], [i * 0.092, 1.345, 9.43]);
  car.pad(ROLE.CHROME, [2.44, 0.36, 0.12], [0, 0.58, halfZ - 0.06], 0.03);
  car.box(ROLE.PLATE, [0.305, 0.152, 0.012], [0, 0.56, halfZ + 0.004]);
  pane(car, cab, 'side', [[6.0, 2.06], [6.98, 2.06], [6.86, 2.66], [6.0, 2.66]]);
  car.line(ROLE.TRIM, cab, 'side', [[5.86, 1.0], [5.86, 2.74], [6.96, 2.74]]);
  return car.merge();
}

/** The coach: wheels, mirrors and plates for the model's body. */
export function createBusGeometry(coach) {
  const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES.bus;
  const car = coachBuilder();
  car.adopt(coach);
  const axles = [3.26, -2.94];
  car.wells(axles, { halfX, radius: wheelRadius });
  for (const z of axles) car.wheels({ radius: wheelRadius, rim: 0.28, z, x: halfX - 0.19, width: 0.3, spokes: 0 });
  doorMirrors(car, halfX + 0.08, 2.0, halfZ - 0.1, [0.2, 0.4]);
  plates(car, [0.55, halfZ], [0.7, -halfZ]);
  return car.merge();
}

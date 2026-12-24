// Puts every car of the garage through a magazine road test in the simulation and prints the
// results beside the published figures.
//   node scripts/roadTest.mjs
import { pathToFileURL } from 'node:url';
import { CAR_SPECS } from '../src/game/carSpecs.js';
import { createVehicle, stepVehicle } from '../src/game/vehicle.js';

const DT = 1 / 240;
const KMH = 1 / 3.6;
export const MPH = 0.44704;
const QUARTER_MILE = 402.336;
// American magazines start the clock once the car has rolled one foot, as at a drag strip.
const ROLLOUT = 0.3048;
const TURNED_OFF = { throttle: 0, brake: 0, steer: 0, handbrake: false };

function rolling(spec, speed, gear) {
  const car = createVehicle(0, 0, 0, spec);
  car.speed = car.vz = speed;
  car.gear = Math.min(gear, spec.gears);
  return car;
}

/** Full-throttle run from rest: seconds to each speed, and the quarter mile. */
function accelerate(spec) {
  const car = createVehicle(0, 0, 0, spec);
  // Launch control holds the engine on boost at the line.
  if (spec.turbo) car.turboSpool = 1;
  const times = {};
  let rollout = null;
  for (let t = DT; t < 40; t += DT) {
    stepVehicle(car, { ...TURNED_OFF, throttle: 1 }, DT);
    if (rollout === null && car.z >= ROLLOUT) rollout = t;
    if (!times.sixty && car.speed >= 60 * MPH) times.sixty = t - rollout;
    if (!times.hundredMph && car.speed >= 100 * MPH) times.hundredMph = t - rollout;
    for (const kmh of [100, 200, 300]) if (!times[kmh] && car.speed >= kmh * KMH) times[kmh] = t;
    if (!times.quarter && car.z >= QUARTER_MILE + ROLLOUT) {
      times.quarter = t - rollout;
      times.trap = car.speed / MPH;
    }
    if (times.quarter && times[300]) break;
  }
  return times;
}

function topSpeed(spec) {
  const car = rolling(spec, 0.85 * spec.topSpeed, 0);
  for (let t = 0; t < 90; t += DT) stepVehicle(car, { ...TURNED_OFF, throttle: 1 }, DT);
  return car.speed / MPH;
}

/** Metres to stop from 60 mph. */
function brake(spec) {
  const car = rolling(spec, 60 * MPH, 3);
  while (car.speed > 0) stepVehicle(car, { ...TURNED_OFF, brake: 1 }, DT);
  return car.z;
}

/** Steady cornering acceleration (g) at 80 km/h with the wheel held over, as on a skidpad. */
function corner(spec) {
  const speed = 80 * KMH;
  const car = rolling(spec, speed, 3);
  let sum = 0;
  let samples = 0;
  for (let t = 0; t < 6; t += DT) {
    const throttle = Math.max(0, Math.min(1, 0.3 + (speed - car.speed) * 0.5));
    stepVehicle(car, { ...TURNED_OFF, throttle, steer: 1 }, DT);
    if (t > 3) {
      sum += car.latG;
      samples++;
    }
  }
  return sum / samples;
}

export function roadTest(spec) {
  const run = accelerate(spec);
  return {
    zeroToSixty: run.sixty,
    zeroToHundredMph: run.hundredMph,
    zeroTo100: run[100],
    zeroTo200: run[200],
    zeroTo300: run[300],
    quarterMile: run.quarter,
    trapMph: run.trap,
    topMph: topSpeed(spec),
    brakingMetres: brake(spec),
    lateralG: corner(spec),
  };
}

const COLUMNS = {
  zeroToSixty: ['0-60 mph', 2],
  zeroToHundredMph: ['0-100 mph', 2],
  zeroTo100: ['0-100', 2],
  zeroTo200: ['0-200', 1],
  zeroTo300: ['0-300', 1],
  quarterMile: ['1/4 mile', 2],
  trapMph: ['trap mph', 0],
  topMph: ['top mph', 0],
  brakingMetres: ['60-0 m', 1],
  lateralG: ['lateral g', 2],
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const cell = (value, digits) => (value === undefined ? '-' : value.toFixed(digits));
  console.log('simulated / published');
  console.table(
    Object.fromEntries(
      Object.entries(CAR_SPECS).map(([id, spec]) => {
        const measured = roadTest(spec);
        return [
          id,
          Object.fromEntries(
            Object.entries(COLUMNS).map(([key, [title, digits]]) => [title, `${cell(measured[key], digits)} / ${cell(spec.published[key], digits)}`]),
          ),
        ];
      }),
    ),
  );
}

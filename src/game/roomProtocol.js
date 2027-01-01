// What players in a room tell each other. Everything that arrives is another computer's word: it is
// checked here before the game uses it.
import { carModelOrDefault } from '../world/carModels.js';
import { factoryLivery, sanitizeLivery } from './livery.js';

/** Players with another number cannot share a road: raise it whenever packets or the shared traffic change. */
export const PROTOCOL = 2;
export const MAX_NAME_LENGTH = 14;
export const DEFAULT_NAME = 'Driver';

const FLAGS = { braking: 1, boosting: 2, away: 4, wrecked: 8 };
// Limits of each number in a pose, in the order they are sent.
const FIELDS = [
  ['time', -10, 1e7],
  ['x', -9000, 9000],
  ['y', -25, 60],
  ['z', -9000, 9000],
  ['heading', -7, 7],
  ['pitch', -1, 1],
  ['bank', -1, 1],
  ['speed', -40, 160],
  ['turn', -4, 4],
  ['steer', -1, 1],
  ['points', 0, 1e9],
  ['chain', 0, 10],
  ['crashes', 0, 1e6],
];
const KNOCK_FIELDS = [
  ['id', 0, 1e5],
  ['aside', -30, 30],
  ['velocity', -60, 60],
  ['yaw', -20, 20],
  ['spin', -4, 4],
];
// A tenth of a millimetre and 0.006 degrees: finer than anyone can see, and half the size to send.
const round = (value) => Math.round(value * 1e4) / 1e4;

function readNumbers(fields, values) {
  if (!Array.isArray(values)) return null;
  const result = {};
  for (const [i, [name, min, max]] of fields.entries()) {
    const value = values[i];
    if (!Number.isFinite(value) || value < min || value > max) return null;
    result[name] = value;
  }
  return result;
}

export function packPose(pose) {
  const flags = Object.entries(FLAGS).reduce((sum, [name, bit]) => sum + (pose[name] ? bit : 0), 0);
  return [...FIELDS.map(([name]) => round(pose[name] ?? 0)), flags];
}

/** The pose in a packet, or null where any of it is missing or impossible. */
export function readPose(values) {
  const pose = readNumbers(FIELDS, values);
  const flags = values?.[FIELDS.length];
  if (!pose || !Number.isInteger(flags)) return null;
  for (const [name, bit] of Object.entries(FLAGS)) pose[name] = Boolean(flags & bit);
  return pose;
}

export const packKnock = (id, knocked) => KNOCK_FIELDS.map(([name]) => round(name === 'id' ? id : knocked[name]));
export const readKnock = (values) => readNumbers(KNOCK_FIELDS, values);

/** A name fit to show: one short line without control or direction characters. */
export function cleanName(value) {
  const text = typeof value === 'string' ? value.slice(0, 200) : '';
  const plain = text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim();
  return Array.from(plain).slice(0, MAX_NAME_LENGTH).join('').trim() || DEFAULT_NAME;
}

/** Who somebody is and what they drive. A car this copy of the game does not have becomes the default one. */
export function readProfile(input) {
  const car = carModelOrDefault(typeof input?.car === 'string' ? input.car : null);
  const livery = input?.livery && input.car === car ? input.livery : factoryLivery(car);
  return { name: cleanName(input?.name), car, livery: sanitizeLivery(livery) };
}

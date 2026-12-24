import { trafficSeed } from '../game/trafficTypes.js';

/**
 * What tells vehicles of one kind apart: paint, its finish, the wheels and optional parts. Decided by
 * the stable id, like the kind itself, so that everyone in a room sees the same traffic.
 */

/** Paints as [colour, weight, share of metallic flake], weighed as on American roads. */
export const PAINTS = [
  ['#e2e3e1', 15, 0], ['#d9d9d3', 10, 0.2], ['#0b0c0e', 12, 0], ['#14171b', 9, 0.4],
  ['#a9aeb2', 10, 0.5], ['#767c82', 9, 0.45], ['#4a4f55', 9, 0.4], ['#5d6467', 3, 0],
  ['#1b2f52', 5, 0.4], ['#2c5784', 4, 0.4], ['#7b1518', 4, 0.35], ['#a3161a', 3, 0],
  ['#a59878', 2, 0.4], ['#263b30', 2, 0.4], ['#5b4636', 1, 0.4], ['#b4511d', 1, 0.3], ['#c9a227', 0.5, 0],
];
const WHITES = [['#dddfde', 6, 0], ['#d3d5d4', 3, 0]];
/** Of vans and box trucks: mostly plain white, with the odd company colour. */
const COMPANY_PAINTS = [...WHITES, ['#a9aeb2', 1, 0.3], ['#1b3a63', 1, 0], ['#8a1a1a', 1, 0], ['#a5793c', 0.6, 0], ['#26313a', 0.6, 0], ['#2f5d43', 0.5, 0]];
/** Painted on the white side of a cargo box, where white would not show. */
const LIVERY_PAINTS = [['#1b3a63', 3, 0], ['#9a1b1d', 3, 0], ['#24573d', 2, 0], ['#c0641a', 2, 0], ['#20252b', 2, 0], ['#1f6c86', 1, 0]];
const TRACTOR_PAINTS = [['#dddfde', 4, 0], ['#7d1416', 3, 0.3], ['#16305c', 3, 0.3], ['#101215', 2, 0.2], ['#2b5a3c', 1, 0.3], ['#b9812a', 1, 0.3], ['#4d3264', 0.6, 0.3]];

/**
 * Per kind: its `paints`, and its `options` as [number of the optional parts in the model, weight,
 * paints]. Without an entry a kind has the paints of private cars and no options.
 */
const KINDS = {
  suv: { options: [[0, 85], [1, 15]] },
  minivan: { options: [[0, 80], [1, 20]] },
  // Ladder rack; camper shell.
  pickup: { options: [[0, 68], [1, 16, COMPANY_PAINTS], [2, 16]] },
  // Roadside assistance.
  'large-suv': { options: [[0, 90], [1, 10, WHITES]] },
  taxi: { paints: [['#d9a514', 6, 0], ['#d49a10', 3, 0], ['#dddfde', 3, 0]] },
  classic: { paints: [['#9c1518', 3, 0], ['#1c3f7a', 3, 0.3], ['#c98a17', 2, 0], ['#101215', 2, 0], ['#245a3a', 2, 0.3], ['#b4511d', 1, 0]] },
  // Ladder rack; lettering.
  van: { paints: COMPANY_PAINTS, options: [[0, 40], [1, 25], [2, 35]] },
  truck: { options: [[0, 25, COMPANY_PAINTS], [1, 40, LIVERY_PAINTS], [2, 35, LIVERY_PAINTS]] },
  semi: { options: [[0, 35, TRACTOR_PAINTS], [1, 35, LIVERY_PAINTS], [2, 30, LIVERY_PAINTS]] },
  bus: { paints: [['#dddfde', 4, 0], ['#a9aeb2', 2, 0.4], ['#1b3a63', 2, 0.2], ['#7b1518', 2, 0.2], ['#1f5d6b', 1, 0.2]] },
};
const PLAIN = [[0, 1]];
/** How much light the wheels reflect: bright alloy, grey, black. */
const WHEELS = [[1, 6], [0.42, 3], [0.07, 2]];

/** Picks from a list of [value, weight, ...]; `share` runs from 0 to 1. */
export function weighted(list, share) {
  let left = share * list.reduce((sum, [, weight]) => sum + weight, 0);
  return list.find(([, weight]) => (left -= weight) < 0) ?? list.at(-1);
}

/** `option` counts from 1, 0 is a vehicle without extra parts; `flake` and `wheel` go to the shader. */
export function trafficLook(id, model) {
  // Other draws than for the headlamps, which take the seed itself.
  const draw = (nth) => trafficSeed(id * 4 + nth) / 2 ** 32;
  const { paints = PAINTS, options = PLAIN } = KINDS[model] ?? {};
  const [option, , optionPaints = paints] = weighted(options, draw(0));
  const [paint, , flake] = weighted(optionPaints, draw(1));
  return { paint, flake, option, wheel: weighted(WHEELS, draw(2))[0] };
}

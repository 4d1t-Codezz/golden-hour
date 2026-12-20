import { createTrack } from './track.js';

// A compressed clockwise circuit, each connector follows the through route.
// The visual flyovers are scenery, not additional branches.
export function createHoustonTrack() {
  const west = 'I-610 West Loop',
    katy = 'I-10 Katy Fwy',
    south = 'I-69 Southwest';
  return createTrack(
    [
      { kind: west, straight: 750, h: 5 },
      { kind: west, radius: 1100, angle: 9 },
      { kind: west, radius: 1100, angle: -9, h: 1 },
      { kind: west, straight: 1200, h: 4 },
      { kind: west, radius: 310, angle: -90, h: 13 },
      { kind: katy, straight: 2500, close: true, h: 1 },
      { kind: katy, radius: 340, angle: -135, h: 8 },
      { kind: south, straight: 3450, close: true, h: 2 },
      { kind: south, radius: 330, angle: -135, h: 11 },
    ],
    true,
  );
}

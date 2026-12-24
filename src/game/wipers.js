// The windscreen wipers: where they stand on a car's glass and how they move. Angles are radians on the
// glass, seen from the seat: 0 points to the passenger's side, along the lower edge, a quarter turn is up.

// Seconds a blade takes up and back.
const STROKE_UP = 0.62;
const STROKE_BACK = 0.7;
// Seconds it then rests: hardly at all in the heaviest rain, long in a drizzle.
const REST = Object.freeze([5, 0.55]);
// Below this share of full rain the glass counts as dry.
const DRY = 0.04;
// Metres from the tip of a blade to the edge of the glass.
const EDGE = 0.035;
const LONGEST_BLADE = 0.64;
// Where the arms turn, as a share of half the glass's width to the driver's side, and how far they swing.
// 'pair': two arms that move together, as most cars have. 'single': the long one of many supercars.
const LAYOUTS = Object.freeze({
  pair: [{ pivot: 0.8, park: 0.05, end: 1.53 }, { pivot: -0.03, park: 0.02, end: 1.5 }],
  single: [{ pivot: 0, park: 0.03, end: 2.66 }],
});
// The arms turn a little below the glass.
const PIVOT_DROP = -0.02;

/** The point at `reach` metres along an arm at an angle: [x, y] on the glass. */
export const alongArm = ({ pivot: [x, y] }, angle, reach) => [x - Math.cos(angle) * reach, y + Math.sin(angle) * reach];

/**
 * The arms for a windscreen (world/windscreenShape.js): pivot [x, y], the angles they park and turn back
 * at, and how far from the pivot the blade starts and ends. As long as fits the glass all the way round.
 */
export function wiperLayout({ height, half }, kind = 'pair') {
  return LAYOUTS[kind].map(({ pivot, park, end }) => {
    const arm = { pivot: [pivot * half(0), PIVOT_DROP], park, end };
    const fits = (reach) => {
      for (let i = 0; i <= 24; i++) {
        const [x, y] = alongArm(arm, park + ((end - park) * i) / 24, reach);
        if (y > height - EDGE || Math.abs(x) > half(Math.max(y, 0)) - EDGE) return false;
      }
      return true;
    };
    let to = 0.2;
    while (fits(to + 0.005)) to += 0.005;
    return { ...arm, from: Math.max(0.07, to - LONGEST_BLADE), to };
  });
}

/** Moves the wipers by the rain. `travel` is 0 with the blades parked and 1 where they turn back. */
export function createWipers() {
  let clock = 0;
  const state = { travel: 0, previous: 0, pace: 0 };
  return {
    state,
    reset() {
      clock = 0;
      Object.assign(state, { travel: 0, previous: 0, pace: 0 });
    },
    /** rain: 0..1. A stroke once begun is finished, then the blades stay down for as long as it is dry. */
    update(dt, rain) {
      state.previous = state.travel;
      const strokes = STROKE_UP + STROKE_BACK;
      if (clock > 0 || rain > DRY) clock += dt;
      if (clock > strokes) {
        const rest = REST[0] + (REST[1] - REST[0]) * Math.min(1, rain);
        if (rain <= DRY || clock > strokes + rest) clock = 0;
      }
      const isUp = clock < STROKE_UP;
      const share = isUp ? clock / STROKE_UP : Math.max(0, 1 - (clock - STROKE_UP) / STROKE_BACK);
      state.travel = 0.5 - 0.5 * Math.cos(Math.PI * share);
      // How fast it goes, as a share of its fastest: + up, - back.
      state.pace = clock > 0 && clock < strokes ? Math.sin(Math.PI * share) * (isUp ? 1 : -1) : 0;
      return state;
    },
  };
}

export const armAngle = ({ park, end }, travel) => park + (end - park) * travel;

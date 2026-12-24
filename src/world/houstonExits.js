/**
 * The exits of the loop. At each one a lane opens beside the freeway, a ramp leaves it over a gore and
 * comes down to the frontage road, which carries the ramp's lane past a side street with traffic lights
 * until an entrance ramp takes it back up. Stations are metres along the loop.
 *
 * Every measure here is lateral: metres right of the freeway's centre line. Surfaces, barriers, ground,
 * signs and the car's physics all read the same ones, so they meet.
 */
export const HOUSTON_EXITS = Object.freeze([
  { start: 410, name: 'San Felipe St', number: '9A', street: 'San Felipe St' },
  { start: 5520, name: 'Washington Ave', number: '765B', street: 'Washington Ave' },
  { start: 9900, name: 'Taylor St', number: '767A', street: 'Taylor St' },
  { start: 12090, name: 'Downtown', number: '768A', street: 'Smith St' },
  { start: 14280, name: 'Waco St', number: '770B', street: 'Waco St' },
  { start: 17930, name: 'Gray Ave', number: '129B', street: 'Gray Ave' },
  { start: 20120, name: 'Shepherd Dr', number: '128', street: 'Shepherd Dr' },
  { start: 21580, name: 'Kirby Dr', number: '127', street: 'Kirby Dr' },
  { start: 23770, name: 'Greenway Plaza', number: '126', street: 'Edloe St' },
].map(Object.freeze));

/** From the start of the lane that leaves to the end of the one that joins. */
export const EXIT_LENGTH = 900;
/** The side street and its traffic lights stand midway. */
export const JUNCTION = EXIT_LENGTH / 2;
/**
 * Metres from either end of an exit, for the ramp that leaves and the one that joins are mirror images:
 * the lane has its full width; paint splits it from the freeway; the pavements part; the ramp and the
 * frontage road become one pavement; the ramp's lane lies beside the frontage road's.
 */
export const RAMP = Object.freeze({ TAPER: 70, PAINT: 170, NOSE: 218, SPLIT: 298, JOIN: 320 });

/** Right-hand edge of the freeway's own pavement, and the white line inside it. */
export const ROAD_EDGE = 10.6;
export const EDGE_LINE = 9.38;
/** Middle of the lane that opens beside the freeway's own five. */
const LANE = 11.1;
/** Metres from the middle of the ramp's lane to the lines beside it. */
export const HALF_LANE = 1.85;
/** The frontage road runs this far out at an exit, to leave room for the ramps. */
const FRONTAGE_AT_EXITS = 30;
export const FRONTAGE_WIDTH = 8.8;
/** Metres by which the freeway stands higher above the frontage road at an exit than elsewhere. */
const RISE = 2.4;

const mix = (a, b, t) => a + (b - a) * t;
export function smooth(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/** The exit at a station and `from`, metres to its nearer end; undefined between exits. */
export function exitAt(s, margin = 0) {
  const exit = HOUSTON_EXITS.find(({ start }) => s > start - margin && s < start + EXIT_LENGTH + margin);
  return exit && { exit, along: s - exit.start, from: Math.min(s - exit.start, exit.start + EXIT_LENGTH - s) };
}

/** Lateral edges of the frontage road, which swings gently toward and away from the freeway. */
export function frontageAt(s) {
  const free = 26 + 4 * Math.sin(s / 260);
  const at = exitAt(s, 80);
  const left = at ? mix(free, FRONTAGE_AT_EXITS, smooth((at.from + 80) / 220)) : free;
  return [left, left + FRONTAGE_WIDTH];
}

/**
 * The ramp at a station, or null: `left` and `right` edges of its pavement, `middle` of its lane, and its
 * lines `leftLine` and `rightLine`. While it is still one pavement with the freeway (`attached`) it
 * starts at the freeway's edge; once it is one with the frontage road (`joined`) it ends at that one's.
 */
export function rampAt(s) {
  const at = exitAt(s);
  if (!at) return null;
  const { from } = at;
  const near = frontageAt(s)[0];
  const opened = smooth(from / RAMP.TAPER);
  const away = smooth((from - RAMP.PAINT) / (RAMP.JOIN - RAMP.PAINT));
  const middle = mix(LANE, near - 2, away);
  // Its shoulders narrow to gutters where it comes to a street with kerbs.
  const narrowed = smooth((from - RAMP.NOSE) / (RAMP.SPLIT - RAMP.NOSE));
  const attached = from < RAMP.NOSE;
  const joined = from >= RAMP.SPLIT;
  return {
    from,
    attached,
    joined,
    middle,
    left: attached ? ROAD_EDGE : middle - mix(3, 2.2, narrowed),
    right: joined ? near : mix(ROAD_EDGE, middle + mix(3.85, 2.25, narrowed), opened),
    leftLine: middle - HALF_LANE,
    rightLine: mix(EDGE_LINE, middle + HALF_LANE, opened),
  };
}

/** Metres of pavement that an exit adds to the freeway's right-hand side at a station. */
export function exitWidthAt(s) {
  const ramp = rampAt(s);
  return ramp?.attached ? ramp.right - ROAD_EDGE : 0;
}

/** How far the freeway is raised at a station. */
export function exitRiseAt(s) {
  const at = exitAt(s, 40);
  return at ? RISE * smooth((at.from + 40) / 220) : 0;
}

/** How much of the way from the freeway's level to the frontage road's a ramp has come down, 0 to 1. */
export function descentAt(from) {
  return smooth((from - RAMP.NOSE) / (RAMP.SPLIT - RAMP.NOSE));
}

/**
 * The strips of road a car can be on at a station, from the freeway outward, as { left, right } with the
 * kind of barrier on either side (see collision.js).
 */
export function carriagewaysAt(s) {
  const [near, far] = frontageAt(s);
  const ramp = rampAt(s);
  const freeway = { left: -ROAD_EDGE, right: ramp?.attached ? ramp.right : ROAD_EDGE, leftKind: 'parapet', rightKind: 'parapet' };
  const frontage = { left: ramp?.joined ? ramp.left : near, right: far, leftKind: 'kerb', rightKind: 'kerb' };
  if (!ramp || ramp.attached || ramp.joined) return [freeway, frontage];
  return [freeway, { left: ramp.left, right: ramp.right, leftKind: 'parapet', rightKind: 'parapet' }, frontage];
}

/** Ground without pavement between the freeway and the frontage road, as [inner, outer] edges. */
export function vergesAt(s) {
  const roads = carriagewaysAt(s);
  return roads.slice(1).map((road, i) => [roads[i].right, road.left]);
}

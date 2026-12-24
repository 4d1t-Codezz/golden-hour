import { EXIT_LENGTH, HOUSTON_EXITS, JUNCTION, RAMP } from '../world/houstonExits.js';
import { wrapS } from '../world/trackLayout.js';

// What the navigation in the car knows: the road it is on, what comes next, and the shape of the road
// ahead as seen from above with the car's nose pointing up.

/** The stretch of road on the map, metres behind and ahead of the car. */
export const MAP_BEHIND = 160;
const MAP_AHEAD = 560;
export const ROUTE_POINTS = 25;
/** Metres of road from one point of the route to the next. */
export const ROUTE_STEP = (MAP_BEHIND + MAP_AHEAD) / (ROUTE_POINTS - 1);
export const BRANCH_POINTS = 4;
// Where the frontage road is drawn beside the freeway: a little further out than it is, or their lines would touch.
const BRANCH_OFFSET = 48;
const STREET_REACH = 170;
// The road bends over some way where one freeway leads into the next.
const BEND_REACH = 800;
// Sine of the angle from which on a bend counts as a turn.
const TURN = 0.26;
// Stands for "nowhere on the map".
const FAR_AWAY = 1e6;

/** `exits` as in houstonExits.js. */
export function createNavigation(track, exits = HOUSTON_EXITS) {
  const { length } = track;

  /** Which way the road turns where a freeway begins. */
  function turnAt(s) {
    const before = track.tangentAt(s - BEND_REACH);
    const after = track.tangentAt(s + BEND_REACH);
    const right = before.x * after.z - before.z * after.x;
    if (Math.abs(right) < TURN) return 'straight';
    return right > 0 ? 'right' : 'left';
  }

  // `at` is where the road signs count down to; an exit can be taken until its lane has left.
  const events = [
    ...exits.map(({ start, name, number }) => ({ turn: 'exit', name, number, at: start, until: start + RAMP.PAINT })),
    ...track.sections.map(({ start, kind }) => ({ turn: turnAt(start), name: kind, number: null, at: start, until: start })),
  ];

  /** What comes next at a station of the loop: { turn, name, number (of an exit), distance in metres }. */
  function nextEvent(s) {
    let next = null;
    let nearest = Infinity;
    for (const event of events) {
      const ahead = wrapS(event.until - s, length);
      if (ahead >= nearest) continue;
      nearest = ahead;
      next = event;
    }
    const { turn, name, number, at, until } = next;
    return { turn, name, number, distance: Math.max(nearest - (until - at), 0) };
  }

  // Pairs of metres to the right of the car and ahead of it, filled anew for every picture.
  const map = {
    route: new Float32Array(2 * ROUTE_POINTS),
    branch: new Float32Array(2 * BRANCH_POINTS),
    street: new Float32Array(4),
  };

  function drawMap({ x, z, heading }, s) {
    const [forwardX, forwardZ] = [Math.sin(heading), Math.cos(heading)];
    /** A place `offset` metres right of the middle of the road, as the car sees it. */
    const put = (list, i, station, offset) => {
      const place = track.lanePose(station, offset);
      const [dx, dz] = [place.x - x, place.z - z];
      list[2 * i] = dz * forwardX - dx * forwardZ;
      list[2 * i + 1] = dx * forwardX + dz * forwardZ;
    };
    for (let i = 0; i < ROUTE_POINTS; i++) put(map.route, i, s - MAP_BEHIND + i * ROUTE_STEP, 0);
    const exit = exits.find(({ start }) => wrapS(start + EXIT_LENGTH - s + MAP_BEHIND, length) < EXIT_LENGTH + MAP_BEHIND + MAP_AHEAD);
    if (!exit) {
      map.branch.fill(FAR_AWAY);
      map.street.fill(FAR_AWAY);
      return;
    }
    const { start } = exit;
    [[RAMP.PAINT, 0], [RAMP.JOIN, BRANCH_OFFSET], [EXIT_LENGTH - RAMP.JOIN, BRANCH_OFFSET], [EXIT_LENGTH - RAMP.PAINT, 0]]
      .forEach(([along, offset], i) => put(map.branch, i, start + along, offset));
    put(map.street, 0, start + JUNCTION, -STREET_REACH);
    put(map.street, 1, start + JUNCTION, STREET_REACH);
  }

  return {
    nextEvent,
    /**
     * Everything the car's screen shows: { road, next (as nextEvent), map: { route, branch (the ramps
     * and the frontage road at an exit), street (the one that crosses there) } }. The map's lists are
     * the same ones every time.
     */
    guide(car) {
      const { s } = track.project(car.x, car.z);
      drawMap(car, s);
      return { road: track.sectionAt(s).kind, next: nextEvent(s), map };
    },
  };
}

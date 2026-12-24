/**
 * The freeway's street lamps: two rows, `lateral` metres either side of the centre line, with a lamp
 * every `spacing` metres that hangs in one row and then in the other (see lampHangs()), on posts whose
 * arms reach `arm` metres. A lamp gives intensity / (distance squared + softening) of irradiance over
 * pi; the softening stands for the size of the lantern.
 */
export const STREET_LAMPS = Object.freeze({
  spacing: 56,
  lateral: 8.26,
  arm: 3.04,
  height: 11.75,
  intensity: 120,
  softening: 30,
});

/**
 * The posts of the left-hand row stand on the median and have a second arm for the oncoming lanes.
 * Metres right of the centre line of those posts and of the lanterns on their second arms, which are
 * shielded towards our lanes.
 */
export const MEDIAN_POSTS = -(STREET_LAMPS.lateral + STREET_LAMPS.arm);
export const ONCOMING_LAMPS = MEDIAN_POSTS - STREET_LAMPS.arm;

/**
 * Lamp colours, all equally bright, as a camera balanced for 4300 K records them: LED of 4000 K, and
 * high-pressure sodium. Pure sodium light would leave paint no colour of its own, so two fifths of LED
 * light are mixed into it. The town's side streets and porches have some of every kind.
 */
export const LAMP_COLORS = Object.freeze({
  led: Object.freeze([0.83, 0.766, 0.689]),
  sodium: Object.freeze([1.301, 0.662, 0.325]),
  town: Object.freeze([1, 0.74, 0.44]),
});

/**
 * Stations between which the freeway has LED lamps: from the West Loop's interchange with the Katy
 * Freeway to the one with the Southwest Freeway. The West Loop, on both sides of the start line,
 * still has its sodium lamps.
 */
const LED_STRETCH = Object.freeze({ start: 4161, end: 28836 });

/** Kind of the freeway lamp at a station, 'led' or 'sodium'. The only place that decides it, with its GLSL twin. */
export function streetLampKind(station) {
  return station > LED_STRETCH.start && station < LED_STRETCH.end ? 'led' : 'sodium';
}

export const streetLampColor = (station) => LAMP_COLORS[streetLampKind(station)];

/** The rows of lamps: ours on the median and on the right, and the median's over the oncoming lanes. */
export const LAMP_ROW = Object.freeze({ LEFT: 0, RIGHT: 1, ONCOMING: 2 });

/**
 * Whether a row has a lamp at a station. The posts stand by turns on the median and on the right, so
 * that no stretch of road is lit from both edges. With its GLSL twin.
 */
export function lampHangs(station, row) {
  return (Math.round(station / STREET_LAMPS.spacing) & 1) === (row === LAMP_ROW.RIGHT ? 1 : 0);
}

/**
 * No two lamps age alike: brightness and tint differ by up to these shares, and this share is dead.
 * They come from two draws per lamp in whole numbers, so that scripts and shaders agree on every one.
 */
const AGEING = Object.freeze({ brightness: 0.16, tint: Object.freeze([0.03, 0, -0.06]), dead: 0.016 });
const DRAWS = 4093;

function lampDraws(station, row) {
  const lamp = Math.round(station / STREET_LAMPS.spacing) * 3 + row + 3;
  const draw = (lamp * (lamp * 7 + 1543)) % DRAWS;
  return [draw / DRAWS, ((draw * 2221) % DRAWS) / DRAWS];
}

/** Light of one lamp, colour times brightness, or none where no lamp hangs. With its GLSL twin. */
export function streetLamp(station, row) {
  if (!lampHangs(station, row)) return [0, 0, 0];
  const [chance, age] = lampDraws(station, row);
  if (chance < AGEING.dead) return [0, 0, 0];
  const share = 2 * age - 1;
  // Which way a lamp's tint went has nothing to do with how bright it still is.
  const tint = 2 * chance - 1;
  return streetLampColor(station).map((value, c) => value * (1 + AGEING.brightness * share) * (1 + AGEING.tint[c] * tint));
}

/** streetLampColor(), lampHangs() and streetLamp() for shaders; part of LIGHTING_GLSL. */
export const LAMP_COLOR_GLSL = /* glsl */ `
const vec3 LED_LAMP_COLOR = vec3(${LAMP_COLORS.led.join(', ')});
const vec3 SODIUM_LAMP_COLOR = vec3(${LAMP_COLORS.sodium.join(', ')});
vec3 streetLampColor(float station) {
  return station > ${LED_STRETCH.start.toFixed(1)} && station < ${LED_STRETCH.end.toFixed(1)} ? LED_LAMP_COLOR : SODIUM_LAMP_COLOR;
}
bool lampHangs(float station, int row) {
  return (int(round(station / ${STREET_LAMPS.spacing.toFixed(1)})) & 1) == (row == ${LAMP_ROW.RIGHT} ? 1 : 0);
}
vec2 lampDraws(float station, int row) {
  int lamp = int(round(station / ${STREET_LAMPS.spacing.toFixed(1)})) * 3 + row + 3;
  int draw = (lamp * (lamp * 7 + 1543)) % ${DRAWS};
  return vec2(float(draw), float((draw * 2221) % ${DRAWS})) / ${DRAWS.toFixed(1)};
}
vec3 streetLamp(float station, int row) {
  if (!lampHangs(station, row)) return vec3(0.0);
  vec2 draws = lampDraws(station, row);
  if (draws.x < ${AGEING.dead}) return vec3(0.0);
  vec2 share = 2.0 * draws - 1.0;
  return streetLampColor(station) * (1.0 + ${AGEING.brightness} * share.y) * (1.0 + vec3(${AGEING.tint.map((v) => v.toFixed(3)).join(', ')}) * share.x);
}
`;

/**
 * How a road lantern spreads its light, for shaders: its intensity where 1 is straight down, by how
 * far down the direction points (1 straight down, 0 level). Full cut-off: it fades between 45 and 78
 * degrees from straight down, so that every lamp makes a pool of its own with dark road up to the next.
 */
export const LANTERN_BEAM_GLSL = /* glsl */ `
float lanternBeam(float down) {
  return smoothstep(0.2, 0.7, down);
}
`;

/**
 * Lamps as flat lists: `positions`, `colors` (brightness included) and, one per lamp, `bowls`: 1 for a
 * sodium lamp in its drop glass, which can also be seen from the side.
 */
export const lampList = () => ({ positions: [], colors: [], bowls: [] });

/** Puts lamps that belong to no row on a list, at full brightness. `stationAt` finds the station of a place. */
export function addLamps(list, positions, stationAt) {
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.slice(i, i + 3);
    list.positions.push(x, y, z);
    list.colors.push(...streetLampColor(stationAt(x, z)));
    list.bowls.push(0);
  }
}

/** Array sizes in sharedLighting.js: lamps that light the player's car, and lamps of one bridge. */
export const LAMP_COUNT = 8;
export const BRIDGE_LAMP_COUNT = 3;
// Metres beyond which a lamp adds nothing visible to a car, and over which it fades in before that.
const LAMP_REACH = 70;
const HANDOVER = 20;

/**
 * Lamps from their flattened positions and colours. One that hangs lower is a weaker model, chosen so
 * that the road under every lamp gets the same light.
 */
export function rateLamps({ positions, colors }, roadHeightAt) {
  const { height, softening } = STREET_LAMPS;
  const lamps = [];
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.slice(i, i + 3);
    const mounting = Math.min(height, y - roadHeightAt(x, z));
    lamps.push({
      x, y, z,
      color: colors.slice(i, i + 3),
      strength: (mounting ** 2 + softening) / (height ** 2 + softening),
      underBridge: mounting < height * 0.75,
    });
  }
  return lamps;
}

/**
 * Writes the lamps nearest to a car into `out`: `at`, the world position plus strength, and `color`. A
 * lamp fades to nothing toward `reach`, or toward the first lamp left out if that is nearer, so
 * reflections never pop on the paint.
 */
export function nearestLamps(lamps, { x, z }, out, reach = LAMP_REACH) {
  const nearest = [];
  for (const lamp of lamps) {
    const distance = Math.hypot(lamp.x - x, lamp.z - z);
    if (distance >= (nearest[out.length]?.distance ?? reach)) continue;
    nearest.push({ lamp, distance });
    nearest.sort((a, b) => a.distance - b.distance);
    nearest.length = Math.min(nearest.length, out.length + 1);
  }
  const cutoff = nearest[out.length]?.distance ?? reach;
  out.forEach((slot, k) => {
    if (!nearest[k]) {
      slot.at.set(0, 0, 0, 0);
      return;
    }
    const { lamp, distance } = nearest[k];
    slot.at.set(lamp.x, lamp.y, lamp.z, lamp.strength * Math.min(1, (cutoff - distance) / HANDOVER));
    slot.color.set(...lamp.color);
  });
}

/**
 * Where the street lamps hang as seen from a vehicle at station `s`, `lateral` metres right of the
 * centre line and driving with (dir 1) or against (dir -1) the road. They come in pairs of places, of
 * which streetLamp() leaves one dark: metres ahead to the next pair, metres to the right to its
 * right-hand lantern and from there to the left-hand one, the stations of that pair and of the one behind, and the rows of the two.
 */
export function streetLampFrame({ s, lateral, dir }) {
  const { spacing, lateral: row } = STREET_LAMPS;
  const past = ((s % spacing) + spacing) % spacing;
  const before = s - past;
  const oncoming = lateral < MEDIAN_POSTS;
  const [left, right] = oncoming ? [ONCOMING_LAMPS, -row] : [-row, row];
  const rows = oncoming ? [LAMP_ROW.LEFT, LAMP_ROW.ONCOMING] : [LAMP_ROW.RIGHT, LAMP_ROW.LEFT];
  const lanterns = { right: dir < 0 ? lateral - left : right - lateral, gap: right - left, rows: dir < 0 ? rows.reverse() : rows };
  return dir < 0
    ? { ahead: past, ...lanterns, next: before, behind: before + spacing }
    : { ahead: spacing - past, ...lanterns, next: before + spacing, behind: before };
}

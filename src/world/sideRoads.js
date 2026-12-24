import * as THREE from 'three';
import { oncomingHeightAt } from '../game/traffic.js';
import { LAMP_ROW } from '../render/nightLights.js';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { DRIVEWAY_HALF } from './driveways.js';
import { SIDE_LAMP_GLSL, lampShiftAt, sideLampAt } from './exitLamps.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { EXIT_LENGTH, FRONTAGE_WIDTH, HOUSTON_EXITS, JUNCTION, RAMP, ROAD_EDGE, frontageAt, rampAt, smooth } from './houstonExits.js';
import { PAVEMENT_GLSL, isConcreteAt, pavementUniforms } from './pavement.js';
import { SYMBOLS_GLSL, nearestSymbol, symbolTexture } from './pavementSymbols.js';
import { LAMP_STREAKS_GLSL, NO_LAMPS, roadBend } from './lampStreaksGlsl.js';
import { STREET_LIGHT_GLSL } from './streetLightGlsl.js';

export { frontageAt };

/** Lateral edges (metres from the centre line) of the oncoming carriageway. */
export const ONCOMING = Object.freeze([-30, -16]);

/** What a strip is; kerbs are not flat. */
export const KIND = Object.freeze({ RAMP: 0, ONCOMING: 1, FRONTAGE: 2, CROSSWALK: 3, STREET: 4, KERB: 5 });
/** Lines on ramps and frontage roads. The gores fill the paint between a line and the freeway's edge with chevrons. */
const LINE = Object.freeze({ NONE: 0, SOLID: 1, DASHED: 2, YELLOW: 3, GORE_OPENS: 4, GORE_CLOSES: 5 });
const CHUNK_LENGTH = 600;
/** Metres between the rings of a road, and of a kerb. */
const RING = 4;
const KERB_RING = 8;
/** Beside a ring where strips meet, the measures of the exits jump; each strip stays on its own side. */
const INSIDE = 0.01;

/** Half the width of the side streets at the traffic lights, and how far they run from the frontage road. */
export const STREET_HALF = 5;
const STREET_REACH = 190;
/** Metres before the middle of a side street at which its crosswalk starts and ends; the stop line is at its start. */
const CROSSWALK = [10.4, 6.2];
const KERB_HEIGHT = 0.15;
/** Cross-sections from left to right, [metres right of the kerb line, metres above the road]; the right one carries a sidewalk. */
const LEFT_KERB = [[-0.34, -0.12], [-0.3, KERB_HEIGHT], [-0.02, KERB_HEIGHT], [0, 0]];
const RIGHT_KERB = [[0, 0], [0.02, KERB_HEIGHT], [0.3, KERB_HEIGHT], [1.8, KERB_HEIGHT + 0.02], [1.84, -0.12]];
export const SIDEWALK_EDGE = 1.84;

const vertexShader = /* glsl */ `
attribute vec2 travel;
attribute vec2 bend;
// Metres right of the freeway's centre line and along the loop, across the strip from its reference line, and along the strip from its start.
attribute vec4 road;
// The strip's KIND, 1 where it is concrete, and its edges measured across it.
attribute vec4 build;
// Where the lines are, measured across, and what they are; see LINE.
attribute vec3 lines, styles;
// How far a ramp moves the freeway's lamps out, and where the frontage road's own are and how strong.
attribute vec3 lamps;
attribute vec2 symbol;
varying vec2 vTravel, vBend, vSymbol;
varying vec3 vWorldPos, vLines, vStyles, vLamps;
varying vec4 vRoad, vBuild;
void main() {
  vWorldPos = position;
  vRoad = road;
  vTravel = travel;
  vBuild = build;
  vLines = lines;
  vStyles = styles;
  vLamps = lamps;
  vBend = bend;
  vSymbol = symbol;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}
${PAVEMENT_GLSL}
${SYMBOLS_GLSL}
${STREET_LIGHT_GLSL}
${SIDE_LAMP_GLSL}
${LAMP_STREAKS_GLSL}
uniform float uWetness;
uniform float uRain;
varying vec2 vTravel, vBend, vSymbol;
varying vec3 vWorldPos, vLines, vStyles, vLamps;
varying vec4 vRoad, vBuild;

vec2 dashes(float along, float footprint) {
  return markStripe(fract(along / 12.19) * 12.19, 1.53, 1.53, footprint);
}

vec2 lineAt(float across, float along, float at, int style, vec2 pixel) {
  if (style == ${LINE.NONE}) return vec2(0.0);
  vec2 line = markStripe(across, at, style >= ${LINE.GORE_OPENS} ? 0.1 : 0.07, pixel.x);
  return style == ${LINE.DASHED} ? crossMarks(line, dashes(along, pixel.y)) : line;
}

void main() {
  vec2 world = vWorldPos.xz;
  float lateral = vRoad.x, along = vRoad.y, across = vRoad.z, run = vRoad.w;
  vec2 pixel = max(vec2(fwidth(across), abs(dot(dFdx(world), vTravel)) + abs(dot(dFdy(world), vTravel))), vec2(1e-4));
  int kind = int(vBuild.x + 0.5);
  ivec3 styles = ivec3(vStyles + 0.5);
  bool concrete = vBuild.y > 0.5;
  bool isKerb = kind == ${KIND.KERB}, isStreet = kind == ${KIND.STREET};
  float edge = min(across - vBuild.z, vBuild.w - across);
  float traffic = isKerb ? 0.0 : smoothstep(0.2, 1.4, edge);
  // Distance from the middle of a lane, for the wear under traffic.
  float fromLane = across;
  vec2 white = vec2(0.0), yellow = vec2(0.0);
  // 1 where nobody drives because it is painted off.
  float gore = 0.0;
  if (kind == ${KIND.ONCOMING}) {
    fromLane = across - 3.5;
    vec2 lanes = joinMarks(markStripe(across, 5.35, 0.07, pixel.x), markStripe(across, 9.05, 0.07, pixel.x));
    white = joinMarks(markStripe(across, 1.65, 0.07, pixel.x), crossMarks(lanes, dashes(along, pixel.y)));
    yellow = markStripe(across, 12.75, 0.07, pixel.x);
  } else if (kind == ${KIND.CROSSWALK}) {
    fromLane = across - 2.4;
    white = markStripe(run, 0.4, 0.3, pixel.y);
    vec2 bars = markStripe(fract(across / 1.22) * 1.22, 0.61, 0.3, pixel.x);
    white = joinMarks(white, crossMarks(bars, markStripe(run, 2.8, 1.2, pixel.y)));
  } else if (isStreet) {
    // Traffic toward the freeway waits on the driver's right.
    fromLane = abs(across) - 2.4;
    float inbound = step(0.2, across);
    white = crossMarks(markStripe(run, 0.55, 0.3, pixel.y), vec2(inbound, 1.0));
    yellow = crossMarks(markStripe(abs(across), 0.13, 0.05, pixel.x), vec2(step(1.2, run), 1.0));
  } else if (!isKerb) {
    // A ramp starts as the lane beside the freeway's outermost, so that its wear runs on from there.
    fromLane = kind == ${KIND.RAMP} ? across + 3.0 * LANE_WIDTH : across - 2.4;
    for (int i = 0; i < 3; i++) {
      vec2 line = lineAt(across, along, vLines[i], styles[i], pixel);
      if (styles[i] == ${LINE.YELLOW}) yellow = joinMarks(yellow, line);
      else white = joinMarks(white, line);
    }
    if (styles.x >= ${LINE.GORE_OPENS}) {
      gore = smoothstep(0.0, 1.0, vLines.x - across);
      float line = lateral - across + vLines.x;
      if (lateral < line) white = joinMarks(white, goreChevrons(lateral, line, along, styles.x == ${LINE.GORE_OPENS} ? 1.0 : -1.0, pixel));
    }
  }
  Pavement p = layPavement(world, vec2(fromLane, isStreet ? run : along), pixel, concrete || isKerb, traffic * (1.0 - gore), 0.0);
  vec3 n = normalize(vec3(-p.slope.x * 0.42, 1.0, -p.slope.y * 0.42));
  float paint = 0.0;
  if (isKerb) {
    // Poured in lengths, paler than the road and never polished; the gutter's dirt splashes up its face.
    vec3 flatNormal = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
    // Its face leans back and rounds off into the top, so it sees much of the sky.
    n = normalize(flatNormal + vec3(0.0, 0.6, 0.0) + 0.3 * vec3(n.x, 0.0, n.z));
    float lengths = isStreet ? run : along;
    float joint = stripe(abs(fract(lengths / 1.52) - 0.5) * 1.52, 0.76, 0.012, pixel.y);
    p.albedo = p.albedo * 1.25 * (1.0 - 0.5 * joint) * mix(0.8, 1.0, smoothstep(0.3, 0.9, flatNormal.y));
  } else {
    float gutter = 1.0 - smoothstep(0.0, 1.1, edge);
    addDebris(p, max(gutter, 0.6 * gore));
    if (kind == ${KIND.FRONTAGE}) {
      // Storm drains: iron grates in the gutter.
      vec2 grate = vec2(vBuild.w - 0.36 - across, (fract(along / 47.0) - 0.5) * 47.0);
      float iron = stripe(grate.x, 0.0, 0.3, pixel.x) * stripe(grate.y, 0.0, 0.48, pixel.y);
      float bars = mix(0.5, step(0.5, fract(grate.y / 0.12)), 1.0 - smoothstep(0.03, 0.08, pixel.y));
      p.albedo = mix(p.albedo, vec3(0.055) * bars, iron);
    }
    vec2 inkAt = vec2(across, isStreet ? run : along);
    paint = paintMarking(p, yellow.x > white.x ? YELLOW_PAINT : WHITE_PAINT, joinMarks(white, yellow), inkAt, pixel);
    if (kind == ${KIND.RAMP}) paint = max(paint, paintSymbol(p, vSymbol, vec2(lateral, along), lateral - 3.0 * LANE_WIDTH, pixel));
  }
  vec3 albedo = p.albedo * soakedTone(concrete || isKerb, paint, uWetness);
  vec3 color = shadeDiffuse(albedo, n, vWorldPos, 0.93);
  // There is no planar mirror out here, so a wet road shows the plain sky.
  vec3 view = normalize(cameraPosition - vWorldPos);
  float mirrored = 0.62 * envBRDF(mix(0.04, 0.02, uWetness), mix(p.roughness, 0.3, uWetness), max(view.y, 1e-3));
  color = mix(color, analyticSkyReflection(reflect(-view, vec3(0.0, 1.0, 0.0))), mirrored * step(0.5, n.y));
  vec3 place = vec3(lateral, 0.0, along), up = vec3(0.0, 1.0, 0.0);
  vec3 lampLight = streetLight(place, up, vLamps.x) + sideLampLight(place, up, vLamps.yz);
  color += albedo * lampLight;
  bool isOncoming = kind == ${KIND.ONCOMING};
  float lampShare = isOncoming ? 1.0 : vLamps.z;
  if (!isKerb && !isStreet && lampShare > 0.0 && uNight > 0.0 && uPass == PASS_MAIN) {
    // As on our own side, from the one row that hangs over these lanes.
    LampRows lamps = LampRows(LAMP_SPACING, 0.0, LAMP_HEIGHT, ivec2(isOncoming ? ${LAMP_ROW.ONCOMING} : ${LAMP_ROW.RIGHT}, ${NO_LAMPS}));
    float film = mix(0.44, 0.26, uWetness) - 0.13 * uRain;
    float beside = lateral - (isOncoming ? ONCOMING_LAMPS : vLamps.y);
    color += lampStreaks(lamps, vTravel, vBend, n, view, vec2(beside, along), film, mix(0.04, 0.02, uWetness))
      * lampShare * uNight * tunnelSkyVisibility(vWorldPos) * (1.0 + 1.2 * uRain);
  }
  gl_FragColor = finalColor(applyFog(color, vWorldPos), TAG_WORLD);
}`;

/** A hair of overlap closes the seam to the frontage road. */
function rampEdges(s) {
  const { left, right, joined } = rampAt(s);
  return [left, joined ? right + 0.03 : right];
}

/** The stretches between `stops`, each with the look listed for it. */
const stretches = (stops, looks) => looks.map((look, i) => ({ from: stops[i], to: stops[i + 1], ...look }));

/** Every strip of road beside the freeway's own: { kind, from, to, edges(s), across(s), lines(s), styles }. */
export function planSideRoads(track) {
  const strips = [{ kind: KIND.ONCOMING, from: 0, to: track.length, edges: () => ONCOMING, across: () => ONCOMING[0] }];
  const near = (s) => frontageAt(s)[0];
  const onRamp = { kind: KIND.RAMP, edges: rampEdges, across: (s) => rampAt(s).middle, lines: (s) => [rampAt(s).leftLine, 0, rampAt(s).rightLine] };
  const onFrontage = { kind: KIND.FRONTAGE, edges: frontageAt, across: near, lines: (s) => [near(s) + 0.3, near(s) + FRONTAGE_WIDTH / 2, near(s) + FRONTAGE_WIDTH - 0.3] };
  const wholeStreet = { edges: (s) => [rampAt(s).left, frontageAt(s)[1]], across: near };
  const { NONE, SOLID, DASHED, YELLOW, GORE_OPENS, GORE_CLOSES } = LINE;
  let open = 0;
  for (const { start } of HOUSTON_EXITS) {
    const end = start + EXIT_LENGTH;
    const lights = start + JUNCTION;
    const [stop, walked] = CROSSWALK.map((before) => lights - before);
    const beyond = lights + STREET_HALF + 1;
    // Lane lines are solid where lanes come together and where traffic queues.
    const queue = stop - 30;
    const merged = start + RAMP.JOIN + 30;
    const parting = end - RAMP.JOIN - 30;
    const ramp = (...styles) => ({ ...onRamp, styles });
    const frontage = (...styles) => ({ ...onFrontage, styles });
    strips.push(
      ...stretches([0, RAMP.PAINT, RAMP.NOSE, RAMP.SPLIT].map((from) => start + from).concat(merged, queue, stop), [
        ramp(NONE, NONE, SOLID), ramp(GORE_OPENS, NONE, SOLID), ramp(YELLOW, NONE, SOLID), ramp(YELLOW, NONE, SOLID), ramp(YELLOW, NONE, DASHED), ramp(YELLOW, NONE, SOLID),
      ]),
      ...stretches([beyond, parting, end - RAMP.SPLIT, end - RAMP.NOSE, end - RAMP.PAINT, end], [
        ramp(YELLOW, NONE, DASHED), ramp(YELLOW, NONE, SOLID), ramp(YELLOW, NONE, SOLID), ramp(GORE_CLOSES, NONE, SOLID), ramp(NONE, NONE, SOLID),
      ]),
      ...stretches([open, start + RAMP.SPLIT, queue, stop], [frontage(YELLOW, DASHED, SOLID), frontage(NONE, DASHED, SOLID), frontage(NONE, SOLID, SOLID)]),
      { ...wholeStreet, kind: KIND.CROSSWALK, from: stop, to: walked },
      { ...wholeStreet, kind: KIND.FRONTAGE, from: walked, to: beyond },
      { ...onFrontage, from: beyond, to: end - RAMP.SPLIT, styles: [NONE, DASHED, SOLID] },
    );
    open = end - RAMP.SPLIT;
  }
  strips.push({ ...onFrontage, from: open, to: track.length, styles: [YELLOW, DASHED, SOLID] });
  return strips;
}

/** The kerbs beside them, dropped at the driveways: { from, to, line(s), section }. */
export function planKerbs(track, driveways = []) {
  const kerbs = [];
  let open = 0;
  let corner = 0;
  const near = (s) => frontageAt(s)[0];
  const far = (s) => frontageAt(s)[1];
  for (const { start } of HOUSTON_EXITS) {
    const [split, rejoined, lights] = [start + RAMP.SPLIT, start + EXIT_LENGTH - RAMP.SPLIT, start + JUNCTION];
    kerbs.push(
      { from: open, to: split, line: near, section: LEFT_KERB },
      { from: split, to: rejoined, line: (s) => rampAt(s).left, section: LEFT_KERB },
      { from: corner, to: lights - STREET_HALF, line: far, section: RIGHT_KERB },
    );
    open = rejoined;
    corner = lights + STREET_HALF;
  }
  kerbs.push({ from: open, to: track.length, line: near, section: LEFT_KERB }, { from: corner, to: track.length, line: far, section: RIGHT_KERB });
  const crossed = [...driveways].sort((a, b) => a.station - b.station);
  return kerbs.flatMap((kerb) => {
    if (kerb.section !== RIGHT_KERB) return kerb;
    const pieces = [];
    let { from } = kerb;
    for (const { station, section } of crossed) {
      if (station - DRIVEWAY_HALF < from || station + DRIVEWAY_HALF > kerb.to) continue;
      pieces.push({ ...kerb, from, to: station - DRIVEWAY_HALF }, { ...kerb, from: station - DRIVEWAY_HALF, to: station + DRIVEWAY_HALF, section });
      from = station + DRIVEWAY_HALF;
    }
    return [...pieces, { ...kerb, from }];
  });
}

/** Height of a side street `out` metres from the frontage road, down to the level of the lots. */
export const sideStreetHeightAt = (track, lights, out) => THREE.MathUtils.lerp(oncomingHeightAt(track, lights), 0.09, smooth(out / 20));

/**
 * The oncoming carriageway, the ramps, the frontage road with its kerbs and sidewalk, and the side streets
 * at its traffic lights, together in stretches that can be culled. `symbols` as for createRoad(), `driveways`
 * from planDriveways().
 */
export function createSideRoads(track, symbols = [], driveways = []) {
  const group = new THREE.Group();
  group.name = 'side roads';
  const material = new THREE.ShaderMaterial({ uniforms: withShared({ ...pavementUniforms(), uSymbols: { value: symbolTexture() } }), vertexShader, fragmentShader });
  const strips = planSideRoads(track);
  const kerbs = planKerbs(track, driveways);

  for (let start = 0; start < track.length; start += CHUNK_LENGTH) {
    const end = Math.min(track.length, start + CHUNK_LENGTH);
    const data = { position: [], road: [], travel: [], build: [], lines: [], styles: [], lamps: [], bend: [], symbol: [] };
    const indices = [];

    /** Joins rings of vertices, each given from left to right. */
    function lay(rings) {
      rings.forEach((ring, i) => {
        for (const vertex of ring) for (const [name, values] of Object.entries(vertex)) data[name].push(...values);
        if (!i) return;
        const k = data.position.length / 3 - ring.length;
        for (let j = 1; j < ring.length; j++) indices.push(k - ring.length + j - 1, k - ring.length + j, k + j - 1, k - ring.length + j, k + j, k + j - 1);
      });
    }

    /** One vertex; the rest of its measures belong to the whole ring. */
    function vertex(s, lateral, y, across, run, { kind, edges, lines = [0, 0, 0], styles = [0, 0, 0], concrete = isConcreteAt(s), alongside = false }) {
      const p = track.lanePose(s, lateral);
      return {
        position: [p.x, y, p.z],
        road: [lateral, s, across, run],
        travel: alongside ? [-Math.cos(p.heading), Math.sin(p.heading)] : [Math.sin(p.heading), Math.cos(p.heading)],
        build: [kind, Number(concrete), ...edges],
        lines,
        styles,
        lamps: [lampShiftAt(s), ...sideLampAt(s)],
        bend: roadBend(track, Math.round(s / track.spacing) % track.count),
        symbol: nearestSymbol(symbols, s, track.length),
      };
    }

    /** The stations of the part of a strip that lies in this stretch. */
    function ringsOf({ from, to }, spacing) {
      const [first, last] = [Math.max(from, start), Math.min(to, end)];
      if (first >= last) return [];
      const count = Math.ceil((last - first) / spacing);
      return Array.from({ length: count + 1 }, (_, i) => Math.min(to - INSIDE, Math.max(from + INSIDE, first + ((last - first) * i) / count)));
    }

    for (const strip of strips) {
      lay(ringsOf(strip, RING).map((s) => {
        const edges = strip.edges(s);
        const reference = strip.across(s);
        const from = edges.map((edge) => edge - reference);
        // Pavement that runs on into the freeway's has no gutter there.
        const gutters = [edges[0] === ROAD_EDGE ? -99 : from[0], from[1]];
        const lines = strip.lines?.(s).map((line) => line - reference);
        return edges.map((lateral, i) => {
          const isOncoming = strip.kind === KIND.ONCOMING;
          // Tucked under the freeway's edge, so that no gap shows between their rings.
          const tucked = !isOncoming && lateral === ROAD_EDGE;
          const y = isOncoming ? oncomingHeightAt(track, s) : track.groundHeightAt(s, lateral) - (tucked ? 0.004 : 0);
          return vertex(s, tucked ? lateral - 0.04 : lateral, y, from[i], s - strip.from, { kind: strip.kind, edges: gutters, lines, styles: strip.styles });
        });
      }));
    }
    for (const kerb of kerbs) {
      lay(ringsOf(kerb, KERB_RING).map((s) => {
        const line = kerb.line(s);
        const street = track.groundHeightAt(s, line);
        return kerb.section.map(([out, up]) => vertex(s, line + out, street + up, out, 0, { kind: KIND.KERB, edges: [-9, 9] }));
      }));
    }
    for (const exit of HOUSTON_EXITS) {
      const lights = exit.start + JUNCTION;
      if (lights >= start && lights < end) laySideStreet(lights);
    }

    /** From the frontage road's edge outward, square to it. A ring runs from left to right as seen on the way out, against the traffic. */
    function laySideStreet(lights) {
      const far = frontageAt(lights)[1];
      const stops = [0, 3, 8, 14, 20, 40, 70, 100, 130, 160, STREET_REACH];
      const ring = (out, points, options) => points.map(([across, up]) => vertex(lights + across, far + out, sideStreetHeightAt(track, lights, out) + up, across, out, { ...options, alongside: true }));
      const surface = { kind: KIND.STREET, edges: [-STREET_HALF, STREET_HALF], concrete: false };
      lay(stops.map((out) => ring(out, [[STREET_HALF, 0], [-STREET_HALF, 0]], surface)));
      const kerbStops = [0.3, ...stops.slice(2)];
      const kerbSurface = { kind: KIND.KERB, edges: [-9, 9] };
      const left = RIGHT_KERB.map(([out, up]) => [STREET_HALF + out, up]).reverse();
      const right = RIGHT_KERB.map(([out, up]) => [-STREET_HALF - out, up]);
      for (const side of [left, right]) lay(kerbStops.map((out) => ring(out, side, kerbSurface)));
    }

    const geometry = new THREE.BufferGeometry();
    for (const [name, values] of Object.entries(data)) geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, values.length / (data.position.length / 3)));
    geometry.setIndex(indices);
    // Not in the wet road's mirror: nothing below the road's own level can show there.
    group.add(new THREE.Mesh(geometry, material));
  }
  return group;
}

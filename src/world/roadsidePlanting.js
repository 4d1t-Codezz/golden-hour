import { oncomingHeightAt } from '../game/traffic.js';
import { openGroundHeightAt } from './freewayGround.js';
import { guardrailAt, soundWallAt } from './freewayStructures.js';
import { tunnelNear } from './freewayTunnels.js';
import { EXIT_LENGTH, HOUSTON_EXITS, JUNCTION, RAMP, carriagewaysAt, exitAt, frontageAt, rampAt, vergesAt } from './houstonExits.js';
import { sceneryRandom } from './random.js';
import { ONCOMING, SIDEWALK_EDGE } from './sideRoads.js';

/**
 * What grows along the freeway and where: grass and weeds at the foot of the barriers, hedges and
 * bushes that show above them, street trees, and woods behind. roadsideTrees.js draws it.
 *
 * Of each species: its views in the atlas, the side of the square picture in metres, how much of the
 * picture's width and height the plant takes up, half the width of its crown (all shares of that side),
 * and the range of sizes relative to the model.
 */
export const SPECIES = Object.freeze({
  oak: { first: 0, views: 6, frame: 15.6, width: 1, height: 0.75, half: 0.42, sizes: [0.72, 1.12], tree: true },
  smallOak: { first: 6, views: 6, frame: 5.4, width: 1, height: 0.96, half: 0.42, sizes: [1.3, 2.1], tree: true },
  myrtle: { first: 12, views: 4, frame: 5.3, width: 1, height: 0.66, half: 0.44, sizes: [0.85, 1.3], tree: true },
  shrub: { first: 16, views: 4, frame: 2.5, width: 1, height: 1, half: 0.38, sizes: [0.6, 1.3] },
  pine: { first: 20, views: 7, frame: 21.5, width: 0.52, height: 1, half: 0.2, sizes: [0.62, 1.05], tree: true },
  palm: { first: 27, views: 3, frame: 11.5, width: 0.5, height: 1, half: 0.19, sizes: [0.75, 1.15], tree: true },
  grass: { first: 30, views: 4, frame: 2.28, width: 1, height: 0.46, half: 0.4, sizes: [0.7, 1.5], grass: true },
  weeds: { first: 34, views: 3, frame: 2.36, width: 1, height: 0.46, half: 0.4, sizes: [0.8, 1.7], grass: true },
  hedge: { first: 37, views: 3, frame: 1.96, width: 0.9, height: 1, half: 0.33, sizes: [0.7, 1.7] },
  bush: { first: 40, views: 3, frame: 3.06, width: 1, height: 0.58, half: 0.42, sizes: [0.6, 1.35] },
  elm: { first: 43, views: 3, frame: 4.62, width: 1, height: 1, half: 0.44, sizes: [1.15, 1.8], tree: true },
  spreading: { first: 46, views: 2, frame: 27.3, width: 0.95, height: 0.73, half: 0.42, sizes: [0.42, 0.68], tree: true },
});

/**
 * Character of a stretch of planting: how much of it shrubs cover, which ones, which trees stand among
 * them and how many metres apart.
 */
const MIXES = Object.freeze({
  hedge: { cover: 0.85, shrubs: { hedge: 7, bush: 2, shrub: 1 }, trees: { myrtle: 3, elm: 1 }, every: 17 },
  wild: { cover: 0.62, shrubs: { weeds: 4, bush: 3, shrub: 3, hedge: 1 }, trees: { elm: 2, smallOak: 2 }, every: 15 },
  grove: { cover: 0.55, shrubs: { bush: 3, shrub: 3, weeds: 2, hedge: 2 }, trees: { elm: 3, smallOak: 2, myrtle: 2 }, every: 9 },
  open: { cover: 0.25, shrubs: { weeds: 5, shrub: 2, bush: 1 }, trees: { elm: 1, myrtle: 1 }, every: 42 },
});
/** Metres from the middle of the road to the line where the barriers stand, and the height of these. */
const BARRIER = 10.9;
const BARRIER_HEIGHT = 1.06;
/** Drops of the lowest lines of sight over the near barrier and over the far one beside the oncoming lanes, per metre. */
const LOOKING_DOWN = 0.38;
/** Metres before a road sign over which nothing may hide it. */
const SIGHT = 35;

// Factors for red, green and blue. The leaves of the warm ones have lost most of their green.
const GREENS = [[1, 1, 1], [1.2, 1.05, 0.75], [0.74, 0.84, 0.8], [1.08, 1.2, 0.62], [0.9, 0.96, 1.05]];
const WARM = [[2.2, 1.4, 0.6], [2.25, 1.02, 0.55], [1.85, 1.3, 0.6]];
/** Brings the leaves of some models to the duller greens of the others. */
const LEAVES = { elm: [1.35, 0.92, 0.85], bush: [0.74, 0.64, 0.85], weeds: [0.86, 0.76, 0.9] };
const GRASSES = [[1, 1, 1], [0.8, 0.95, 0.75], [1.2, 1.02, 0.8], [0.72, 0.9, 0.62], [1.05, 0.88, 0.7]];
/** Share of plants that have turned yellow or rust, and of those in blossom. */
const TURNED = { elm: 0.15, myrtle: 0.3, smallOak: 0.05, shrub: 0.1, bush: 0.05, spreading: 0.05, oak: 0.02 };
const IN_BLOSSOM = { bush: 0.3, hedge: 0.12, shrub: 0.14 };

/**
 * Every plant as { species, s, lateral, x, y, z, size, layer, width, chance, tint, bloom, wood }: `size` is the
 * side of its picture in metres, `bloom` how much of it is flowers, and `wood` tells the trees that stand
 * behind the rows along the kerb. The character changes along the route the way planting does, from hedges
 * to groves to rough grass, with woods behind.
 *
 * `isBuilt(x, z)` marks ground where nothing may grow and `isLow(x, z)` that where no tree may, below wires
 * and flyovers and in yards full of cars; `lots` are planCity()'s, with their islands, and `signs` planSigns()'s.
 */
export function plantRoadside(track, crossings, { isBuilt = () => false, isLow = () => false, lots = [], signs = [] } = {}) {
  const random = sceneryRandom(1451);
  const { between, chance } = random;
  const plants = [];

  const underBridge = (s, margin) => crossings.some((station) => Math.abs(station - s) < margin);
  /** The side streets at the exits' traffic lights leave the frontage road here. */
  const inSideStreet = (s, side) => side > 0 && HOUSTON_EXITS.some(({ start }) => Math.abs(start + JUNCTION - s) < 9);

  /** Metres of open ground between a place and the nearest road; negative on one. */
  function roomAt(s, lateral) {
    const roads = [...carriagewaysAt(s), { left: ONCOMING[0], right: ONCOMING[1] }];
    return Math.min(...roads.map(({ left, right }) => Math.max(left - lateral, lateral - right)));
  }

  // The same few answers serve a hundred thousand plants.
  const railings = Array.from({ length: Math.ceil(track.length / 4) }, (_, i) => guardrailAt(track, crossings, i * 4));

  /** Height above which something this far from the middle can be seen from the freeway. */
  function hiddenBelow(s, lateral) {
    const road = track.roadHeightAt(s);
    const out = Math.abs(lateral);
    const near = lateral > 0 && railings[Math.floor(s / 4)] ? road : road + BARRIER_HEIGHT - (out - BARRIER) * LOOKING_DOWN;
    if (lateral > ONCOMING[0]) return near;
    const brow = oncomingHeightAt(track, s) + BARRIER_HEIGHT;
    const beyond = -0.35 - ONCOMING[0];
    return Math.max(near, brow - (out - beyond) * Math.max(0, (road + 2.4 - brow) / (beyond - 7.4)));
  }

  function hidesSign(s, lateral, half, top) {
    return signs.some((sign) => s > sign.s - SIGHT && s < sign.s + 2 && Math.abs(sign.lateral - lateral) < half + 1.2
      && top > (sign.ground ? 0 : track.roadHeightAt(sign.s)) + sign.y - sign.sign.size[1] / 2 - 0.3);
  }

  function colours(species) {
    if (SPECIES[species].grass) return random.pick(GRASSES);
    if (species === 'palm') return GREENS[0];
    return random.pick(chance(TURNED[species] ?? 0) ? WARM : GREENS);
  }

  function add(species, { s, lateral, x, y, z }, size, wood = false) {
    const { first, views, width } = SPECIES[species];
    const shade = between(0.72, 1.28);
    plants.push({
      species, s, lateral, x, y, z, size, wood,
      layer: first + Math.floor(random.next() * views),
      width: chance(0.5) ? -width : width,
      chance: random.next(),
      tint: colours(species).map((share, i) => share * shade * (LEAVES[species]?.[i] ?? 1)),
      bloom: chance(IN_BLOSSOM[species] ?? 0) ? between(0.4, 1) : 0,
    });
  }

  /** Plants one, `tall` metres high if given, unless it would stand in the way of something or never be seen. */
  function plant(species, s, lateral, tall = null, wood = false) {
    if (s < 0 || s >= track.length) return;
    const { frame, half, height, sizes, tree } = SPECIES[species];
    const wanted = tall === null ? between(...sizes) : Math.min(sizes[1], Math.max(sizes[0], tall / height / frame));
    // Crowns of tall trees may reach over a kerb or the barrier of the oncoming lanes, but nothing hangs over the freeway.
    const overhang = tree && Math.abs(lateral) > 30 ? 3 : -0.35;
    const room = roomAt(s, lateral);
    if (room < 1.05) return;
    const size = Math.min(wanted, (room + overhang) / half / frame) * frame;
    if (size < sizes[0] * frame * 0.8) return;
    const y = openGroundHeightAt(track, s, lateral);
    if (y + size * height < hiddenBelow(s, lateral) + 0.1 || hidesSign(s, lateral, half * size, y + size * height)) return;
    const at = track.lanePose(s, lateral);
    // On the inside of a bend, or where the loop passes itself, this may be on another road.
    if (isBuilt(at.x, at.z) || (tree && isLow(at.x, at.z)) || (Math.abs(lateral) > 30 && track.project(at.x, at.z).distance < Math.abs(lateral) - 2)) return;
    add(species, { s, lateral, x: at.x, y, z: at.z }, size, wood);
  }

  /** Between -1 and 1: where along the road plants gather, a little differently in every strip. */
  const gathering = (s, strip) => 0.6 * Math.sin(s / 9.7 + strip * 2.1) + 0.4 * Math.sin(s / 3.9 + strip * 5.3);

  /**
   * Dresses a stretch of a strip of ground: shrubs in clumps, thickest beside the freeway, small trees
   * among them and grass between. `edges(s)` gives the strip's sides, the one nearer to the freeway first,
   * or null where nothing may grow.
   */
  function dress({ from, to, strip, edges, mix, grass }) {
    const { cover, shrubs, trees, every } = MIXES[mix];
    for (let s = from + between(0, 1); s < to; s += between(0.7, 1.5)) {
      const sides = edges(s);
      if (!sides || gathering(s, strip) > 2 * cover - 1) continue;
      const [inner, outer] = sides;
      const species = random.weighted(shrubs);
      const inset = SPECIES[species].half * SPECIES[species].frame * 0.8 + 0.5;
      const depth = Math.min(Math.abs(outer - inner) - inset, 7);
      if (depth < 0) continue;
      const lateral = inner + Math.sign(outer - inner) * (inset + depth * random.next() ** 2);
      // Behind a wall that the freeway stands on, only what is taller shows.
      const show = hiddenBelow(s, lateral) - openGroundHeightAt(track, s, lateral);
      plant(species, s, lateral, Math.max(0.6, show) + between(0.3, 1.8));
    }
    for (let s = from + between(0, every); s < to; s += every * between(0.5, 1.5)) {
      const sides = edges(s);
      if (sides) plant(random.weighted(trees), s, sides[0] + (sides[1] - sides[0]) * between(0.35, 0.65));
    }
    for (let s = from; s < to; s += grass * between(0.5, 1.5)) {
      const sides = edges(s);
      if (!sides) continue;
      // Mowers do not reach the foot of the barrier.
      const [inner, outer] = sides;
      const depth = Math.abs(outer - inner) - 0.7;
      plant(chance(0.14) ? 'weeds' : 'grass', s, inner + Math.sign(outer - inner) * (0.7 + depth * random.next() ** 2.2));
    }
  }

  const openTo = (side, s) => s < track.length && !underBridge(s, 13) && !inSideStreet(s, side) && !soundWallAt(side, s);
  const STRIPS = [
    { edges: (s) => (underBridge(s, 6) || tunnelNear(s, 8) ? null : [-BARRIER - 0.3, ONCOMING[1] - 0.2]), grass: 0.8, mixes: { hedge: 4, wild: 3, open: 3 } },
    {
      // The banks of the exits are planted below.
      edges: (s) => (underBridge(s, 12) || tunnelNear(s, 8) || exitAt(s, 25) ? null : [BARRIER + 0.3, frontageAt(s)[0] - 0.4]),
      grass: 0.3, mixes: { hedge: 3, wild: 3, grove: 4, open: 2 },
    },
    { edges: (s) => (openTo(-1, s) ? [ONCOMING[0] - 0.7, ONCOMING[0] - 7] : null), grass: 0.9, mixes: { hedge: 3, wild: 4, grove: 3, open: 1 } },
    { edges: (s) => (openTo(1, s) ? [frontageAt(s)[1] + SIDEWALK_EDGE + 0.1, frontageAt(s)[1] + 7] : null), grass: 0.9, mixes: { hedge: 4, wild: 2, grove: 4, open: 2 } },
  ];
  STRIPS.forEach(({ edges, grass, mixes }, strip) => {
    let last = 'open';
    for (let from = 0; from < track.length;) {
      const to = Math.min(track.length, from + between(110, 320));
      const mix = random.weighted({ ...mixes, [last]: 0 });
      dress({ from, to, strip, edges, mix, grass });
      last = mix;
      from = to;
    }
  });

  for (let s = 0; s < track.length; s += 260) {
    const downtown = s > 11900 && s < 15600;
    for (const side of [-1, 1]) plantTallTrees(s, side, downtown);
  }
  for (const { start } of HOUSTON_EXITS) plantExit(start);
  for (const lot of lots) plantLot(lot);
  return plants;

  /** Rows of one kind along the kerb, and a wood of it wherever nothing is built behind. */
  function plantTallTrees(from, side, downtown) {
    const theme = random.next();
    const tall = downtown ? 'palm' : theme < 0.45 ? 'oak' : theme < 0.8 ? 'pine' : 'palm';
    const others = { oak: { oak: 5, smallOak: 3, elm: 2, spreading: 2 }, pine: { pine: 7, oak: 2, elm: 1 }, palm: { palm: 1 } }[tall];
    const edgeAt = (s) => (side < 0 ? -ONCOMING[0] : frontageAt(s)[1]) + (soundWallAt(side, s) ? 8.5 : 4.5);
    const isOpen = (s, lateral) => s < track.length && !underBridge(s, 13 + 0.17 * Math.min(lateral, 125)) && !inSideStreet(s, side);
    const spacing = { oak: 13, pine: 7.5, palm: 15 }[tall] * (downtown ? 1.6 : 1);
    for (let row = 0; row < (tall === 'palm' ? 1 : 2); row++) {
      for (let s = from + between(0, spacing); s < from + 260; s += spacing * between(0.6, 1.6)) {
        if (isOpen(s, 0)) plant(random.weighted(others), s, side * (edgeAt(s) + row * 7.5 + between(0, tall === 'palm' ? 0.8 : 6)));
      }
    }
    if (downtown) return;
    const wood = tall === 'palm' ? { oak: 3, elm: 3, spreading: 2, palm: 2 } : others;
    for (let s = from; s < from + 260; s += between(3.5, 9)) {
      const lateral = side * (edgeAt(s) + between(13, 62));
      if (isOpen(s, Math.abs(lateral))) plant(random.weighted(wood), s, lateral, null, true);
    }
  }

  /** Rows of crape myrtles in the wide verge, with beds of shrubs between them and on the banks of the ramps. */
  function plantExit(start) {
    const end = start + EXIT_LENGTH;
    const sight = 30;
    const nose = RAMP.NOSE + sight;
    const isOpen = (s) => !underBridge(s, 12);
    for (let s = start + nose; s < end - nose; s += between(7, 11)) {
      const [[inner, outer]] = vergesAt(s);
      if (outer - inner > 9 && isOpen(s)) plant(chance(0.75) ? 'myrtle' : 'elm', s, (inner + outer) / 2 + between(-0.7, 0.7));
    }
    for (let s = start + nose; s < end - nose; s += between(0.9, 1.9)) {
      // In beds, with grass between them.
      if (Math.sin(s / 11) < -0.25 || !isOpen(s)) continue;
      const [[inner, outer]] = vergesAt(s);
      plant(random.weighted({ hedge: 3, bush: 2, shrub: 3 }), s, between(inner + 1.2, inner + Math.max(1.8, (outer - inner) * 0.45)));
    }
    for (let s = start + 20; s < end - 20; s += between(1.5, 3.5)) {
      if (rampAt(s).joined || Math.sin(s / 17) < 0 || !isOpen(s)) continue;
      const [inner, outer] = vergesAt(s).at(-1);
      plant(random.weighted({ bush: 1, shrub: 2, hedge: 1 }), s, between(inner + (outer - inner) * 0.45, outer - 1.2));
    }
    for (let s = start; s < end; s += between(0.3, 0.8)) {
      if (!isOpen(s)) continue;
      const [inner, outer] = random.pick(vergesAt(s));
      // Low, so that whoever joins can see the traffic.
      plant('grass', s, between(inner, outer), between(0.5, 0.85));
    }
  }

  /** A tree with shrubs at its foot on every island. */
  function plantLot(lot) {
    const put = (species, [x, z], y, share) => {
      const { s, lateral } = track.project(x, z);
      const { frame, sizes } = SPECIES[species];
      add(species, { s, lateral, x, y, z }, frame * (sizes[0] + (sizes[1] - sizes[0]) * share));
    };
    // One kind of tree to a car park.
    const kind = random.weighted({ elm: 4, smallOak: 2, myrtle: 2 });
    for (const { centre: [x, z] } of lot.islands ?? []) {
      const near = (reach) => [x + between(-reach, reach), z + between(-reach, reach)];
      put(kind, near(0.3), 0.22, random.next() * 0.7);
      for (let i = 0; i < 3; i++) put(random.weighted({ shrub: 2, hedge: 1, grass: 3 }), near(0.75), 0.22, random.next() * 0.25);
    }
  }
}

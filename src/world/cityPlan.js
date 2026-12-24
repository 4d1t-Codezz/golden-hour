import { HOUSTON_EXITS, JUNCTION } from './houstonExits.js';
import { boundingRectangle, centroid, contains, oriented, overlap, rectangle } from './planShapes.js';
import { sceneryRandom } from './random.js';
import { ONCOMING, frontageAt } from './sideRoads.js';

/** Within this distance of the freeway a building is worth relief, balconies and rooftop plant. */
const NEAR_DISTANCE = 170;
/** Strip along the kerb left to grass and trees. */
const PLANTED_STRIP = 6;
const RAMP_CLEARANCE = 11;
const GRID = 80;

/** Outer edge of the surface street beside the freeway, metres from the centre line. */
export function kerbAt(s, side) {
  return side < 0 ? 1 - ONCOMING[0] : frontageAt(s)[1] + 0.8;
}

/**
 * Streets over the freeway come down to the ground on either side, not always square to it, so the
 * gap kept for them widens with the distance from the road.
 */
const STREET_REACH = 125;
const streetClearance = (lateral) => 10 + 0.17 * Math.min(lateral, STREET_REACH);
/** The side streets at the exits' traffic lights leave the frontage road square to it. */
const SIDE_STREETS = HOUSTON_EXITS.map(({ start }) => start + JUNCTION);
const SIDE_STREET_CLEARANCE = 9;
const SIDE_STREET_REACH = 260;

/** [station, metres to keep free on both sides of it] of every street that runs past a plot up to `lateral` metres out. */
function streetsBeside(side, lateral, crossings) {
  const streets = crossings.map((station) => [station, streetClearance(lateral)]);
  if (side > 0 && lateral < SIDE_STREET_REACH) streets.push(...SIDE_STREETS.map((station) => [station, SIDE_STREET_CLEARANCE]));
  return streets;
}

/** Stretches of the loop by character, each running to the start of the next. */
const DISTRICTS = [
  { from: 0, name: 'uptown' },
  { from: 1900, name: 'suburb' },
  { from: 4800, name: 'industrial' },
  { from: 9400, name: 'innerCity' },
  { from: 11900, name: 'downtown' },
  { from: 15400, name: 'midtown' },
  { from: 20600, name: 'innerCity' },
  { from: 24600, name: 'greenway' },
  { from: 26800, name: 'suburb' },
  { from: 28000, name: 'uptown' },
];
const districtAt = (s) => DISTRICTS.findLast(({ from }) => s >= from).name;

/** What goes up on an empty plot beside the freeway. Ranges are metres; `set` is the depth of the lot in front. */
const PLOTS = {
  stripMall: { looks: ['retail'], width: [44, 88], depth: [16, 20], height: [5.4, 6.6], set: [27, 36], cars: 0.4, pylon: 0.8 },
  bigBox: { looks: ['retail'], width: [48, 78], depth: [36, 50], height: [8, 10], set: [34, 42], cars: 0.36, pylon: 0.5 },
  diner: { looks: ['retail'], width: [17, 24], depth: [13, 16], height: [4.8, 5.6], set: [18, 24], cars: 0.45, pylon: 1 },
  warehouse: { looks: ['warehouse'], width: [48, 100], depth: [32, 46], height: [8, 11.5], set: [22, 32], cars: 0.2, pylon: 0.15 },
  lowOffice: { looks: ['lowOffice'], width: [32, 58], depth: [20, 28], height: [7.8, 16], set: [19, 26], cars: 0.4, pylon: 0.2 },
  office: { looks: ['stripWindow', 'punched', 'curtainWall', 'piers'], width: [36, 60], depth: [24, 34], height: [24, 48], set: [17, 27], cars: 0.4, pylon: 0 },
  tower: { looks: ['curtainWall', 'curtainWall', 'piers', 'stripWindow'], width: [36, 48], depth: [32, 42], height: [62, 118], set: [20, 28], cars: 0.4, pylon: 0 },
  hotel: { looks: ['hotel'], width: [46, 68], depth: [17, 20], height: [16, 36], set: [19, 27], cars: 0.4, pylon: 0.7 },
  apartments: { looks: ['apartments'], width: [54, 96], depth: [19, 24], height: [13, 20], set: [9, 14], cars: 0, pylon: 0 },
  garage: { looks: ['garage'], width: [54, 74], depth: [32, 38], height: [12.6, 22], set: [9, 13], cars: 0, pylon: 0 },
  parking: { looks: [], width: [40, 70], depth: [0, 0], height: [0, 0], set: [34, 52], cars: 0.42, pylon: 0 },
  open: { looks: [], width: [24, 60], depth: [0, 0], height: [0, 0], set: [0, 0], cars: 0, pylon: 0 },
};
const PLOT_WEIGHTS = {
  uptown: { office: 4, tower: 3, hotel: 2, garage: 1.4, bigBox: 1, stripMall: 1.4, lowOffice: 1.4, apartments: 1, diner: 1, parking: 0.6, open: 0.6 },
  suburb: { stripMall: 3, bigBox: 1.5, diner: 1.6, lowOffice: 2.4, office: 1.2, hotel: 1.2, apartments: 1.1, warehouse: 1, parking: 0.6, open: 2.6 },
  industrial: { warehouse: 5, bigBox: 1.4, stripMall: 1.6, lowOffice: 1.8, diner: 1.2, apartments: 0.7, office: 0.7, hotel: 0.6, parking: 0.8, open: 1.4 },
  innerCity: { stripMall: 2.4, diner: 1.6, lowOffice: 2, apartments: 1.8, warehouse: 1.6, office: 1.4, hotel: 0.8, bigBox: 0.8, garage: 0.5, parking: 1, open: 1.2 },
  downtown: { garage: 2.4, office: 3, tower: 1.6, apartments: 1.8, hotel: 1.4, lowOffice: 1.4, parking: 1.8, warehouse: 0.8, open: 0.5 },
  midtown: { apartments: 2, garage: 1, lowOffice: 2, office: 1.6, stripMall: 1.8, diner: 1.2, hotel: 1, parking: 1.2, open: 0.8 },
  greenway: { office: 3.4, tower: 2.4, hotel: 1.4, garage: 1.4, apartments: 1.2, lowOffice: 1.4, stripMall: 1.2, diner: 0.8, parking: 0.6, open: 0.6 },
};

/**
 * Where high-rises stand close enough to the freeway to fill the windscreen. The surveyed towers are
 * one to two kilometres off, so without these the skyline stays small from the driver's seat.
 */
const SKYLINES = [
  { from: 12150, peak: 13650, to: 15250, tallest: 238 },
  { from: 16300, peak: 17500, to: 18900, tallest: 175 },
];
/** Distance of each row of high-rises from the centre line, metres, and its height as a share of the tallest. */
const SKYLINE_ROWS = [[118, 0.58], [196, 0.82], [282, 1], [378, 0.95]];
const HIGH_RISES = { curtainWall: 5, piers: 2.2, stripWindow: 1.5, punched: 0.9 };

/** The freeway with its verges and frontage, in pieces this long and wide, for the background to keep out of. */
const CORRIDOR_STEP = 40;
const CORRIDOR_WIDTH = 124;
/**
 * What stands behind the frontage where the survey has nothing, so no open field shows between the
 * plots. Seen only over and between them, so it is kept plain. Ranges are metres.
 */
const BACKGROUND_ROWS = [128, 172, 222, 278, 340, 410, 490];
const BACKGROUND = {
  house: { width: [12, 19], depth: [9, 13], height: [4.6, 8.2], gap: [7, 16] },
  apartments: { width: [38, 62], depth: [16, 20], height: [9.5, 14], gap: [14, 34] },
  lowOffice: { width: [24, 44], depth: [18, 26], height: [5, 12], gap: [16, 44] },
  warehouse: { width: [40, 76], depth: [26, 36], height: [7, 10.5], gap: [16, 48] },
  retail: { width: [24, 50], depth: [16, 26], height: [5, 7], gap: [16, 44] },
};
const BACKGROUND_WEIGHTS = {
  uptown: { house: 3, apartments: 3, lowOffice: 2, retail: 1 },
  suburb: { house: 14, apartments: 1.6, retail: 1, lowOffice: 0.6 },
  industrial: { warehouse: 5, lowOffice: 1.4, retail: 0.8, house: 2 },
  innerCity: { house: 9, apartments: 1.6, warehouse: 1, retail: 0.8, lowOffice: 0.8 },
  downtown: { apartments: 2, lowOffice: 2, warehouse: 1.4, retail: 1 },
  midtown: { house: 5, apartments: 2.4, lowOffice: 1.2, retail: 1 },
  greenway: { house: 6, apartments: 2.4, lowOffice: 1.6, retail: 0.8 },
};

/** The look of a surveyed building, from the size and place the survey gives. */
function lookFor({ height, area, slender }, district, random) {
  if (height >= 62) {
    return random.weighted({ ...HIGH_RISES, apartments: slender && height < 170 ? 1.6 : 0 });
  }
  if (height >= 21) {
    const garage = area > 1500 && height < 32 ? 1.2 : 0;
    return random.weighted({ stripWindow: 2, punched: 2.2, curtainWall: 1.8, piers: 1, apartments: 2, hotel: slender ? 1.2 : 0.4, garage });
  }
  if (height >= 9.5) {
    if (area > 5000 && district === 'industrial') return 'warehouse';
    const garage = area > 1500 ? 0.8 : 0;
    return random.weighted({ lowOffice: 2.4, apartments: 2, punched: 1, hotel: 0.5, garage, warehouse: area > 2500 ? 1.4 : 0 });
  }
  if (area < 620) return district === 'downtown' || random.chance(0.12) ? 'lowOffice' : 'house';
  if (area > 2600) return random.weighted({ warehouse: 2.6, retail: 1.6 });
  return random.weighted({ retail: 2.2, lowOffice: 1.8, warehouse: district === 'industrial' ? 2 : 0.6, apartments: 0.8 });
}

/** Finds built plots near a point without looking at the whole city. */
function occupancy() {
  const cells = new Map();
  const cellsUnder = (ring) => {
    const [xs, zs] = [0, 1].map((axis) => ring.map((point) => Math.floor(point[axis] / GRID)));
    const keys = [];
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) for (let z = Math.min(...zs); z <= Math.max(...zs); z++) keys.push(`${x}/${z}`);
    return keys;
  };
  return {
    add(ring) {
      for (const key of cellsUnder(ring)) {
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(ring);
      }
    },
    holds: (x, z) => (cells.get(`${Math.floor(x / GRID)}/${Math.floor(z / GRID)}`) ?? []).some((ring) => contains(ring, x, z)),
    isFree: (ring) => cellsUnder(ring).every((key) => (cells.get(key) ?? []).every((other) => !overlap(ring, other))),
  };
}

function nearAny(points, ring, reach) {
  const [cx, cz] = centroid(ring);
  const radius = Math.max(...ring.map(([x, z]) => Math.hypot(x - cx, z - cz)));
  return points.some(([px, pz]) => {
    if (Math.hypot(px - cx, pz - cz) > radius + reach) return false;
    return overlap(ring, rectangle([px, pz], [1, 0], reach * 2, reach * 2));
  });
}

/** Surveyed buildings, less those the game's road, its streets or its ramps now run through. */
function surveyed(track, { footprints, crossings, ramps }) {
  const sites = [];
  for (const [id, [height, , outline, design]] of footprints.entries()) {
    const ring = oriented(outline);
    const centre = centroid(ring);
    const bounds = boundingRectangle(ring);
    if (!bounds || !Number.isFinite(centre[0])) continue;
    const reach = Math.hypot(bounds.width, bounds.depth) / 2;
    const at = track.project(...centre);
    let distance = at.distance;
    let room = Infinity;
    if (at.distance < reach + 60) {
      const corners = ring.flatMap(([x, z], i) => {
        const [nextX, nextZ] = ring[(i + 1) % ring.length];
        const steps = Math.ceil(Math.hypot(nextX - x, nextZ - z) / 12);
        return Array.from({ length: steps }, (_, step) => track.project(x + ((nextX - x) * step) / steps, z + ((nextZ - z) * step) / steps));
      });
      if (corners.some((corner) => corner.distance < kerbAt(corner.s, Math.sign(corner.lateral)) + 1.5)) continue;
      const underStreet = ({ s, lateral, distance: away }) => away < STREET_REACH
        && streetsBeside(Math.sign(lateral), away, crossings).some(([station, clearance]) => Math.abs(station - s) < clearance);
      if (corners.some(underStreet)) continue;
      distance = Math.min(...corners.map((corner) => corner.distance));
      room = Math.min(...corners.map((corner) => corner.distance - kerbAt(corner.s, Math.sign(corner.lateral))));
    }
    if (nearAny(ramps, ring, RAMP_CLEARANCE)) continue;
    const random = sceneryRandom(id * 31 + 5);
    const area = bounds.area;
    const slender = Math.min(bounds.width, bounds.depth) < 27;
    const road = track.pointAt(at.s);
    const away = Math.max(at.distance, 1);
    // Landmarks name their look and outline; everything else is judged by its size and place.
    const [look = lookFor({ height, area, slender }, districtAt(at.s), random), form] = design?.split(' ') ?? [];
    sites.push({
      ring,
      height,
      form,
      seed: id,
      look,
      near: distance < NEAR_DISTANCE,
      room,
      front: [(road.x - centre[0]) / away, (road.z - centre[1]) / away],
    });
  }
  return sites;
}

/** Ground that belongs to a building, `margin` metres wider than it and as far out as the streets allow; nothing where there is no room. */
function yardRound({ ring, look, seed }, track) {
  if (look === 'house') return null;
  const [cx, cz] = centroid(ring);
  const reach = Math.max(...ring.map(([x, z]) => Math.hypot(x - cx, z - cz)));
  const { width, depth, along, centre } = boundingRectangle(ring);
  for (const margin of [18, 11, 5]) {
    const yard = { centre, along, width: width + margin * (1 + (seed % 3) * 0.4), depth: depth + margin * 1.3, margin };
    if (reach > 300 || rectangle(centre, along, yard.width, yard.depth).every(([x, z]) => { const at = track.project(x, z); return at.distance > kerbAt(at.s, Math.sign(at.lateral)) + 0.5; })) return yard;
  }
  return null;
}

/**
 * Plans the whole city: `sites` to build on, and `lots`, the paved ground with parked cars and
 * signs in front of the new plots that fill the gaps along the freeway. `isBuilt(x, z)` tells
 * whoever plants trees where a building or a lot stands, and `isFree(ring)` whether none does within an outline.
 *
 * @param {{ footprints: Array, crossings: number[], ramps: Array<[number, number]> }} given
 *   crossings: stations of the bridges over the freeway; ramps: points along the flyovers.
 */
export function planCity(track, { footprints, crossings, ramps }) {
  const sites = surveyed(track, { footprints, crossings, ramps });
  for (const site of sites) if (site.near) site.yard = yardRound(site, track);
  const built = occupancy();
  for (const { ring } of sites) built.add(ring);
  const lots = [];
  const offTheRoad = (ring) => ring.every(([x, z]) => {
    const at = track.project(x, z);
    return at.distance > kerbAt(at.s, Math.sign(at.lateral)) + 0.4;
  });
  const isOpen = (ring) => offTheRoad(ring) && built.isFree(ring) && !nearAny(ramps, ring, RAMP_CLEARANCE);

  for (const side of [-1, 1]) {
    const random = sceneryRandom(side < 0 ? 9001 : 4243);
    let s = 24;
    let last = 'open';
    while (s < track.length - 60) {
      const district = districtAt(s);
      const kind = random.weighted({ ...PLOT_WEIGHTS[district], [last]: 0 });
      const plot = PLOTS[kind];
      const width = random.between(...plot.width);
      const depth = random.between(...plot.depth);
      const set = random.between(...plot.set);
      const middle = s + width / 2;
      const street = streetsBeside(side, kerbAt(middle, side) + PLANTED_STRIP + set + depth, crossings)
        .find(([station, clearance]) => Math.abs(station - middle) < width / 2 + clearance);
      if (street) {
        s = street[0] + street[1] + 1;
        continue;
      }
      const placed = kind === 'open' || placePlot({ kind, plot, width, depth, set, middle });
      // A plot that does not fit is tried again a little further on, usually as something else.
      s += placed ? width + random.between(5, 16) : 9;

      function placePlot() {
        const kerb = Math.max(...[-0.5, 0, 0.5].map((end) => kerbAt(middle + end * width, side))) + PLANTED_STRIP;
        const pose = track.lanePose(middle, 0);
        const along = [Math.sin(pose.heading), Math.cos(pose.heading)];
        const area = (near, far, wide = width) => {
          const at = track.lanePose(middle, (side * (near + far)) / 2);
          return rectangle([at.x, at.z], along, wide, far - near);
        };
        const whole = area(kerb, kerb + set + Math.max(depth, 0.1), width + 2);
        if (!isOpen(whole)) return false;
        built.add(whole);
        const seed = Math.round(middle * 7) + (side > 0 ? 3 : 1);
        if (depth) {
          sites.push({
            ring: area(kerb + set, kerb + set + depth),
            height: random.between(...plot.height),
            look: random.pick(plot.looks),
            seed,
            near: true,
            front: [along[1] * side, -along[0] * side],
          });
        }
        last = kind;
        lots.push({
          kind, side, station: middle, along, width, set, depth, kerb, seed,
          cars: plot.cars,
          pylon: random.chance(plot.pylon),
          billboard: (kind === 'parking' || kind === 'warehouse') && random.chance(0.5),
        });
        return true;
      }
    }
  }

  for (const { from, peak, to, tallest } of SKYLINES) {
    for (const side of [-1, 1]) {
      const random = sceneryRandom(from + side);
      for (const [lateral, share] of SKYLINE_ROWS) {
        for (let s = from + random.between(0, 40); s < to; s += random.between(30, 60)) {
          const [width, depth] = [random.between(32, 50), random.between(30, 44)];
          const offset = side * (lateral + random.between(-14, 14));
          const streetNearby = streetsBeside(side, lateral + depth, crossings).some(([station, clearance]) => Math.abs(station - s) < width / 2 + clearance);
          if (streetNearby || random.chance(0.12)) continue;
          const pose = track.lanePose(s, offset);
          const along = [Math.sin(pose.heading), Math.cos(pose.heading)];
          const plaza = rectangle([pose.x, pose.z], along, width + 14, depth + 14);
          if (!isOpen(plaza)) continue;
          built.add(plaza);
          // Heights fall away from the middle of the cluster toward both ends.
          const reach = s < peak ? (peak - s) / (peak - from) : (s - peak) / (to - peak);
          sites.push({
            ring: rectangle([pose.x, pose.z], along, width, depth),
            height: Math.max(58, tallest * share * (1 - 0.6 * reach * reach) * random.between(0.5, 1)),
            look: random.weighted(HIGH_RISES),
            seed: Math.round(s * 11 + lateral) + (side > 0 ? 5 : 2),
            near: lateral - depth < NEAR_DISTANCE,
            front: [along[1] * side, -along[0] * side],
            yard: { centre: [pose.x, pose.z], along, width: width + 14, depth: depth + 14, margin: 14 },
          });
        }
      }
    }
  }

  // Thousands of plots are tried here, and looking up the corridor is far cheaper than projecting each on to the track.
  const corridor = occupancy();
  for (let s = 0; s < track.length; s += CORRIDOR_STEP) {
    const { x, z, heading } = track.lanePose(s, 0);
    corridor.add(rectangle([x, z], [Math.sin(heading), Math.cos(heading)], CORRIDOR_STEP * 1.2, CORRIDOR_WIDTH));
  }
  for (const side of [-1, 1]) {
    const random = sceneryRandom(side < 0 ? 611 : 1733);
    for (const row of BACKGROUND_ROWS) {
      for (let s = random.between(0, 40); s < track.length;) {
        const look = random.weighted(BACKGROUND_WEIGHTS[districtAt(s)]);
        const { width: widths, depth: depths, height, gap } = BACKGROUND[look];
        const [width, depth] = [random.between(...widths), random.between(...depths)];
        const middle = s + width / 2;
        s += width + random.between(...gap);
        const lateral = row + random.between(-7, 7);
        if (streetsBeside(side, lateral, crossings).some(([station, clearance]) => Math.abs(station - middle) < width / 2 + clearance)) continue;
        const pose = track.lanePose(middle, side * lateral);
        const turned = pose.heading + random.between(-0.12, 0.12);
        const along = [Math.sin(turned), Math.cos(turned)];
        const ring = rectangle([pose.x, pose.z], along, width, depth);
        if (!corridor.isFree(ring) || !built.isFree(ring) || nearAny(ramps, ring, RAMP_CLEARANCE)) continue;
        built.add(ring);
        sites.push({ ring, height: random.between(...height), look, seed: Math.round(middle * 3 + row) + (side > 0 ? 1 : 0), near: false, front: [along[1] * side, -along[0] * side] });
      }
    }
  }
  return { sites, lots, isBuilt: (x, z) => built.holds(x, z), isFree: (ring) => built.isFree(ring) };
}

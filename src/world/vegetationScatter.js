import { createRng, fbm2, smoothstep, valueNoise2 } from './vegetationNoise.js';
import { ROAD_HALF_WIDTH } from './terrainField.js';

/**
 * Deterministic placement of every plant on the terrain. Pure (no three.js), so it is unit tested.
 *
 * Candidates sit on a jittered grid; each is kept with a probability proportional to a density
 * field (forest patches, groves, sparse meadow, a denser belt along the road for parallax), with the
 * scale of that field calibrated so the total lands on the requested count. Each kept plant then
 * picks a sprite kind from the biome mix at its spot.
 */

const MIN_ROAD_DISTANCE = 9;
const EDGE_MARGIN = 12;
const MAX_SLOPE = 0.8;

/**
 * The forest corridor: real 3D trees stand between `innerGap` and `outerGap` metres beyond the road
 * edge. Near the car they replace the tall billboards in that band (billboards closer to the
 * centreline than `billboardRoadDistance`); the hand-over is a dithered cross-fade between
 * `fadeStart` and `fadeEnd` metres from the car, so the corridor never empties in the distance.
 */
export const FOREST_CORRIDOR = {
  innerGap: 2,
  outerGap: 25,
  billboardRoadDistance: ROAD_HALF_WIDTH + 25 + 2,
  fadeStart: 240,
  fadeEnd: 280,
};

/** Where plants want to grow, in [0, 1]. Exported for tests and tuning. */
export function vegetationDensity(x, z, roadDistance, seed) {
  if (roadDistance < MIN_ROAD_DISTANCE) return 0;
  const forest = forestAmount(x, z, seed);
  const grove = smoothstep(0.6, 0.74, fbm2(x / 65, z / 65, 3, seed + 17)) * 0.35;
  const meadow = 0.05 + 0.08 * valueNoise2(x / 22, z / 22, seed + 29);
  // A belt of trees along the road gives strong parallax right next to the car.
  const roadside = (1 - smoothstep(12, 45, roadDistance)) * (0.55 + 0.8 * valueNoise2(x / 35, z / 35, seed + 41));
  // Forest is capped below the roadside belt so the belt keeps its share of the instance budget.
  return Math.min(1, Math.max(forest * 0.55, grove) + meadow + roadside);
}

function forestAmount(x, z, seed) {
  return smoothstep(0.5, 0.62, fbm2(x / 320, z / 320, 4, seed));
}

/** Probability of keeping a candidate, calibrated so the expected total equals the target. */
function calibrateAcceptance(densities, targetCount) {
  let scale = 1;
  for (let iteration = 0; iteration < 12; iteration++) {
    let expected = 0;
    for (let i = 0; i < densities.length; i++) expected += Math.min(1, densities[i] * scale);
    if (expected <= 0) return 0;
    scale *= targetCount / expected;
  }
  return scale;
}

/** Picks a kind index from biome-blended weights; kinds whose canopy would overhang the road are excluded. */
function pickKind(kinds, biome, roadDistance, sizeScale, rng, weightScratch) {
  let total = 0;
  for (let k = 0; k < kinds.length; k++) {
    const kind = kinds[k];
    const clearance = ROAD_HALF_WIDTH + 0.45 * kind.widthM * sizeScale + 1;
    if (roadDistance < clearance) {
      weightScratch[k] = 0;
      continue;
    }
    const w = kind.weights;
    let weight = w.meadow + (w.forest - w.meadow) * biome.forest;
    // Rows of columnar trees only in some stretches of road ("avenues"), not everywhere.
    const roadsideWeight = kind.category === 'columnar' ? w.roadside * (0.15 + 1.2 * biome.avenue) : w.roadside;
    weight += (roadsideWeight - weight) * biome.roadside * 0.75;
    weight += (w.highland - weight) * biome.highland;
    weightScratch[k] = weight;
    total += weight;
  }
  if (total <= 0) return -1;
  let pick = rng() * total;
  for (let k = 0; k < kinds.length; k++) {
    pick -= weightScratch[k];
    if (pick < 0 && weightScratch[k] > 0) return k;
  }
  for (let k = kinds.length - 1; k >= 0; k--) if (weightScratch[k] > 0) return k;
  return -1;
}

/**
 * @param {object} options
 * @param {(x:number, z:number) => number} options.heightAt terrain height
 * @param {(x:number, z:number) => number} options.roadDistanceAt distance to the road centreline
 * @param {number} options.extent terrain half-extent in metres
 * @param {Array} options.kinds sprite kinds ({ category, widthM, heightM, weights })
 * @returns {{ count, positionsXZ: Float32Array, y: Float32Array, kind: Uint8Array,
 *   width: Float32Array, height: Float32Array, mirrored: Uint8Array, corridor: Uint8Array }}
 *   corridor marks tall plants inside the forest corridor, which the real trees replace near the car.
 */
export function scatterVegetation({
  heightAt,
  roadDistanceAt,
  extent,
  kinds,
  targetCount = 40000,
  seed = 4242,
  cellSize = 5,
  exclude = null,
}) {
  const span = extent - EDGE_MARGIN;
  const cellsPerSide = Math.floor((2 * span) / cellSize);
  const candidateCount = cellsPerSide * cellsPerSide;
  const candidateX = new Float32Array(candidateCount);
  const candidateZ = new Float32Array(candidateCount);
  const roadDistance = new Float32Array(candidateCount);
  const density = new Float32Array(candidateCount);
  const rng = createRng(seed);

  for (let j = 0, i = 0; j < cellsPerSide; j++) {
    for (let c = 0; c < cellsPerSide; c++, i++) {
      const x = -span + (c + rng()) * cellSize;
      const z = -span + (j + rng()) * cellSize;
      const distance = roadDistanceAt(x, z);
      candidateX[i] = x;
      candidateZ[i] = z;
      roadDistance[i] = distance;
      // Excluded ground gets zero density before calibration, so the budget moves elsewhere.
      density[i] = exclude && exclude(x, z) ? 0 : vegetationDensity(x, z, distance, seed);
    }
  }

  const acceptance = calibrateAcceptance(density, targetCount);
  const capacity = Math.ceil(targetCount * 1.2) + 64;
  const positionsXZ = new Float32Array(capacity * 2);
  const y = new Float32Array(capacity);
  const kind = new Uint8Array(capacity);
  const width = new Float32Array(capacity);
  const height = new Float32Array(capacity);
  const mirrored = new Uint8Array(capacity);
  const corridor = new Uint8Array(capacity);
  const weightScratch = new Float32Array(kinds.length);
  let count = 0;

  for (let i = 0; i < candidateCount && count < capacity; i++) {
    if (rng() >= Math.min(1, density[i] * acceptance)) continue;
    const x = candidateX[i];
    const z = candidateZ[i];
    const slope = Math.hypot(heightAt(x + 1, z) - heightAt(x - 1, z), heightAt(x, z + 1) - heightAt(x, z - 1)) / 2;
    if (slope > MAX_SLOPE) continue;

    const ground = heightAt(x, z);
    const forest = forestAmount(x, z, seed);
    const biome = {
      forest,
      roadside: 1 - smoothstep(10, 35, roadDistance[i]),
      avenue: smoothstep(0.45, 0.65, valueNoise2(x / 180, z / 180, seed + 53)),
      highland: smoothstep(22, 60, ground),
    };
    // Trees in a forest grow taller, competing for light.
    const sizeScale = (0.78 + 0.44 * rng()) * (1 + 0.12 * forest);
    const k = pickKind(kinds, biome, roadDistance[i], sizeScale, rng, weightScratch);
    if (k < 0) continue;

    const plant = kinds[k];
    const plantWidth = plant.widthM * sizeScale;
    const plantHeight = plant.heightM * sizeScale * (0.9 + 0.2 * rng());
    // Sink the base so the trunk (or a bush's whole footprint) never floats on a slope.
    const footprint = plant.category === 'low' ? plantWidth * 0.7 : 0.8;
    positionsXZ[count * 2] = x;
    positionsXZ[count * 2 + 1] = z;
    y[count] = ground - (0.08 + slope * 0.5 * footprint);
    kind[count] = k;
    width[count] = plantWidth;
    height[count] = plantHeight;
    mirrored[count] = rng() < 0.5 ? 1 : 0;
    corridor[count] = plant.category !== 'low' && roadDistance[i] < FOREST_CORRIDOR.billboardRoadDistance ? 1 : 0;
    count++;
  }

  return {
    count,
    positionsXZ: positionsXZ.slice(0, count * 2),
    y: y.slice(0, count),
    kind: kind.slice(0, count),
    width: width.slice(0, count),
    height: height.slice(0, count),
    mirrored: mirrored.slice(0, count),
    corridor: corridor.slice(0, count),
  };
}

// ---------------------------------------------------------------------------------------------
// Forest corridor: real trunks, their canopy cards and the undergrowth, placed along the road.

export const TREE_SPECIES = { CONIFER: 0, BEECH: 1, BIRCH: 2 };
/** Radius left at the top of the trunk as a fraction of the base radius, per species (shared with the trunk shader). */
export const TRUNK_TOP_FRACTION = [0.1, 0.35, 0.3];
/** Canopy card atlas variants, in CANOPY_CARD_KINDS order. */
const CARD = { BEECH: 0, BIRCH: 1, SPRUCE: 2, DENSE_BEECH: 3 };

/** Walks the closed road polyline, handing each sample's position, unit tangent and spacing to `visit`. */
function forEachRoadSample(roadSamplesXZ, visit) {
  const count = roadSamplesXZ.length / 2;
  let lapLength = 0;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    lapLength += Math.hypot(roadSamplesXZ[next * 2] - roadSamplesXZ[i * 2], roadSamplesXZ[next * 2 + 1] - roadSamplesXZ[i * 2 + 1]);
  }
  const spacing = lapLength / count;
  for (let i = 0; i < count; i++) {
    const prev = (i - 1 + count) % count;
    const next = (i + 1) % count;
    const dx = roadSamplesXZ[next * 2] - roadSamplesXZ[prev * 2];
    const dz = roadSamplesXZ[next * 2 + 1] - roadSamplesXZ[prev * 2 + 1];
    const length = Math.hypot(dx, dz) || 1;
    visit(roadSamplesXZ[i * 2], roadSamplesXZ[i * 2 + 1], dx / length, dz / length, i * spacing, spacing);
  }
  return lapLength;
}

/** Uniform-grid occupancy so trunks never intersect each other. */
class TrunkSpacing {
  constructor(cellSize) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  key(ix, iz) {
    return (ix + 50000) * 100000 + (iz + 50000);
  }

  isFree(x, z, clearance) {
    const ix = Math.floor(x / this.cellSize);
    const iz = Math.floor(z / this.cellSize);
    const reach = Math.ceil(clearance / this.cellSize);
    for (let j = -reach; j <= reach; j++) {
      for (let i = -reach; i <= reach; i++) {
        const cell = this.cells.get(this.key(ix + i, iz + j));
        if (!cell) continue;
        for (let k = 0; k < cell.length; k += 3) {
          const minimum = Math.max(clearance, cell[k + 2]);
          if ((cell[k] - x) ** 2 + (cell[k + 1] - z) ** 2 < minimum * minimum) return false;
        }
      }
    }
    return true;
  }

  add(x, z, clearance) {
    const key = this.key(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize));
    const cell = this.cells.get(key);
    if (cell) cell.push(x, z, clearance);
    else this.cells.set(key, [x, z, clearance]);
  }
}

/**
 * Trees of the forest corridor, densest just beyond the verge and thinning into the forest.
 * Long stretches on either side open up (a slow noise along the lap) so the road sometimes gives
 * views onto the hills. Trees near the road lean toward it, reaching for the light over the gap.
 *
 * Per tree: base (x, y, z, height), lean (top offset x, z; mid-trunk bend x, z),
 * trunk (base radius, species, seed in [0, 1), gap beyond the road edge), roadward unit vector.
 */
export function scatterForestTrees({
  roadSamplesXZ,
  heightAt,
  roadDistanceAt,
  roadHalfWidth = ROAD_HALF_WIDTH,
  seed = 31337,
  treesPerMetre = 0.92,
  exclude = null,
}) {
  const { innerGap, outerGap } = FOREST_CORRIDOR;
  const rng = createRng(seed);
  const samples = roadSamplesXZ.length / 2;
  const capacity = Math.ceil(samples * 2 * 2 * treesPerMetre * 1.5) + 16;
  const base = new Float32Array(capacity * 4);
  const lean = new Float32Array(capacity * 4);
  const trunk = new Float32Array(capacity * 4);
  const roadward = new Float32Array(capacity * 2);
  const spacingGrid = new TrunkSpacing(2);
  let count = 0;

  forEachRoadSample(roadSamplesXZ, (px, pz, tx, tz, arc, spacing) => {
    for (const side of [-1, 1]) {
      // Left normal of the tangent, flipped to the side being planted.
      const nx = -tz * side;
      const nz = tx * side;
      const openness = smoothstep(0.64, 0.78, valueNoise2(arc / 170, side * 5.3 + 11, seed + 3));
      let attempts = Math.floor(treesPerMetre * spacing * (1 - 0.9 * openness) + rng());
      for (; attempts > 0 && count < capacity; attempts--) {
        const gap = innerGap + (outerGap - innerGap) * rng() ** 1.6;
        const along = (rng() - 0.5) * spacing;
        const x = px + nx * (roadHalfWidth + gap) + tx * along;
        const z = pz + nz * (roadHalfWidth + gap) + tz * along;
        // On the inside of a bend the offset can land near another stretch of the same road.
        if (roadDistanceAt(x, z) < roadHalfWidth + innerGap * 0.75) continue;
        if (exclude && exclude(x, z)) continue;

        const coniferShare = 0.18 + 0.4 * valueNoise2(arc / 260, side * 3.1, seed + 7);
        const pick = rng();
        const species = pick < coniferShare ? TREE_SPECIES.CONIFER
          : pick < coniferShare + (1 - coniferShare) * 0.3 ? TREE_SPECIES.BIRCH : TREE_SPECIES.BEECH;
        let height;
        let radius;
        if (species === TREE_SPECIES.CONIFER) {
          height = 17 + 10 * rng();
          radius = 0.2 + 0.016 * (height - 17) + 0.06 * rng();
        } else if (species === TREE_SPECIES.BEECH) {
          height = 15 + 8 * rng();
          radius = 0.18 + 0.12 * rng();
        } else {
          height = 12 + 6 * rng();
          radius = 0.11 + 0.07 * rng();
        }
        // Some younger, thinner trees between the mature ones.
        if (rng() < 0.18) {
          height *= 0.55;
          radius *= 0.5;
        }
        const clearance = radius * 2 + 1.1;
        if (!spacingGrid.isFree(x, z, clearance)) continue;
        spacingGrid.add(x, z, clearance);

        const nearness = 1 - smoothstep(0, 10, gap);
        let leanFraction = 0.02 + 0.13 * nearness * rng();
        if (rng() < 0.07) leanFraction = 0.1 + 0.12 * rng();
        // Lean toward the road near it, in any direction deep in the forest.
        const leanAngle = Math.atan2(-nz, -nx) + (rng() - 0.5) * (1.2 + 3 * (1 - nearness));
        const bendAngle = rng() * Math.PI * 2;
        const bend = (0.004 + 0.012 * rng()) * height * (species === TREE_SPECIES.BIRCH ? 1.6 : 1);

        base.set([x, heightAt(x, z) - 0.3, z, height], count * 4);
        lean.set([
          Math.cos(leanAngle) * leanFraction * height,
          Math.sin(leanAngle) * leanFraction * height,
          Math.cos(bendAngle) * bend,
          Math.sin(bendAngle) * bend,
        ], count * 4);
        trunk.set([radius, species, rng(), gap], count * 4);
        roadward[count * 2] = -nx;
        roadward[count * 2 + 1] = -nz;
        count++;
      }
    }
  });

  const positionsXZ = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    positionsXZ[i * 2] = base[i * 4];
    positionsXZ[i * 2 + 1] = base[i * 4 + 2];
  }
  return {
    count,
    base: base.slice(0, count * 4),
    lean: lean.slice(0, count * 4),
    trunk: trunk.slice(0, count * 4),
    roadward: roadward.slice(0, count * 2),
    positionsXZ,
  };
}

/** Point on the axis of trunk `i` at fraction `t` of its height. Mirrors the trunk vertex shader. */
export function trunkPointAt(trees, i, t, out = [0, 0, 0]) {
  const leanAmount = t ** 1.5;
  const bendAmount = Math.sin(Math.PI * t);
  out[0] = trees.base[i * 4] + trees.lean[i * 4] * leanAmount + trees.lean[i * 4 + 2] * bendAmount;
  out[1] = trees.base[i * 4 + 1] + trees.base[i * 4 + 3] * t;
  out[2] = trees.base[i * 4 + 2] + trees.lean[i * 4 + 1] * leanAmount + trees.lean[i * 4 + 3] * bendAmount;
  return out;
}

/** Clear height kept under foliage over the road, and how far short of the road edge it starts. */
const ROAD_HEADROOM = 4.8;
const ROAD_OVERHANG_MARGIN = 0.8;

/**
 * Canopy cards for every tree, stored contiguously per tree (`first`, `count`) so the visible set
 * can be copied tree by tree. Conifers get whorls of drooping boughs along the upper trunk; beeches
 * and birches a crown of leaf sprays, pushed out over the road by trees standing near it.
 *
 * Per card: center (x, y, z, size), orient (yaw, pitch, atlas variant, seed), crown (centre x, y, z, radius).
 * Yaw turns the card's +x axis to (cos yaw, 0, -sin yaw); positive pitch tips +x downward.
 */
export function buildCanopyCards(trees, { seed = 4711 } = {}) {
  const rng = createRng(seed);
  const center = [];
  const orient = [];
  const crown = [];
  const first = new Uint32Array(trees.count);
  const perTree = new Uint16Array(trees.count);
  const point = [0, 0, 0];

  // The tree being built: where it stands and which way, and how far, the road lies.
  let baseX = 0;
  let baseZ = 0;
  let groundY = 0;
  let towardRoadX = 0;
  let towardRoadZ = 0;
  let gap = 0;
  const pushCard = (x, y, z, size, yaw, pitch, variant, crownX, crownY, crownZ, crownRadius) => {
    // Foliage reaching over the carriageway is lifted clear of the car and the chase camera,
    // which otherwise drove through low boughs that filled the top of the frame.
    const overhang = (x - baseX) * towardRoadX + (z - baseZ) * towardRoadZ + size * 0.5 - gap;
    if (overhang > -ROAD_OVERHANG_MARGIN) y = Math.max(y, groundY + ROAD_HEADROOM + size * 0.5);
    center.push(x, y, z, size);
    orient.push(yaw, pitch, variant, rng());
    crown.push(crownX, crownY, crownZ, crownRadius);
  };

  for (let i = 0; i < trees.count; i++) {
    first[i] = center.length / 4;
    const height = trees.base[i * 4 + 3];
    const species = trees.trunk[i * 4 + 1];
    baseX = trees.base[i * 4];
    baseZ = trees.base[i * 4 + 2];
    // The trunk base is sunk 0.3 m into the ground.
    groundY = trees.base[i * 4 + 1] + 0.3;
    gap = trees.trunk[i * 4 + 3];
    towardRoadX = trees.roadward[i * 2];
    towardRoadZ = trees.roadward[i * 2 + 1];
    const nearness = 1 - smoothstep(0, 12, gap);

    if (species === TREE_SPECIES.CONIFER) {
      // A deep crown of many smaller, interleaved boughs: with few large boughs high on a bare
      // trunk, each card read from below as a single fan and the spruces looked like palms.
      const crownBase = 0.25 + 0.12 * rng();
      const maxReach = 0.15 * height * (0.85 + 0.3 * rng());
      const tiers = 10;
      const boughsPerTier = 5;
      for (let tier = 0; tier < tiers; tier++) {
        const tierFraction = (tier + 0.3 + 0.4 * rng()) / tiers;
        const t = crownBase + (0.95 - crownBase) * tierFraction;
        trunkPointAt(trees, i, t, point);
        // The floor keeps the top tiers wide enough to survive as a narrow spire at a distance.
        const reach = maxReach * (1 - tierFraction) ** 0.85 + 0.7;
        const phase = rng() * Math.PI * 2;
        for (let j = 0; j < boughsPerTier; j++) {
          const angle = phase + (j * Math.PI * 2) / boughsPerTier + (rng() - 0.5) * 0.5;
          const dirX = Math.cos(angle);
          const dirZ = Math.sin(angle);
          const towardRoad = Math.max(0, dirX * towardRoadX + dirZ * towardRoadZ);
          const length = reach * (0.85 + 0.3 * rng()) * (1 + 0.6 * towardRoad * nearness);
          // Lower boughs droop more under their own weight.
          const pitch = 0.25 + 0.3 * rng() + 0.3 * (1 - tierFraction);
          pushCard(
            point[0] + dirX * length * 0.5, point[1] - length * 0.12, point[2] + dirZ * length * 0.5,
            length * 1.05, Math.atan2(-dirZ, dirX), pitch, CARD.SPRUCE,
            point[0], point[1], point[2], length,
          );
        }
      }
      // The leader: one steep bough card makes the crown end in a spire.
      trunkPointAt(trees, i, 0.93, point);
      const spire = 0.11 * height;
      pushCard(point[0], point[1] + spire * 0.4, point[2], spire, rng() * Math.PI * 2, -1.35, CARD.SPRUCE, point[0], point[1], point[2], spire);
    } else {
      const isBeech = species === TREE_SPECIES.BEECH;
      // Crowns fill the upper half of the tree: a small ball at the very top on a long bare
      // trunk reads as a lollipop (or a palm) rather than a forest canopy.
      const crownRadius = (isBeech ? 0.31 : 0.23) * height * (0.8 + 0.4 * rng());
      trunkPointAt(trees, i, isBeech ? 0.61 : 0.66, point);
      const crownX = point[0] + towardRoadX * crownRadius * 0.45 * nearness;
      const crownY = point[1];
      const crownZ = point[2] + towardRoadZ * crownRadius * 0.45 * nearness;
      const clusters = isBeech ? 16 : 11;
      for (let k = 0; k < clusters; k++) {
        const dy = rng() * 2 - 1;
        const phi = rng() * Math.PI * 2;
        const ring = Math.sqrt(1 - dy * dy);
        const depth = Math.cbrt(rng()) * 0.85;
        const reachRoad = crownRadius * 0.35 * nearness * rng();
        const size = isBeech ? 3.2 + 1.4 * rng() : 2.4 + 1.1 * rng();
        const variant = isBeech ? (rng() < 0.5 ? CARD.BEECH : CARD.DENSE_BEECH) : CARD.BIRCH;
        pushCard(
          crownX + ring * Math.cos(phi) * crownRadius * depth + towardRoadX * reachRoad,
          crownY + dy * crownRadius * 0.8 * depth,
          crownZ + ring * Math.sin(phi) * crownRadius * depth + towardRoadZ * reachRoad,
          size, rng() * Math.PI * 2, (rng() - 0.5) * 0.9, variant,
          crownX, crownY, crownZ, crownRadius,
        );
      }
      // Edge trees keep low branches on the side facing the open road, where the light is. Without
      // them a chase camera only sees the bare lower half of each trunk and the corridor reads as
      // rows of poles; with them the forest wall closes from head height up.
      const edgeClusters = Math.round((isBeech ? 9 : 6) * nearness * (0.6 + 0.4 * rng()));
      for (let k = 0; k < edgeClusters; k++) {
        trunkPointAt(trees, i, 0.3 + 0.25 * rng(), point);
        const spread = (rng() - 0.5) * 2.2;
        const dirX = towardRoadX * Math.cos(spread) - towardRoadZ * Math.sin(spread);
        const dirZ = towardRoadX * Math.sin(spread) + towardRoadZ * Math.cos(spread);
        const reach = 0.8 + 1.6 * rng();
        const size = isBeech ? 2.6 + 1.2 * rng() : 2.0 + 0.9 * rng();
        const variant = isBeech ? CARD.BEECH : CARD.BIRCH;
        pushCard(
          point[0] + dirX * reach, point[1] + (rng() - 0.3) * 0.8, point[2] + dirZ * reach,
          size, rng() * Math.PI * 2, (rng() - 0.5) * 0.6 + 0.2, variant,
          point[0], point[1], point[2], reach + size * 0.5,
        );
      }
    }
    perTree[i] = center.length / 4 - first[i];
  }

  return {
    count: center.length / 4,
    center: Float32Array.from(center),
    orient: Float32Array.from(orient),
    crown: Float32Array.from(crown),
    first,
    perTree,
  };
}

/**
 * Ferns, grass, shrubs and brambles along both verges and onto the forest floor, in clumps (a
 * short-wavelength noise thins the gaps between them). Grass dominates the open verge, ferns and
 * shrubs the shade. Per plant: base (x, y, z, yaw) and params (width, height, kind index, seed).
 */
export function scatterUndergrowth({
  roadSamplesXZ,
  heightAt,
  roadDistanceAt,
  kinds,
  roadHalfWidth = ROAD_HALF_WIDTH,
  seed = 5150,
  plantsPerMetre = 10,
  exclude = null,
}) {
  const rng = createRng(seed);
  const samples = roadSamplesXZ.length / 2;
  const capacity = Math.ceil(samples * 2 * 2 * plantsPerMetre * 1.3) + 16;
  const base = new Float32Array(capacity * 4);
  const params = new Float32Array(capacity * 4);
  const vergeWeights = kinds.map((kind) => kind.weights.verge);
  const floorWeights = kinds.map((kind) => kind.weights.floor);
  let count = 0;

  forEachRoadSample(roadSamplesXZ, (px, pz, tx, tz, arc, spacing) => {
    for (const side of [-1, 1]) {
      const nx = -tz * side;
      const nz = tx * side;
      let attempts = Math.floor(plantsPerMetre * spacing + rng());
      for (; attempts > 0 && count < capacity; attempts--) {
        // Biased toward the verge, where the eye passes closest and a thin scatter reads as bare.
        const gap = 2.05 + 20 * rng() ** 2.4;
        const along = (rng() - 0.5) * spacing;
        const x = px + nx * (roadHalfWidth + gap) + tx * along;
        const z = pz + nz * (roadHalfWidth + gap) + tz * along;
        if (rng() > 0.35 + 0.65 * valueNoise2(x / 7, z / 7, seed + 1)) continue;
        if (roadDistanceAt(x, z) < roadHalfWidth + 1) continue;
        if (exclude && exclude(x, z)) continue;

        const shade = smoothstep(2, 6, gap);
        let total = 0;
        for (let k = 0; k < kinds.length; k++) total += vergeWeights[k] + (floorWeights[k] - vergeWeights[k]) * shade;
        let pick = rng() * total;
        let k = 0;
        for (; k < kinds.length - 1; k++) {
          pick -= vergeWeights[k] + (floorWeights[k] - vergeWeights[k]) * shade;
          if (pick < 0) break;
        }
        const scale = 0.75 + 0.5 * rng();
        base.set([x, heightAt(x, z) - 0.04, z, rng() * Math.PI], count * 4);
        params.set([kinds[k].widthM * scale, kinds[k].heightM * scale * (0.9 + 0.2 * rng()), k, rng()], count * 4);
        count++;
      }
    }
  });

  const positionsXZ = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    positionsXZ[i * 2] = base[i * 4];
    positionsXZ[i * 2 + 1] = base[i * 4 + 2];
  }
  return { count, base: base.slice(0, count * 4), params: params.slice(0, count * 4), positionsXZ };
}

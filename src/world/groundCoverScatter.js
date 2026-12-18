import { createRng, fbm2, hash2, smoothstep, valueNoise2 } from './vegetationNoise.js';

/**
 * Deterministic placement of the small things on the ground near the camera: grass clumps,
 * wildflowers, ferns and rocks. Pure (no three.js), so it is unit tested.
 *
 * The ground is divided into square cells. Each cell's plants depend only on the cell's indices
 * and the terrain, so a cell can be generated when the camera comes near, dropped when it leaves
 * and regenerated identically later. A CellField keeps the cells within a radius of the camera
 * and packs their instance records for the GPU.
 */

/** Floats per instance record: x, y, z, yaw | size, width, variant, seed. */
export const RECORD_FLOATS = 8;

export const PLANT_KIND = Object.freeze({ GRASS: 0, FLOWER: 1, FERN: 2 });
export const PLANT_KIND_COUNT = 3;
export const FLOWER_SPECIES_COUNT = 5;

/**
 * Two rings of plants: a dense near ring of fine clumps, and a sparser ring of wider clumps that
 * carries the cover on to where single blades are well below a pixel. `spacing` is the jittered
 * candidate grid; `latticeStep` the grid on which the (costly) terrain queries are made.
 */
export const PLANT_LAYERS = Object.freeze({
  near: Object.freeze({ seed: 11, cellSize: 8, radius: 52, latticeStep: 2, spacing: 0.72, sizeScale: 1, widthScale: 1, fernShare: 1 }),
  far: Object.freeze({ seed: 23, cellSize: 16, radius: 132, latticeStep: 4, spacing: 1.5, sizeScale: 1.2, widthScale: 2.6, fernShare: 0.6 }),
});

export const ROCK_LAYER = Object.freeze({ seed: 37, cellSize: 24, radius: 270, latticeStep: 8, spacing: 4 });

/** Rocks larger than this stay clear of the verge the car can run onto (they do not collide). */
export const ROCK_VERGE = Object.freeze({ smallMax: 0.55, pebbleGap: 3, boulderGap: 11 });

/** Grass starts this far beyond the road edge (the gravel shoulder) and is full grown by `full`. */
export const VERGE = Object.freeze({ start: 1.8, full: 3.4 });

// ---------------------------------------------------------------------------------------------
// Cells

/** Cells whose square comes within `radius` of (x, z), nearest first. */
export function cellsWithin(x, z, cellSize, radius) {
  const cells = [];
  const radiusSq = radius * radius;
  const minX = Math.floor((x - radius) / cellSize);
  const maxX = Math.floor((x + radius) / cellSize);
  const minZ = Math.floor((z - radius) / cellSize);
  const maxZ = Math.floor((z + radius) / cellSize);
  for (let iz = minZ; iz <= maxZ; iz++) {
    for (let ix = minX; ix <= maxX; ix++) {
      const dx = Math.max(ix * cellSize - x, 0, x - (ix + 1) * cellSize);
      const dz = Math.max(iz * cellSize - z, 0, z - (iz + 1) * cellSize);
      const distSq = dx * dx + dz * dz;
      if (distSq <= radiusSq) cells.push({ ix, iz, distSq });
    }
  }
  return cells.sort((a, b) => a.distSq - b.distSq);
}

/**
 * The cells around a moving point, generated on demand and cached. Cells behind the viewer are
 * left out of the packed set (but stay cached) unless they are close.
 */
export class CellField {
  /**
   * @param {object} options
   * @param {number} options.cellSize metres
   * @param {number} options.radius cells reaching within this distance are kept
   * @param {number} options.kinds how many record lists generate() returns
   * @param {(ix:number, iz:number) => Float32Array[]} options.generate records per kind
   * @param {number} [options.cosHalfAngle] cells outside this cone around the heading are skipped...
   * @param {number} [options.nearRadius] ...unless they come this close
   * @param {number} [options.budget] most cells generated per update; the rest follow next update
   */
  constructor({ cellSize, radius, kinds, generate, cosHalfAngle = -1, nearRadius = 0, budget = Infinity }) {
    this.cellSize = cellSize;
    this.radius = radius;
    this.kinds = kinds;
    this.generate = generate;
    this.cosHalfAngle = cosHalfAngle;
    this.nearRadius = nearRadius;
    this.budget = budget;
    this.cache = new Map();
    this.active = [];
    this.centreKey = null;
    this.heading = { x: 0, z: 1 };
    this.pending = true;
  }

  /** Re-centres on (x, z) facing (forwardX, forwardZ). Returns true when the packed set changed. */
  update(x, z, forwardX = 0, forwardZ = 1, cosReselect = Math.cos((25 * Math.PI) / 180)) {
    const { cellSize } = this;
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    const key = `${cx},${cz}`;
    const length = Math.hypot(forwardX, forwardZ) || 1;
    const fx = forwardX / length;
    const fz = forwardZ / length;
    const turned = fx * this.heading.x + fz * this.heading.z < cosReselect;
    if (!this.pending && !turned && key === this.centreKey) return false;
    this.centreKey = key;
    this.heading = { x: fx, z: fz };

    // Measured from the centre of the current cell, so the set only depends on which cell the
    // viewer is in; the radius is one cell larger to make up for that.
    const centreX = (cx + 0.5) * cellSize;
    const centreZ = (cz + 0.5) * cellSize;
    const wanted = cellsWithin(centreX, centreZ, cellSize, this.radius + cellSize);
    const nearSq = (this.nearRadius + cellSize) ** 2;
    const active = [];
    let generated = 0;
    this.pending = false;
    for (const cell of wanted) {
      if (cell.distSq > nearSq && this.cosHalfAngle > -1) {
        const dx = (cell.ix + 0.5) * cellSize - centreX;
        const dz = (cell.iz + 0.5) * cellSize - centreZ;
        const cos = (dx * fx + dz * fz) / (Math.hypot(dx, dz) || 1);
        if (cos < this.cosHalfAngle) continue;
      }
      const cellKey = `${cell.ix},${cell.iz}`;
      let records = this.cache.get(cellKey);
      if (!records) {
        if (generated >= this.budget) {
          this.pending = true;
          continue;
        }
        records = this.generate(cell.ix, cell.iz);
        this.cache.set(cellKey, records);
        generated++;
      }
      active.push(records);
    }
    this.active = active;
    this.evict(wanted.length * 2);
    return true;
  }

  /** Drops the oldest cached cells that are not in use once the cache outgrows `limit`. */
  evict(limit) {
    if (this.cache.size <= limit) return;
    const inUse = new Set(this.active);
    for (const [key, records] of this.cache) {
      if (this.cache.size <= limit) break;
      if (!inUse.has(records)) this.cache.delete(key);
    }
  }

  /** Instances of one kind in the active cells. */
  count(kind) {
    let total = 0;
    for (const records of this.active) total += records[kind].length / RECORD_FLOATS;
    return total;
  }

  /** Copies the active records of `kind` into `target` (which must hold count(kind) records). */
  pack(kind, target) {
    let offset = 0;
    for (const records of this.active) {
      target.set(records[kind], offset);
      offset += records[kind].length;
    }
    return offset / RECORD_FLOATS;
  }
}

// ---------------------------------------------------------------------------------------------
// Terrain lattice: the expensive queries are made on a coarse grid per cell and interpolated.

function sampleLattice(x0, z0, steps, step, site) {
  const row = steps + 1;
  const heights = new Float32Array(row * row);
  const blocked = new Uint8Array(row * row);
  const meadow = new Uint8Array(row * row);
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      const x = x0 + i * step;
      const z = z0 + j * step;
      const k = j * row + i;
      heights[k] = site.heightAt(x, z);
      blocked[k] = site.exclude && site.exclude(x, z) ? 1 : 0;
      meadow[k] = site.meadow && site.meadow(x, z) ? 1 : 0;
    }
  }
  return { x0, z0, steps, step, row, heights, blocked, meadow };
}

/** Height, gradient magnitude and flags at (x, z) inside the lattice. */
function lookupLattice(lattice, x, z, out) {
  const { x0, z0, steps, step, row, heights, blocked, meadow } = lattice;
  const gx = Math.min(Math.max((x - x0) / step, 0), steps - 1e-6);
  const gz = Math.min(Math.max((z - z0) / step, 0), steps - 1e-6);
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const fx = gx - i;
  const fz = gz - j;
  const a = j * row + i;
  const b = a + 1;
  const c = a + row;
  const d = c + 1;
  const ha = heights[a];
  const hb = heights[b];
  const hc = heights[c];
  const hd = heights[d];
  out.height = ha + (hb - ha) * fx + (hc - ha) * fz + (ha - hb - hc + hd) * fx * fz;
  const dhdx = (hb - ha + (ha - hb - hc + hd) * fz) / step;
  const dhdz = (hc - ha + (ha - hb - hc + hd) * fx) / step;
  out.slope = Math.hypot(dhdx, dhdz);
  out.blocked = blocked[a] | blocked[b] | blocked[c] | blocked[d];
  const nearest = (fz < 0.5 ? a : c) + (fx < 0.5 ? 0 : 1);
  out.meadow = meadow[nearest] === 1;
  return out;
}

function cellRng(ix, iz, seed) {
  return createRng((hash2(ix, iz, seed) * 4294967296) >>> 0);
}

// ---------------------------------------------------------------------------------------------
// Plants

/**
 * What the ground wants to grow at (x, z), each in [0, 1]: `open` is sunny grassland (the mown
 * verge, meadows, glades) against shaded forest floor; `flowers` the wildflower drifts in it;
 * `fern` the fern beds of the forest floor; `dry` sun-cured golden grass.
 */
export function groundBiome(x, z, roadDistance, meadow, halfWidth) {
  const verge = 1 - smoothstep(halfWidth + 8, halfWidth + 18, roadDistance);
  const glade = smoothstep(0.52, 0.62, fbm2(x / 110, z / 110, 3, 501));
  const open = Math.max(verge, glade, meadow ? 1 : 0);
  const drift = smoothstep(0.5, 0.74, fbm2(x / 17, z / 17, 2, 502));
  const flowers = Math.min(1, drift * open * (meadow ? 1.7 : 1) + (meadow ? 0.12 : 0));
  const fern = (1 - open) * (0.35 + 0.65 * smoothstep(0.38, 0.6, fbm2(x / 26, z / 26, 2, 503)));
  const dry = smoothstep(0.45, 0.75, fbm2(x / 42, z / 42, 2, 504));
  return { open, flowers, fern, dry };
}

/** The kind of plant (PLANT_KIND) a candidate becomes for a uniform draw `u`, or -1 for none. */
export function pickPlant(biome, u, fernShare = 1) {
  const pFlower = biome.flowers * 0.3;
  const pFern = biome.fern * 0.32 * fernShare;
  const pGrass = biome.open * 0.97 + (1 - biome.open) * 0.2;
  if (u < pFlower) return PLANT_KIND.FLOWER;
  if (u < pFlower + pFern) return PLANT_KIND.FERN;
  if (u < pFlower + pFern + pGrass) return PLANT_KIND.GRASS;
  return -1;
}

/**
 * The plants of one cell of a PLANT_LAYERS layer, as one Float32Array of records per kind.
 * @param {object} site
 * @param {(x:number, z:number) => number} site.heightAt
 * @param {(x:number, z:number) => number} site.roadDistanceAt distance to the road centre-line
 * @param {number} site.halfWidth road half width
 * @param {(x:number, z:number) => boolean} [site.exclude] nothing grows here (town, water, tunnels)
 * @param {(x:number, z:number) => boolean} [site.meadow] kept-open meadow: flowers grow thickest
 */
export function scatterPlantCell(ix, iz, layer, site) {
  const { cellSize, latticeStep, spacing, seed, sizeScale, widthScale, fernShare } = layer;
  const x0 = ix * cellSize;
  const z0 = iz * cellSize;
  const lists = [[], [], []];
  // Cells wholly on the road or in excluded ground skip the terrain queries.
  const centreDistance = site.roadDistanceAt(x0 + cellSize / 2, z0 + cellSize / 2);
  if (centreDistance < site.halfWidth + VERGE.start - cellSize * 0.75) return lists.map(() => new Float32Array(0));
  const lattice = sampleLattice(x0, z0, Math.round(cellSize / latticeStep), latticeStep, site);
  const rng = cellRng(ix, iz, seed);
  const perSide = Math.round(cellSize / spacing);
  const step = cellSize / perSide;
  const here = { height: 0, slope: 0, blocked: 0, meadow: false };
  for (let j = 0; j < perSide; j++) {
    for (let i = 0; i < perSide; i++) {
      // Every candidate draws the same number of values, so a change in one never reshuffles the rest.
      const x = x0 + (i + rng()) * step;
      const z = z0 + (j + rng()) * step;
      const uKind = rng();
      const uKeep = rng();
      const uSize = rng();
      const uWidth = rng();
      const uVariant = rng();
      const yaw = rng() * Math.PI * 2;
      const plantSeed = rng();

      const roadDistance = site.roadDistanceAt(x, z);
      const fringe = smoothstep(site.halfWidth + VERGE.start, site.halfWidth + VERGE.full, roadDistance);
      if (fringe <= 0) continue;
      lookupLattice(lattice, x, z, here);
      if (here.blocked) continue;
      const biome = groundBiome(x, z, roadDistance, here.meadow, site.halfWidth);
      const kind = pickPlant(biome, uKind, fernShare);
      if (kind < 0) continue;
      // Grass and flowers do not hold on rock faces; ferns cling a little steeper.
      const slopeLimit = kind === PLANT_KIND.FERN ? 1.0 : 0.85;
      const keep = fringe * (1 - smoothstep(slopeLimit - 0.25, slopeLimit, here.slope));
      if (uKeep >= keep) continue;

      // The verge is mown short next to the tarmac and grows into tussocks further out.
      const mown = 0.5 + 0.5 * smoothstep(site.halfWidth + 3, site.halfWidth + 10, roadDistance);
      let size;
      let width = (0.8 + 0.5 * uWidth) * widthScale;
      let variant;
      if (kind === PLANT_KIND.GRASS) {
        const tussock = smoothstep(0.55, 0.8, valueNoise2(x / 9, z / 9, seed + 61)) * (1 - 0.6 * biome.dry);
        size = (0.34 + 0.36 * uSize) * mown * (1 + 0.6 * tussock) * sizeScale;
        variant = Math.min(0.999, Math.max(0, biome.dry + (uVariant - 0.5) * 0.35));
      } else if (kind === PLANT_KIND.FLOWER) {
        size = (0.75 + 0.5 * uSize) * Math.max(mown, 0.7) * sizeScale;
        width = (0.85 + 0.3 * uWidth) * Math.sqrt(widthScale);
        // Drifts of one species with a few strays of the others.
        const drift = valueNoise2(x / 11, z / 11, seed + 71) * 1.25 - 0.125 + (uVariant - 0.5) * 0.45;
        variant = Math.floor(Math.min(0.999, Math.max(0, drift)) * FLOWER_SPECIES_COUNT);
      } else {
        size = (0.55 + 0.55 * uSize) * sizeScale;
        width = 0.85 + 0.3 * uWidth;
        variant = uVariant;
      }
      lists[kind].push(x, here.height - 0.04 - 0.08 * Math.min(here.slope, 1), z, yaw, size, width, variant, plantSeed);
    }
  }
  return lists.map((list) => Float32Array.from(list));
}

// ---------------------------------------------------------------------------------------------
// Rocks

/** How readily rock breaks the surface at (x, z), in [0, 1], from slope, altitude and outcrops. */
export function rockiness(x, z, height, slope) {
  const steep = smoothstep(0.3, 0.8, slope);
  const highland = smoothstep(55, 170, height) * 0.6;
  const outcrop = smoothstep(0.56, 0.7, fbm2(x / 48, z / 48, 3, 601));
  return Math.min(1, Math.max(steep, highland) * (0.45 + 0.55 * outcrop) + 0.6 * outcrop);
}

/**
 * The rocks of one ROCK_LAYER cell as [Float32Array] (a single kind). Records hold
 * x, y, z, yaw | size, squash, tilt, seed.
 */
export function scatterRockCell(ix, iz, layer, site) {
  const { cellSize, latticeStep, spacing, seed } = layer;
  const x0 = ix * cellSize;
  const z0 = iz * cellSize;
  const out = [];
  const lattice = sampleLattice(x0, z0, Math.round(cellSize / latticeStep), latticeStep, site);
  const rng = cellRng(ix, iz, seed);
  const perSide = Math.round(cellSize / spacing);
  const step = cellSize / perSide;
  const here = { height: 0, slope: 0, blocked: 0, meadow: false };
  for (let j = 0; j < perSide; j++) {
    for (let i = 0; i < perSide; i++) {
      const x = x0 + (i + rng()) * step;
      const z = z0 + (j + rng()) * step;
      const uKeep = rng();
      const uSize = rng();
      const uSquash = rng();
      const yaw = rng() * Math.PI * 2;
      const tilt = rng();
      const rockSeed = rng();

      const roadDistance = site.roadDistanceAt(x, z);
      if (roadDistance < site.halfWidth + ROCK_VERGE.pebbleGap) continue;
      lookupLattice(lattice, x, z, here);
      if (here.blocked) continue;
      const rocky = rockiness(x, z, here.height, here.slope);
      // A few loose stones everywhere; meadows are cleared of most of them.
      const chance = (0.03 + 0.42 * rocky) * (here.meadow ? 0.35 : 1);
      if (uKeep >= chance) continue;
      // Mostly stones, some rocks, the odd boulder where the ground is rocky.
      let size = 0.22 + 0.45 * uSize + (0.6 + 2.6 * rocky) * uSize ** 4;
      if (roadDistance < site.halfWidth + ROCK_VERGE.boulderGap) size = Math.min(size, ROCK_VERGE.smallMax);
      const y = site.heightAt(x, z);
      // Bedded into the ground, deeper on a slope so the downhill side never floats.
      const sink = size * (0.22 + 0.35 * Math.min(here.slope, 1.2));
      out.push(x, y - sink, z, yaw, size, 0.45 + 0.4 * uSquash, tilt, rockSeed);
    }
  }
  return [Float32Array.from(out)];
}

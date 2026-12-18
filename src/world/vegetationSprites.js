import { createRng, valueNoise2 } from './vegetationNoise.js';

/**
 * The vegetation sprite atlas: 24 original plant kinds painted once at load time.
 *
 * Each sprite is painted like a gouache study: thousands of small leaf dabs grouped into foliage
 * clusters, trunks and limbs as shaded strokes, back-to-front so nearer clusters overlap farther ones.
 * Two images come out of the same strokes:
 *  - colour: sRGB-authored albedo (leaf colour variation, bark texture), alpha = coverage;
 *  - shape: sprite-space normal (rg, z reconstructed) and baked occlusion (b), alpha = coverage.
 * The billboard shader lights the normals with the live sun, so the sun-side highlight and the
 * darker crown interior always agree with the actual sun direction and with the shadow atlas.
 *
 * Pure JavaScript (no DOM), so it runs in node tests as well as in the browser.
 */

export const ATLAS_COLUMNS = 6;
export const ATLAS_ROWS = 4;

const rgb = (r, g, b) => [r, g, b];

/**
 * Scatter weights say how common a kind is in each biome: inside forest patches, in open meadow,
 * in the belt along the road and on high ground.
 */
const weights = (forest, meadow, roadside, highland) => ({ forest, meadow, roadside, highland });
// The setting is a temperate mountain forest: spruce and fir dominate every biome, while the
// Mediterranean kinds (umbrella pine, cypress, poplar avenues, broom) stay as rare accents. At
// their old weights they lined the road as lollipop and palm silhouettes above the corridor.

export const SPRITE_KINDS = [
  // Row 0: conifers.
  {
    name: 'tall spruce', category: 'conifer', heightM: 16, widthM: 6.2, weights: weights(3, 0.6, 1.6, 5),
    paint: {
      style: 'conifer', crownBase: 0.07, tiers: 24, branchesPerTier: 9, droop: 0.4, shapePow: 0.95,
      padWidth: 0.55, padThickness: 0.8, hang: 0.35, dabPx: 3.2, dabAspect: 0.45, fill: 1.15, trunkRadius: 0.24, bark: 'plain',
      palette: { dark: rgb(20, 34, 27), mid: rgb(36, 58, 41), light: rgb(70, 94, 57), trunk: rgb(62, 47, 38) },
    },
  },
  {
    name: 'spruce', category: 'conifer', heightM: 11, widthM: 4.8, weights: weights(2.5, 0.8, 1.4, 4),
    paint: {
      style: 'conifer', crownBase: 0.05, tiers: 19, branchesPerTier: 8, droop: 0.36, shapePow: 1.0,
      padWidth: 0.6, padThickness: 0.7, hang: 0.3, dabPx: 3.2, dabAspect: 0.45, fill: 1.15, trunkRadius: 0.18, bark: 'plain',
      palette: { dark: rgb(24, 40, 30), mid: rgb(42, 66, 45), light: rgb(78, 102, 62), trunk: rgb(66, 50, 40) },
    },
  },
  {
    name: 'narrow fir', category: 'conifer', heightM: 13, widthM: 3.8, weights: weights(2, 0.5, 1.2, 4),
    paint: {
      style: 'conifer', crownBase: 0.1, tiers: 22, branchesPerTier: 7, droop: 0.15, shapePow: 0.8,
      padWidth: 0.65, padThickness: 0.55, hang: 0.1, dabPx: 3, dabAspect: 0.5, fill: 1.2, trunkRadius: 0.17, bark: 'plain',
      palette: { dark: rgb(20, 38, 35), mid: rgb(36, 64, 54), light: rgb(66, 96, 76), trunk: rgb(70, 58, 50) },
    },
  },
  {
    name: 'umbrella pine', category: 'conifer', heightM: 11, widthM: 10, weights: weights(0.1, 0.12, 0.05, 0.05),
    paint: {
      style: 'crown', crownBase: 0.56, shape: { widest: 0.38, top: 0.32, bottom: 0.45 }, clusters: 46,
      clusterSize: 1.3, squash: 0.55, dabPx: 3, dabAspect: 0.45, fill: 1.05, trunkRadius: 0.24, trunkInto: 0.25,
      branchiness: 0.75, lean: 0.35, bark: 'pine',
      palette: { dark: rgb(36, 54, 30), mid: rgb(58, 80, 42), light: rgb(96, 116, 58), trunk: rgb(104, 74, 56) },
    },
  },
  {
    name: 'scots pine', category: 'conifer', heightM: 15, widthM: 6.4, weights: weights(1.5, 0.3, 0.6, 2),
    paint: {
      style: 'crown', crownBase: 0.52, shape: { widest: 0.45, top: 0.55, bottom: 0.6 }, clusters: 30,
      clusterSize: 1.0, squash: 0.6, dabPx: 2.9, dabAspect: 0.42, fill: 0.95, trunkRadius: 0.2, trunkInto: 0.75,
      branchiness: 0.8, lean: 0.25, bark: 'pine',
      palette: { dark: rgb(32, 50, 30), mid: rgb(54, 76, 42), light: rgb(90, 108, 56), trunk: rgb(150, 96, 62) },
    },
  },
  {
    name: 'young conifer', category: 'conifer', heightM: 4.5, widthM: 2.4, weights: weights(1, 0.5, 0.6, 2),
    paint: {
      style: 'conifer', crownBase: 0.04, tiers: 13, branchesPerTier: 7, droop: 0.2, shapePow: 0.95,
      padWidth: 0.65, padThickness: 0.35, hang: 0.15, dabPx: 3.4, dabAspect: 0.5, fill: 1.15, trunkRadius: 0.07, bark: 'plain',
      palette: { dark: rgb(34, 58, 36), mid: rgb(56, 86, 50), light: rgb(96, 124, 68), trunk: rgb(74, 58, 44) },
    },
  },

  // Row 1: broadleaf trees.
  {
    name: 'oak', category: 'broadleaf', heightM: 12, widthM: 12, weights: weights(2.5, 0.8, 1, 0.3),
    paint: {
      style: 'crown', crownBase: 0.28, shape: { widest: 0.42, top: 0.55, bottom: 0.55 }, clusters: 44,
      clusterSize: 1.55, squash: 0.85, dabPx: 3.2, dabAspect: 0.7, fill: 1.0, trunkRadius: 0.38, trunkInto: 0.45,
      branchiness: 0.55, lean: 0.15, bark: 'plain',
      palette: { dark: rgb(40, 54, 24), mid: rgb(68, 86, 36), light: rgb(112, 126, 54), trunk: rgb(70, 62, 52) },
    },
  },
  {
    name: 'round maple', category: 'broadleaf', heightM: 10, widthM: 8.5, weights: weights(2, 0.5, 1, 0.2),
    paint: {
      style: 'crown', crownBase: 0.24, shape: { widest: 0.5, top: 0.6, bottom: 0.6 }, clusters: 40,
      clusterSize: 1.2, squash: 0.9, dabPx: 3.3, dabAspect: 0.75, fill: 1.05, trunkRadius: 0.26, trunkInto: 0.4,
      branchiness: 0.45, lean: 0.1, bark: 'plain',
      palette: { dark: rgb(46, 68, 26), mid: rgb(78, 104, 38), light: rgb(130, 148, 60), trunk: rgb(78, 70, 60) },
    },
  },
  {
    name: 'birch', category: 'broadleaf', heightM: 12, widthM: 5.4, weights: weights(1.5, 0.4, 1, 1),
    paint: {
      style: 'crown', crownBase: 0.3, shape: { widest: 0.42, top: 0.85, bottom: 0.55 }, clusters: 36,
      clusterSize: 0.85, squash: 0.95, dabPx: 2.6, dabAspect: 0.7, fill: 0.62, trunkRadius: 0.15, trunkInto: 0.85,
      branchiness: 0.7, lean: 0.2, bark: 'birch',
      palette: { dark: rgb(62, 84, 32), mid: rgb(100, 124, 50), light: rgb(158, 168, 78), trunk: rgb(206, 200, 186) },
    },
  },
  {
    // A rare turning tree: a muted rust accent, not a saturated orange that pops out of the forest.
    name: 'autumn broadleaf', category: 'broadleaf', heightM: 9, widthM: 7.4, weights: weights(0.25, 0.1, 0.2, 0.1),
    paint: {
      style: 'crown', crownBase: 0.26, shape: { widest: 0.46, top: 0.6, bottom: 0.6 }, clusters: 36,
      clusterSize: 1.1, squash: 0.85, dabPx: 3.2, dabAspect: 0.75, fill: 0.95, trunkRadius: 0.22, trunkInto: 0.45,
      branchiness: 0.55, lean: 0.12, bark: 'plain',
      palette: { dark: rgb(78, 52, 28), mid: rgb(118, 84, 44), light: rgb(158, 124, 70), trunk: rgb(62, 52, 46) },
    },
  },
  {
    name: 'chestnut', category: 'broadleaf', heightM: 14, widthM: 12.4, weights: weights(2, 0.5, 0.6, 0.2),
    paint: {
      style: 'crown', crownBase: 0.24, shape: { widest: 0.4, top: 0.7, bottom: 0.5 }, clusters: 48,
      clusterSize: 1.6, squash: 0.8, dabPx: 3.4, dabAspect: 0.6, fill: 1.0, trunkRadius: 0.45, trunkInto: 0.4,
      branchiness: 0.5, lean: 0.12, bark: 'plain',
      palette: { dark: rgb(34, 50, 22), mid: rgb(58, 78, 32), light: rgb(100, 118, 50), trunk: rgb(64, 56, 48) },
    },
  },
  {
    name: 'young broadleaf', category: 'broadleaf', heightM: 5, widthM: 3.6, weights: weights(1, 1, 1, 0.3),
    paint: {
      style: 'crown', crownBase: 0.32, shape: { widest: 0.48, top: 0.65, bottom: 0.6 }, clusters: 20,
      clusterSize: 0.6, squash: 0.9, dabPx: 3.2, dabAspect: 0.7, fill: 0.9, trunkRadius: 0.07, trunkInto: 0.5,
      branchiness: 0.5, lean: 0.15, bark: 'plain',
      palette: { dark: rgb(58, 82, 32), mid: rgb(94, 118, 46), light: rgb(140, 158, 68), trunk: rgb(84, 74, 62) },
    },
  },

  // Row 2: columnar trees.
  {
    name: 'tall poplar', category: 'columnar', heightM: 18, widthM: 3.6, weights: weights(0.1, 0.15, 0.2, 0),
    paint: {
      style: 'crown', crownBase: 0.08, shape: { widest: 0.32, top: 0.85, bottom: 0.5 }, clusters: 64,
      clusterSize: 0.62, squash: 1.15, dabPx: 2.8, dabAspect: 0.65, fill: 1.0, trunkRadius: 0.2, trunkInto: 0.85,
      branchiness: 0.25, lean: 0.05, bark: 'plain',
      palette: { dark: rgb(58, 80, 32), mid: rgb(96, 120, 48), light: rgb(150, 164, 74), trunk: rgb(88, 80, 66) },
    },
  },
  {
    name: 'golden poplar', category: 'columnar', heightM: 14, widthM: 3.4, weights: weights(0.05, 0.08, 0.08, 0),
    paint: {
      style: 'crown', crownBase: 0.1, shape: { widest: 0.36, top: 0.8, bottom: 0.5 }, clusters: 52,
      clusterSize: 0.6, squash: 1.1, dabPx: 2.8, dabAspect: 0.65, fill: 0.95, trunkRadius: 0.17, trunkInto: 0.85,
      branchiness: 0.25, lean: 0.05, bark: 'plain',
      palette: { dark: rgb(62, 72, 32), mid: rgb(98, 106, 50), light: rgb(142, 140, 82), trunk: rgb(92, 84, 70) },
    },
  },
  {
    name: 'tall cypress', category: 'columnar', heightM: 12, widthM: 2.4, weights: weights(0.05, 0.1, 0.12, 0),
    paint: {
      style: 'crown', crownBase: 0.03, shape: { widest: 0.22, top: 1.25, bottom: 0.45 }, clusters: 56,
      clusterSize: 0.42, squash: 1.2, dabPx: 2.6, dabAspect: 0.55, fill: 1.25, trunkRadius: 0.12, trunkInto: 0.6,
      lumpiness: 0.2, branchiness: 0.1, lean: 0.03, bark: 'plain',
      palette: { dark: rgb(20, 34, 22), mid: rgb(34, 54, 32), light: rgb(62, 82, 46), trunk: rgb(70, 56, 46) },
    },
  },
  {
    name: 'small cypress', category: 'columnar', heightM: 7, widthM: 1.7, weights: weights(0.05, 0.15, 0.15, 0.05),
    paint: {
      style: 'crown', crownBase: 0.03, shape: { widest: 0.25, top: 1.15, bottom: 0.45 }, clusters: 38,
      clusterSize: 0.32, squash: 1.15, dabPx: 2.8, dabAspect: 0.55, fill: 1.25, trunkRadius: 0.08, trunkInto: 0.6,
      lumpiness: 0.2, branchiness: 0.1, lean: 0.04, bark: 'plain',
      palette: { dark: rgb(24, 40, 26), mid: rgb(40, 62, 36), light: rgb(70, 92, 52), trunk: rgb(72, 58, 48) },
    },
  },
  {
    name: 'aspen', category: 'columnar', heightM: 10, widthM: 3.8, weights: weights(0.8, 0.3, 1, 0.5),
    paint: {
      style: 'crown', crownBase: 0.25, shape: { widest: 0.4, top: 0.8, bottom: 0.6 }, clusters: 34,
      clusterSize: 0.6, squash: 1.0, dabPx: 2.7, dabAspect: 0.8, fill: 0.7, trunkRadius: 0.12, trunkInto: 0.85,
      branchiness: 0.55, lean: 0.1, bark: 'birch',
      palette: { dark: rgb(68, 88, 38), mid: rgb(108, 128, 56), light: rgb(164, 174, 88), trunk: rgb(180, 182, 170) },
    },
  },
  {
    name: 'juniper', category: 'columnar', heightM: 4, widthM: 1.6, weights: weights(0.3, 1, 0.5, 1),
    paint: {
      style: 'crown', crownBase: 0.04, shape: { widest: 0.25, top: 1.3, bottom: 0.5 }, clusters: 110,
      clusterSize: 0.17, squash: 1.25, dabPx: 2.7, dabAspect: 0.55, fill: 1.3, trunkRadius: 0.04, trunkInto: 0.4,
      lumpiness: 0.12, branchiness: 0, lean: 0.06, bark: 'plain',
      palette: { dark: rgb(32, 50, 40), mid: rgb(50, 74, 56), light: rgb(84, 106, 78), trunk: rgb(80, 64, 52) },
    },
  },

  // Row 3: bushes, shrubs and grass.
  {
    name: 'round bush', category: 'low', heightM: 1.5, widthM: 2.2, weights: weights(1.5, 4, 2, 1),
    paint: {
      style: 'crown', crownBase: 0.02, shape: { widest: 0.35, top: 0.55, bottom: 0.3 }, clusters: 16,
      clusterSize: 0.32, squash: 0.85, dabPx: 3.6, dabAspect: 0.7, fill: 1.0, trunkRadius: 0, trunkInto: 0,
      stems: 4, branchiness: 0, lean: 0, bark: 'plain',
      palette: { dark: rgb(42, 60, 26), mid: rgb(70, 92, 38), light: rgb(114, 132, 58), trunk: rgb(70, 60, 48) },
    },
  },
  {
    name: 'wide bush', category: 'low', heightM: 1.8, widthM: 3.2, weights: weights(1, 4, 2, 1),
    paint: {
      style: 'crown', crownBase: 0.02, shape: { widest: 0.3, top: 0.6, bottom: 0.3 }, clusters: 22,
      clusterSize: 0.4, squash: 0.8, dabPx: 3.5, dabAspect: 0.65, fill: 1.0, trunkRadius: 0, trunkInto: 0,
      stems: 6, branchiness: 0, lean: 0, bark: 'plain',
      palette: { dark: rgb(50, 64, 28), mid: rgb(82, 96, 40), light: rgb(126, 136, 64), trunk: rgb(72, 62, 50) },
    },
  },
  {
    name: 'dry shrub', category: 'low', heightM: 1.2, widthM: 1.8, weights: weights(0.3, 1.2, 0.6, 1),
    paint: {
      style: 'crown', crownBase: 0.04, shape: { widest: 0.4, top: 0.7, bottom: 0.35 }, clusters: 14,
      clusterSize: 0.24, squash: 0.85, dabPx: 3, dabAspect: 0.5, fill: 0.75, trunkRadius: 0, trunkInto: 0,
      stems: 7, branchiness: 0, lean: 0, bark: 'plain',
      palette: { dark: rgb(74, 76, 46), mid: rgb(108, 108, 68), light: rgb(152, 146, 98), trunk: rgb(96, 82, 62) },
    },
  },
  {
    name: 'flowering broom', category: 'low', heightM: 1.4, widthM: 1.9, weights: weights(0.1, 0.4, 0.3, 0.3),
    paint: {
      style: 'crown', crownBase: 0.03, shape: { widest: 0.4, top: 0.6, bottom: 0.35 }, clusters: 16,
      clusterSize: 0.26, squash: 0.95, dabPx: 3, dabAspect: 0.5, fill: 0.95, trunkRadius: 0, trunkInto: 0,
      stems: 7, branchiness: 0, lean: 0, bark: 'plain', accent: rgb(178, 152, 62), accentFraction: 0.25,
      palette: { dark: rgb(56, 72, 28), mid: rgb(88, 104, 42), light: rgb(128, 140, 62), trunk: rgb(80, 72, 54) },
    },
  },
  {
    name: 'hazel', category: 'low', heightM: 3.2, widthM: 3.4, weights: weights(1.5, 1.5, 1.5, 0.5),
    paint: {
      style: 'crown', crownBase: 0.1, shape: { widest: 0.5, top: 0.6, bottom: 0.45 }, clusters: 22,
      clusterSize: 0.5, squash: 0.9, dabPx: 3.3, dabAspect: 0.75, fill: 0.9, trunkRadius: 0, trunkInto: 0,
      stems: 9, branchiness: 0, lean: 0, bark: 'plain',
      palette: { dark: rgb(52, 72, 30), mid: rgb(84, 106, 44), light: rgb(128, 146, 64), trunk: rgb(92, 78, 60) },
    },
  },
  {
    name: 'grass tussock', category: 'low', heightM: 0.9, widthM: 1.3, weights: weights(0.5, 4, 2, 2),
    paint: {
      style: 'tussock', blades: 110,
      palette: { dark: rgb(76, 84, 40), mid: rgb(128, 126, 66), light: rgb(192, 178, 108), trunk: rgb(0, 0, 0) },
    },
  },
];

// ---------------------------------------------------------------------------------------------
// Forest corridor atlas: undergrowth cards (bottom row) and canopy leaf-cluster cards (top row)

export const FOREST_ATLAS_COLUMNS = 4;
export const FOREST_ATLAS_ROWS = 2;

/**
 * Crossed-quad plants along the verges and on the forest floor. Sizes are the painted extent;
 * weights say how common a kind is on the open verge and on the shaded forest floor.
 */
export const UNDERGROWTH_KINDS = [
  {
    name: 'fern', widthM: 1.9, heightM: 1.0, weights: { verge: 0.2, floor: 0.45 },
    paint: {
      style: 'fern', fronds: 12, dabPx: 2.6, deadFraction: 0.14,
      palette: { dark: rgb(28, 44, 20), mid: rgb(52, 72, 30), light: rgb(92, 108, 50), trunk: rgb(66, 60, 40) },
      deadPalette: { dark: rgb(66, 52, 32), mid: rgb(98, 80, 48), light: rgb(126, 104, 66), trunk: rgb(80, 64, 44) },
    },
  },
  {
    name: 'verge grass', widthM: 1.2, heightM: 0.75, weights: { verge: 0.55, floor: 0.15 },
    paint: {
      style: 'tussock', blades: 150,
      palette: { dark: rgb(44, 56, 28), mid: rgb(78, 88, 44), light: rgb(126, 124, 78), trunk: rgb(0, 0, 0) },
    },
  },
  {
    name: 'forest shrub', widthM: 2.2, heightM: 1.5, weights: { verge: 0.05, floor: 0.25 },
    paint: {
      style: 'crown', crownBase: 0.03, shape: { widest: 0.4, top: 0.6, bottom: 0.35 }, clusters: 22,
      clusterSize: 0.36, squash: 0.85, dabPx: 3.2, dabAspect: 0.65, fill: 1.0, trunkRadius: 0, trunkInto: 0,
      stems: 7, branchiness: 0, lean: 0, bark: 'plain',
      palette: { dark: rgb(24, 36, 18), mid: rgb(46, 62, 28), light: rgb(82, 94, 46), trunk: rgb(60, 50, 40) },
    },
  },
  {
    name: 'bramble', widthM: 1.6, heightM: 0.85, weights: { verge: 0.2, floor: 0.15 },
    paint: {
      style: 'crown', crownBase: 0.02, shape: { widest: 0.3, top: 0.7, bottom: 0.3 }, clusters: 18,
      clusterSize: 0.22, squash: 0.75, dabPx: 3, dabAspect: 0.7, fill: 0.9, trunkRadius: 0, trunkInto: 0,
      stems: 10, branchiness: 0, lean: 0, bark: 'plain',
      palette: { dark: rgb(30, 38, 20), mid: rgb(54, 64, 32), light: rgb(90, 96, 52), trunk: rgb(74, 50, 44) },
    },
  },
];

/**
 * Leaf-cluster cards hung on the real trunks. Each is painted on a square 4 m canvas centred on
 * the card; the spruce bough runs left to right from its base at the trunk to its tip.
 */
export const CANOPY_CARD_KINDS = [
  {
    name: 'beech spray', widthM: 4, heightM: 4,
    paint: {
      style: 'leafCard', clusters: 26, clusterRadiusM: 0.36, leafLengthM: 0.085, dabAspect: 0.48, fill: 1.0, lean: 0.6,
      palette: { dark: rgb(26, 38, 18), mid: rgb(54, 72, 30), light: rgb(104, 116, 52), trunk: rgb(62, 56, 48) },
    },
  },
  {
    name: 'birch spray', widthM: 4, heightM: 4,
    paint: {
      style: 'leafCard', clusters: 30, clusterRadiusM: 0.26, leafLengthM: 0.065, dabAspect: 0.55, fill: 0.75, lean: 2.4,
      palette: { dark: rgb(36, 50, 22), mid: rgb(70, 86, 36), light: rgb(122, 128, 60), trunk: rgb(70, 62, 54) },
    },
  },
  {
    name: 'spruce bough', widthM: 4, heightM: 4,
    paint: {
      style: 'boughCard', dabPx: 2.4, dabAspect: 0.42, fill: 1.1,
      palette: { dark: rgb(16, 26, 19), mid: rgb(28, 44, 30), light: rgb(54, 68, 44), trunk: rgb(58, 46, 38) },
    },
  },
  {
    name: 'dense beech spray', widthM: 4, heightM: 4,
    paint: {
      style: 'leafCard', clusters: 34, clusterRadiusM: 0.4, leafLengthM: 0.09, dabAspect: 0.5, fill: 1.1, lean: 4.1,
      palette: { dark: rgb(24, 34, 17), mid: rgb(46, 62, 28), light: rgb(92, 104, 48), trunk: rgb(58, 52, 44) },
    },
  },
];

// ---------------------------------------------------------------------------------------------
// Painting primitives

const clamp01 = (v) => Math.min(Math.max(v, 0), 1);
const mixColor = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

/**
 * Collects strokes for one sprite in metres (x across, y up from the ground, z toward the viewer),
 * then rasterises them back to front into the atlas, clipped to the sprite's rectangle.
 */
class SpritePainter {
  constructor(atlas, rect, widthM, heightM) {
    this.atlas = atlas;
    this.rect = rect;
    this.scaleX = (rect.x1 - rect.x0) / widthM;
    this.scaleY = (rect.y1 - rect.y0) / heightM;
    this.pxPerMetre = Math.min(this.scaleX, this.scaleY);
    this.originX = (rect.x0 + rect.x1) / 2;
    this.originY = rect.y0;
    this.strokes = [];
  }

  /** A leaf dab: a small ellipse with one colour and one normal, slightly domed per pixel. */
  dab(x, y, z, radiusPx, aspect, angle, color, normal, occlusion) {
    this.strokes.push({ type: 0, x, y, z, radiusPx, aspect, angle, color, normal, occlusion });
  }

  /** A tapered cylinder stroke (trunk, limb, twig, grass blade). Radii in metres. */
  segment(a, b, r0, r1, color, occlusion, bark, alongPx) {
    this.strokes.push({ type: 1, a, b, z: (a[2] + b[2]) / 2, r0, r1, color, occlusion, bark, alongPx });
  }

  /** A polyline limb split into pieces so each piece sorts at its own depth among the leaves. */
  limb(points, radii, color, occlusions, bark) {
    let alongPx = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const occlusion = Array.isArray(occlusions) ? (occlusions[i] + occlusions[i + 1]) / 2 : occlusions;
      this.segment(a, b, radii[i], radii[i + 1], color, occlusion, bark, alongPx);
      alongPx += Math.hypot((b[0] - a[0]) * this.scaleX, (b[1] - a[1]) * this.scaleY);
    }
  }

  flush() {
    // Stable painter's algorithm: farthest strokes first, nearer ones overwrite them.
    const order = this.strokes.map((stroke, index) => index);
    order.sort((i, j) => this.strokes[i].z - this.strokes[j].z || i - j);
    for (const index of order) {
      const stroke = this.strokes[index];
      if (stroke.type === 0) this.rasterDab(stroke);
      else this.rasterSegment(stroke);
    }
    this.strokes.length = 0;
  }

  writePixel(ix, iy, r, g, b, nx, ny, occlusion) {
    const { atlas } = this;
    const i = (iy * atlas.width + ix) * 4;
    atlas.color[i] = r;
    atlas.color[i + 1] = g;
    atlas.color[i + 2] = b;
    atlas.color[i + 3] = 255;
    atlas.shape[i] = (nx * 0.5 + 0.5) * 255;
    atlas.shape[i + 1] = (ny * 0.5 + 0.5) * 255;
    atlas.shape[i + 2] = clamp01(occlusion) * 255;
    atlas.shape[i + 3] = 255;
  }

  rasterDab(dab) {
    const { rect } = this;
    const cx = this.originX + dab.x * this.scaleX;
    const cy = this.originY + dab.y * this.scaleY;
    const a = Math.max(dab.radiusPx, 0.75);
    const b = Math.max(a * dab.aspect, 0.6);
    const cos = Math.cos(dab.angle);
    const sin = Math.sin(dab.angle);
    const minX = Math.max(rect.x0, Math.floor(cx - a));
    const maxX = Math.min(rect.x1 - 1, Math.ceil(cx + a));
    const minY = Math.max(rect.y0, Math.floor(cy - a));
    const maxY = Math.min(rect.y1 - 1, Math.ceil(cy + a));
    const [nx, ny, nz] = dab.normal;
    const [r, g, bl] = dab.color;
    for (let iy = minY; iy <= maxY; iy++) {
      const dy = iy + 0.5 - cy;
      for (let ix = minX; ix <= maxX; ix++) {
        const dx = ix + 0.5 - cx;
        const u = dx * cos + dy * sin;
        const v = -dx * sin + dy * cos;
        const q = (u * u) / (a * a) + (v * v) / (b * b);
        if (q > 1) continue;
        // A stroke is a touch lighter in its middle than at its rim, which reads as a painted leaf.
        const tone = 1.07 - 0.14 * q;
        const [px, py] = normalize3(nx + (0.3 * dx) / a, ny + (0.3 * dy) / a, nz);
        this.writePixel(ix, iy, r * tone, g * tone, bl * tone, px, py, dab.occlusion);
      }
    }
  }

  rasterSegment(seg) {
    const { rect } = this;
    const ax = this.originX + seg.a[0] * this.scaleX;
    const ay = this.originY + seg.a[1] * this.scaleY;
    const bx = this.originX + seg.b[0] * this.scaleX;
    const by = this.originY + seg.b[1] * this.scaleY;
    const r0 = Math.max(seg.r0 * this.pxPerMetre, 0.7);
    const r1 = Math.max(seg.r1 * this.pxPerMetre, 0.7);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = Math.max(dx * dx + dy * dy, 1e-6);
    const len = Math.sqrt(len2);
    const perpX = dy / len;
    const perpY = -dx / len;
    const pad = Math.max(r0, r1) + 1;
    const minX = Math.max(rect.x0, Math.floor(Math.min(ax, bx) - pad));
    const maxX = Math.min(rect.x1 - 1, Math.ceil(Math.max(ax, bx) + pad));
    const minY = Math.max(rect.y0, Math.floor(Math.min(ay, by) - pad));
    const maxY = Math.min(rect.y1 - 1, Math.ceil(Math.max(ay, by) + pad));
    const [cr, cg, cb] = seg.color;
    for (let iy = minY; iy <= maxY; iy++) {
      const py = iy + 0.5;
      for (let ix = minX; ix <= maxX; ix++) {
        const px = ix + 0.5;
        const t = clamp01(((px - ax) * dx + (py - ay) * dy) / len2);
        const ox = px - (ax + dx * t);
        const oy = py - (ay + dy * t);
        const radius = r0 + (r1 - r0) * t;
        const dist2 = ox * ox + oy * oy;
        if (dist2 > radius * radius) continue;
        const across = (ox * perpX + oy * perpY) / radius;
        const nz = Math.sqrt(Math.max(0, 1 - across * across));
        const along = seg.alongPx + t * len;
        const tone = barkTone(seg.bark, across, along);
        this.writePixel(ix, iy, cr * tone, cg * tone, cb * tone, perpX * across, perpY * across, seg.occlusion * (0.8 + 0.2 * nz));
      }
    }
  }
}

/** Bark texture: furrows run along the limb, birch gets dark horizontal lenticels. */
function barkTone(style, across, along) {
  if (style === 'birch') {
    const mark = valueNoise2(across * 1.4 + 7.3, along * 0.32, 5);
    return mark > 0.72 ? 0.28 : 0.92 + 0.1 * valueNoise2(across * 3, along * 0.1, 9);
  }
  const furrow = valueNoise2(across * 2.6 + 3.1, along * 0.09, 3);
  const contrast = style === 'pine' ? 0.5 : 0.36;
  return 1 - contrast / 2 + contrast * furrow;
}

// ---------------------------------------------------------------------------------------------
// Plant painters

/**
 * Crown silhouette along the crown height t in [0, 1]: rises from the base to the widest point,
 * then closes toward the top. Exponents below 1 give blunt, domed ends; above 1, pointed ones.
 */
export function crownProfile(t, shape) {
  if (t <= 0 || t >= 1) return 0;
  const { widest, top, bottom } = shape;
  if (t < widest) return Math.pow(Math.sin((t / widest) * Math.PI * 0.5), bottom);
  return Math.pow(Math.cos(((t - widest) / (1 - widest)) * Math.PI * 0.5), top);
}

function leafColor(palette, rng, brightness, clusterTint) {
  const base = mixColor(palette.dark, palette.mid, Math.sqrt(rng()));
  const toLight = clamp01(brightness + (rng() - 0.5) * 0.45);
  const color = mixColor(base, palette.light, toLight * toLight * 0.85);
  return [color[0] * clusterTint[0], color[1] * clusterTint[1], color[2] * clusterTint[2]];
}

function randomClusterTint(rng) {
  const value = 0.9 + rng() * 0.2;
  const warmth = (rng() - 0.5) * 0.08;
  return [value * (1 + warmth), value, value * (1 - warmth)];
}

/**
 * Broadleaf trees, columnar trees, pines with crowns on a bare trunk, and bushes: foliage clusters
 * placed inside a profile of revolution, each cluster a ball of leaf dabs.
 */
function paintCrown(painter, kind, rng) {
  const P = kind.paint;
  const H = kind.heightM;
  const halfW = kind.widthM / 2;
  const crownBottom = P.crownBase * H;
  const crownHeight = H - crownBottom;
  const lumpSeed = rng() * 100;
  const leanX = (rng() - 0.5) * 2 * P.lean;
  const trunkTop = crownBottom + crownHeight * P.trunkInto;
  const trunkColor = P.palette.trunk;

  if (P.trunkRadius > 0) {
    // A trunk with a gentle S-bend reads more natural than a ruler-straight one.
    const bend = (rng() - 0.5) * 0.3;
    painter.limb(
      [[0, -0.3, 0], [leanX * 0.3 + bend, trunkTop * 0.45, 0], [leanX, trunkTop, 0]],
      [P.trunkRadius * 1.15, P.trunkRadius * 0.85, P.trunkRadius * 0.45],
      trunkColor,
      [0.75, 0.6, 0.35],
      P.bark,
    );
  }
  for (let i = 0; i < (P.stems ?? 0); i++) {
    const tipX = (rng() - 0.5) * halfW * 0.8;
    const z = (rng() - 0.5) * halfW * 0.6;
    painter.limb(
      [[(rng() - 0.5) * 0.15, -0.05, z * 0.3], [tipX, crownBottom + crownHeight * (0.3 + rng() * 0.3), z]],
      [0.03, 0.012],
      mixColor(trunkColor, [40, 34, 28], 0.3),
      [0.3, 0.45],
      P.bark,
    );
  }

  const clusters = [];
  for (let i = 0; i < P.clusters; i++) {
    let t;
    // Rejection sampling places more clusters where the crown is bulky.
    do t = rng(); while (rng() > Math.pow(crownProfile(t, P.shape), 1.2) + 0.04);
    const theta = rng() * Math.PI * 2;
    const profile = crownProfile(t, P.shape);
    const lumpiness = P.lumpiness ?? 0.38;
    const lump = 1 - lumpiness / 2 + lumpiness * valueNoise2(Math.cos(theta) * 1.6 + lumpSeed, t * 4.5 + Math.sin(theta) * 1.6, 17);
    const radialFraction = 0.45 + 0.55 * Math.sqrt(rng());
    let radius = Math.min(P.clusterSize * (0.7 + 0.6 * rng()) * (0.55 + 0.45 * profile), halfW * 0.5);
    const radial = Math.max(0, halfW * profile * lump * radialFraction - radius * 0.55);
    const squashY = radius * P.squash;
    const cx = Math.min(Math.max(radial * Math.cos(theta) + leanX * t, -(halfW - radius * 1.05)), halfW - radius * 1.05);
    const cz = radial * Math.sin(theta);
    const cy = Math.min(Math.max(crownBottom + t * crownHeight, squashY), H - squashY * 1.05);

    // Envelope normal of the surface of revolution, tilted up because foliage turns toward the sky.
    const dt = 0.02;
    const slope = (halfW * (crownProfile(t + dt, P.shape) - crownProfile(t - dt, P.shape))) / (2 * dt * crownHeight);
    const envelope = normalize3(Math.cos(theta), Math.min(Math.max(-slope, -3), 3) + 0.3, Math.sin(theta));
    clusters.push({ cx, cy, cz, radius, t, radialFraction, envelope, tint: randomClusterTint(rng) });
  }

  for (const cluster of withoutStrayClusters(clusters)) {
    if (P.branchiness > 0 && rng() < P.branchiness) {
      const startY = crownBottom + (trunkTop - crownBottom) * rng() * 0.85;
      const startX = leanX * (startY / Math.max(trunkTop, 1e-3));
      const endX = cluster.cx * 0.85;
      const endY = cluster.cy - cluster.radius * 0.3;
      const endZ = cluster.cz * 0.85;
      const midX = (startX + endX) / 2 + (rng() - 0.5) * 0.4;
      const midY = (startY + endY) / 2 + 0.25;
      const baseRadius = Math.max(P.trunkRadius * 0.4 * Math.min(cluster.radius / P.clusterSize, 1.2), 0.03);
      painter.limb(
        [[startX, startY, 0], [midX, midY, endZ * 0.5], [endX, endY, endZ]],
        [baseRadius, baseRadius * 0.6, 0.025],
        mixColor(trunkColor, [30, 26, 22], 0.25),
        0.32,
        P.bark,
      );
    }
    paintLeafCluster(painter, P, cluster, rng);
  }
}

/** Drops clusters that touch no other cluster: floating puffs read as debris, not foliage. */
function withoutStrayClusters(clusters) {
  return clusters.filter((cluster) => {
    let nearestGap = Infinity;
    for (const other of clusters) {
      if (other === cluster) continue;
      const distance = Math.hypot(cluster.cx - other.cx, cluster.cy - other.cy, cluster.cz - other.cz);
      nearestGap = Math.min(nearestGap, distance - cluster.radius - other.radius);
    }
    return nearestGap < 0;
  });
}

function paintLeafCluster(painter, P, cluster, rng) {
  const { cx, cy, cz, radius, t, radialFraction, envelope, tint } = cluster;
  const radiusPx = radius * painter.pxPerMetre;
  const count = Math.round(P.fill * 2.4 * (radiusPx / P.dabPx) ** 2) + 3;
  for (let i = 0; i < count; i++) {
    // Uniform direction on the sphere; y is up, z toward the viewer.
    const dz = rng() * 2 - 1;
    const phi = rng() * Math.PI * 2;
    const ring = Math.sqrt(1 - dz * dz);
    const dx = ring * Math.cos(phi);
    const dy = ring * Math.sin(phi);
    // Biased toward the surface, but some dabs sit inside so sparse clusters do not read as rings.
    const depth = 0.45 + 0.55 * Math.sqrt(rng());
    const x = cx + dx * radius * depth;
    const y = cy + dy * radius * depth * P.squash;
    const z = cz + dz * radius * depth;

    const facingOut = clamp01((dx * envelope[0] + dy * envelope[1] + dz * envelope[2]) * 0.5 + 0.5);
    // Interior leaves (deep clusters, inward-facing sides, low in the crown) see less light.
    const occlusion = clamp01((0.22 + 0.45 * facingOut + 0.33 * radialFraction ** 1.5) * (0.62 + 0.38 * t) * (0.78 + 0.22 * depth));
    const normal = normalize3(
      dx * 0.55 + envelope[0] * 0.65 + (rng() - 0.5) * 0.25,
      dy * 0.55 + envelope[1] * 0.65 + 0.2 + (rng() - 0.5) * 0.25,
      dz * 0.55 + envelope[2] * 0.65 + (rng() - 0.5) * 0.25,
    );

    let color = leafColor(P.palette, rng, facingOut * 0.55 + t * 0.3, tint);
    let size = P.dabPx * (0.7 + 0.6 * rng());
    if (P.accent && dz > -0.3 && rng() < P.accentFraction) {
      const v = 0.85 + rng() * 0.25;
      color = [P.accent[0] * v, P.accent[1] * v, P.accent[2] * v];
      size *= 0.75;
    }
    painter.dab(x, y, z, size, P.dabAspect * (0.8 + 0.4 * rng()), rng() * Math.PI, color, normal, occlusion);
  }
}

/** Spruces and firs: whorls of drooping branches, each branch a fan of needle tufts. */
function paintConifer(painter, kind, rng) {
  const P = kind.paint;
  const H = kind.heightM;
  const halfW = (kind.widthM / 2) * 0.92;
  const crownBottom = P.crownBase * H;
  const top = H * 0.985;
  painter.limb([[0, -0.3, 0], [0, top * 0.97, 0]], [P.trunkRadius, 0.02], P.palette.trunk, [0.6, 0.35], P.bark);

  for (let tier = 0; tier < P.tiers; tier++) {
    const t = Math.min((tier + rng() * 0.7) / P.tiers, 0.97);
    const tierY = crownBottom + (top - crownBottom) * t;
    const tierReach = halfW * Math.pow(1 - t, P.shapePow) * (0.85 + 0.25 * rng());
    const branches = Math.max(3, Math.round(P.branchesPerTier * (0.55 + 0.45 * (1 - t))));
    const phase = rng() * Math.PI * 2;
    for (let j = 0; j < branches; j++) {
      const theta = phase + (j / branches) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      const reach = Math.max(tierReach * (0.72 + 0.42 * rng()), 0.12);
      paintNeedleBranch(painter, P, tierY, reach, theta, t, Math.min(halfW, kind.widthM / 2 - 0.05), rng);
    }
  }

  // Leader: a slim spike of tufts so the crown ends in a point rather than a stub.
  const leaderBase = top - H * 0.06;
  for (let i = 0; i < 26; i++) {
    const s = rng();
    const y = leaderBase + s * (top - leaderBase);
    const x = (rng() - 0.5) * 0.25 * (1 - s);
    const normal = normalize3((rng() - 0.5) * 0.6, 0.8, 0.5);
    painter.dab(x, y, 0.05, P.dabPx * 0.8, P.dabAspect, Math.PI / 2 + (rng() - 0.5) * 0.6, leafColor(P.palette, rng, 0.8, [1, 1, 1]), normal, 0.9);
  }
}

function paintNeedleBranch(painter, P, y, reach, theta, t, maxHalfWidth, rng) {
  const ox = Math.cos(theta);
  const oz = Math.sin(theta);
  const sag = P.droop * reach;
  const pointAt = (s) => [ox * reach * s, y - sag * s * s + sag * 0.25 * s, oz * reach * s];
  painter.limb([[0, y, 0], pointAt(0.5), pointAt(1)], [0.05, 0.03, 0.012], P.palette.trunk, 0.25, P.bark);

  const tint = randomClusterTint(rng);
  const count = Math.round(P.fill * ((reach * painter.pxPerMetre) / P.dabPx) * 3.4) + 3;
  // Screen-space direction of the branch near its tip, so the needle tufts follow the droop.
  const branchAngle = Math.atan2(-P.droop * 1.6, ox);
  for (let i = 0; i < count; i++) {
    const s = 0.12 + 0.88 * Math.sqrt(rng());
    const [bx, by, bz] = pointAt(s);
    const lateral = (rng() - 0.5) * P.padWidth * reach * (0.3 + 0.7 * s);
    let vertical = (rng() - 0.65) * P.padThickness * (0.4 + 0.6 * s);
    // Curtains of side shoots hang below the main branch and close the gap to the whorl beneath.
    if (rng() < P.hang) vertical -= rng() * P.padThickness * 1.3 * s;
    let x = bx - oz * lateral;
    const z = bz + ox * lateral;
    x = Math.min(Math.max(x, -maxHalfWidth), maxHalfWidth);
    const normal = normalize3(ox * 0.55 + (rng() - 0.5) * 0.35, 0.8 + (rng() - 0.5) * 0.3, oz * 0.55 + (rng() - 0.5) * 0.35);
    // Needles near the trunk and on low tiers live in the shade of everything above them.
    const occlusion = clamp01((0.2 + 0.58 * s + 0.2 * (oz * 0.5 + 0.5)) * (0.58 + 0.42 * t));
    const color = leafColor(P.palette, rng, s > 0.82 ? 0.85 : s * 0.5 + t * 0.2, tint);
    const angle = branchAngle + (rng() - 0.5) * 1.1;
    painter.dab(x, by + vertical, z, P.dabPx * (0.75 + 0.5 * rng()), P.dabAspect * (0.8 + 0.4 * rng()), angle, color, normal, occlusion);
  }
}

/** A grass tussock: arching blades fanning out from a tight base. */
function paintTussock(painter, kind, rng) {
  const P = kind.paint;
  const H = kind.heightM;
  const halfW = (kind.widthM / 2) * 0.95;
  for (let i = 0; i < P.blades; i++) {
    const baseX = (rng() - 0.5) * halfW * 0.5;
    const baseZ = (rng() - 0.5) * halfW * 0.5;
    const lean = (rng() - 0.5) * 1.5;
    const length = H * (0.5 + 0.5 * rng());
    const steps = 5;
    const points = [[baseX, -0.05, baseZ]];
    const radii = [0.014];
    const occlusions = [0.3];
    let x = baseX;
    let yPos = -0.05;
    for (let k = 1; k <= steps; k++) {
      // Blades arch over: the lean grows toward the tip.
      const angle = lean * (0.35 + (0.9 * k) / steps);
      x = Math.min(Math.max(x + Math.sin(angle) * (length / steps), -halfW), halfW);
      yPos = Math.min(yPos + Math.cos(angle) * (length / steps), H * 0.98);
      points.push([x, yPos, baseZ + lean * 0.05 * k]);
      radii.push(0.014 * (1 - k / (steps + 1)) + 0.002);
      occlusions.push(0.3 + (0.65 * k) / steps);
    }
    const dry = rng();
    const color = mixColor(mixColor(P.palette.dark, P.palette.mid, rng()), P.palette.light, dry * dry);
    painter.limb(points, radii, color, occlusions, 'plain');
  }
}

/**
 * A broadleaf clump for a canopy card, painted like a photograph of a crown fragment rather than
 * a symmetric spray: overlapping leaf clusters scattered irregularly around the card centre, each
 * cluster a rosette of elongated leaves on a short twig. Clusters thin out toward the rim, so the
 * silhouette is ragged with sky holes, and no card shows the radial "star" that gave crowns away
 * as flat cards. Sizes are in metres, so the painting keeps its scale at any atlas resolution.
 */
function paintLeafCard(painter, kind, rng) {
  const P = kind.paint;
  const reach = Math.min(kind.widthM, kind.heightM) * 0.47;
  const centre = [(rng() - 0.5) * 0.15, kind.heightM / 2, 0];
  // A few twigs run from the centre toward clusters; most of their length hides under leaves.
  const clusters = [];
  for (let i = 0; i < P.clusters; i++) {
    // Clusters bunch toward the centre (dense core) and a lopsided side, never a neat disc.
    const angle = rng() * Math.PI * 2;
    const lopsided = 1 + 0.25 * Math.cos(angle - P.lean);
    const distance = reach * Math.sqrt(rng()) * 0.78 * lopsided;
    const radius = P.clusterRadiusM * (0.55 + 0.7 * rng()) * (1.1 - 0.45 * (distance / reach));
    clusters.push({
      x: centre[0] + Math.cos(angle) * distance,
      y: centre[1] + Math.sin(angle) * distance * 0.85,
      z: (rng() - 0.5) * 0.9,
      radius: Math.min(radius, reach - distance + 0.08),
      fromCentre: distance / reach,
      tint: randomClusterTint(rng),
    });
  }
  for (const cluster of clusters) {
    if (cluster.radius < 0.06) continue;
    if (cluster.fromCentre > 0.35 && rng() < 0.35) {
      const mid = [(centre[0] + cluster.x) / 2 + (rng() - 0.5) * 0.25, (centre[1] + cluster.y) / 2 + (rng() - 0.5) * 0.25, cluster.z * 0.5];
      painter.limb([centre, mid, [cluster.x, cluster.y, cluster.z]], [0.03, 0.018, 0.007], P.palette.trunk, [0.25, 0.3, 0.4], 'plain');
    }
    paintLeafRosettes(painter, P, cluster, centre, reach, rng);
  }
}

/** One leaf cluster: leaves on short petioles fanning out from a few points, tips outward. */
function paintLeafRosettes(painter, P, cluster, centre, reach, rng) {
  const leafRadiusPx = (P.leafLengthM / 2) * painter.pxPerMetre;
  const area = (cluster.radius / (P.leafLengthM * 0.5)) ** 2;
  // About three leaves deep over the cluster's disc: dense enough to read as foliage, with the
  // gaps between clusters (not inside them) letting the sky through.
  const count = Math.round(P.fill * 3.2 * area / P.dabAspect) + 4;
  // Each cluster is an ellipse at its own angle, with a few leaves straying past its outline: a
  // ball of leaves with a crisp round edge reads as a pom-pom.
  const stretch = 0.65 + 0.35 * rng();
  const turn = rng() * Math.PI;
  const turnCos = Math.cos(turn);
  const turnSin = Math.sin(turn);
  for (let i = 0; i < count; i++) {
    const dz = rng() * 2 - 1;
    const phi = rng() * Math.PI * 2;
    const ring = Math.sqrt(1 - dz * dz);
    // Leaves sit mostly on the cluster's surface: its inside is twigs and shade.
    const depth = (0.55 + 0.45 * Math.sqrt(rng())) * (rng() < 0.12 ? 1.25 + 0.3 * rng() : 1);
    const ex = ring * Math.cos(phi) * cluster.radius * depth;
    const ey = ring * Math.sin(phi) * cluster.radius * depth * stretch;
    const ox = ex * turnCos - ey * turnSin;
    const oy = ex * turnSin + ey * turnCos;
    const x = cluster.x + ox;
    const y = cluster.y + oy;
    const z = cluster.z + dz * cluster.radius * depth;
    const fromCentre = clamp01(Math.hypot(x - centre[0], y - centre[1]) / reach);
    const facingOut = clamp01(dz * 0.5 + 0.5);
    // Self-shading: the card's core and each cluster's far side are dark, rim leaves catch light.
    const occlusion = clamp01(0.1 + 0.5 * fromCentre ** 1.2 + 0.25 * facingOut * depth + 0.15 * (oy / cluster.radius));
    const normal = normalize3(x - centre[0] + ox * 1.5 + (rng() - 0.5) * 0.5, y - centre[1] + oy * 1.5 + 0.3, 0.8 + dz * 0.6);
    const color = leafColor(P.palette, rng, occlusion * 0.8, cluster.tint);
    // Leaves point away from the cluster centre, so each cluster reads as a rosette, not a ball.
    const angle = Math.atan2(oy, ox) + (rng() - 0.5) * 0.9;
    const size = leafRadiusPx * (0.7 + 0.6 * rng());
    painter.dab(x, y, z, size, P.dabAspect * (0.85 + 0.3 * rng()), angle, color, normal, occlusion);
  }
}

/**
 * A flat spruce bough seen from above or below: a main branch from the trunk (left edge) to the
 * tip (right edge), side shoots angled toward the tip, and dense needle tufts along every shoot.
 * Shoots on the lower side are longer, so a vertical card hangs like the curtain of a real spruce.
 */
function paintBoughCard(painter, kind, rng) {
  const P = kind.paint;
  const halfW = kind.widthM / 2;
  const centreY = kind.heightM / 2;
  const start = -halfW * 0.98;
  const end = halfW * 0.95;
  const sag = 0.25;
  const branchAt = (s) => [start + (end - start) * s, centreY + sag * Math.sin(Math.PI * s) * 0.5 - sag * s * s, 0];
  painter.limb([branchAt(0), branchAt(0.5), branchAt(1)], [0.06, 0.035, 0.012], P.palette.trunk, [0.2, 0.3, 0.45], 'plain');

  const shoots = 26;
  for (let i = 0; i < shoots; i++) {
    const s = (i + rng() * 0.8) / shoots;
    const side = i % 2 === 0 ? 1 : -1;
    // Widest a third of the way out, tapering to the tip like a real bough.
    const envelope = Math.sin(Math.PI * Math.min(s * 1.25 + 0.08, 1)) ** 0.7 * (1 - 0.45 * s);
    const length = (side < 0 ? 1.45 : 1.05) * (0.25 + 1.2 * envelope) * (0.8 + 0.4 * rng());
    const angle = side * (0.75 + 0.35 * rng());
    const base = branchAt(s);
    const tip = [
      base[0] + Math.cos(angle) * length * 0.55,
      Math.min(Math.max(base[1] + Math.sin(angle) * length, 0.08), kind.heightM - 0.08),
      (rng() - 0.5) * 0.4,
    ];
    tip[0] = Math.min(tip[0], halfW * 0.97);
    painter.limb([base, tip], [0.018, 0.006], P.palette.trunk, [0.25, 0.4], 'plain');
    const tint = randomClusterTint(rng);
    const tufts = Math.round(P.fill * ((length * painter.pxPerMetre) / P.dabPx) * 2.6) + 4;
    const shootAngle = Math.atan2((tip[1] - base[1]) * painter.scaleY, (tip[0] - base[0]) * painter.scaleX);
    for (let k = 0; k < tufts; k++) {
      const along = Math.sqrt(rng());
      const spread = (rng() - 0.5) * 0.22 * (0.4 + along);
      const x = base[0] + (tip[0] - base[0]) * along + spread * Math.sin(angle);
      const y = base[1] + (tip[1] - base[1]) * along + spread * Math.cos(angle) * 0.6;
      const z = tip[2] * along + (rng() - 0.5) * 0.15;
      // Needles near the main branch live in its shade; new growth at the shoot tips is lighter.
      const occlusion = clamp01((0.18 + 0.6 * along) * (0.65 + 0.35 * envelope) + 0.12 * rng());
      const normal = normalize3((rng() - 0.5) * 0.5, side * 0.3 + (rng() - 0.5) * 0.4, 0.85);
      const color = leafColor(P.palette, rng, along > 0.85 ? 0.7 : along * 0.45, tint);
      painter.dab(x, y, z, P.dabPx * (0.75 + 0.5 * rng()), P.dabAspect, shootAngle + (rng() - 0.5) * 1.0, color, normal, occlusion);
    }
  }

  // Secondary growth fills the space between the shoots, so the bough reads as a ragged mass of
  // needles rather than a clean herringbone (which looks like a fern frond from the side).
  const fillTufts = Math.round(P.fill * 900);
  for (let k = 0; k < fillTufts; k++) {
    const s = rng();
    const side = rng() < 0.6 ? -1 : 1;
    const envelope = Math.sin(Math.PI * Math.min(s * 1.25 + 0.08, 1)) ** 0.7 * (1 - 0.45 * s);
    const reach = (side < 0 ? 1.3 : 0.9) * (0.2 + 1.0 * envelope) * rng() ** 0.8;
    const base = branchAt(s);
    const x = Math.min(base[0] + reach * 0.4 * (rng() - 0.2), halfW * 0.97);
    const y = Math.min(Math.max(base[1] + side * reach, 0.08), kind.heightM - 0.08);
    const fromBranch = reach / 1.6;
    const occlusion = clamp01((0.12 + 0.55 * fromBranch) * (0.6 + 0.4 * envelope) + 0.1 * rng());
    const normal = normalize3((rng() - 0.5) * 0.6, side * 0.3 + (rng() - 0.5) * 0.5, 0.8);
    const color = leafColor(P.palette, rng, fromBranch * 0.5, randomClusterTint(rng));
    painter.dab(x, y, (rng() - 0.5) * 0.3, P.dabPx * (0.7 + 0.5 * rng()), P.dabAspect, 0.6 * side + (rng() - 0.5) * 1.4, color, normal, occlusion);
  }
}

/** A fern: arching fronds from one crown, each a midrib with pinnae that shrink toward the tip. */
function paintFern(painter, kind, rng) {
  const P = kind.paint;
  const H = kind.heightM;
  const halfW = (kind.widthM / 2) * 0.96;
  const steps = 12;
  for (let f = 0; f < P.fronds; f++) {
    const dead = rng() < P.deadFraction;
    const palette = dead ? P.deadPalette : P.palette;
    const spread = (rng() - 0.5) * 2.5;
    const length = H * (0.95 + 0.45 * rng());
    const z = (rng() - 0.5) * 0.7;
    // Outer fronds arch further over; dead ones collapse toward the ground.
    const droop = (0.12 + 0.1 * rng() + (dead ? 0.15 : 0)) * Math.sign(spread || 1);
    let angle = spread * 0.55;
    let x = (rng() - 0.5) * 0.08;
    let y = 0;
    const points = [[x, y, z]];
    for (let k = 1; k <= steps; k++) {
      angle += droop * (0.4 + k / steps);
      x = Math.min(Math.max(x + Math.sin(angle) * (length / steps), -halfW), halfW);
      y = Math.min(Math.max(y + Math.cos(angle) * (length / steps), 0.02), H * 0.97);
      points.push([x, y, z]);
    }
    painter.limb(points, points.map((_, k) => 0.008 * (1 - k / (steps + 1)) + 0.002), palette.trunk, 0.35, 'plain');

    const tint = randomClusterTint(rng);
    for (let k = 2; k < steps; k++) {
      const s = k / steps;
      const [px, py] = points[k];
      const dx = points[k + 1][0] - px;
      const dy = points[k + 1][1] - py;
      const segment = Math.hypot(dx, dy) || 1;
      const pinna = length * 0.17 * (1 - s ** 1.3) * Math.min(1, s / 0.25);
      if (pinna < 0.02) continue;
      for (const side of [-1, 1]) {
        // Pinnae sweep slightly toward the frond tip.
        const perpX = (-dy / segment) * side * 0.94 + (dx / segment) * 0.34;
        const perpY = (dx / segment) * side * 0.94 + (dy / segment) * 0.34;
        const occlusion = clamp01(0.3 + 0.55 * s + 0.1 * rng());
        const normal = normalize3(perpX * 0.35, 0.75, 0.55);
        const color = leafColor(palette, rng, 0.25 + 0.45 * s, tint);
        const pixelAngle = Math.atan2(perpY * painter.scaleY, perpX * painter.scaleX);
        painter.dab(
          px + perpX * pinna * 0.5, py + perpY * pinna * 0.5, z + 0.01,
          pinna * 0.5 * painter.pxPerMetre + 0.6, 0.28, pixelAngle, color, normal, occlusion,
        );
      }
    }
  }
}

const PAINTERS = {
  crown: paintCrown,
  conifer: paintConifer,
  tussock: paintTussock,
  leafCard: paintLeafCard,
  boughCard: paintBoughCard,
  fern: paintFern,
};

// ---------------------------------------------------------------------------------------------
// Atlas

/**
 * Gives transparent texels the colour (and shape) of their nearest painted neighbours, ring by ring
 * outward from the painted area. Mipmaps average colour without regard to alpha, so without this
 * the transparent black would darken every leaf edge at a distance. Only the advancing ring is
 * visited each pass, which keeps this cheap on the large billboard atlas.
 */
function bleedIntoTransparent(atlas, images, passes) {
  const { width, height } = atlas;
  const filled = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) filled[i] = atlas.color[i * 4 + 3] > 0 ? 1 : 0;
  const neighbours = [-1, 1, -width, width];
  const queued = new Uint8Array(width * height);
  const isInterior = (index) => {
    const x = index % width;
    const y = (index - x) / width;
    return x > 0 && y > 0 && x < width - 1 && y < height - 1;
  };

  let ring = [];
  for (let index = 0; index < width * height; index++) {
    if (!filled[index] || !isInterior(index)) continue;
    for (const offset of neighbours) {
      const neighbour = index + offset;
      if (!filled[neighbour] && !queued[neighbour] && isInterior(neighbour)) {
        queued[neighbour] = 1;
        ring.push(neighbour);
      }
    }
  }

  for (let pass = 0; pass < passes && ring.length > 0; pass++) {
    // Average from texels filled before this pass only, so every ring is one texel wide.
    for (const index of ring) {
      for (const data of images) {
        let r = 0;
        let g = 0;
        let b = 0;
        let n = 0;
        for (let k = 0; k < 4; k++) {
          const neighbour = index + neighbours[k];
          if (!filled[neighbour]) continue;
          r += data[neighbour * 4];
          g += data[neighbour * 4 + 1];
          b += data[neighbour * 4 + 2];
          n++;
        }
        data[index * 4] = r / n;
        data[index * 4 + 1] = g / n;
        data[index * 4 + 2] = b / n;
      }
    }
    for (const index of ring) filled[index] = 1;
    const nextRing = [];
    for (const index of ring) {
      for (const offset of neighbours) {
        const neighbour = index + offset;
        if (!filled[neighbour] && !queued[neighbour] && isInterior(neighbour)) {
          queued[neighbour] = 1;
          nextRing.push(neighbour);
        }
      }
    }
    ring = nextRing;
  }
  return filled;
}

/** Fills the remaining empty texels of each cell with the cell's mean painted colour. */
function fillCellBackground(atlas, data, filled, cellWidth, cellHeight, fallback) {
  for (let cellY = 0; cellY < atlas.height; cellY += cellHeight) {
    for (let cellX = 0; cellX < atlas.width; cellX += cellWidth) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = cellY; y < cellY + cellHeight; y++) {
        for (let x = cellX; x < cellX + cellWidth; x++) {
          const i = (y * atlas.width + x) * 4;
          if (atlas.color[i + 3] === 0) continue;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          n++;
        }
      }
      const mean = n > 0 ? [r / n, g / n, b / n] : fallback;
      for (let y = cellY; y < cellY + cellHeight; y++) {
        for (let x = cellX; x < cellX + cellWidth; x++) {
          if (filled[y * atlas.width + x]) continue;
          const i = (y * atlas.width + x) * 4;
          data[i] = mean[0];
          data[i + 1] = mean[1];
          data[i + 2] = mean[2];
        }
      }
    }
  }
}

/**
 * Mutes the painted foliage toward the desaturated olive of a real forest: saturation is pulled
 * toward luma, value dropped a little, and blue taken out so greens lean olive rather than mint.
 * Painted with the hand-tuned palettes alone, the trees read as saturated and toy-like.
 */
function gradeFoliage(atlas, { saturation, value, oliveShift }) {
  const { color } = atlas;
  for (let i = 0; i < color.length; i += 4) {
    if (color[i + 3] === 0) continue;
    const luma = 0.3 * color[i] + 0.59 * color[i + 1] + 0.11 * color[i + 2];
    color[i] = (luma + (color[i] - luma) * saturation) * value;
    color[i + 1] = (luma + (color[i + 1] - luma) * saturation) * value;
    color[i + 2] = (luma + (color[i + 2] - luma) * saturation) * value * (1 - oliveShift);
  }
}

/**
 * Darkens the colour that was dilated into transparent texels. Filtering at a silhouette mixes
 * painted and dilated texels; if the dilated colour is as bright as the rim leaves (or brighter,
 * from the cell mean), every distant crown gets a pale outline against a darker sky. Slightly darker
 * dilation makes filtered silhouettes recede instead, like the thinning edge of real foliage.
 */
function darkenDilatedTexels(atlas, factor) {
  const { color } = atlas;
  for (let i = 0; i < color.length; i += 4) {
    if (color[i + 3] !== 0) continue;
    color[i] *= factor;
    color[i + 1] *= factor;
    color[i + 2] *= factor;
  }
}

const DILATION_PASSES = 6;
const DILATED_COLOUR_FACTOR = 0.7;
const BILLBOARD_GRADE = { saturation: 0.72, value: 0.88, oliveShift: 0.1 };
const FOREST_GRADE = { saturation: 0.9, value: 0.95, oliveShift: 0.05 };

/**
 * Paints `kinds` into a grid atlas, one kind per cell, each fitted into its cell with a margin and
 * standing on the cell's bottom edge. Row 0 of the pixel data is the bottom of the image (v = 0),
 * matching an unflipped WebGL texture upload. Returns the two RGBA images and, per kind, the uv
 * rectangle its quad maps to (bottom of the rectangle = ground level).
 */
function paintKindAtlas(kinds, { columns, rows, cellWidth, cellHeight, seed, grade }) {
  const width = cellWidth * columns;
  const height = cellHeight * rows;
  const atlas = {
    width,
    height,
    color: new Uint8ClampedArray(width * height * 4),
    shape: new Uint8ClampedArray(width * height * 4),
  };
  const margin = Math.round(Math.min(cellWidth, cellHeight) * 0.06);

  const rects = kinds.map((kind, index) => {
    const cellX = (index % columns) * cellWidth;
    const cellY = Math.floor(index / columns) * cellHeight;
    const scale = Math.min((cellWidth - 2 * margin) / kind.widthM, (cellHeight - 2 * margin) / kind.heightM);
    const rectWidth = Math.round(kind.widthM * scale);
    const rectHeight = Math.round(kind.heightM * scale);
    const x0 = cellX + Math.round((cellWidth - rectWidth) / 2);
    const y0 = cellY + margin;
    const rect = { x0, y0, x1: x0 + rectWidth, y1: y0 + rectHeight };

    const painter = new SpritePainter(atlas, rect, kind.widthM, kind.heightM);
    PAINTERS[kind.paint.style](painter, kind, createRng(seed + index * 7919));
    painter.flush();
    return { u0: rect.x0 / width, v0: rect.y0 / height, u1: rect.x1 / width, v1: rect.y1 / height };
  });

  gradeFoliage(atlas, grade);
  const filled = bleedIntoTransparent(atlas, [atlas.color, atlas.shape], DILATION_PASSES);
  fillCellBackground(atlas, atlas.color, filled, cellWidth, cellHeight, [50, 58, 34]);
  darkenDilatedTexels(atlas, DILATED_COLOUR_FACTOR);
  // Empty cells of the shape image fall back to a camera-facing normal and mid occlusion.
  fillCellBackground(atlas, atlas.shape, filled, cellWidth, cellHeight, [128, 128, 128]);

  return { width, height, color: atlas.color, shape: atlas.shape, rects };
}

/** Paints every billboard sprite kind into a 6x4 atlas (see paintKindAtlas for the layout). */
export function paintSpriteAtlas({ cellWidth = 256, cellHeight = 512, seed = 20261218 } = {}) {
  return paintKindAtlas(SPRITE_KINDS, {
    columns: ATLAS_COLUMNS,
    rows: ATLAS_ROWS,
    cellWidth,
    cellHeight,
    seed,
    grade: BILLBOARD_GRADE,
  });
}

/**
 * Paints the forest corridor atlas: undergrowth kinds in the bottom row, canopy cards in the top
 * row. `plantRects` and `cardRects` are the uv rectangles in UNDERGROWTH_KINDS / CANOPY_CARD_KINDS order.
 */
export function paintForestAtlas({ cellSize = 512, seed = 9091 } = {}) {
  // These sprites are seen from a few metres away, so they get twice the billboards' texel density.
  // Dab sizes are authored in pixels at 256 per cell; scaling them keeps each leaf's size in metres.
  const detail = cellSize / 256;
  const scaled = (kind) => (kind.paint.dabPx ? { ...kind, paint: { ...kind.paint, dabPx: kind.paint.dabPx * detail } } : kind);
  const atlas = paintKindAtlas([...UNDERGROWTH_KINDS, ...CANOPY_CARD_KINDS].map(scaled), {
    columns: FOREST_ATLAS_COLUMNS,
    rows: FOREST_ATLAS_ROWS,
    cellWidth: cellSize,
    cellHeight: cellSize,
    seed,
    grade: FOREST_GRADE,
  });
  return {
    width: atlas.width,
    height: atlas.height,
    color: atlas.color,
    shape: atlas.shape,
    plantRects: atlas.rects.slice(0, UNDERGROWTH_KINDS.length),
    cardRects: atlas.rects.slice(UNDERGROWTH_KINDS.length),
  };
}

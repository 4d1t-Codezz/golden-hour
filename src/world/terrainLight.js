/**
 * Light the land casts on itself, baked once from the terrain height grid (pure, no three.js).
 *
 * The shadow atlas only covers a few hundred metres around the car and the terrain is not one of
 * its casters, so without this a low sun lit every far slope as if the ridges in front of it were
 * not there, and the hills read as flat, evenly lit felt. Two bakes:
 *
 *  - Sun shadow height. For a point at (x, z) and height y, the ray toward the sun climbs at the
 *    sun's elevation; it clears the land at distance t if y + t * tan(sun) > h(t). So the point
 *    sees the sun when y exceeds S(x, z) = max over t of (h(t) - t * tan(sun)): one height per grid
 *    node describes the terrain's shadow for ground, trees and anything else at that spot. The
 *    penumbra width grows with the distance to the occluder that set the maximum.
 *  - Sky visibility. The horizon elevation in several directions over the nearby land; valley
 *    floors and gullies see less of the sky than crests.
 */

/** Distance (metres) the sun ray is followed: the longest shadows the massif casts at dawn. */
const SUN_MARCH_DISTANCE = 1600;
/** Penumbra half-width per metre to the occluder, plus a floor: soft, painterly shade edges. */
const PENUMBRA_PER_METRE = 0.018;
const PENUMBRA_MIN = 0.6;
/** Shadow heights stored where no land casts shade (metres below the ground) or for no sun. */
const OPEN_BELOW = 100;
const FAR_ABOVE = 10000;
/** Directions and reach of the sky-visibility horizon search. */
const SKY_DIRECTIONS = 8;
const SKY_MARCH_DISTANCE = 320;
const SKY_STEPS = 8;

function bilinearHeight(heights, segments, extent, x, z) {
  const cellSize = (extent * 2) / segments;
  const gx = Math.min(Math.max((x + extent) / cellSize, 0), segments - 1e-6);
  const gz = Math.min(Math.max((z + extent) / cellSize, 0), segments - 1e-6);
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const fx = gx - i;
  const fz = gz - j;
  const row = segments + 1;
  const k = j * row + i;
  const top = heights[k] + (heights[k + 1] - heights[k]) * fx;
  const bottom = heights[k + row] + (heights[k + row + 1] - heights[k + row]) * fx;
  return top + (bottom - top) * fz;
}

/**
 * Sun shadow heights and penumbra widths for every grid node. `heights` is the (segments + 1)^2
 * node grid spanning [-extent, extent]^2; `sunDir` a unit vector toward the sun (y up).
 * Returns { shadowHeight, penumbra } as Float32Arrays in the same node order.
 */
export function bakeSunShadowHeights(heights, segments, extent, sunDir) {
  const row = segments + 1;
  const cellSize = (extent * 2) / segments;
  const horizontal = Math.hypot(sunDir.x, sunDir.z);
  const shadowHeight = new Float32Array(row * row);
  const penumbra = new Float32Array(row * row);
  if (horizontal < 1e-6 || sunDir.y <= 0) {
    // Sun overhead (nothing casts) or below the horizon (everything is shaded).
    for (let k = 0; k < shadowHeight.length; k++) {
      // Finite stand-ins for +-infinity: the bake is stored in a half-float texture.
      shadowHeight[k] = sunDir.y <= 0 ? FAR_ABOVE : -FAR_ABOVE;
      penumbra[k] = PENUMBRA_MIN;
    }
    return { shadowHeight, penumbra };
  }
  const dx = sunDir.x / horizontal;
  const dz = sunDir.z / horizontal;
  const climb = sunDir.y / horizontal;

  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      const x = i * cellSize - extent;
      const z = j * cellSize - extent;
      const k = j * row + i;
      // Nothing to march over (the sun side of the border): well below the ground, i.e. lit.
      let best = heights[k] - OPEN_BELOW;
      let bestDistance = 0;
      let t = cellSize * 0.75;
      while (t < SUN_MARCH_DISTANCE) {
        const px = x + dx * t;
        const pz = z + dz * t;
        if (Math.abs(px) > extent || Math.abs(pz) > extent) break;
        const candidate = bilinearHeight(heights, segments, extent, px, pz) - t * climb;
        if (candidate > best) {
          best = candidate;
          bestDistance = t;
        }
        // Fine steps near the point (small occluders matter there), coarser far away, but never
        // longer than a grid cell, or a narrow crest between two samples would cast nothing.
        t += Math.min(Math.max(cellSize * 0.5, t * 0.06), cellSize);
      }
      shadowHeight[k] = best;
      penumbra[k] = PENUMBRA_MIN + bestDistance * PENUMBRA_PER_METRE;
    }
  }
  return { shadowHeight, penumbra };
}

/** Sun visibility in [0, 1] of a point at height y, from its spot's shadow height and penumbra. */
export function sunVisibilityFromShadowHeight(y, shadowHeight, penumbra) {
  const t = Math.min(Math.max((y - shadowHeight + penumbra) / (2 * penumbra), 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * Fraction of the sky dome (cosine weighted, roughly) each grid node sees past the surrounding
 * land, in [0, 1]: 1 on an open crest or plain, lower in valleys and hollows.
 */
export function bakeSkyVisibility(heights, segments, extent) {
  const row = segments + 1;
  const cellSize = (extent * 2) / segments;
  const visibility = new Float32Array(row * row);
  const directions = [];
  for (let d = 0; d < SKY_DIRECTIONS; d++) {
    const angle = (d / SKY_DIRECTIONS) * 2 * Math.PI;
    directions.push([Math.cos(angle), Math.sin(angle)]);
  }
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      const x = i * cellSize - extent;
      const z = j * cellSize - extent;
      const k = j * row + i;
      const h0 = heights[k];
      let open = 0;
      for (const [dx, dz] of directions) {
        let horizonTan = 0;
        let t = cellSize;
        for (let step = 0; step < SKY_STEPS && t <= SKY_MARCH_DISTANCE; step++) {
          const rise = bilinearHeight(heights, segments, extent, x + dx * t, z + dz * t) - h0;
          horizonTan = Math.max(horizonTan, rise / t);
          t *= 1.55;
        }
        // Sky hidden below a horizon at elevation a: about sin(a) of the cosine-weighted dome.
        open += 1 - horizonTan / Math.sqrt(1 + horizonTan * horizonTan);
      }
      visibility[k] = open / SKY_DIRECTIONS;
    }
  }
  return visibility;
}

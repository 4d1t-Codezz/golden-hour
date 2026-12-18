import { createTrack } from './track.js';
import { createRoad } from './road.js';
import { createTerrain } from './terrain.js';
import { createSky } from './sky.js';
import { createMountains } from './mountains.js';
import { createVegetation } from './vegetation.js';
import { createForest } from './forest.js';
import { createRoadsideProps } from './props.js';
import { createTunnel } from './tunnel.js';
import { createBridge } from './bridge.js';
import { createWater } from './water.js';
import { createTown } from './town.js';
import { lakeMeadowRing, lakeShoreMeadow, startClearing, startClearingDisc } from './clearings.js';

/**
 * Everything static around the car, generated from the one track: the land shaped by it, the
 * structures along it and what grows beside it. Deterministic; takes about a second.
 */
export function createWorld(renderer) {
  // Sun and colours are fixed before the sky and mountains bake them in.
  const sky = createSky(renderer);
  const mountains = createMountains();
  const track = createTrack();
  const road = createRoad({ track });
  const terrain = createTerrain(road);
  const heightAt = terrain.heightAt;

  const town = createTown({ track, heightAt });
  // Also sets the shared tunnel-lighting uniforms every material reads.
  const tunnel = createTunnel({ track, heightAt });
  const bridge = createBridge({ track, heightAt });
  const water = createWater({ track, heightAt });

  // Nothing grows in town, in open water, where the ground height is a tunnel's floor, between
  // the start grid and the sun (the menus show the car parked there), or on most of the meadow
  // on the lake side of the lakeside road (so the lake can be seen from the road).
  const lake = track.water.find((feature) => feature.kind === 'lake');
  const inStartClearing = startClearing(track);
  const inLakeMeadow = lakeShoreMeadow(lake, terrain, track);
  terrain.setMeadows(startClearingDisc(track), lakeMeadowRing(lake));
  const growthExcluded = (x, z) =>
    town.contains(x, z) ||
    water.isWaterAt(x, z) ||
    tunnel.keepsClear(x, z) ||
    inStartClearing(x, z) ||
    inLakeMeadow(x, z);
  const vegetation = createVegetation({
    heightAt,
    roadDistanceAt: terrain.roadDistanceAt,
    extent: terrain.extent,
    exclude: growthExcluded,
  });
  // Vegetation hides its near corridor billboards where the forest's real trees take over,
  // so the two are always created and updated together.
  const forest = createForest({
    heightAt,
    roadDistanceAt: terrain.roadDistanceAt,
    road,
    extent: terrain.extent,
    exclude: growthExcluded,
  });
  const roadsideProps = createRoadsideProps({ road });

  return {
    sky,
    track,
    road,
    terrain,
    town,
    tunnel,
    vegetation,
    forest,
    objects: [
      sky.mesh,
      mountains.mesh,
      road.mesh,
      terrain.mesh,
      vegetation.group,
      forest.group,
      roadsideProps.group,
      tunnel.group,
      bridge.group,
      water.group,
      town.group,
    ],
    // Track barriers come from the track itself; these are the solid things off the road.
    colliders: [...town.colliders, ...forest.trunkColliders()],
  };
}

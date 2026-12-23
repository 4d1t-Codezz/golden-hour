import { planCity } from './cityPlan.js';
import { createFreewayTunnels, tunnelNear } from './freewayTunnels.js';
import { createFreewayGround } from './freewayGround.js';
import { buildFreewaySides } from './freewayStructures.js';
import { buildSigns } from './highwaySigns.js';
import { buildMasts } from './masts.js';
import { buildFlyovers, buildOverpass } from './overpasses.js';
import { createRoadsideKit, showNearCells } from './roadsideKit.js';
import { createRoadsideTrees, loadTreePictures } from './roadsideTrees.js';
import { createHoustonBuildings, showNearTiles } from './houstonBuildings.js';
import { footprints } from './houstonFootprints.js';
import { planPavementSymbols } from './pavementSymbols.js';
import { buildUtilityLines } from './utilityLines.js';
import { createRoad } from './road.js';
import { createSky } from './sky.js';
import { createHoustonTrack } from './houstonTrack.js';
import { scenery } from './roadside.js';
import { createSideRoads } from './sideRoads.js';
import { addLamps, lampList } from '../render/nightLights.js';
import { createLampGlare } from './lampGlare.js';

export async function createHouston(renderer) {
  const treePictures = await loadTreePictures();
  const sky = createSky(renderer),
    track = createHoustonTrack(),
    road = createRoad({ track, symbols: planPavementSymbols(track) });
  // City streets that cross over the freeway, clear of the tunnels.
  const crossings = [13200];
  for (let s = 440; s < track.length; s += 730) {
    if (Math.abs(s - 13200) > 360 && !tunnelNear(s, 90)) crossings.push(s);
  }
  const stationAt = (x, z) => track.project(x, z).s;
  const kit = createRoadsideKit(stationAt);
  const { lamps, oncomingLamps } = buildFreewaySides(track, kit, crossings);
  const bridges = crossings.map((station) => buildOverpass(track, kit, station));
  for (const { lights } of bridges) addLamps(lamps, lights, stationAt);
  const interchanges = [track.length - 920, ...track.sections.slice(1).map((section) => section.start - 760)];
  const ramps = interchanges.flatMap((station) => buildFlyovers(track, kit, station));
  const underWires = buildUtilityLines(track, kit, crossings, interchanges);
  const signs = buildSigns(track, kit, crossings, bridges.map(({ nameSign }) => nameSign));

  const { put, finish } = scenery();
  function block(s, x, y, w, h, d, col, style = 0) {
    const p = track.lanePose(s, x);
    const pitch = -Math.atan((track.roadHeightAt(s + 2) - track.roadHeightAt(s - 2)) / 4);
    put(style, p.x, p.y + y, p.z, w, h, d, p.heading, col, pitch);
  }
  const tunnel = createFreewayTunnels(track, block);
  const city = planCity(track, { footprints, crossings, ramps });
  // Too high up to light a car's paint, so they stay out of `lamps`, like those over the oncoming
  // lanes, which are shielded from ours.
  const mastLights = lampList();
  addLamps(mastLights, buildMasts(track, kit, interchanges, ramps, city.isBuilt), stationAt);
  const buildings = await createHoustonBuildings(track, city, sky.cloudTexture);
  const empty = {
    update() {},
    forceUpdate() {},
    instanceCounts: () => ({ trunks: 0, cards: 0, plants: 0, visible: 0, scattered: 0 }),
  };
  const allLamps = lampList();
  for (const list of [lamps, oncomingLamps, mastLights]) for (const [name, values] of Object.entries(list)) allLamps[name].push(...values);
  const terrain = { extent: 8200, heightAt: (x, z) => track.project(x, z).height, surfaceGripAt: () => 1 };
  const roadside = kit.finish();
  return {
    sky,
    track,
    road,
    terrain,
    forest: empty,
    vegetation: empty,
    tunnel,
    objects: [
      sky.mesh, road.mesh, createSideRoads(track), createFreewayGround(track), roadside, signs, finish(), createLampGlare(allLamps),
      ...(treePictures ? [createRoadsideTrees(track, crossings, treePictures, (x, z) => city.isBuilt(x, z) || underWires(x, z))] : []), buildings,
    ],
    colliders: [],
    lamps,
    /** Call once per frame, before drawing, with the camera's position. */
    prepareView(eye) {
      showNearCells(roadside, eye);
      showNearTiles(buildings, eye);
    },
  };
}

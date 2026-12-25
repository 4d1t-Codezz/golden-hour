import { buildExitFurniture } from './exitFurniture.js';
import { isPavedYard, planLotIslands } from './cityLots.js';
import { planCity } from './cityPlan.js';
import { contains, rectangle } from './planShapes.js';
import { loadFacadeSurfaces } from './facadeSurfaces.js';
import { createFreewayTunnels, tunnelNear } from './freewayTunnels.js';
import { createFreewayGround } from './freewayGround.js';
import { buildFreewaySides } from './freewayStructures.js';
import { onDriveway, planDriveways } from './driveways.js';
import { buildSigns, planSigns } from './highwaySigns.js';
import { buildMasts } from './masts.js';
import { buildFlyovers, buildOverpass } from './overpasses.js';
import { createRoadsideKit, showNearCells } from './roadsideKit.js';
import { nearnessTo } from './nearness.js';
import { createRoadsideTrees, loadTreePictures, showNearPlants } from './roadsideTrees.js';
import { createHoustonBuildings, showNearTiles } from './houstonBuildings.js';
import { footprints } from './houstonFootprints.js';
import { planPavementSymbols } from './pavementSymbols.js';
import { buildUtilityLines } from './utilityLines.js';
import { createRoad } from './road.js';
import { createSky } from './sky.js';
import { createHoustonTrack } from './houstonTrack.js';
import { createSideRoads, frontageAt } from './sideRoads.js';
import { addLamps, lampList } from '../render/nightLights.js';
import { createLampGlare } from './lampGlare.js';

export async function createHouston(renderer) {
  const treePictures = await loadTreePictures();
  const sky = createSky(renderer),
    track = createHoustonTrack(),
    symbols = planPavementSymbols(track),
    road = createRoad({ track, symbols });
  // City streets that cross over the freeway, clear of the tunnels.
  const crossings = [13200];
  for (let s = 440; s < track.length; s += 730) {
    if (Math.abs(s - 13200) > 360 && !tunnelNear(s, 90)) crossings.push(s);
  }
  const stationAt = (x, z) => track.project(x, z).s;
  const kit = createRoadsideKit(stationAt);
  const { lamps, oncomingLamps, sideLamps } = buildFreewaySides(track, kit, crossings);
  const bridges = crossings.map((station) => buildOverpass(track, kit, station));
  for (const { lights } of bridges) addLamps(lamps, lights, stationAt);
  const interchanges = [track.length - 920, ...track.sections.slice(1).map((section) => section.start - 760)];
  const ramps = interchanges.flatMap((station) => buildFlyovers(track, kit, station));
  const { poles, isBelow } = buildUtilityLines(track, kit, crossings, interchanges);
  const exits = buildExitFurniture(track, kit);
  const signPlan = planSigns(track, crossings);
  const signs = buildSigns(track, kit, signPlan, bridges.map(({ nameSign }) => nameSign));

  const surfaces = await loadFacadeSurfaces();
  const tunnel = createFreewayTunnels(track, surfaces);
  const city = planCity(track, { footprints, crossings, ramps });
  const besideFrontage = signPlan.signs.filter(({ s, lateral }) => lateral > frontageAt(s)[1]).map(({ s }) => s);
  const driveways = planDriveways(track, city.lots, [...poles, ...besideFrontage]);
  // Too high up to light a car's paint, so they stay out of `lamps`, like those over the oncoming
  // lanes, which are shielded from ours.
  const mastLights = lampList();
  addLamps(mastLights, buildMasts(track, kit, interchanges, ramps, city.isBuilt), stationAt);
  for (const lot of city.lots) lot.islands = planLotIslands(lot, track, blocksDriveway);
  const { group: buildings, cars: parkedCars } = await createHoustonBuildings(track, city, { surfaces, clouds: sky.cloudTexture });
  function blocksDriveway(x, z) {
    const { s, lateral } = track.project(x, z);
    return lateral > 0 && onDriveway(driveways, s, lateral);
  }
  const empty = {
    update() {},
    forceUpdate() {},
    instanceCounts: () => ({ trunks: 0, cards: 0, plants: 0, visible: 0, scattered: 0 }),
  };
  const allLamps = lampList();
  for (const list of [lamps, oncomingLamps, sideLamps, mastLights]) for (const [name, values] of Object.entries(list)) allLamps[name].push(...values);
  const terrain = { extent: 8200, heightAt: (x, z) => track.project(x, z).height, surfaceGripAt: () => 1 };
  const roadside = kit.finish();
  const cars = [...parkedCars.filter(({ x, z }) => !blocksDriveway(x, z)), ...exits.cars];
  const yards = city.sites.filter(isPavedYard).map(({ yard: { centre, along, width, depth } }) => rectangle(centre, along, width, depth));
  const [isByCar, isByRamp] = [nearnessTo(cars.map(({ x, z }) => [x, z]), 3), nearnessTo(ramps, 11)];
  const trees = treePictures && createRoadsideTrees(track, crossings, treePictures, {
    isBuilt: (x, z) => city.isBuilt(x, z) || isByCar(x, z) || blocksDriveway(x, z),
    isLow: (x, z) => isBelow(x, z) || isByRamp(x, z) || yards.some((yard) => contains(yard, x, z)),
    lots: city.lots,
    signs: signPlan.signs,
  });
  return {
    sky,
    track,
    road,
    terrain,
    forest: empty,
    vegetation: empty,
    tunnel,
    crossings,
    objects: [
      sky.mesh, road.mesh, createSideRoads(track, symbols, driveways), createFreewayGround(track), roadside, signs, tunnel.group, createLampGlare(allLamps),
      ...(trees ? [trees] : []), buildings,
    ],
    colliders: exits.colliders,
    parkedCars: cars,
    lamps,
    /** Call once per frame, before drawing, with the camera's position. */
    prepareView(eye) {
      showNearCells(roadside, eye);
      showNearTiles(buildings, eye);
      if (trees) showNearPlants(trees, eye);
    },
  };
}

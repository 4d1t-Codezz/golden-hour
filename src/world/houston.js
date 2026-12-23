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
import * as T from 'three';
import { planPavementSymbols } from './pavementSymbols.js';
import { buildUtilityLines } from './utilityLines.js';
import { createRoad } from './road.js';
import { createSky } from './sky.js';
import { createHoustonTrack } from './houstonTrack.js';
import { scenery } from './roadside.js';
import { createSideRoads } from './sideRoads.js';
import { lampColors } from '../render/nightLights.js';
import { LAYER, withShared } from '../render/sharedLighting.js';

// Billboard halos share a single draw call. Depth testing hides lamps behind bridges.
function lampHalos({ positions, colors }) {
  const geometry = new T.InstancedBufferGeometry();
  const quad = new T.PlaneGeometry(1, 1);
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('lamp', new T.InstancedBufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('tint', new T.InstancedBufferAttribute(new Float32Array(colors), 3));
  geometry.instanceCount = positions.length / 3;
  const material = new T.ShaderMaterial({
    uniforms: withShared(),
    transparent: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: `
      attribute vec3 lamp, tint;
      varying vec2 uvLamp;
      varying vec3 color;
      void main() {
        vec4 centre = viewMatrix * vec4(lamp, 1.);
        // Lamps keep a minimum size on screen, so the rows run on to the horizon.
        color = tint * (1. - smoothstep(500., 1100., -centre.z));
        uvLamp = position.xy * 2.;
        centre.xy += position.xy * vec2(11., 7.5) * max(1., -centre.z / 260.);
        gl_Position = projectionMatrix * centre;
      }`,
    fragmentShader: `
      uniform float uNight;
      varying vec2 uvLamp;
      varying vec3 color;
      void main() {
        float r = length(uvLamp);
        float glow = max(0., .34 * exp(-r*4.6) - .0035) + 1.5 * exp(-r*r*130.);
        gl_FragColor = vec4(color*glow*uNight,0.);
      }`,
  });
  const halos = new T.Mesh(geometry, material);
  halos.frustumCulled = false;
  halos.layers.enable(LAYER.MIRROR);
  return halos;
}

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
  for (const { lights } of bridges) lamps.push(...lights);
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
  const mastLights = buildMasts(track, kit, interchanges, ramps, city.isBuilt);
  const { group: buildings, cars: parkedCars } = await createHoustonBuildings(track, city, sky.cloudTexture);
  const empty = {
    update() {},
    forceUpdate() {},
    instanceCounts: () => ({ trunks: 0, cards: 0, plants: 0, visible: 0, scattered: 0 }),
  };
  const withColors = (positions) => ({ positions, colors: lampColors(positions, stationAt) });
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
      sky.mesh, road.mesh, createSideRoads(track), createFreewayGround(track), roadside, signs, finish(), lampHalos(withColors([...lamps, ...oncomingLamps, ...mastLights])),
      ...(treePictures ? [createRoadsideTrees(track, crossings, treePictures, (x, z) => city.isBuilt(x, z) || underWires(x, z))] : []), buildings,
    ],
    colliders: [],
    parkedCars,
    lamps: withColors(lamps),
    /** Call once per frame, before drawing, with the camera's position. */
    prepareView(eye) {
      showNearCells(roadside, eye);
      showNearTiles(buildings, eye);
    },
  };
}

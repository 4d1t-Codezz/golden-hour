import * as THREE from 'three';
import { LAYER, withShared } from '../render/sharedLighting.js';
import { layLot, layYard, lotRecords } from './cityLots.js';
import { buildingRecords, raiseBuilding } from './cityMassing.js';
import { createSignTexture } from './citySigns.js';
import { FacadeGeometry } from './facadeGeometry.js';
import { createFacadeMaterial } from './facadeMaterial.js';
import { FacadeRecords } from './facadeRecords.js';
import { loadFacadeSurfaces } from './facadeSurfaces.js';
import { surfaceTexture } from './surfaceTexture.js';

/** Buildings lower than this vanish behind their neighbours and the haze long before the towers do. */
const LOW_HEIGHT = 20;
/**
 * The city is merged into square tiles, `size` metres wide, small enough to cull and few enough to
 * draw. Beyond `reach` metres from the camera what a tile holds is a few pixels tall at most, hazy
 * and largely hidden, and is left out. Lots lie behind the barriers, out of sight of the wet road,
 * the car's paint and the shadow map, so theirs are only drawn for the eye.
 */
const TILES = {
  tall: { size: 1200, capacity: 1024, reach: Infinity, layers: [LAYER.MIRROR, LAYER.PROBE, LAYER.SHADOW_CASTER] },
  low: { size: 800, capacity: 2048, reach: 4000, layers: [LAYER.MIRROR, LAYER.PROBE, LAYER.SHADOW_CASTER] },
  detail: { size: 600, capacity: 2048, reach: 1700, layers: [LAYER.MIRROR, LAYER.SHADOW_CASTER] },
  lots: { size: 600, capacity: 4096, reach: 900, layers: [] },
};
/** Low buildings are a few pixels tall this many times their own height away. */
const FAR_IN_HEIGHTS = 200;
/** How far off a tile is still drawn, given the highest point on it, in metres. */
export function reachOf(kind, tallest) {
  const { reach } = TILES[kind];
  return kind === 'low' ? Math.min(reach, tallest * FAR_IN_HEIGHTS) : reach;
}

/** Red lights stand on everything taller than this. */
const BEACON_HEIGHT = 62;

/**
 * Builds the city that planCity() laid out into the geometry that `tileAt(x, z, kind)` hands out,
 * and returns the aviation lights that belong on it and the parked cars.
 */
export function raiseCity(track, { sites, lots, isFree }, { add, tileAt }) {
  const buildings = buildingRecords(add);
  const ground = lotRecords(add);
  const beacons = [];
  const cars = [];
  for (const site of sites) {
    const [x, z] = site.ring[0];
    const geometry = tileAt(x, z, site.height < LOW_HEIGHT ? 'low' : 'tall');
    const top = raiseBuilding(site, { geometry, detail: tileAt(x, z, 'detail'), add, shared: buildings });
    if (site.yard) layYard(site, { geometry: tileAt(x, z, 'lots'), add, isFree, cars }, ground);
    if (top > BEACON_HEIGHT) beacons.push(...beaconsOn(site, top));
  }
  for (const lot of lots) {
    const { x, z } = track.lanePose(lot.station, lot.side * lot.kerb);
    layLot(lot, track, { geometry: tileAt(x, z, 'lots'), signs: tileAt(x, z, 'low'), add, cars }, ground);
  }
  return { beacons, cars };
}

/**
 * The city around the freeway, and the cars parked in it. `clouds` is the sky's baked cloud panorama,
 * which the glass mirrors.
 */
export async function createHoustonBuildings(track, city, clouds) {
  const surfaces = await loadFacadeSurfaces();
  const records = new FacadeRecords();
  const tiles = new Map();
  function tileAt(x, z, kind) {
    const { size, capacity } = TILES[kind];
    const key = `${kind}/${Math.floor(x / size)}/${Math.floor(z / size)}`;
    if (!tiles.has(key)) tiles.set(key, { kind, geometry: new FacadeGeometry(capacity) });
    return tiles.get(key).geometry;
  }
  const { beacons, cars } = raiseCity(track, city, { add: (options) => records.add(options), tileAt });

  const material = createFacadeMaterial({
    records: records.texture(),
    surfaces,
    signs: createSignTexture(),
    clouds,
    sunset: surfaceTexture('belfast-sunset.jpg'),
  });
  const group = new THREE.Group();
  for (const { kind, geometry } of tiles.values()) {
    if (!geometry.quads) continue;
    const mesh = new THREE.Mesh(geometry.build(), material);
    for (const layer of TILES[kind].layers) mesh.layers.enable(layer);
    mesh.geometry.computeBoundingBox();
    mesh.userData.reach = reachOf(kind, mesh.geometry.boundingBox.max.y);
    group.add(mesh);
  }
  group.add(aviationLights(beacons));
  return { group, cars };
}

/** Leaves out the tiles of `city` (from createHoustonBuildings()) that are beyond their reach from `eye`. Once per frame. */
export function showNearTiles(city, eye) {
  for (const tile of city.children) {
    if (tile.isMesh) tile.visible = tile.geometry.boundingSphere.distanceToPoint(eye) < tile.userData.reach;
  }
}

/** The top of the building, and on very tall ones the corners half way up. */
function beaconsOn({ ring, height, seed }, top) {
  const x = ring.reduce((sum, point) => sum + point[0], 0) / ring.length;
  const z = ring.reduce((sum, point) => sum + point[1], 0) / ring.length;
  const phase = (seed % 97) / 97;
  const lights = [[x, top + 1, z, phase]];
  if (height > 150) for (const [cornerX, cornerZ] of ring.slice(0, 4)) lights.push([cornerX, height * 0.5, cornerZ, phase]);
  return lights;
}

function aviationLights(beacons) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(beacons.flatMap(([x, y, z]) => [x, y, z]), 3));
  geometry.setAttribute('phase', new THREE.Float32BufferAttribute(beacons.map(([, , , phase]) => phase), 1));
  const material = new THREE.ShaderMaterial({
    uniforms: withShared(),
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    // Alpha holds the material tag, which the glow must leave alone.
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    vertexShader: `
      attribute float phase;
      uniform float uTime, uNight;
      varying float vPower;
      void main() {
        vec4 view = viewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * view;
        // A slow swell rather than a flash, and never quite out.
        float beat = .5 + .5 * sin((uTime / 1.7 + phase) * 6.2832);
        vPower = uNight * (.12 + .88 * beat * beat * beat) * (1. - smoothstep(1800., 5200., -view.z));
        gl_PointSize = clamp(9000. / -view.z, 5., 26.);
      }`,
    fragmentShader: `
      varying float vPower;
      void main() {
        float r = length(gl_PointCoord - .5) * 2.;
        float glow = .9 * exp(-r * r * 26.) + .22 * max(0., exp(-r * 4.2) - .015);
        gl_FragColor = vec4(vec3(1., .09, .045) * glow * vPower, 0.);
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

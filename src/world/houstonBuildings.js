import * as THREE from 'three';
import { LAYER, withShared } from '../render/sharedLighting.js';
import { layLot, lotRecords } from './cityLots.js';
import { raiseBuilding } from './cityMassing.js';
import { planCity } from './cityPlan.js';
import { createSignTexture } from './citySigns.js';
import { ASPHALT_YARD } from './facadeLooks.js';
import { FacadeGeometry } from './facadeGeometry.js';
import { createFacadeMaterial } from './facadeMaterial.js';
import { FINISH, FacadeRecords } from './facadeRecords.js';
import { SURFACE, loadFacadeSurfaces } from './facadeSurfaces.js';
import { footprints } from './houstonFootprints.js';
import { surfaceTexture } from './surfaceTexture.js';

/** Buildings are merged into square tiles, small enough to cull and few enough to draw. */
const TILE = 420;
/** Red lights stand on everything taller than this. */
const BEACON_HEIGHT = 62;
const GROUND_SIZE = 14500;
const GROUND_Y = -0.15;
const YARD_Y = -0.02;

/** The city around the freeway. `clouds` is the sky's baked cloud panorama, which the glass mirrors. */
export async function createHoustonBuildings(track, { crossings, ramps, clouds }) {
  const surfaces = await loadFacadeSurfaces();
  const { sites, lots } = planCity(track, { footprints, crossings, ramps });
  const records = new FacadeRecords();
  const add = (options) => records.add(options);
  const tiles = new Map();
  function tileAt(x, z, near) {
    const key = `${Math.floor(x / TILE)}/${Math.floor(z / TILE)}/${near ? 'near' : 'far'}`;
    if (!tiles.has(key)) tiles.set(key, { near, geometry: new FacadeGeometry(near ? 4096 : 1024) });
    return tiles.get(key).geometry;
  }

  const yard = add({ ...ASPHALT_YARD });
  const beacons = [];
  for (const site of sites) {
    const [x, z] = site.ring[0];
    const geometry = tileAt(x, z, site.near);
    const top = raiseBuilding(site, { geometry, add });
    // Yards of neighbours overlap, so each lies a hair higher or lower than the next.
    if (site.yard) geometry.cap(site.yard, YARD_Y - (site.seed % 7) * 0.012, yard);
    if (top > BEACON_HEIGHT) beacons.push(...beaconsOn(site, top));
  }
  const shared = lotRecords(add);
  for (const lot of lots) {
    const { x, z } = track.lanePose(lot.station, lot.side * lot.kerb);
    layLot(lot, track, { geometry: tileAt(x, z, true), add }, shared);
  }

  const ground = new FacadeGeometry(1);
  const half = GROUND_SIZE / 2;
  ground.cap([[-half, -half], [-half, half], [half, half], [half, -half]], GROUND_Y, add({ finish: FINISH.GROUND, wall: [0.075, 0.078, 0.043], surface: SURFACE.GROUND, soil: 0 }));

  const material = createFacadeMaterial({
    records: records.texture(),
    surfaces,
    signs: createSignTexture(),
    clouds,
    sunset: surfaceTexture('belfast-sunset.jpg'),
  });
  const group = new THREE.Group();
  for (const { near, geometry } of [...tiles.values(), { near: false, geometry: ground }]) {
    const mesh = new THREE.Mesh(geometry.build(), material);
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
    if (near) mesh.layers.enable(LAYER.SHADOW_CASTER);
    group.add(mesh);
  }
  group.add(aviationLights(beacons));
  return group;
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

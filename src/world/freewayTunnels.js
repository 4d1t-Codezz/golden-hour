import * as THREE from 'three';
import { LAYER, sharedUniforms } from '../render/sharedLighting.js';
import { TUNNEL_LIGHTING, describeTunnel } from '../render/tunnelGlsl.js';
import { createTunnelAdaptation, setTunnelUniforms } from './tunnel.js';
import { buildBore } from './tunnelBore.js';
import { TunnelGeometry } from './tunnelGeometry.js';
import { createTunnelMaterial } from './tunnelMaterial.js';
import { buildPortals } from './tunnelPortal.js';
import { BORE, LAMP_LATERAL, NICHE, ONCOMING_BORE, lightHalfWidth } from './tunnelProfile.js';
import { createTunnelSignTexture } from './tunnelSigns.js';

/**
 * Covered stretches of the freeway: two concrete bores under a planted lid. The light inside follows
 * the same analytic model as the mountain tunnel's (tunnelGlsl.js). It assumes a straight tube, so they
 * sit on the straightest parts of the loop, clear of exits.
 *
 * Lamp colours are those a camera balanced for 4300 K records, like the street lamps' (nightLights.js).
 * Pure sodium light would leave paint no colour of its own, so even the oldest tunnel has kept its warm
 * lamps on one side only.
 */
const WHITE = [1.13, 1.07, 0.98];
const WARM = [1.32, 1.02, 0.7];
const AMBER = [1.55, 0.95, 0.5];
export const FREEWAY_TUNNELS = Object.freeze([
  { start: 2010, end: 2560, rows: [AMBER, WHITE], accent: [0.2, 0.05, 0.035] },
  { start: 7830, end: 8390, rows: [WHITE, WHITE], accent: [0.03, 0.11, 0.24] },
  { start: 17090, end: 17645, rows: [WARM, WARM], accent: [0.03, 0.17, 0.12] },
  { start: 26070, end: 26630, rows: [WHITE, WARM], accent: [0.34, 0.17, 0.03] },
].map(Object.freeze));
/** Beyond this from its nearer mouth a tunnel's inside is too small to see, and its lamps are left out of the light. */
const INSIDE_RANGE = 1100;
/** Beyond this a portal is less than five pixels high and deep in the haze. */
const PORTAL_RANGE = 1800;
/** The tunnels' lamp with a bad tube, counted from the entrance (see tunnelLampPower() in tunnelGlsl.js). */
const FLICKERING_LAMP = 47;

/** The tunnel at station s, or within `margin` metres of it. */
export function tunnelNear(s, margin = 0) {
  return FREEWAY_TUNNELS.find(({ start, end }) => s >= start - margin && s <= end + margin);
}

/** Power of the lamp with the bad tube: steady for seconds, then a stutter. */
export function flickerAt(seconds) {
  const stutter = Math.sin(seconds * 0.9) + Math.sin(seconds * 0.37 + 2) > 1.1;
  if (!stutter) return 0.85;
  return Math.sin(seconds * 43) + Math.sin(seconds * 71) > 0.2 ? 0.9 : 0.12;
}

function describeBore(track, { start, end }, bore, heightAt) {
  const pose = (s) => ({ ...track.lanePose(s, bore.centre), y: heightAt(s) });
  return describeTunnel({ from: pose(start), to: pose(end), profile: { halfWidth: lightHalfWidth(bore), height: bore.ceiling } });
}

/** Distance in the plan from a point to a described tunnel. */
function distanceTo({ from, axisX, axisZ, length }, { x, z }) {
  const [dx, dz] = [x - from.x, z - from.z];
  const along = Math.min(Math.max(dx * axisX + dz * axisZ, 0), length);
  return Math.hypot(dx - axisX * along, dz - axisZ * along);
}

const averageOf = ([left, right]) => left.map((value, i) => (value + right[i]) / 2);

/**
 * Builds the tunnels and returns the world's `tunnel` interface.
 * @param {THREE.DataArrayTexture} surfaces from loadFacadeSurfaces()
 */
export function createFreewayTunnels(track, surfaces) {
  const group = new THREE.Group();
  group.name = 'freeway tunnels';
  const signs = createTunnelSignTexture(NICHE.spacing);
  sharedUniforms.uTunnelLampLateral.value = LAMP_LATERAL;

  const tunnels = FREEWAY_TUNNELS.map((tunnel, index) => {
    const { start, end, rows, accent } = tunnel;
    const heightAt = (s) => track.roadHeightAt(s);
    const bore = describeBore(track, tunnel, BORE, heightAt);
    const oncoming = describeBore(track, tunnel, ONCOMING_BORE, heightAt);
    const { length } = bore;
    const material = createTunnelMaterial({ surfaces, signs, axis: [bore.axisX, bore.axisZ], start, length, accent });
    const meshOf = (build, layers) => {
      const geometry = new TunnelGeometry();
      build(geometry);
      const mesh = new THREE.Mesh(geometry.build(track, start), material);
      for (const layer of layers) mesh.layers.enable(layer);
      group.add(mesh);
      return mesh;
    };
    return {
      uniforms: [bore, oncoming], bore, rows,
      averageColour: averageOf(rows),
      inside: meshOf((geometry) => buildBore(geometry, end - start), [LAYER.MIRROR, LAYER.PROBE]),
      portals: meshOf((geometry) => buildPortals(geometry, end - start, index), [LAYER.MIRROR, LAYER.PROBE, LAYER.SHADOW_CASTER]),
    };
  });

  const adaptation = createTunnelAdaptation(tunnels.map(({ bore }) => bore));
  const NO_TUNNEL = [];
  let seconds = 0;
  return {
    group,
    tunnelFactorAt: adaptation.tunnelFactorAt,
    /** Draws and lights only the tunnel near the camera at `position`; returns the exposure multiplier. */
    update(position, dt) {
      seconds += dt;
      let near = null;
      for (const tunnel of tunnels) {
        const distance = distanceTo(tunnel.bore, position);
        tunnel.portals.visible = distance < PORTAL_RANGE;
        tunnel.inside.visible = distance < INSIDE_RANGE;
        if (tunnel.inside.visible) near = tunnel;
      }
      // They are kilometres apart, so the shaders never need more than this one's two bores.
      setTunnelUniforms(near?.uniforms ?? NO_TUNNEL);
      if (near) {
        near.rows.forEach((colour, row) => sharedUniforms.uTunnelRowColor.value[row].setRGB(...colour));
        sharedUniforms.uTunnelLampColor.value.setRGB(...near.averageColour);
        sharedUniforms.uTunnelFlicker.value.set(FLICKERING_LAMP, flickerAt(seconds));
      }
      return adaptation.update(position, dt);
    },
  };
}

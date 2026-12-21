import { sharedUniforms } from '../render/sharedLighting.js';
import { TUNNEL_LIGHTING, archHeightAt, describeTunnel } from '../render/tunnelGlsl.js';
import { createTunnelAdaptation, setTunnelUniforms } from './tunnel.js';

/**
 * Covered stretches of the freeway: a concrete box with tiled walls and two rows of sodium strip
 * lamps. The light inside is the same analytic model as the mountain tunnel's (tunnelGlsl.js).
 * It assumes a straight tube, so they sit on the straightest parts of the loop, clear of exits.
 */
export const FREEWAY_TUNNELS = Object.freeze(
  [[2010, 2560], [7830, 8390], [17090, 17645], [26070, 26630]].map(([start, end]) => Object.freeze({ start, end })),
);
const PROFILE = Object.freeze({ halfWidth: 11.1, height: 6.9 });
const LAMP_LATERAL = 5.55;
const LAMP_HEIGHT = archHeightAt(LAMP_LATERAL, PROFILE.halfWidth, PROFILE.height) - TUNNEL_LIGHTING.lampDrop;
/** Deep sodium amber, as in the older city tunnels; brighter than the LED rows for the wider road. */
const LAMP_COLOR = [1.75, 0.98, 0.36];
const BAY = 8;
/** Beyond this from the camera a tunnel's interior is too small to see. */
const LIT_RANGE = 1500;

/** Scenery styles of roadside.js. */
const CONCRETE = 0;
const ALWAYS_LIT = 4;

/** The tunnel at station s, or within `margin` metres of it. */
export function tunnelNear(s, margin = 0) {
  return FREEWAY_TUNNELS.find(({ start, end }) => s >= start - margin && s <= end + margin);
}

function buildTunnel({ start, end }, block) {
  const wall = 0x8b867b;
  const tile = 0xd9ceb4;
  const dark = 0x3b3a38;
  const bays = Math.ceil((end - start) / BAY);
  const depth = (end - start) / bays;
  for (let i = 0; i < bays; i++) {
    const s = start + (i + 0.5) * depth;
    for (const side of [-1, 1]) {
      block(s, side * 11.6, 3.5, 0.8, 8, depth + 0.1, wall);
      // Tiled dado: a gap at every bay and a dark course along the top.
      block(s, side * 11.17, 2.55, 0.08, 2.7, depth - 0.07, tile);
      block(s, side * 11.15, 4.02, 0.14, 0.2, depth + 0.02, dark);
      block(s, side * 11.1, 4.45, 0.26, 0.09, depth + 0.02, dark);
      block(s, side * LAMP_LATERAL, LAMP_HEIGHT + 0.12, 0.62, 0.12, depth * 0.72, dark);
      block(s, side * LAMP_LATERAL, LAMP_HEIGHT + 0.04, 0.4, 0.06, depth * 0.7, 0xff9330, ALWAYS_LIT);
    }
    block(s, 0, 7.3, 24, 0.8, depth + 0.1, dark);
    if (i % 2 === 0) block(s, 0, 6.72, 22.4, 0.42, 0.6, wall);
    if (i % 6 === 3) {
      const side = i % 12 === 3 ? -1 : 1;
      block(s, side * 11.06, 2.9, 0.06, 0.42, 1.1, 0x128a48, ALWAYS_LIT);
    }
    // Jet fans hang in pairs between the lamp rows.
    if (i % 10 === 5) for (const x of [-1.1, 1.1]) block(s, x, 6.05, 0.95, 0.85, 3.4, 0x6d7174);
  }
  for (const [s, out] of [[start, -1], [end, 1]]) {
    for (const side of [-1, 1]) block(s + out * 0.5, side * 12.35, 4.6, 2.5, 10.4, 1.8, wall);
    block(s + out * 0.5, 0, 8.55, 27.2, 3.1, 1.8, wall);
    block(s + out * 0.5, 0, 10.2, 27.8, 0.35, 2.3, tile);
    block(s + out * 1.45, 0, 7.13, 21.8, 0.1, 0.12, 0xff9330, ALWAYS_LIT);
  }
}

/** Builds the tunnels with `block` (see houston.js) and returns the world's `tunnel` interface. */
export function createFreewayTunnels(track, block) {
  for (const tunnel of FREEWAY_TUNNELS) buildTunnel(tunnel, block);
  const described = FREEWAY_TUNNELS.map(({ start, end }) => {
    const pose = (s) => track.lanePose(s, 0);
    return describeTunnel({ from: pose(start), to: pose(end), profile: PROFILE });
  });
  sharedUniforms.uTunnelLampLateral.value = LAMP_LATERAL;
  sharedUniforms.uTunnelLampColor.value.setRGB(...LAMP_COLOR);

  const distanceTo = (tunnel, { x, z }) => {
    const middle = tunnel.length / 2;
    return Math.hypot(x - tunnel.from.x - tunnel.axisX * middle, z - tunnel.from.z - tunnel.axisZ * middle);
  };
  const adaptation = createTunnelAdaptation(described);
  return {
    tunnelFactorAt: adaptation.tunnelFactorAt,
    /** Only the nearest tunnel is ever in view, so the shaders are given just that one. */
    update(position, dt) {
      const near = described.filter((tunnel) => distanceTo(tunnel, position) < LIT_RANGE);
      near.sort((a, b) => distanceTo(a, position) - distanceTo(b, position));
      setTunnelUniforms(near.slice(0, 1));
      return adaptation.update(position, dt);
    },
  };
}

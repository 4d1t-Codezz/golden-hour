import * as THREE from 'three';

/**
 * Light inside road tunnels, shared by every material through LIGHTING_GLSL.
 *
 * The shadow atlas only covers the ground around the car near sea level and the terrain does not
 * cast into it, so a tunnel cannot rely on it to block the sun. Instead each tunnel is described
 * analytically (a straight tube between two portals) and every shading point asks:
 *   - can the sun reach me through a portal? (a ray test against the portal opening)
 *   - how much sky do I see? (falls off with depth from the nearer portal)
 *   - how much light do the ceiling lamps give me? (the nearest lamps of both rows, inverse square)
 *
 * The JS functions at the bottom are exact twins of the GLSL, for the CPU (audio reverb, camera
 * exposure) and for the tests.
 */

export const MAX_TUNNELS = 2;

/**
 * Lighting design of the tube. Lamps hang in two rows either side of the crown. The colour is a
 * cool-white LED rather than sodium amber: amber light on the pale panels tinted the whole tube
 * sepia, which read as a colour filter rather than as light, and the cool interior sets off the
 * warm golden-hour daylight glowing at the exit.
 */
export const TUNNEL_LIGHTING = Object.freeze({
  // Sky light seen from inside halves this many metres in from the portal.
  skyFalloff: 7,
  lampSpacing: 9,
  lampRowLateral: 2.4,
  // Below the arch at the row's lateral position.
  lampDrop: 0.35,
  // Radiant intensity (scene-linear units * m^2): a pool of about 0.7 on the road under a lamp,
  // kept well below the daylight outside so the tube reads dark and the exit glows.
  lampIntensity: 30,
  // Exponent of the luminaires' downward beam: light pools on the road and scallops the walls,
  // and the vault over the lamps stays dark.
  beamPower: 3,
  // Light bounced off the walls and road, everywhere inside.
  bounce: 0.06,
  // Every so often a lamp has aged: this share of them, down to this power.
  weakShare: 0.06,
  weakPower: 0.4,
  // By day the lamps near the mouths burn brighter by this factor, falling off over so many metres,
  // so that drivers coming out of the sun can see into the tunnel.
  threshold: 1.6,
  thresholdLength: 28,
  lampColor: Object.freeze([0.82, 0.9, 1.0]),
  // The soft fringe (metres) around the tube where points still count as inside.
  fringe: 1.0,
});

/** The tube's arch: vertical walls up to half the height, then an elliptical vault. */
export function archHeightAt(lateral, halfWidth, height) {
  const springing = height * 0.5;
  const x = Math.min(Math.abs(lateral) / halfWidth, 1);
  return springing + (height - springing) * Math.sqrt(1 - x * x);
}

/**
 * Shared uniforms. sharedLighting spreads these into sharedUniforms so every material sees the
 * same objects; createTunnel() fills them in.
 */
export const tunnelUniforms = {
  uTunnelCount: { value: 0 },
  // xyz: portal centre at road level where the tube starts; w: inner half width.
  uTunnelFrom: { value: [new THREE.Vector4(), new THREE.Vector4()] },
  // x, y: unit axis in xz; z: length (m); w: road grade (rise per metre along the axis).
  uTunnelAxis: { value: [new THREE.Vector4(), new THREE.Vector4()] },
  // x: inner height to the crown.
  uTunnelHeight: { value: [0, 0] },
  uTunnelLampColor: { value: new THREE.Color(...TUNNEL_LIGHTING.lampColor) },
  // Colours of the left-hand and right-hand rows; uTunnelLampColor is their average.
  uTunnelRowColor: { value: [0, 1].map(() => new THREE.Color(...TUNNEL_LIGHTING.lampColor)) },
  // The one lamp with a bad tube: its number (see tunnelLampPower) and its power at the moment.
  uTunnelFlicker: { value: new THREE.Vector2(-1, 1) },
  // Distance (m) of each lamp row from the centre line; wide freeway tubes hang them further out.
  uTunnelLampLateral: { value: TUNNEL_LIGHTING.lampRowLateral },
};

/**
 * Inserted into LIGHTING_GLSL after ambientLight() (it needs uSunDir and the ambient terms).
 */
export const TUNNEL_GLSL = /* glsl */ `
#define MAX_TUNNELS ${MAX_TUNNELS}
uniform int uTunnelCount;
uniform vec4 uTunnelFrom[MAX_TUNNELS];
uniform vec4 uTunnelAxis[MAX_TUNNELS];
uniform float uTunnelHeight[MAX_TUNNELS];
uniform vec3 uTunnelLampColor;
uniform vec3 uTunnelRowColor[2];
uniform vec2 uTunnelFlicker;
uniform float uTunnelLampLateral;

const float TUNNEL_SKY_FALLOFF = ${TUNNEL_LIGHTING.skyFalloff.toFixed(3)};
const float TUNNEL_LAMP_SPACING = ${TUNNEL_LIGHTING.lampSpacing.toFixed(3)};
const float TUNNEL_LAMP_DROP = ${TUNNEL_LIGHTING.lampDrop.toFixed(3)};
const float TUNNEL_LAMP_INTENSITY = ${TUNNEL_LIGHTING.lampIntensity.toFixed(3)};
const float TUNNEL_BOUNCE = ${TUNNEL_LIGHTING.bounce.toFixed(4)};
const float TUNNEL_BEAM_POWER = ${TUNNEL_LIGHTING.beamPower.toFixed(3)};
const float TUNNEL_FRINGE = ${TUNNEL_LIGHTING.fringe.toFixed(3)};

// Point in tunnel i's frame: x metres along from the first portal, y lateral (+ right of travel),
// z height above the road line. The weight is 1 inside the tube (walls and vault included), 0
// outside it, with a thin soft fringe so surfaces on the tube boundary count as inside.
vec4 tunnelFrame(int i, vec3 p, out float weight) {
  vec4 from = uTunnelFrom[i];
  vec4 axis = uTunnelAxis[i];
  vec2 d = p.xz - from.xz;
  float along = dot(d, axis.xy);
  float lateral = d.y * axis.x - d.x * axis.y;
  float height = p.y - (from.y + axis.w * clamp(along, 0.0, axis.z));
  float tubeHeight = uTunnelHeight[i];
  weight = step(0.0, along) * step(along, axis.z)
    * (1.0 - smoothstep(from.w + 0.5, from.w + 0.5 + TUNNEL_FRINGE, abs(lateral)))
    * (1.0 - smoothstep(tubeHeight + 0.5, tubeHeight + 0.5 + TUNNEL_FRINGE, height))
    * smoothstep(-3.0, -2.0, height);
  return vec4(along, lateral, height, float(i));
}

// The tunnel whose tube contains p (weight 0 when none does).
vec4 tunnelAt(vec3 p, out float weight) {
  weight = 0.0;
  vec4 best = vec4(0.0);
  for (int i = 0; i < MAX_TUNNELS; i++) {
    if (i >= uTunnelCount) break;
    float w;
    vec4 local = tunnelFrame(i, p, w);
    if (w > weight) {
      weight = w;
      best = local;
    }
  }
  return best;
}

// Signed distance (m, + inside) from the portal opening's edge in the portal plane.
float tunnelOpeningMargin(float lateral, float height, float halfWidth, float tubeHeight) {
  float springing = tubeHeight * 0.5;
  float walls = halfWidth - abs(lateral);
  float vault = height <= springing
    ? walls
    : (1.0 - length(vec2(lateral / halfWidth, (height - springing) / (tubeHeight - springing)))) * (tubeHeight - springing);
  return min(min(walls, vault), height + 0.5);
}

// 1 where the sun reaches p, 0 where the tube blocks it: the sun ray is followed to the portal
// plane it heads for and must pass through the opening there.
float tunnelSunVisibility(vec3 p) {
  float weight;
  vec4 local = tunnelAt(p, weight);
  if (weight <= 0.0) return 1.0;
  int i = int(local.w + 0.5);
  vec4 axis = uTunnelAxis[i];
  float sunAlong = dot(uSunDir.xz, axis.xy);
  float sunLateral = uSunDir.z * axis.x - uSunDir.x * axis.y;
  float lit = 0.0;
  if (abs(sunAlong) > 1e-3) {
    float run = sunAlong > 0.0 ? axis.z - local.x : -local.x;
    float travel = run / sunAlong;
    float exitLateral = local.y + sunLateral * travel;
    float exitHeight = local.z + uSunDir.y * travel - axis.w * run;
    lit = smoothstep(-0.3, 0.3, tunnelOpeningMargin(exitLateral, exitHeight, uTunnelFrom[i].w, uTunnelHeight[i]));
  }
  return mix(1.0, lit, weight);
}

float tunnelSkyFromDepth(float depth) {
  float x = max(depth, 0.0) / TUNNEL_SKY_FALLOFF;
  return 1.0 / (1.0 + x * x);
}

// Share of the open sky p still sees: 1 outside, falling off with depth from the nearer portal.
float tunnelSkyVisibility(vec3 p) {
  float weight;
  vec4 local = tunnelAt(p, weight);
  if (weight <= 0.0) return 1.0;
  float depth = min(local.x, uTunnelAxis[int(local.w + 0.5)].z - local.x);
  return mix(1.0, tunnelSkyFromDepth(depth), weight);
}

// Power of lamp k of a row (0 left, 1 right), counted from the first portal.
float tunnelLampPower(float k, int row) {
  float lamp = 2.0 * k + float(row);
  if (abs(lamp - uTunnelFlicker.x) < 0.5) return uTunnelFlicker.y;
  return fract(lamp * 0.7548777) < ${TUNNEL_LIGHTING.weakShare.toFixed(3)} ? ${TUNNEL_LIGHTING.weakPower.toFixed(3)} : 1.0;
}

// How much brighter the lamps burn this far from the nearer portal.
float tunnelLampBoost(float depth) {
  return 1.0 + ${TUNNEL_LIGHTING.threshold.toFixed(3)} * (1.0 - uNight) * exp(-max(depth, 0.0) / ${TUNNEL_LIGHTING.thresholdLength.toFixed(1)});
}

// Irradiance from the nearest ceiling lamps of both rows plus the even bounce off the walls.
vec3 tunnelLampLight(vec3 p, vec3 n) {
  float weight;
  vec4 local = tunnelAt(p, weight);
  if (weight <= 0.0) return vec3(0.0);
  int i = int(local.w + 0.5);
  vec4 axis = uTunnelAxis[i];
  float halfWidth = uTunnelFrom[i].w;
  float tubeHeight = uTunnelHeight[i];
  // The normal in the tunnel frame (along, lateral, up).
  vec3 nl = vec3(dot(n.xz, axis.xy), n.z * axis.x - n.x * axis.y, n.y);
  float x = uTunnelLampLateral / halfWidth;
  float mount = tubeHeight * 0.5 + tubeHeight * 0.5 * sqrt(1.0 - x * x) - TUNNEL_LAMP_DROP;
  float k = floor(local.x / TUNNEL_LAMP_SPACING - 0.5);
  vec3 sum = vec3(0.0);
  for (int j = 0; j < 3; j++) {
    float lampAlong = (k + float(j) + 0.5) * TUNNEL_LAMP_SPACING;
    if (lampAlong < 0.0 || lampAlong > axis.z) continue;
    for (int row = 0; row < 2; row++) {
      vec3 toLamp = vec3(lampAlong - local.x, (row == 1 ? uTunnelLampLateral : -uTunnelLampLateral) - local.y, mount - local.z);
      float distSq = dot(toLamp, toLamp);
      vec3 dir = toLamp * inversesqrt(distSq);
      // Downward-beam luminaires: little light goes sideways and none up onto the vault.
      float beam = pow(max(dir.z, 0.0), TUNNEL_BEAM_POWER);
      sum += uTunnelRowColor[row] * (max(dot(nl, dir), 0.0) * beam / (distSq + 0.6) * tunnelLampPower(k + float(j), row));
    }
  }
  float boost = tunnelLampBoost(min(local.x, axis.z - local.x));
  return (TUNNEL_LAMP_INTENSITY * sum + uTunnelLampColor * TUNNEL_BOUNCE) * boost * weight;
}

// Sky ambient dimmed inside tunnels, plus the tunnel lamps.
vec3 ambientLightAt(vec3 n, vec3 worldPos) {
  return ambientLight(n) * tunnelSkyVisibility(worldPos) + tunnelLampLight(worldPos, n);
}

// The haze in front of a point is sunlit air only where the ray runs outside; a ray from a camera
// inside the tube to a wall inside it crosses dim, lamp-lit air.
vec3 tunnelAir(vec3 air, vec3 worldPos) {
  if (uTunnelCount == 0) return air;
  float open = max(tunnelSkyVisibility(worldPos), tunnelSkyVisibility(cameraPosition));
  return mix(uTunnelLampColor * 0.04, air, open);
}
`;

// ---- CPU twins ---------------------------------------------------------------------------------

function smoothstep(edge0, edge1, x) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * Plain description of a tunnel for the lighting: portal `from` {x, y, z}, unit axis in xz,
 * length, grade, inner half width and height.
 */
export function describeTunnel({ from, to, profile }) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  return {
    from: { x: from.x, y: from.y, z: from.z },
    axisX: dx / length,
    axisZ: dz / length,
    length,
    grade: (to.y - from.y) / length,
    halfWidth: profile.halfWidth,
    height: profile.height,
  };
}

/** Tunnel-frame coordinates and inside weight of (x, y, z); see tunnelFrame() in the GLSL. */
export function tunnelFrameAt(tunnel, x, y, z) {
  const dx = x - tunnel.from.x;
  const dz = z - tunnel.from.z;
  const along = dx * tunnel.axisX + dz * tunnel.axisZ;
  const lateral = dz * tunnel.axisX - dx * tunnel.axisZ;
  const height = y - (tunnel.from.y + tunnel.grade * Math.min(Math.max(along, 0), tunnel.length));
  const fringe = TUNNEL_LIGHTING.fringe;
  const inRange = along >= 0 && along <= tunnel.length ? 1 : 0;
  const weight =
    inRange *
    (1 - smoothstep(tunnel.halfWidth + 0.5, tunnel.halfWidth + 0.5 + fringe, Math.abs(lateral))) *
    (1 - smoothstep(tunnel.height + 0.5, tunnel.height + 0.5 + fringe, height)) *
    smoothstep(-3, -2, height);
  return { along, lateral, height, weight };
}

export function skyFromDepth(depth) {
  const x = Math.max(depth, 0) / TUNNEL_LIGHTING.skyFalloff;
  return 1 / (1 + x * x);
}

/** Share of the open sky seen from (x, y, z), 1 outside every tunnel. */
export function tunnelSkyVisibility(tunnels, x, y, z) {
  let best = { weight: 0 };
  let bestTunnel = null;
  for (const tunnel of tunnels) {
    const frame = tunnelFrameAt(tunnel, x, y, z);
    if (frame.weight > best.weight) {
      best = frame;
      bestTunnel = tunnel;
    }
  }
  if (!bestTunnel) return 1;
  const depth = Math.min(best.along, bestTunnel.length - best.along);
  return 1 + (skyFromDepth(depth) - 1) * best.weight;
}

/** Margin of a point in the portal plane from the opening's edge; see the GLSL. */
export function openingMargin(lateral, height, halfWidth, tubeHeight) {
  const springing = tubeHeight * 0.5;
  const walls = halfWidth - Math.abs(lateral);
  const vault =
    height <= springing
      ? walls
      : (1 - Math.hypot(lateral / halfWidth, (height - springing) / (tubeHeight - springing))) * (tubeHeight - springing);
  return Math.min(walls, vault, height + 0.5);
}

/** Whether the sun (unit vector {x, y, z}) reaches (x, y, z): 1 lit, 0 blocked by a tube. */
export function tunnelSunVisibility(tunnels, sunDir, x, y, z) {
  let visibility = 1;
  for (const tunnel of tunnels) {
    const frame = tunnelFrameAt(tunnel, x, y, z);
    if (frame.weight <= 0) continue;
    const sunAlong = sunDir.x * tunnel.axisX + sunDir.z * tunnel.axisZ;
    const sunLateral = sunDir.z * tunnel.axisX - sunDir.x * tunnel.axisZ;
    let lit = 0;
    if (Math.abs(sunAlong) > 1e-3) {
      const run = sunAlong > 0 ? tunnel.length - frame.along : -frame.along;
      const travel = run / sunAlong;
      const exitLateral = frame.lateral + sunLateral * travel;
      const exitHeight = frame.height + sunDir.y * travel - tunnel.grade * run;
      lit = smoothstep(-0.3, 0.3, openingMargin(exitLateral, exitHeight, tunnel.halfWidth, tunnel.height));
    }
    visibility = Math.min(visibility, 1 + (lit - 1) * frame.weight);
  }
  return visibility;
}

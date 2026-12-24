/** In place of a lamp row (LAMP_ROW in nightLights.js) where none hangs. */
export const NO_LAMPS = -1;

/** The lamps whose reflections stand out most are about this far beyond the asphalt that mirrors them. */
const BEND_REACH = 130;

/**
 * Mean curvature of the centreline over the stretch ahead of sample `i` and over the one behind it,
 * positive to the right of travel: at a distance d the road has moved sideways by half of it times d^2.
 */
export function roadBend({ count, samplesXZ, tangentsXZ, spacing }, i) {
  const steps = Math.round(BEND_REACH / spacing);
  const [tx, tz] = [tangentsXZ[i * 2], tangentsXZ[i * 2 + 1]];
  return [steps, -steps].map((offset) => {
    const j = (i + offset + count) % count;
    const dx = samplesXZ[j * 2] - samplesXZ[i * 2];
    const dz = samplesXZ[j * 2 + 1] - samplesXZ[i * 2 + 1];
    return (2 * (dz * tx - dx * tz)) / (offset * spacing) ** 2;
  });
}

/**
 * Street lamps mirrored in asphalt, for the fragment shaders of roads. Rough tarmac smears each one into
 * a long streak toward the camera, which a blurred planar mirror is far too soft to show. Needs
 * LIGHTING_GLSL.
 */
export const LAMP_STREAKS_GLSL = /* glsl */ `
const float PI = 3.14159265;
const int LAMPS_AHEAD = 5;
// Tunnel strip lamps are nearly continuous; sampled this far apart their streaks run together.
const float STRIP_SPACING = 17.0;
const int TUNNEL_STRIP = -2;

// A pair of rows: metres from lamp to lamp, from the middle between the rows to either one, and above
// the road; and which rows of street lamps they are, left and right.
struct LampRows { float spacing, lateral, height; ivec2 row; };

// The two rows beyond a point of the road, which lies at.x metres right of the middle between them and
// at station at.y. travel and bend describe the road there; see roadBend().
vec3 lampStreaks(LampRows rows, vec2 travel, vec2 bend, vec3 n, vec3 viewDir, vec2 at, float roughness, float f0) {
  vec2 right = vec2(-travel.y, travel.x);
  float heading = dot(viewDir.xz, travel) > 0.0 ? -1.0 : 1.0;
  float toNext = rows.spacing - mod(at.y * heading, rows.spacing);
  float swerve = 0.5 * (heading > 0.0 ? bend.x : bend.y);
  float a2 = roughness * roughness * roughness * roughness;
  float ndv = max(dot(n, viewDir), 0.02);
  float sum = 0.0;
  vec3 light = vec3(0.0);
  for (int k = 0; k < LAMPS_AHEAD; k++) {
    float reach = heading * (toNext + rows.spacing * float(k));
    for (int side = 0; side < 2; side++) {
      int row = rows.row[side];
      if (row == ${NO_LAMPS} || (row != TUNNEL_STRIP && !lampHangs(at.y + reach, row))) continue;
      vec2 flatOffset = travel * reach + right * (float(2 * side - 1) * rows.lateral - at.x + swerve * reach * reach);
      vec3 toLamp = vec3(flatOffset.x, rows.height, flatOffset.y);
      float distanceSquared = dot(toLamp, toLamp);
      vec3 l = toLamp / sqrt(distanceSquared);
      vec3 h = normalize(l + viewDir);
      float ndh = max(dot(n, h), 0.0);
      float d = ndh * ndh * (a2 - 1.0) + 1.0;
      float ndl = max(dot(n, l), 0.0);
      float grazing = 1.0 - max(dot(h, viewDir), 0.0);
      float fresnel = f0 + (1.0 - f0) * grazing * grazing * grazing * grazing * grazing;
      float streak = a2 / (PI * d * d) * fresnel * ndl / (4.0 * max(ndl, ndv) * ndv + 0.02) * 46.0 / (distanceSquared + 300.0);
      sum += streak;
      light += (row == TUNNEL_STRIP ? uTunnelLampColor * 0.55 : streetLamp(at.y + reach, row)) * streak;
    }
  }
  return light / (1.0 + 2.2 * sum);
}
`;

import { LAMP_ROW, LANTERN_BEAM_GLSL, MEDIAN_POSTS, ONCOMING_LAMPS, STREET_LAMPS } from '../render/nightLights.js';

/**
 * Brightness of the pools of light, as irradiance over pi times the square of the distance: about 0.8
 * on the road below a lamp and a twentieth of that midway to the next. Kept apart from the lamps'
 * strength on car paint (STREET_LAMPS.intensity), so that tuning one leaves the other alone.
 */
export const POOL_STRENGTH = 130;

/**
 * Light of the street lamps on anything beside or on the freeway. Needs LIGHTING_GLSL.
 * Positions and normals are in the road's own frame: metres right of the centre line, above the road
 * and along the loop.
 */
export const STREET_LIGHT_GLSL = /* glsl */ `
const float LAMP_SPACING = ${STREET_LAMPS.spacing.toFixed(1)};
const float LAMP_LATERAL = ${STREET_LAMPS.lateral.toFixed(2)};
const float LAMP_HEIGHT = ${STREET_LAMPS.height.toFixed(2)};
const float MEDIAN_POSTS = ${MEDIAN_POSTS.toFixed(2)};
const float ONCOMING_LAMPS = ${ONCOMING_LAMPS.toFixed(2)};
const float POOL_STRENGTH = ${POOL_STRENGTH.toFixed(1)};
${LANTERN_BEAM_GLSL}
// Light of one lantern on a surface.
float lanternLight(vec3 toLamp, vec3 n) {
  float distanceSquared = dot(toLamp, toLamp);
  float perMetre = inversesqrt(distanceSquared);
  return POOL_STRENGTH / (distanceSquared + 30.0) * lanternBeam(toLamp.y * perMetre) * max(dot(n, toLamp), 0.0) * perMetre;
}

// The right-hand row moves out by exitWidth where a ramp runs beside the road.
vec3 streetLight(vec3 at, vec3 n, float exitWidth) {
  if (uNight <= 0.0) return vec3(0.0);
  float past = mod(at.z, LAMP_SPACING);
  // Only what lies beyond the median gets light from its posts' second arms; a shield cuts it off.
  float beyondMedian = 1.0 - smoothstep(ONCOMING_LAMPS, MEDIAN_POSTS, at.x);
  vec3 light = vec3(0.0);
  // The lamps just behind and just ahead; the next ones are beyond the reach of their beams.
  for (float ahead = 0.0; ahead < 1.5; ahead++) {
    vec3 toLamp = vec3(-LAMP_LATERAL - at.x, LAMP_HEIGHT - at.y, ahead * LAMP_SPACING - past);
    float station = at.z - past + ahead * LAMP_SPACING;
    if (lampHangs(station, ${LAMP_ROW.RIGHT})) {
      light += streetLamp(station, ${LAMP_ROW.RIGHT}) * lanternLight(vec3(LAMP_LATERAL + exitWidth - at.x, toLamp.yz), n);
      continue;
    }
    light += streetLamp(station, ${LAMP_ROW.LEFT}) * lanternLight(toLamp, n);
    if (beyondMedian > 0.0) light += streetLamp(station, ${LAMP_ROW.ONCOMING}) * beyondMedian * lanternLight(vec3(ONCOMING_LAMPS - at.x, toLamp.yz), n);
  }
  return light * uNight;
}
`;

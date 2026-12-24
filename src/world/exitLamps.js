import { LAMP_ROW, STREET_LAMPS, lampHangs } from '../render/nightLights.js';
import { exitAt, exitWidthAt, frontageAt } from './houstonExits.js';

/** Metres before and after an exit over which the frontage road has street lamps of its own. */
const MARGIN = 60;
/** Metres from the frontage road's kerb to their posts, on the pavement beside it. */
export const SIDE_POSTS = 0.95;

const { spacing, lateral, arm } = STREET_LAMPS;

/** A measure of single lamps, blended from each lamp to the next so that light has no seams. */
function betweenLamps(s, measure) {
  const before = Math.floor(s / spacing) * spacing;
  const share = (s - before) / spacing;
  return measure(before) * (1 - share) + measure(before + spacing) * share;
}

/** How far the freeway's right-hand lamps are moved out by a ramp, for streetLight(). */
export const lampShiftAt = (s) => betweenLamps(s, exitWidthAt);

const byAnExit = (s) => exitAt(s, MARGIN) !== undefined;

/** Whether the frontage road has a lamp of its own at a lamp's station: beside each one on the freeway's right. */
export const hasSideLamp = (s) => byAnExit(s) && lampHangs(s, LAMP_ROW.RIGHT);

/** [metres right of the centre line, strength] of the frontage road's lamps, for sideLampLight(). */
export const sideLampAt = (s) => [frontageAt(s)[1] + SIDE_POSTS - arm, betweenLamps(s, (lamp) => Number(byAnExit(lamp)))];

/** The lateral that lampPost parts count from, so that a side lamp's lens finds its light. */
export const SIDE_LAMP_LATERAL = lateral + arm;

/** Light of the frontage road's own lamps, in the frame of streetLight(). Needs STREET_LIGHT_GLSL. */
export const SIDE_LAMP_GLSL = /* glsl */ `
vec3 sideLampLight(vec3 at, vec3 n, vec2 lamp) {
  if (uNight <= 0.0 || lamp.y <= 0.0) return vec3(0.0);
  float past = mod(at.z, LAMP_SPACING);
  vec3 light = vec3(0.0);
  for (float ahead = 0.0; ahead < 1.5; ahead++) {
    float along = ahead * LAMP_SPACING - past;
    light += streetLamp(at.z + along, ${LAMP_ROW.RIGHT}) * lanternLight(vec3(lamp.x - at.x, LAMP_HEIGHT - at.y, along), n);
  }
  return light * lamp.y * uNight;
}
`;

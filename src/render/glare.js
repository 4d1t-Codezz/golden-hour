/** Scene radiance of 1 cd/m²: the lamp-lit road has some 0.7 cd/m² and 0.077 here. */
export const RADIANCE_PER_NIT = 0.11;

/**
 * Glare around a lamp, in cd/m² per candela at 1 m from it. By the Stiles-Holladay formula, 10 times
 * the illuminance at the eye over the angle in degrees squared, the distance cancels out: a lamp's
 * glare keeps its size in metres. A camera lens scatters less than the eye.
 */
export const LENS_GLARE = (10 / (180 / Math.PI) ** 2) * 0.7;

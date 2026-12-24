/** How the air near the ground scatters light, shared by the sun's beams and the lamps'. */

export const VOLUMETRIC = Object.freeze({
  // The shadow atlas covers ~90 m around a point 25 m ahead of the car; beams are only resolved
  // inside it. Beyond, the ordinary height fog carries the haze.
  maxDistance: 110,
  steps: 20,
  // Scattering coefficient per metre: clear forest air with a little haze, enough to show beams
  // without veiling the whole corridor.
  scattering: 1 / 240,
  // Extinction includes absorption by the same haze.
  extinction: 1 / 140,
  // Forward-scattering haze plus an isotropic share, so beams are clearly brightest toward the
  // sun but still visible when it is to the side.
  anisotropy: 0.6,
  forwardShare: 0.75,
  // Air above the camera thins quickly: beams belong in the space under the canopy, and dense
  // lit air above the crowns would wash the sky glow into a flat sheet.
  heightFalloffMetres: 22,
  // Visibility assumed where the atlas has no data (beyond the window): partly lit air.
  outsideVisibility: 0.35,
  historyWeight: 0.9,
});

/** Henyey-Greenstein phase function (per steradian). JS twin of the GLSL below. */
export function henyeyGreenstein(cosTheta, g) {
  const g2 = g * g;
  return (1 - g2) / (4 * Math.PI * (1 + g2 - 2 * g * cosTheta) ** 1.5);
}

export const PHASE_GLSL = /* glsl */ `
float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.5663706 * pow(1.0 + g2 - 2.0 * g * cosTheta, 1.5));
}
// Hazy air by VOLUMETRIC: most of the light goes on nearly straight, the rest anywhere.
float scatteringPhase(float cosTheta) {
  return mix(1.0 / 12.5663706, henyeyGreenstein(cosTheta, ${VOLUMETRIC.anisotropy.toFixed(3)}), ${VOLUMETRIC.forwardShare.toFixed(3)});
}
`;

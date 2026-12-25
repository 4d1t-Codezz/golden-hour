import { sharedUniforms as light } from './sharedLighting.js';

// Apply before the cloud bake, terrain lighting and shadow atlas are created.
export function setWeather(preset, freeway) {
  if (!freeway) {
    light.uSunDir.value.set(-.59,.46,-.64).normalize();
    light.uSunColor.value.setRGB(2.84, 2.55, 2.18);
    light.uCloudCoverage.value=.36;
    light.uSkyAmbient.value.setRGB(.21, .265, .351);
    light.uGroundAmbient.value.setRGB(.13, .139, .115);
    light.uFogColor.value.setRGB(.275, .356, .46);
    light.uFogDensity.value = 1/2300;
  }
  if (preset === 'sunset') {
    light.uSunDir.value.set(-0.94, 0.145, 0.31).normalize();
    light.uSunColor.value.setRGB(3.65, 2.35, 1.55);
    light.uSkyAmbient.value.setRGB(0.175, 0.198, 0.3);
    light.uFogColor.value.setRGB(0.355, 0.267, 0.25);
    light.uFogDensity.value = 1 / 1450;
    light.uCloudCoverage.value = 0.53;
  } else if (preset === 'mist') {
    light.uSunColor.value.setRGB(0.62, 0.61, 0.57);
    light.uSkyAmbient.value.setRGB(0.36, 0.426, 0.49);
    light.uFogColor.value.setRGB(0.395, 0.46, 0.51);
    light.uFogDensity.value = 1 / 420;
    light.uCloudCoverage.value = 0.82;
    light.uWetness.value = 1;
  } else if (freeway) {
    light.uSunDir.value.set(-0.84, 0.35, 0.46).normalize();
    light.uFogDensity.value = 1 / 2450;
  }
}

/**
 * The photographed dusk sky (assets/surfaces/belfast-sunset.jpg) as the sky shader shows it.
 * `meanRadiance` is measured from the file: the cosine-weighted mean over the upper half, which is
 * what the photo lights a horizontal surface with. The tints are the exposure it is shown at.
 */
export const DUSK_PHOTO = Object.freeze({
  meanRadiance: Object.freeze([0.306, 0.309, 0.445]),
  // Less blue than the photo and more green than red: anything less turned the sky, and with it the
  // whole street, purple.
  duskTint: Object.freeze([0.84, 0.92, 0.72]),
  nightTint: Object.freeze([0.0035, 0.0065, 0.0135]),
  // Share of the photo in the sky at full dusk; the rest is the analytic atmosphere.
  share: 0.91,
});

// Sunlight above the air and how much of it each unit of air mass takes away: blue first, so the
// low sun turns gold and then red by itself. The balance is that of a camera set to daylight: white
// things in the noon sun come out white, not cream.
const SUN_ABOVE_AIR = [3.2, 3.15, 3.32];
const AIR_EXTINCTION = [0.1, 0.17, 0.31];
const MOON = [0.01, 0.013, 0.023];
// Mean radiance of the clear daytime sky as sky.js draws it, broken cloud included.
const DAY_SKY = [0.23, 0.29, 0.43];
const DAY_ZENITH = [0.13, 0.25, 0.52];
const DAY_UPPER_SKY = [0.24, 0.37, 0.64];
// Light spilled into the night air by the city: cool from above, and warm from below, where it
// comes off lamp-lit road.
const CITY_SKY_GLOW = [0.019, 0.021, 0.0275];
const CITY_GROUND_GLOW = [0.018, 0.0165, 0.0149];
// Mean reflectance of asphalt, concrete and dry verge: what the ground throws back up.
const GROUND_ALBEDO = [0.13, 0.12, 0.095];
const DAY_HAZE = [0.4, 0.48, 0.6];
const DUSK_HAZE = [0.24, 0.195, 0.165];
const NIGHT_HAZE = [0.004, 0.0045, 0.007];
// Low cloud throws the lamp light of the city back down, onto surfaces and into the haze.
const CITY_GLOW_FROM_CLOUD = [0.0135, 0.011, 0.008];
// Rain and mist fade the distance to the cloud near the horizon, which is darker than overhead.
const OVERCAST_HORIZON = 0.75;
// The noon sun stands this far off the vertical (x, z), about 55 degrees up: diagonal to most of
// the loop, so cars and buildings show a lit side and a shaded side instead of a bright top only.
const NOON_LEAN = { x: 0.35, up: 0.82, z: -0.45 };
// The sun stays above the horizon so the shadow atlas always has a valid projection.
const LOWEST_LIGHT = 0.055;
// Once the sun is gone the light climbs to where the moon stands. Left on the horizon it would shine
// along the road and flash off every wall and truck side seen edge-on.
const MOON_HEIGHT = 0.45;

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const smoothstep = (from, to, value) => {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const rgb = (channel) => [0, 1, 2].map(channel);

/** Relative air mass at an elevation given as its sine (Kasten & Young 1989). */
function airMass(sine) {
  const degrees = (Math.asin(sine) * 180) / Math.PI;
  return 1 / (sine + 0.50572 * (degrees + 6.07995) ** -1.6364);
}

const SUNRISE = 6.25;
// Late enough that the default drive at 19:00 still has a low sun: without one nothing casts light or
// shade, and the evening is an even grey.
export const SUNSET = 19.75;

/** Sets the sun, sky, ground, haze and road wetness for an hour of the day and a kind of sky. */
export function houstonLight({ hour, sky }) {
  const phase = ((hour - SUNRISE) * Math.PI) / (SUNSET - SUNRISE);
  const altitude = Math.sin(phase);
  const day = clamp01((altitude + 0.1) * 4.4);
  const rain = sky === 'rain';
  const mist = sky === 'mist';
  const haze = sky === 'haze';
  const cloudiness = rain ? 1 : mist ? 0.9 : haze ? 0.3 : 0;

  // Dawn and sunset line up with the brightest part of the sky photo.
  const lean = Math.max(0, altitude);
  const sun = light.uSunDir.value;
  sun.set(NOON_LEAN.x * lean - 0.18 * Math.cos(phase), NOON_LEAN.up * lean, NOON_LEAN.z * lean - Math.cos(phase)).normalize();
  if (sun.y < LOWEST_LIGHT) sun.setY(LOWEST_LIGHT).normalize();
  const sunHeight = sun.y;

  const sunUp = smoothstep(-0.06, 0.05, altitude) * (rain ? 0.1 : mist ? 0.16 : haze ? 0.81 : 1);
  const air = airMass(sunHeight);
  light.uSunColor.value.setRGB(
    ...rgb((c) => SUN_ABOVE_AIR[c] * Math.exp(-AIR_EXTINCTION[c] * air) * sunUp + MOON[c] * (1 - day)),
  );

  sun.setY(Math.max(sunHeight, MOON_HEIGHT * smoothstep(0.06, 0.28, -altitude))).normalize();

  const twilight = 1 - Math.min(1, Math.abs(altitude) * 4);
  const night = 1 - day * (1 - 0.37 * twilight);
  light.uNight.value = night;
  light.uCloudCoverage.value = rain ? 0.93 : mist ? 0.82 : haze ? 0.52 : 0.33;

  // The dusk photo takes over from the analytic sky as the sun sinks and, once it has set, fades
  // by equal ratios to its night level, as the real sky does.
  const afterglow = 1 - smoothstep(0, 0.45, -altitude);
  const duskTint = rgb((c) => DUSK_PHOTO.duskTint[c] ** afterglow * DUSK_PHOTO.nightTint[c] ** (1 - afterglow));
  const duskPhoto = DUSK_PHOTO.share * (1 - smoothstep(0.09, 0.5, sunHeight)) * (1 - smoothstep(0.45, 0.85, light.uCloudCoverage.value));
  light.uDuskPhoto.value = duskPhoto;
  light.uDuskTint.value.setRGB(...duskTint);

  // Skylight is the mean of what the sky dome shows, so surfaces are lit by the sky behind them.
  const skylight = rgb(
    (c) => DAY_SKY[c] * (1 - night) * (1 - duskPhoto) + DUSK_PHOTO.meanRadiance[c] * duskTint[c] * duskPhoto,
  );
  const grey = 0.2126 * skylight[0] + 0.7152 * skylight[1] + 0.0722 * skylight[2];
  // Cloud scatters the sunlight it stops into an even, nearly white light.
  const overcast = [grey * 1.25, grey * 1.3, grey * 1.38];
  const ambient = rgb((c) => skylight[c] + (overcast[c] - skylight[c]) * cloudiness);
  const cloudGlow = rgb((c) => CITY_GLOW_FROM_CLOUD[c] * cloudiness * night);
  light.uSkyAmbient.value.setRGB(...rgb((c) => ambient[c] + CITY_SKY_GLOW[c] * night + cloudGlow[c]));
  const sunColor = light.uSunColor.value.toArray();
  light.uGroundAmbient.value.setRGB(
    ...rgb((c) => GROUND_ALBEDO[c] * (ambient[c] + sunColor[c] * sun.y) + CITY_GROUND_GLOW[c] * night),
  );

  light.uFogColor.value.setRGB(
    ...rgb((c) => {
      const lit = DAY_HAZE[c] * (1 - night) * (1 - duskPhoto) + ((DUSK_HAZE[c] * duskTint[c]) / DUSK_PHOTO.duskTint[c]) * duskPhoto;
      return lit + (overcast[c] * OVERCAST_HORIZON - lit) * cloudiness + NIGHT_HAZE[c] * night + cloudGlow[c];
    }),
  );
  light.uZenithColor.value.setRGB(...DAY_ZENITH);
  light.uUpperSkyColor.value.setRGB(...DAY_UPPER_SKY);
  // A high sun shines through too little air for beams; all they would do is veil the view in grey.
  light.uSunBeams.value = 1 - smoothstep(0.3, 0.5, sunHeight);
  light.uFogDensity.value = 1 / (rain ? 720 : mist ? 970 : haze ? 1600 : 2350 + day * 1350);
  light.uRain.value = rain ? 1 : 0;
  light.uWetness.value = rain || mist ? 1 : 0;
  light.uPuddles.value = rain || mist ? 0 : 1;
}

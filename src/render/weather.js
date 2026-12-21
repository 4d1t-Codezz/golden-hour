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

// Art-directed 24-hour cycle. Keep the moon above the horizon so the
// shadow atlas has a valid projection during the night as well.
export function houstonLight({ hour, sky }) {
  const phase = ((hour - 6.5) * Math.PI) / 12.5;
  const altitude = Math.sin(phase);
  const day = Math.min(1, Math.max(0, (altitude + 0.1) * 4.4));
  const high = Math.min(1, Math.max(0, altitude * 1.55));
  const rain = sky === 'rain',
    mist = sky === 'mist',
    haze = sky === 'haze';
  // Align the sunset with the brightest part of the cloud panorama.
  light.uSunDir.value.set(-.18*Math.cos(phase), Math.max(.055, .98*altitude), -Math.cos(phase)).normalize();
  light.uSunColor.value
    .setRGB(0.027 + day * 2.64, 0.033 + day * (1.54 + high * .8), 0.058 + day * (1.08 + high * 1.19))
    .multiplyScalar(rain ? 0.1 : mist ? 0.16 : haze ? 0.81 : 1);
  light.uSkyAmbient.value.setRGB(0.029 + day * 0.14, 0.034 + day * 0.19, 0.047 + day * 0.285);
  light.uGroundAmbient.value.setRGB(0.022 + 0.115 * day, 0.023 + 0.104 * day, 0.027 + 0.04 * day);
  const twilight = 1 - Math.min(1, Math.abs(altitude) * 4);
  light.uFogColor.value.setRGB(
    0.009 + day * 0.19 + 0.088 * twilight,
    0.011 + day * 0.21 + 0.021 * twilight,
    0.018 + day * 0.28 - 0.009 * twilight,
  );
  light.uFogDensity.value = 1 / (rain ? 720 : mist ? 970 : haze ? 1600 : 2350 + day * 1350);
  light.uNight.value = 1 - day * (1 - 0.37 * twilight);
  // Night air leaves the road slightly damp, so lamps and tail lights streak along it.
  light.uRain.value = rain ? 1 : 0;
  light.uWetness.value = rain || mist ? 1 : 0.4 * Math.max(0, (light.uNight.value - 0.8) * 5);
  light.uCloudCoverage.value = rain ? 0.93 : mist ? 0.82 : haze ? 0.52 : 0.33;
}

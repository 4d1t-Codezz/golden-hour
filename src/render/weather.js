import { sharedUniforms as light } from './sharedLighting.js';

// Apply before the cloud bake, terrain lighting and shadow atlas are created.
export function setWeather(preset, freeway) {
  if (preset === 'sunset') {
    light.uSunDir.value.set(-0.94, 0.145, 0.31).normalize();
    light.uSunColor.value.setRGB(4.15, 1.93, 0.94);
    light.uSkyAmbient.value.setRGB(0.175, 0.198, 0.3);
    light.uFogColor.value.setRGB(0.52, 0.31, 0.28);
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
  const mist = sky === 'mist',
    haze = sky === 'haze';
  light.uSunDir.value.set(Math.cos(phase), Math.max(0.065, 0.98 * altitude), 0.24).normalize();
  light.uSunColor.value
    .setRGB(0.055 + day * 3.85, 0.074 + day * (1.49 + high * 1.92), 0.135 + day * (0.52 + high * 2.42))
    .multiplyScalar(mist ? 0.16 : haze ? 0.81 : 1);
  light.uSkyAmbient.value.setRGB(0.042 + day * 0.18, 0.057 + day * 0.22, 0.11 + day * 0.235);
  light.uGroundAmbient.value.setRGB(0.026 + 0.115 * day, 0.029 + 0.104 * day, 0.049 + 0.04 * day);
  const twilight = 1 - Math.min(1, Math.abs(altitude) * 4);
  light.uFogColor.value.setRGB(
    0.032 + day * 0.37 + 0.25 * twilight,
    0.032 + day * 0.42 - 0.07 * twilight,
    0.068 + day * 0.45 - 0.1 * twilight,
  );
  light.uFogDensity.value = 1 / (mist ? 510 : haze ? 1200 : 1500 + day * 810);
  light.uNight.value = 1 - day * (1 - 0.37 * twilight);
  light.uWetness.value = mist ? 1 : 0;
  light.uCloudCoverage.value = mist ? 0.82 : haze ? 0.52 : 0.33;
}

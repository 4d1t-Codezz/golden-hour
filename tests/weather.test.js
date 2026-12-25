import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DUSK_PHOTO, SUNSET, houstonLight } from '../src/render/weather.js';
import { sharedUniforms as light } from '../src/render/sharedLighting.js';
import { sessionSettings } from '../src/game/session.js';

const luminance = ({ r, g, b }) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const at = (hour, sky = 'clear') => {
  houstonLight({ hour, sky });
  const sunOnGround = light.uSunColor.value.clone().multiplyScalar(light.uSunDir.value.y);
  return {
    sunColor: light.uSunColor.value.clone(),
    sunHeight: light.uSunDir.value.y,
    sunOnGround,
    sky: light.uSkyAmbient.value.clone(),
    ground: light.uGroundAmbient.value.clone(),
    night: light.uNight.value,
  };
};

test('midday: a warm sun over a cool sky, bright enough against it for clear shadows', () => {
  const noon = at(13);
  assert.ok(noon.sunColor.r > noon.sunColor.b * 1.2, 'the sun is warm');
  assert.ok(noon.sky.b > noon.sky.r * 1.4, 'the sky is blue');
  const contrast = luminance(noon.sunOnGround) / luminance(noon.sky);
  assert.ok(contrast > 4 && contrast < 9, `sunlit ground is ${contrast.toFixed(1)}x its shade`);
  // Not straight overhead, so walls and the sides of cars get direct sun too.
  assert.ok(noon.sunHeight < 0.88);
  // Together they light a horizontal surface close to neutral white.
  const total = noon.sunOnGround.clone().add(noon.sky);
  assert.ok(Math.max(total.r, total.g, total.b) / Math.min(total.r, total.g, total.b) < 1.25);
});

test('at dusk the ground gets as much light as the sky on screen gives off', () => {
  const dusk = at(SUNSET);
  for (const [channel, i] of [['r', 0], ['g', 1], ['b', 2]]) {
    const shown = DUSK_PHOTO.meanRadiance[i] * light.uDuskTint.value[channel];
    assert.ok(Math.abs(dusk.sky[channel] / shown - 1) < 0.35, `${channel}: ${dusk.sky[channel]} against ${shown}`);
  }
});

test('by day the sky on screen is about as bright as the light it sheds', () => {
  const day = at(13);
  const shown = luminance(light.uZenithColor.value);
  assert.ok(Math.abs(shown / luminance(day.sky) - 1) < 0.25, `${shown.toFixed(2)} against ${luminance(day.sky).toFixed(2)}`);
  assert.ok(luminance(light.uUpperSkyColor.value) > shown, 'it pales towards the horizon');
  assert.ok(luminance(light.uFogColor.value) > luminance(light.uUpperSkyColor.value));
});

test('sun beams hang in the evening air and are gone at midday', () => {
  assert.equal((at(13), light.uSunBeams.value), 0);
  assert.equal((at(18.5), light.uSunBeams.value), 1);
});

test('the sun reddens and dims as it sinks', () => {
  const warmth = (hour) => at(hour).sunColor.r / at(hour).sunColor.b;
  assert.ok(warmth(16) > warmth(13));
  assert.ok(warmth(18) > warmth(16));
  assert.ok(luminance(at(18).sunColor) < luminance(at(15).sunColor));
});

test('at night the moon stands well above the horizon and is fainter than the glow of the city', () => {
  // On the horizon it would shine along the road and flash off every wall and truck side seen edge-on.
  for (const hour of [21, 22, 24]) {
    const night = at(hour);
    assert.ok(night.sunHeight > 0.35, `moon at ${night.sunHeight.toFixed(2)} at ${hour}`);
    assert.ok(luminance(night.sunOnGround) < luminance(night.sky) * 0.5);
  }
  assert.ok(at(SUNSET).sunHeight < 0.1, 'the setting sun still sits on the horizon');
});

test('the default evening drive has a low warm sun that still casts light and shade', () => {
  const evening = at(sessionSettings({}).hour);
  assert.ok(evening.sunHeight > 0.12 && evening.sunHeight < 0.35, `sun at ${evening.sunHeight.toFixed(2)}`);
  assert.ok(evening.sunColor.r > evening.sunColor.b * 2);
  // A wall facing the sun gets far more light than one in the shade.
  assert.ok(luminance(evening.sunColor) > 1.5 * luminance(evening.sky));
});

test('light changes smoothly through the day', () => {
  const step = 0.05;
  let previous = null;
  for (let hour = 6; hour <= 24; hour += step) {
    const now = at(hour);
    const total = luminance(now.sunOnGround) + luminance(now.sky);
    if (previous !== null) {
      const stops = Math.abs(Math.log2(total / previous));
      assert.ok(stops < 0.35, `${stops.toFixed(2)} stops in 3 minutes at ${hour.toFixed(2)}`);
    }
    previous = total;
  }
});

test('night keeps some skylight, cool above and warm from the lamp-lit ground below', () => {
  const night = at(22);
  assert.equal(night.night, 1);
  assert.ok(luminance(night.sky) > 0.02 && luminance(night.sky) < 0.06);
  assert.ok(night.sky.b > night.sky.r && night.ground.r > night.ground.b);
});

test('cloud turns the sky light grey instead of leaving the clear-sky blue', () => {
  const clear = at(13).sky;
  const rain = at(13, 'rain').sky;
  assert.ok(rain.b / rain.r < clear.b / clear.r);
});

test('rain and mist hide the city in grey haze, a little darker than the cloud above', () => {
  for (const sky of ['rain', 'mist']) {
    const { sky: cloud } = at(13, sky);
    const haze = light.uFogColor.value;
    assert.ok(Math.max(haze.r, haze.g, haze.b) / Math.min(haze.r, haze.g, haze.b) < 1.2, `${sky} haze is grey`);
    const share = luminance(haze) / luminance(cloud);
    assert.ok(share > 0.6 && share < 0.95, `${sky} haze is ${share.toFixed(2)} of the cloud`);
  }
});

test('at night low cloud throws the light of the city back down', () => {
  const glow = luminance(at(22, 'rain').sky) / luminance(at(22).sky);
  assert.ok(glow > 1.3 && glow < 2.5, `${glow.toFixed(2)} times the clear night`);
});

test('a white card in the sun is nearly white around noon and gold in the evening', () => {
  const redOverBlue = (hour) => {
    houstonLight({ hour, sky: 'clear' });
    const [sun, sky] = [light.uSunColor.value, light.uSkyAmbient.value];
    return (sun.r + sky.r) / (sun.b + sky.b);
  };
  // Linear light: 1.2 is some 9 % more red than blue on the screen, which still passes for white.
  for (const hour of [11, 12.5, 14]) {
    assert.ok(redOverBlue(hour) > 1 && redOverBlue(hour) < 1.2, `${hour}: ${redOverBlue(hour)}`);
  }
  const evening = SUNSET - 1.5;
  assert.ok(redOverBlue(evening) > 1.4, `${redOverBlue(evening)}`);
});

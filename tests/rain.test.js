import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionSettings } from '../src/game/session.js';
import { houstonLight } from '../src/render/weather.js';
import { sharedUniforms as light } from '../src/render/sharedLighting.js';
import { sprayLevel } from '../src/render/spray.js';
import { rainNoise } from '../src/audio/mixModel.js';

test('rain is a weather choice that survives sanitising', () => {
  assert.equal(sessionSettings({ sky: 'rain' }).sky, 'rain');
  assert.equal(sessionSettings({ sky: 'hail' }).sky, 'clear');
});

test('rain soaks the road, darkens the sun and thickens the air more than mist', () => {
  houstonLight({ hour: 13, sky: 'mist' });
  const mistFog = light.uFogDensity.value;
  const mistSun = light.uSunColor.value.g;
  assert.equal(light.uRain.value, 0);
  houstonLight({ hour: 13, sky: 'rain' });
  assert.equal(light.uRain.value, 1);
  assert.equal(light.uWetness.value, 1);
  assert.equal(light.uPuddles.value, 0, 'the whole road is under water, not only its hollows');
  assert.ok(light.uFogDensity.value > mistFog);
  assert.ok(light.uSunColor.value.g < mistSun);
  houstonLight({ hour: 13, sky: 'clear' });
  assert.equal(light.uRain.value, 0);
  assert.equal(light.uWetness.value, 0);
  assert.equal(light.uPuddles.value, 1, 'the last shower still stands in the hollows');
});

test('tyres raise spray only on a wet road at speed', () => {
  assert.equal(sprayLevel(1, 0), 0);
  assert.equal(sprayLevel(0.4, 40), 0);
  assert.equal(sprayLevel(1, 40), 1);
  assert.ok(sprayLevel(1, 20) > 0 && sprayLevel(1, 20) < 1);
});

test('rain is quieter under a tunnel roof and silent when dry', () => {
  assert.equal(rainNoise(0, 0), 0);
  assert.ok(rainNoise(1, 0) > rainNoise(1, 1));
  assert.ok(rainNoise(1, 1) >= 0);
});

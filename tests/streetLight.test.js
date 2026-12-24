import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STREET_LAMPS } from '../src/render/nightLights.js';
import { LIGHTING_GLSL } from '../src/render/sharedLighting.js';
import { STREET_LIGHT_GLSL } from '../src/world/streetLightGlsl.js';

/** A GLSL function of scalars and of vectors that are only read, as JavaScript. */
function fromShader(glsl, name, args, helpers = {}) {
  const [, body] = glsl.match(new RegExp(`float ${name}\\([^)]*\\) \\{([^]*?)\\n\\}`));
  const scope = {
    abs: Math.abs, exp: Math.exp, max: Math.max,
    inversesqrt: (x) => 1 / Math.sqrt(x),
    dot: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
    smoothstep: (from, to, x) => {
      const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
      return t * t * (3 - 2 * t);
    },
    ...helpers,
  };
  return new Function(...Object.keys(scope), ...args, body.replace(/\bfloat (\w+) =/g, 'const $1 =')).bind(null, ...Object.values(scope));
}

const POOL_STRENGTH = Number(STREET_LIGHT_GLSL.match(/POOL_STRENGTH = ([\d.]+)/)[1]);
const lanternBeam = fromShader(STREET_LIGHT_GLSL, 'lanternBeam', ['down']);
const lanternLight = fromShader(STREET_LIGHT_GLSL, 'lanternLight', ['toLamp', 'n'], { lanternBeam, POOL_STRENGTH });
const headlightBeam = fromShader(LIGHTING_GLSL, 'headlightBeam', ['local']);

const UP = { x: 0, y: 1, z: 0 };
const { spacing, lateral: ROW, height } = STREET_LAMPS;
/** Light on the road, `lateral` metres from its centre line and `past` metres beyond a lamp over the median lanes. */
const roadLight = (lateral, past) =>
  lanternLight({ x: -ROW - lateral, y: height, z: -past }, UP) + lanternLight({ x: ROW - lateral, y: height, z: spacing - past }, UP);

test('a street lamp throws a pool of light with much darker road before the next one', () => {
  const below = roadLight(-ROW, 0);
  assert.ok(below > 0.7 && below < 1.3, `${below.toFixed(2)} below the lamp`);
  const quarter = roadLight(-ROW, spacing / 4) / below;
  assert.ok(quarter > 0.2 && quarter < 0.5, `${quarter.toFixed(2)} of that a quarter of the way on`);
  for (const lane of [-7.4, -3.7, 0, 3.7, 7.4]) {
    const midway = roadLight(lane, spacing / 2) / below;
    // Not black: the driver still reads the lane.
    assert.ok(midway > 0.02 && midway < 0.1, `${midway.toFixed(3)} of it midway in lane ${lane}`);
  }
});

test('a pool fades across the road, too', () => {
  const [near, middle, far] = [-7.4, 0, 7.4].map((lane) => roadLight(lane, 0));
  assert.ok(middle < 0.7 * near && far < 0.3 * near && far > 0.05 * near, [near, middle, far].map((v) => v.toFixed(2)).join(', '));
});

test('the lamps just before and just after a place are all that light it', () => {
  // streetLight() adds up only those, so the light must have ended where the next one takes over.
  const beyond = lanternLight({ x: 0, y: height, z: spacing }, UP);
  assert.ok(beyond < 0.002, `${beyond}`);
});

test("the player's dipped beams light the car's own lane, most of all close by, and end 70 m ahead", () => {
  const at = (x, z) => headlightBeam({ x, y: 0, z });
  assert.ok(at(0, 10) > 2 * at(0, 30) && at(0, 30) > 3 * at(0, 50), 'fades with distance');
  assert.ok(at(0, 45) > 0.04, 'still reads the road 45 m ahead');
  assert.equal(at(0, 71), 0);
  assert.equal(at(0, 0.5), 0);
  for (const ahead of [10, 20, 35]) {
    assert.ok(at(3.7, ahead) < 0.55 * at(0, ahead), `next lane ${ahead} m ahead`);
    assert.ok(at(7.4, ahead) < 0.06 * at(0, ahead), `the lane after that ${ahead} m ahead`);
  }
});

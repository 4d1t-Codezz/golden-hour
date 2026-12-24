import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Vector4 } from 'three';
import {
  LAMP_COLOR_GLSL,
  LAMP_COUNT,
  LAMP_ROW,
  ONCOMING_LAMPS,
  STREET_LAMPS,
  addLamps,
  lampHangs,
  lampList,
  nearestLamps,
  rateLamps,
  streetLamp,
  streetLampColor,
  streetLampFrame,
} from '../src/render/nightLights.js';
import { createHoustonTrack } from '../src/world/houstonTrack.js';

const slots = () => Array.from({ length: LAMP_COUNT }, () => ({ at: new Vector4(), color: new Vector3() }));
const level = () => 0;
// Street lamps along z with a bridge between two pairs and three lamps under it.
const BRIDGE = 25;
const road = [];
for (let z = -560; z <= 560; z += STREET_LAMPS.spacing)
  for (const side of [-1, 1]) road.push(side * STREET_LAMPS.lateral, STREET_LAMPS.height, z);
for (const x of [-7.4, 0, 7.4]) road.push(x, 5.3, BRIDGE);
/** Lamps at these positions, all new. `stationAt` as in addLamps(); by default they are all of one kind. */
function plain(positions, stationAt = () => 0) {
  const list = lampList();
  addLamps(list, positions, stationAt);
  return list;
}
const lamps = rateLamps(plain(road), level);

test('every lamp near the car shines at full strength, also where a bridge adds more of them', () => {
  for (let z = -60; z <= 110; z += 1) {
    const out = slots();
    nearestLamps(lamps, { x: 3.7, z }, out);
    for (const lamp of lamps) {
      if (Math.hypot(lamp.x - 3.7, lamp.z - z) > 45) continue;
      const slot = out.find(({ at }) => at.x === lamp.x && at.y === lamp.y && at.z === lamp.z);
      assert.ok(slot && Math.abs(slot.at.w - lamp.strength) < 1e-9, `lamp at ${lamp.x}, ${lamp.z} seen from ${z}`);
    }
  }
});

test('no lamp switches on or off while driving', () => {
  let before = null;
  for (let z = -100; z <= 150; z += 1) {
    const out = slots();
    nearestLamps(lamps, { x: 3.7, z }, out);
    const now = new Map(out.map(({ at }) => [`${at.x},${at.z}`, at.w]));
    for (const key of before ? new Set([...before.keys(), ...now.keys()]) : [])
      assert.ok(Math.abs((now.get(key) ?? 0) - (before.get(key) ?? 0)) < 0.11, `lamp ${key} jumps at ${z}`);
    before = now;
  }
});

test('a lamp under a bridge lights the road below it like a street lamp, and is known as one', () => {
  const hill = (x, z) => (z === BRIDGE ? 4 : 0);
  const [street, bridge] = rateLamps(plain([0, STREET_LAMPS.height, 0, 0, 9.3, BRIDGE]), hill);
  const below = ({ strength }, height) => (strength * STREET_LAMPS.intensity) / (height ** 2 + STREET_LAMPS.softening);
  assert.equal(street.strength, 1);
  assert.ok(Math.abs(below(bridge, 5.3) / below(street, STREET_LAMPS.height) - 1) < 1e-9);
  assert.deepEqual([street.underBridge, bridge.underBridge], [false, true]);
});

test('missing lamps give no light', () => {
  const out = slots();
  nearestLamps(rateLamps(plain([1, STREET_LAMPS.height, 3]), level), { x: 0, z: 0 }, out);
  assert.deepEqual(out.map(({ at }) => at.w), [1, ...Array(LAMP_COUNT - 1).fill(0)]);
});

test('traffic finds the lamps ahead of it whichever way it drives', () => {
  const { spacing, lateral: row } = STREET_LAMPS;
  const s = 3 * spacing + 10;
  const LATERALS = { [LAMP_ROW.LEFT]: -row, [LAMP_ROW.RIGHT]: row, [LAMP_ROW.ONCOMING]: ONCOMING_LAMPS };
  /** The lanterns around a vehicle, back in the road's own frame. */
  const around = (lateral, dir) => {
    const { ahead, right, gap, next, behind, rows: names } = streetLampFrame({ s, lateral, dir });
    const rows = [right, right - gap].map((toLantern) => Number((lateral + dir * toLantern).toFixed(6)));
    // Each lantern is known by the row that hangs there.
    assert.deepEqual(names.map((name) => LATERALS[name]), rows);
    return { ahead, rows: rows.sort((a, b) => a - b), next, behind };
  };
  assert.deepEqual(around(3.7, 1), { ahead: spacing - 10, rows: [-row, row], next: 4 * spacing, behind: 3 * spacing });
  // Against the road the next lamp is the one behind that station.
  assert.deepEqual(around(3.7, -1), { ahead: 10, rows: [-row, row], next: 3 * spacing, behind: 4 * spacing });
  // Beyond the median the second arms of its posts are nearer than the row across the road.
  assert.deepEqual(around(-19.5, -1), { ahead: 10, rows: [ONCOMING_LAMPS, -row], next: 3 * spacing, behind: 4 * spacing });
});

const track = createHoustonTrack();
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The GLSL twins of streetLampColor() and lampDraws(): their syntax is JavaScript's but for the types. */
const shaderBody = (name, args) => LAMP_COLOR_GLSL.match(new RegExp(`\\w+ ${name}\\(${args}\\) \\{([^}]*)\\}`))[1].replace(/\bint (\w+) =/g, 'const $1 =');
const constants = LAMP_COLOR_GLSL.slice(0, LAMP_COLOR_GLSL.indexOf('vec3 streetLampColor(')).replaceAll('const vec3 ', 'const ');
const shaderLampColor = new Function('station', `const vec3 = (...rgb) => rgb; ${constants} ${shaderBody('streetLampColor', 'float station')}`);
const shaderDraws = new Function('station', 'row', `
  const int = Math.trunc, float = Number, round = Math.round;
  class Pair { constructor(x, y) { this.x = x; this.y = y; } }
  let drawn; const vec2 = (x, y) => (drawn = new Pair(x, y), 0);
  ${shaderBody('lampDraws', 'float station, int row').replace(/return (vec2\(.*\)) \/ ([\d.]+);/, '$1; return [drawn.x / $2, drawn.y / $2];')}`);

test('shaders and scripts give every lamp the same colour', () => {
  for (let station = -STREET_LAMPS.spacing; station <= track.length + STREET_LAMPS.spacing; station += 7) {
    const script = streetLampColor(station);
    shaderLampColor(station).forEach((value, c) => assert.ok(Math.abs(value - script[c]) < 1e-3, `at ${station}`));
  }
});

const everyLamp = [];
for (let station = 0; station < track.length - STREET_LAMPS.spacing / 2; station += STREET_LAMPS.spacing)
  for (const row of Object.values(LAMP_ROW)) if (lampHangs(station, row)) everyLamp.push({ station, row });

const shaderHangs = new Function('station', 'row', `const int = Math.trunc, round = Math.round; ${shaderBody('lampHangs', 'float station, int row')}`);

test('one side of the road has a lamp at a time, and no light comes from where none hangs', () => {
  for (let station = 0; station < 40 * STREET_LAMPS.spacing; station += STREET_LAMPS.spacing) {
    const hang = (row) => lampHangs(station, row);
    assert.notEqual(hang(LAMP_ROW.LEFT), hang(LAMP_ROW.RIGHT), `at ${station}`);
    // Both arms of a median post carry a lamp.
    assert.equal(hang(LAMP_ROW.LEFT), hang(LAMP_ROW.ONCOMING), `at ${station}`);
    assert.notEqual(hang(LAMP_ROW.LEFT), lampHangs(station + STREET_LAMPS.spacing, LAMP_ROW.LEFT), `at ${station}`);
    for (const row of Object.values(LAMP_ROW)) {
      assert.equal(shaderHangs(station + 0.004, row), hang(row), `at ${station}`);
      if (!hang(row)) assert.deepEqual(streetLamp(station, row), [0, 0, 0]);
    }
  }
});

test('shaders and scripts agree on how old every lamp is, from anywhere near it', () => {
  // What the GLSL makes of the draws, with the constants written into it.
  const [, dead] = LAMP_COLOR_GLSL.match(/draws\.x < ([\d.]+)/);
  const [, brightness] = LAMP_COLOR_GLSL.match(/\(1\.0 \+ ([\d.]+) \* share\.y\)/);
  for (const { station, row } of everyLamp) {
    const [chance, age] = shaderDraws(station + 0.004, row);
    const light = streetLamp(station, row);
    assert.equal(chance < Number(dead), light[1] === 0, `at ${station}`);
    if (light[1]) assert.ok(Math.abs(light[1] / streetLampColor(station)[1] - 1 - brightness * (2 * age - 1)) < 1e-6, `at ${station}`);
  }
});

test('lamps differ a little, a few are dead, and together they light the road as before', () => {
  const shares = everyLamp.map(({ station, row }) => luminance(streetLamp(station, row)) / luminance(streetLampColor(station)));
  const dead = shares.filter((share) => share === 0).length;
  assert.ok(dead > 4 && dead < 30, `${dead} dead of ${shares.length}`);
  const alive = shares.filter(Boolean);
  assert.ok(Math.min(...alive) > 0.8 && Math.max(...alive) < 1.2);
  assert.ok(new Set(alive.map((share) => share.toFixed(3))).size > 200);
  assert.ok(Math.abs(shares.reduce((a, b) => a + b) / shares.length - 1) < 0.03);
});

test('the lamps change colour at two interchanges, and not where the loop starts over', () => {
  // As houston.js places them.
  const interchanges = [track.length - 920, ...track.sections.slice(1).map(({ start }) => start - 760)];
  const changes = [];
  for (let station = 1; station <= track.length; station++) {
    if (streetLampColor(station) !== streetLampColor(station - 1)) changes.push(station);
  }
  assert.equal(changes.length, 2);
  for (const change of changes) {
    assert.ok(interchanges.some((station) => Math.abs(station - change) < STREET_LAMPS.spacing), `change at ${change}`);
  }
  // The last lamp before the start line, and stations counted on beyond either end of the loop.
  for (const station of [track.length - 1, track.length + 30, -30]) assert.equal(streetLampColor(station), streetLampColor(0));
});

test('sodium and LED lamps are equally bright, and only the LED ones are nearly white', () => {
  const [sodium, led] = [streetLampColor(0), streetLampColor(13000)];
  assert.ok(Math.abs(luminance(sodium) / luminance(led) - 1) < 0.02);
  assert.ok(led[2] / led[0] > 0.75 && sodium[2] / sodium[0] < 0.35);
});

test('the light on a car blends from one lamp colour to the other', () => {
  // A straight road whose lamps change colour halfway.
  const change = 4161;
  const positions = [];
  for (let z = change - 600; z < change + 600; z += STREET_LAMPS.spacing)
    for (const side of [-1, 1]) positions.push(side * STREET_LAMPS.lateral, STREET_LAMPS.height, z);
  const colored = rateLamps(plain(positions, (x, z) => z), level);
  let before = null;
  const blues = [];
  for (let z = change - 300; z <= change + 300; z += 1) {
    const out = slots();
    nearestLamps(colored, { x: 3.7, z }, out);
    const light = [0, 0, 0];
    for (const { at, color } of out) {
      const received = at.w / ((at.x - 3.7) ** 2 + at.y ** 2 + (at.z - z) ** 2 + STREET_LAMPS.softening);
      color.toArray().forEach((value, c) => (light[c] += value * received));
    }
    const blue = light[2] / light[0];
    if (before !== null) assert.ok(Math.abs(blue - before) < 0.03, `jumps from ${before} to ${blue} at ${z}`);
    before = blue;
    blues.push(blue);
  }
  assert.ok(blues[0] < 0.35 && blues.at(-1) > 0.75, `${blues[0]} to ${blues.at(-1)}`);
});

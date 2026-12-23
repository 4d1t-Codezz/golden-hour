// What the car's sound comes back from, and how much of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSurroundings, reflectionMix, generateEarlyReflections, generateTunnelTail } from '../src/audio/surroundings.js';

const TUNNEL = { start: 2000, end: 2550 };
const LAP = 28000;
const RATE = 24000;
const surroundings = createSurroundings({ tunnels: [TUNNEL], overpasses: [440, 5000], lapLength: LAP });
const at = (along) => ({ ...surroundings.at(along) });
const energy = (data, from = 0, to = data.length) => {
  let sum = 0;
  for (let i = Math.floor(from); i < Math.min(data.length, Math.floor(to)); i++) sum += data[i] * data[i];
  return sum;
};
/** Level of everything that reaches the listener, with the parts adding up as unrelated sounds do. */
const loudness = (along) => {
  const { direct, early, tail } = reflectionMix(at(along));
  return 10 * Math.log10(direct ** 2 + early ** 2 + tail ** 2);
};

test('deep in a tunnel everything comes back much louder than on the open road', () => {
  const lift = loudness(2275) - loudness(1000);
  assert.ok(lift > 6 && lift < 9, `${lift.toFixed(1)} dB`);
  assert.equal(at(1000).tail, 0);
});

test('the walls answer at the mouth, the long echo builds up over the metres behind it', () => {
  assert.ok(at(1980).walls < 0.2);
  assert.ok(at(2015).walls > 0.95);
  assert.ok(at(2015).tail < 0.6 && at(2060).tail > 0.75 && at(2200).tail > 0.95);
  let previous = -Infinity;
  for (let along = 1900; along <= 2275; along += 1) {
    assert.ok(loudness(along) >= previous - 1e-9, `quieter again at ${along}`);
    if (previous > -Infinity) assert.ok(loudness(along) - previous < 1, `jumps at ${along}`);
    previous = loudness(along);
  }
});

test('leaving sounds like entering in reverse, and the mouth still answers a moment', () => {
  for (const metres of [-30, -5, 0, 5, 50, 200]) {
    const entering = at(TUNNEL.start + metres);
    const leaving = at(TUNNEL.end - metres);
    assert.ok(Math.abs(entering.walls - leaving.walls) < 1e-9 && Math.abs(entering.tail - leaving.tail) < 1e-9);
  }
  assert.ok(at(TUNNEL.end + 10).tail > 0.1);
  assert.equal(at(TUNNEL.end + 100).tail, 0);
});

test('an overpass slaps briefly and without a tail, also across the lap seam', () => {
  const under = loudness(5000) - loudness(4900);
  assert.ok(under > 1.5 && under < 5, `${under.toFixed(1)} dB`);
  assert.equal(at(5000).tail, 0);
  assert.equal(at(5012).walls, at(4900).walls, 'gone within a dozen metres');
  assert.deepEqual(at(440 + LAP), at(440));
});

test('a position that is not known sounds like the open road', () => {
  assert.deepEqual(at(undefined), at(1000));
  assert.deepEqual({ ...createSurroundings().at(2275) }, at(1000));
});

test('the early reflections arrive 20 to 80 ms after the direct sound, from both sides', () => {
  const [left, right] = generateEarlyReflections({ sampleRate: RATE });
  for (const channel of [left, right]) {
    assert.ok(channel.every(Number.isFinite));
    assert.equal(energy(channel, 0, 0.015 * RATE), 0);
    assert.ok(energy(channel, 0.018 * RATE, 0.08 * RATE) > 0.9 * energy(channel));
  }
  assert.ok(Math.abs((energy(left) + energy(right)) / 2 - 1) < 1e-3, 'unit energy');
  const shared = left.reduce((sum, x, i) => sum + x * right[i], 0);
  assert.ok(Math.abs(shared) < 0.5, 'wide');
});

test('the tail takes over where the early reflections stop and rings for seconds', () => {
  const tail = generateTunnelTail({ sampleRate: RATE });
  assert.ok(Math.abs((energy(tail[0]) + energy(tail[1])) / 2 - 1) < 1e-3, 'unit energy');
  for (const channel of tail) {
    assert.ok(channel.every(Number.isFinite));
    const level = (from) => 10 * Math.log10(energy(channel, from * RATE, (from + 0.2) * RATE));
    const perSecond = level(0.2) - level(1.2);
    assert.ok(perSecond > 20 && perSecond < 32, `dies by ${perSecond.toFixed(0)} dB a second`);
    assert.ok(Math.abs(channel.at(-1)) < 1e-5, 'ends without a click');
  }
});

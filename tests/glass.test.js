import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGlass, springStep } from '../src/ui/glass.js';

const FRAME = 1 / 60;

function fakeElement({ x = 0, y = 0, width = 100, height = 40 } = {}) {
  const classes = new Set();
  return {
    hidden: false,
    inert: false,
    style: {},
    box: { x, y, width, height },
    classList: { add: (name) => classes.add(name), contains: (name) => classes.has(name) },
    addEventListener() {},
    getBoundingClientRect() {
      return this.hidden ? { x: 0, y: 0, width: 0, height: 0 } : this.box;
    },
  };
}

const glassOf = (still = false) => createGlass({ isStill: () => still, radiusOf: () => 20 });

function run(glass, seconds) {
  let list;
  for (let t = 0; t < seconds; t += FRAME) list = glass.update(FRAME);
  return list;
}

test('a spring arrives at its target at any frame rate', () => {
  for (const dt of [1 / 240, 1 / 60, 1 / 12]) {
    const spring = { value: 0, velocity: 0 };
    for (let t = 0; t < 1.5; t += dt) springStep(spring, 1, dt, 0.4, 0.8);
    assert.ok(Math.abs(spring.value - 1) < 0.002, `${spring.value} at ${dt}`);
  }
});

test('a critically damped spring never overshoots, a looser one does', () => {
  const peak = (damping) => {
    const spring = { value: 0, velocity: 0 };
    let highest = 0;
    for (let i = 0; i < 120; i++) highest = Math.max(highest, springStep(spring, 1, FRAME, 0.4, damping).value);
    return highest;
  };
  assert.ok(peak(1) <= 1);
  assert.ok(peak(0.7) > 1.01);
});

test('a spring turned round keeps its speed at first', () => {
  const spring = { value: 0, velocity: 0 };
  for (let i = 0; i < 6; i++) springStep(spring, 1, FRAME, 0.4, 1);
  const before = spring.value;
  springStep(spring, 0, 0.001, 0.4, 1);
  assert.ok(spring.value > before);
});

test('a piece fades in where its element lies, and out before it is hidden', () => {
  const glass = glassOf();
  const element = fakeElement({ x: 30, y: 20 });
  glass.add(element);
  assert.equal(element.hidden, true);
  assert.deepEqual(glass.update(FRAME), []);

  glass.show(element, true);
  assert.equal(element.hidden, false);
  const [{ shapes: [early] }] = run(glass, 0.05);
  assert.ok(early.opacity > 0 && early.opacity < 1);
  const [{ shapes: [settled] }] = run(glass, 1.5);
  assert.equal(settled.opacity, 1);
  assert.deepEqual([settled.x, settled.y, settled.width, settled.height, settled.radius], [30, 20, 100, 40, 20]);

  glass.show(element, false);
  glass.update(FRAME);
  assert.equal(element.hidden, false);
  assert.equal(element.inert, true, 'nothing can be pressed on its way out');
  assert.deepEqual(run(glass, 1), []);
  assert.equal(element.hidden, true);
  assert.equal(element.inert, false);
});

test('the list stays the same object until something moves', () => {
  const glass = glassOf();
  const element = fakeElement();
  glass.add(element);
  glass.show(element, true);
  const list = run(glass, 1.5);
  assert.equal(glass.update(FRAME), list);
  element.box = { ...element.box, x: 5 };
  assert.notEqual(glass.update(FRAME), list);
});

test('pieces of a group are drawn together so that they can melt into one another', () => {
  const glass = glassOf(true);
  const [a, b, c] = [fakeElement(), fakeElement({ x: 110 }), fakeElement({ y: 300 })];
  glass.add(a, { group: 'pair' });
  glass.add(c);
  glass.add(b, { group: 'pair' });
  for (const element of [a, b, c]) glass.show(element, true);
  assert.deepEqual(glass.update(FRAME).map(({ shapes }) => shapes.length), [2, 1]);
});

test('one panel flows into the shape of the next', () => {
  const glass = glassOf();
  const menu = fakeElement({ x: 20, y: 400, width: 380, height: 260 });
  const garage = fakeElement({ x: 20, y: 20, width: 380, height: 800 });
  for (const element of [menu, garage]) glass.add(element, { flows: true, hides: false });
  glass.replace(null, menu);
  run(glass, 1.5);
  glass.replace(menu, garage);
  assert.equal(menu.hidden, false, 'its screen hides it, not the glass');
  const [{ shapes: [start] }] = glass.update(FRAME);
  assert.ok(start.height < 400 && start.y > 300, 'starts from the menu');
  assert.match(garage.style.clipPath, /^inset\(/);
  assert.ok(!menu.style.opacity || menu.style.opacity === '0');
  assert.ok(!garage.style.opacity, 'the new panel is there at once');
  const list = run(glass, 2);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].shapes[0].y, list[0].shapes[0].height], [20, 800]);
  assert.equal(garage.style.clipPath, '');
});

test('with reduced motion pieces are simply there or not', () => {
  const glass = glassOf(true);
  const element = fakeElement();
  glass.add(element);
  glass.show(element, true);
  assert.equal(glass.update(FRAME)[0].shapes[0].opacity, 1);
  glass.show(element, false);
  assert.deepEqual(glass.update(FRAME), []);
  assert.equal(element.hidden, true);
});

test('a piece that is scaled has smaller corners', () => {
  const glass = glassOf(true);
  const element = fakeElement({ width: 50, height: 20 });
  element.offsetWidth = 100;
  glass.add(element);
  glass.show(element, true);
  assert.equal(glass.update(FRAME)[0].shapes[0].radius, 10);
});

test('the picture darkens step by step, and each step counts as a change', () => {
  const glass = glassOf();
  const list = run(glass, 0.1);
  glass.dim(1);
  assert.notEqual(run(glass, 0.1), list);
  assert.ok(glass.shade > 0 && glass.shade < 1);
  run(glass, 2);
  assert.equal(glass.shade, 1);
});

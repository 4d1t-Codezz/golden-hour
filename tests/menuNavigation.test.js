import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScreenStack, menuHints, nextFocus, tabFocus } from '../src/ui/menuNavigation.js';

const at = (x, y, width = 40, height = 30, region = 'panel') => ({ x, y, width, height, region });

test('up and down go to the nearest row, then to the closest control in it', () => {
  // A settings list: the control of the second row sits far to the right.
  const rows = [at(0, 0), at(300, 50), at(0, 100), at(300, 102)];
  assert.equal(nextFocus(rows, 0, 'down'), 1);
  assert.equal(nextFocus(rows, 1, 'down'), 3);
  assert.equal(nextFocus(rows, 3, 'up'), 1);
});

test('left and right stay in their row and stop at its ends', () => {
  const swatches = [at(0, 0), at(50, 0), at(100, 0), at(0, 40), at(150, 40)];
  assert.equal(nextFocus(swatches, 0, 'right'), 1);
  assert.equal(nextFocus(swatches, 2, 'left'), 1);
  assert.equal(nextFocus(swatches, 2, 'right'), -1);
  assert.equal(nextFocus(swatches, 0, 'left'), -1);
  assert.equal(nextFocus(swatches, 4, 'down'), -1);
});

test('the music card is one step to the side of the menu, never on the way up or down', () => {
  const items = [at(0, 400, 200), at(0, 450, 200), at(1000, 20, 54, 54, 'music'), at(1100, 24, 34, 42, 'music')];
  assert.equal(nextFocus(items, 0, 'right'), 2);
  assert.equal(nextFocus(items, 0, 'up'), -1);
  assert.equal(nextFocus(items, 2, 'right'), 3);
  assert.equal(nextFocus(items, 2, 'left'), 0);
  assert.equal(nextFocus(items, 2, 'down'), -1);
});

test('Tab goes round the controls in reading order and counts a row of choices as one stop', () => {
  // Two buttons around a group of three choices, of which the second is chosen.
  const items = [{}, { group: 'finish' }, { group: 'finish', chosen: true }, { group: 'finish' }, {}];
  assert.equal(tabFocus(items, 0, 1), 2);
  assert.equal(tabFocus(items, 2, 1), 4);
  assert.equal(tabFocus(items, 1, 1), 4);
  assert.equal(tabFocus(items, 4, -1), 2);
  assert.equal(tabFocus(items, 4, 1), 0);
  assert.equal(tabFocus(items, 0, -1), 4);
  assert.equal(tabFocus(items, -1, 1), 0);
  assert.equal(tabFocus([], -1, 1), -1);
});

test('going back shows the screen before it, with the focus where it was left', () => {
  const screens = createScreenStack();
  screens.reset('pause');
  screens.remember('Settings button');
  screens.open('settings');
  screens.remember('Volume slider');
  assert.equal(screens.back(), 'pause');
  assert.equal(screens.focus, 'Settings button');
  screens.open('settings');
  assert.equal(screens.focus, undefined, 'a newly opened screen starts at its top');
});

test('the first screen is the end of the way back, and opening the open screen changes nothing', () => {
  const screens = createScreenStack();
  assert.equal(screens.top, null);
  screens.reset('title');
  assert.equal(screens.isRoot, true);
  assert.equal(screens.back(), 'title');
  screens.open('garage');
  screens.open('garage');
  assert.equal(screens.isRoot, false);
  assert.equal(screens.depth, 2);
  assert.equal(screens.back(), 'title');
  screens.reset(null);
  assert.equal(screens.top, null);
});

test('the hints name the keys of the device in use, and only what works here', () => {
  const words = (hints) => hints.map(({ keys, text }) => `${keys.join('+')} ${text}`);
  const title = { start: 'Drive', back: null };
  const settings = { start: 'Resume', back: 'Back', adjusts: true };
  assert.deepEqual(words(menuHints('keys', title)), ['↑+↓ Move', 'Enter Select']);
  assert.deepEqual(words(menuHints('keys', settings)), ['↑+↓ Move', '←+→ Change', 'Enter Select', 'Esc Back']);
  assert.deepEqual(words(menuHints('pad', title)), ['D-pad Move', 'A Select', 'Start Drive']);
  assert.deepEqual(words(menuHints('pad', settings)), ['D-pad Move', '←+→ Change', 'A Select', 'B Back', 'Start Resume']);
  assert.deepEqual(words(menuHints('pad', { ...settings, adjusts: false, turnsCar: true })).at(-1), 'Right stick Turn the car');
  assert.deepEqual(words(menuHints('mouse', { ...settings, turnsCar: true })), ['Esc Back', 'Drag Turn the car', 'Scroll Zoom']);
  assert.deepEqual(menuHints('mouse', title), []);
  assert.deepEqual(menuHints('touch', settings), []);
});

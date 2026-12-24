import test from 'node:test';
import assert from 'node:assert/strict';
import { centreUnits, inShares, navigationPlaces, shareOut, songPlaces } from '../src/world/cockpitLayout.js';
import { COCKPITS } from '../src/world/cockpits/index.js';

const cars = Object.entries(COCKPITS);
const isInside = ([x, y, width, height], [left, top, across, down]) =>
  width > 0 && height > 0 && x >= left - 1e-6 && y >= top - 1e-6 && x + width <= left + across + 1e-6 && y + height <= top + down + 1e-6;
const overlap = ([x, y, width, height], [left, top, across, down]) =>
  Math.min(x + width, left + across) - Math.max(x, left) > 1e-6 && Math.min(y + height, top + down) - Math.max(y, top) > 1e-6;

test('with a song every car shows it and the navigation at once, clear of each other and of the wheel', () => {
  for (const [name, { centre }] of cars) {
    const { width, height } = centreUnits(centre);
    const { navigation, song, page } = shareOut(centre, true);
    const whole = [0, 0, width, height];
    assert.ok(isInside(navigation, whole) && isInside(song, whole), name);
    assert.ok(!overlap(navigation, song), name);
    assert.equal(page, null, name);
    const hidden = ((centre.hidden ?? 0) / centre.width) * width;
    assert.ok(navigation[0] >= hidden - 1e-6 && song[0] >= hidden - 1e-6, `${name}: nothing behind the wheel`);
  }
});

test('without a song the navigation stays, beside the page of the car', () => {
  for (const [name, { centre }] of cars) {
    const { width, height } = centreUnits(centre);
    const { navigation, song, page } = shareOut(centre, false);
    assert.equal(song, null, name);
    assert.ok(page && isInside(navigation, [0, 0, width, height]), name);
  }
});

test('navigation on a screen of its own can keep clear of the hand on the wheel, with a song or without', () => {
  const centre = { width: 0.1, height: 0.16, apart: 0.08, navigation: ({ width, height }) => [40, 0, width - 40, height] };
  const { width, height } = centreUnits(centre);
  for (const hasSong of [true, false]) {
    const { navigation, song, page } = shareOut(centre, hasSong);
    assert.deepEqual(navigation, [40, 0, width - 40, height / 2]);
    assert.deepEqual(song ?? page, [0, height / 2, width, height / 2]);
  }
});

test('words, map and the name of the road have places of their own, large enough to read', () => {
  for (const [name, { centre }] of cars) {
    for (const hasSong of [true, false]) {
      const { navigation } = shareOut(centre, hasSong);
      const { words, map, road } = navigationPlaces(navigation);
      const places = [words, map, road].filter(Boolean);
      places.forEach((place, i) => {
        assert.ok(isInside(place, navigation), name);
        for (const other of places.slice(i + 1)) assert.ok(!overlap(place, other), name);
      });
      assert.ok(words[2] >= 160 && map[2] >= 75 && map[3] >= 90, `${name}: ${words} ${map}`);
    }
  }
});

test('the bar of the song runs inside its place', () => {
  for (const [name, { centre }] of cars) {
    const { song } = shareOut(centre, true);
    const { bar, sign } = songPlaces(song);
    assert.ok(isInside(bar, song) && isInside(sign, song) && !overlap(bar, sign), name);
    assert.ok(inShares(centre, bar).every((share) => share > 0 && share < 1), name);
  }
});

test('shares count from the lower left', () => {
  const centre = { width: 0.2, height: 0.1 };
  const { width, height } = centreUnits(centre);
  const shares = inShares(centre, [width / 2, 0, width / 2, height / 4]);
  [0.5, 0.75, 0.5, 0.25].forEach((share, i) => assert.ok(Math.abs(shares[i] - share) < 1e-9));
});

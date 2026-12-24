import test from 'node:test';
import assert from 'node:assert/strict';
import { safeCover } from '../src/music/cover.js';
import { createCockpitDisplays } from '../src/world/cockpitDisplays.js';
import { COCKPITS } from '../src/world/cockpits/index.js';

/** Node has no canvas: this one writes down the words and pictures drawn, and refuses numbers that are none. */
const drawn = [];
function fakeContext() {
  const own = {
    measureText: (text) => ({ width: text.length * 10 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  return new Proxy(own, {
    get: (target, name) => target[name] ?? ((...values) => {
      for (const value of values) if (typeof value === 'number') assert.ok(Number.isFinite(value), `${name}(${values})`);
      if (name === 'fillText' || name === 'drawImage') drawn.push(values[0]);
    }),
    set(target, name, value) {
      target[name] = value;
      return true;
    },
  });
}
globalThis.Path2D = fakeContext;
globalThis.document = { createElement: () => ({ getContext: fakeContext }) };

const setUp = (name = '488') => {
  const loads = [];
  const displays = createCockpitDisplays({ load: (url, done) => loads.push({ url, done }) });
  const { face, centre } = COCKPITS[name];
  displays.setCar({ face, centre, model: name, label: 'Car', redline: 8000, dialRpm: 10000, accent: '#fff' });
  drawn.length = 0;
  return { displays, loads };
};
const SONG = { title: 'Night Drive', artist: 'The Band', playing: true, artwork: 'https://pictures.example/1.jpg' };

test('every car draws its instruments, its own page and a song', () => {
  for (const name of Object.keys(COCKPITS)) {
    const { displays } = setUp(name);
    displays.show({ speed: '88', gear: '4' });
    displays.setSong(SONG);
    assert.ok(drawn.includes('88') && drawn.includes('4') && drawn.includes(SONG.title), name);
    drawn.length = 0;
    displays.setSong(null);
    assert.ok(drawn.length > 0 && !drawn.includes(SONG.title), `${name}: its own page is back`);
  }
});

test('a long title takes two lines before it is cut', () => {
  const { displays } = setUp();
  displays.setSong({ ...SONG, title: 'Long Way Down The Coast' });
  assert.deepEqual(drawn.slice(0, 2), ['Long Way Down The', 'Coast']);
  drawn.length = 0;
  displays.setSong({ ...SONG, title: 'Long Way Down The Coast And All The Way Back Up Again' });
  assert.match(drawn[1], /…$/);
  assert.equal(drawn[2], SONG.artist);
});

const WAY = { road: 'I-10 Katy Fwy', next: { turn: 'exit', name: 'Taylor St', number: '767A' }, distance: '1.2 mi' };

test('the way ahead shows beside the song and beside the page of the car', () => {
  for (const name of Object.keys(COCKPITS)) {
    const { displays } = setUp(name);
    displays.showWay(WAY);
    assert.ok([WAY.road, WAY.next.name, WAY.distance].every((words) => drawn.includes(words)), `${name}: ${drawn}`);
    drawn.length = 0;
    displays.setSong(SONG);
    assert.ok([WAY.road, WAY.next.name, WAY.distance, SONG.title].every((words) => drawn.includes(words)), `${name}: ${drawn}`);
  }
});

test('the way ahead is only drawn again when its words change, and the song is left alone', () => {
  const { displays } = setUp('gt3');
  displays.setSong(SONG);
  assert.equal(displays.showWay(WAY), true);
  drawn.length = 0;
  assert.equal(displays.showWay({ ...WAY }), false);
  assert.deepEqual(drawn, []);
  assert.equal(displays.showWay({ ...WAY, distance: '1.1 mi' }), true);
  assert.ok(drawn.includes('1.1 mi') && !drawn.includes(SONG.title));
});

test('the readout is only drawn again when the speed or the gear changes', () => {
  const { displays } = setUp('m4');
  assert.equal(displays.show({ speed: '61', gear: '3' }), true);
  assert.equal(displays.show({ speed: '61', gear: '3' }), false);
  assert.equal(displays.show({ speed: '62', gear: '3' }), true);
  assert.equal(displays.show({ speed: '62', gear: '4' }), true);
});

test('a song is drawn once, and again only when it, its picture or playing changes', () => {
  const { displays, loads } = setUp();
  displays.setSong(SONG);
  assert.deepEqual(loads.map(({ url }) => url), [SONG.artwork]);
  drawn.length = 0;
  displays.setSong({ ...SONG, volume: 0.3, position: 20 });
  assert.equal(drawn.length, 0);
  loads[0].done('picture');
  assert.ok(drawn.includes('picture'));
  drawn.length = 0;
  displays.setSong({ ...SONG, playing: false });
  assert.ok(drawn.includes('picture'));
  assert.equal(loads.length, 1);
});

test('a picture that fails or comes too late is left out', () => {
  const { displays, loads } = setUp();
  displays.setSong(SONG);
  displays.setSong({ ...SONG, title: 'Next', artwork: 'https://pictures.example/2.jpg' });
  drawn.length = 0;
  loads[0].done('late');
  loads[1].done(null);
  assert.deepEqual(drawn, []);
});

test('only pictures from safe addresses are loaded', () => {
  assert.equal(safeCover('http://pictures.example/1.jpg'), null);
  assert.equal(safeCover('javascript:alert(1)'), null);
  assert.equal(safeCover(undefined), null);
  const { displays, loads } = setUp();
  displays.setSong({ ...SONG, artwork: 'file:///etc/passwd' });
  assert.equal(loads.length, 0);
});

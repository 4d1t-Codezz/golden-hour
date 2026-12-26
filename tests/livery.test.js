import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LIVERY,
  FINISHES,
  LIVERY_PRESETS,
  PATTERNS,
  STRIPE_STYLES,
  crystalTint,
  finishParams,
  letteringColor,
  luminance,
  roundelColor,
  sanitizeColor,
  sanitizeLivery,
  wingNameColor,
} from '../src/game/livery.js';

test('the default livery is already sanitized', () => {
  assert.deepEqual(sanitizeLivery(DEFAULT_LIVERY), { ...DEFAULT_LIVERY });
});

test('garbage from storage falls back to the default livery', () => {
  for (const junk of [null, undefined, 42, 'red', [], [1, 2], true]) {
    assert.deepEqual(sanitizeLivery(junk), { ...DEFAULT_LIVERY }, String(junk));
  }
});

test('valid fields survive and unknown fields are dropped', () => {
  const livery = sanitizeLivery({
    paint: '#B8121C',
    finish: 'matte',
    flake: 0.25,
    accent: '#000000',
    stripes: 'side',
    stripeColor: '#ffffff',
    number: '07',
    numberColor: '#ff0000',
    wheelColor: '#123456',
    caliperColor: '#abcdef',
    windowTint: 0.9,
    pattern: 'blossom',
    trimColor: '#A8195F',
    tyreColor: '#eeeeee',
    wingName: true,
    evil: '<script>',
  });
  assert.equal(livery.paint, '#b8121c');
  assert.equal(livery.finish, 'matte');
  assert.equal(livery.flake, 0.25);
  assert.equal(livery.stripes, 'side');
  assert.equal(livery.number, '07');
  assert.equal(livery.windowTint, 0.9);
  assert.equal(livery.pattern, 'blossom');
  assert.equal(livery.trimColor, '#a8195f');
  assert.equal(livery.tyreColor, '#eeeeee');
  assert.equal(livery.wingName, true);
  assert.ok(!('evil' in livery));
});

test('colours: short and hashless hex are normalised, anything else falls back', () => {
  assert.equal(sanitizeColor('#ABC', '#000000'), '#aabbcc');
  assert.equal(sanitizeColor('a1b2c3', '#000000'), '#a1b2c3');
  for (const bad of ['red', '#12345', '#ggg', 'url(x)', 0xff0000, null]) assert.equal(sanitizeColor(bad, '#010203'), '#010203');
  assert.equal(sanitizeLivery({ paint: 'javascript:alert(1)' }).paint, DEFAULT_LIVERY.paint);
});

test('numeric fields are clamped to 0..1 and non-numbers fall back', () => {
  assert.equal(sanitizeLivery({ flake: 7 }).flake, 1);
  assert.equal(sanitizeLivery({ flake: -2 }).flake, 0);
  assert.equal(sanitizeLivery({ flake: '0.5' }).flake, 0.5);
  assert.equal(sanitizeLivery({ flake: NaN }).flake, DEFAULT_LIVERY.flake);
  assert.equal(sanitizeLivery({ windowTint: Infinity }).windowTint, DEFAULT_LIVERY.windowTint);
  assert.equal(sanitizeLivery({ windowTint: {} }).windowTint, DEFAULT_LIVERY.windowTint);
});

test('enumerations only accept known values', () => {
  assert.equal(sanitizeLivery({ finish: 'chrome' }).finish, DEFAULT_LIVERY.finish);
  assert.equal(sanitizeLivery({ stripes: 'zebra' }).stripes, 'none');
  for (const finish of FINISHES) assert.equal(sanitizeLivery({ finish }).finish, finish);
  assert.equal(sanitizeLivery({ pattern: 'flames' }).pattern, 'none');
  for (const pattern of PATTERNS) assert.equal(sanitizeLivery({ pattern }).pattern, pattern);
  for (const junk of ['yes', 1, null]) assert.equal(sanitizeLivery({ wingName: junk }).wingName, false);
  for (const stripes of STRIPE_STYLES) assert.equal(sanitizeLivery({ stripes }).stripes, stripes);
});

test('race numbers keep at most three letters or digits, upper-cased', () => {
  assert.equal(sanitizeLivery({ number: '1234' }).number, '123');
  assert.equal(sanitizeLivery({ number: 'a-9!' }).number, 'A9');
  assert.equal(sanitizeLivery({ number: 7 }).number, '7');
  assert.equal(sanitizeLivery({ number: { toString: () => '5' } }).number, '');
  assert.equal(sanitizeLivery({ number: '<b>' }).number, 'B');
});

test('a missing accent follows the paint colour', () => {
  assert.equal(sanitizeLivery({ paint: '#224466' }).accent, '#224466');
});

test('presets are distinct, named and already valid', () => {
  assert.ok(LIVERY_PRESETS.length >= 5 && LIVERY_PRESETS.length <= 16);
  const ids = new Set(LIVERY_PRESETS.map((p) => p.id));
  assert.equal(ids.size, LIVERY_PRESETS.length);
  for (const { id, name, livery } of LIVERY_PRESETS) {
    assert.ok(name.length > 0, id);
    assert.deepEqual(sanitizeLivery(livery), { ...livery }, id);
  }
  assert.ok(LIVERY_PRESETS.some((p) => p.livery.number !== ''), 'a race livery with a number');
  assert.ok(LIVERY_PRESETS.some((p) => p.livery.stripes !== 'none'), 'a striped livery');
});

test('finishes: gloss coats are sharp, matte has little and blurred coat, pearl shifts colour', () => {
  const gloss = finishParams({ finish: 'gloss' });
  const satin = finishParams({ finish: 'satin' });
  const matte = finishParams({ finish: 'matte' });
  assert.ok(gloss.coat > satin.coat && satin.coat > matte.coat);
  assert.ok(gloss.coatRoughness < satin.coatRoughness && satin.coatRoughness < matte.coatRoughness);
  assert.equal(finishParams({ finish: 'pearl' }).pearl, 1);
  assert.equal(gloss.pearl, 0);
  assert.ok(finishParams({ finish: 'metallic', flake: 0.8 }).flake > finishParams({ finish: 'gloss', flake: 0.8 }).flake);
});

test('the model name on the flanks belongs to the side stripes, or else stands out from the paint', () => {
  assert.equal(letteringColor({ paint: '#c9bbaf', stripes: 'side', stripeColor: '#8f1420' }), '#8f1420');
  assert.ok(luminance(letteringColor({ paint: '#17489b', stripes: 'none', stripeColor: '#17489b' })) > 0.5);
  assert.ok(luminance(letteringColor({ paint: '#ecebe5', stripes: 'twin', stripeColor: '#ecebe5' })) < 0.05);
});

test('a livery saved before trim, tyres and patterns could be chosen keeps black plastic and rubber', () => {
  const { trimColor, tyreColor, pattern, wingName, bareCarbon } = sanitizeLivery({ paint: '#224466' });
  assert.ok(luminance(trimColor) < 0.02 && luminance(tyreColor) < 0.05);
  assert.deepEqual([pattern, wingName, bareCarbon], ['none', false, true]);
  assert.equal(sanitizeLivery({ bareCarbon: false }).bareCarbon, false);
});

test('crystal lets its own colour through, and hardly dims what a pale one covers', () => {
  const blue = crystalTint('#14307f');
  assert.ok(blue[2] > 2 * blue[1] && blue[1] > blue[0]);
  assert.ok(Math.min(...crystalTint('#dfe9f6')) > 0.75);
  assert.ok(Math.max(...crystalTint('#ffffff')) < 1, 'even clear resin takes a little light');
  assert.ok(crystalTint('#000000').every((share) => share >= 0 && share < 0.2));
});

test('the name on the wing takes the colour of the side stripes where that shows', () => {
  assert.equal(wingNameColor({ accent: '#0c0d10', stripes: 'side', stripeColor: '#d3121a' }), '#d3121a');
  assert.ok(luminance(wingNameColor({ accent: '#0c0d10', stripes: 'side', stripeColor: '#0c0d10' })) > 0.5);
  assert.ok(luminance(wingNameColor({ accent: '#ecebe5', stripes: 'none', stripeColor: '#ffffff' })) < 0.05);
});

test('a race number sits on a disc that contrasts with it', () => {
  assert.equal(roundelColor('#111111'), '#f1f0ea');
  assert.equal(roundelColor('#ffffff'), '#141414');
});

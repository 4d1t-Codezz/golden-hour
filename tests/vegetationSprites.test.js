import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATLAS_COLUMNS, ATLAS_ROWS, SPRITE_KINDS, crownProfile, paintSpriteAtlas } from '../src/world/vegetationSprites.js';

const atlas = paintSpriteAtlas();

function opaqueInRect(rect) {
  const x0 = Math.round(rect.u0 * atlas.width);
  const x1 = Math.round(rect.u1 * atlas.width);
  const y0 = Math.round(rect.v0 * atlas.height);
  const y1 = Math.round(rect.v1 * atlas.height);
  let opaque = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (atlas.color[(y * atlas.width + x) * 4 + 3] > 0) opaque++;
  return { opaque, area: (x1 - x0) * (y1 - y0) };
}

test('the atlas holds one sprite per kind in a 6x4 grid', () => {
  assert.equal(SPRITE_KINDS.length, ATLAS_COLUMNS * ATLAS_ROWS);
  assert.equal(atlas.rects.length, SPRITE_KINDS.length);
  assert.equal(atlas.color.length, atlas.width * atlas.height * 4);
  assert.equal(atlas.shape.length, atlas.color.length);
});

test('sprite rectangles keep the aspect of their kind and stay inside their own cell', () => {
  const cellU = 1 / ATLAS_COLUMNS;
  const cellV = 1 / ATLAS_ROWS;
  atlas.rects.forEach((rect, index) => {
    const kind = SPRITE_KINDS[index];
    const aspect = ((rect.u1 - rect.u0) * atlas.width) / ((rect.v1 - rect.v0) * atlas.height);
    assert.ok(Math.abs(aspect - kind.widthM / kind.heightM) < 0.03, `${kind.name} aspect ${aspect}`);
    const col = index % ATLAS_COLUMNS;
    const row = Math.floor(index / ATLAS_COLUMNS);
    assert.ok(rect.u0 > col * cellU && rect.u1 < (col + 1) * cellU, kind.name);
    assert.ok(rect.v0 > row * cellV && rect.v1 < (row + 1) * cellV, kind.name);
  });
});

test('every sprite is substantially painted and touches the ground', () => {
  atlas.rects.forEach((rect, index) => {
    const { opaque, area } = opaqueInRect(rect);
    assert.ok(opaque / area > 0.15, `${SPRITE_KINDS[index].name} coverage ${opaque / area}`);
    const groundRow = Math.round(rect.v0 * atlas.height);
    let groundPixels = 0;
    for (let x = Math.round(rect.u0 * atlas.width); x < Math.round(rect.u1 * atlas.width); x++) {
      if (atlas.color[(groundRow * atlas.width + x) * 4 + 3] > 0) groundPixels++;
    }
    assert.ok(groundPixels > 0, `${SPRITE_KINDS[index].name} floats above the ground`);
  });
});

test('nothing is painted outside the sprite rectangles (no bleeding between cells)', () => {
  const total = atlas.color.reduce((sum, value, i) => sum + (i % 4 === 3 && value > 0 ? 1 : 0), 0);
  const inside = atlas.rects.reduce((sum, rect) => sum + opaqueInRect(rect).opaque, 0);
  assert.equal(inside, total);
});

test('transparent texels carry leaf colour so mipmaps do not darken edges', () => {
  for (let i = 0; i < atlas.color.length; i += 4) {
    if (atlas.color[i + 3] === 0) assert.ok(atlas.color[i] + atlas.color[i + 1] + atlas.color[i + 2] > 30);
  }
});

test('crown profile closes at both ends and peaks at its widest point', () => {
  const shape = { widest: 0.4, top: 0.6, bottom: 0.5 };
  assert.equal(crownProfile(0, shape), 0);
  assert.equal(crownProfile(1, shape), 0);
  assert.ok(Math.abs(crownProfile(0.4, shape) - 1) < 1e-9);
});

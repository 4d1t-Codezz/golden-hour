import assert from 'node:assert/strict';
import test from 'node:test';
import { readSong, songFromFileName } from '../src/music/songTags.js';

const ascii = (value) => [...value].map((letter) => letter.charCodeAt(0));
const big = (value) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const safe = (value) => [(value >>> 21) & 127, (value >>> 14) & 127, (value >>> 7) & 127, value & 127];
const utf16 = (value) => [0xff, 0xfe, ...new Uint8Array(Uint16Array.from(ascii(value)).buffer)];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];

function id3(version, frames) {
  const body = frames.flatMap(([id, data]) => [...ascii(id), ...(version === 4 ? safe : big)(data.length), 0, 0, ...data]);
  return [...ascii('ID3'), version, 0, 0, ...safe(body.length + 20), ...body, ...Array(20).fill(0), 0xff, 0xfb, 0x90];
}
const box = (type, ...children) => {
  const body = children.flat();
  return [...big(body.length + 8), ...[...type].map((letter) => letter.charCodeAt(0)), ...body];
};
const file = (bytes, name = 'track.mp3') => new File([Uint8Array.from(bytes)], name);

test('reads title, artist and cover from an MP3', async () => {
  for (const version of [3, 4]) {
    const song = await readSong(file(id3(version, [
      ['TIT2', [1, ...utf16('Night Drive')]],
      ['TPE1', [3, ...new TextEncoder().encode('Beyoncé')]],
      ['APIC', [0, ...ascii('image/jpeg'), 0, 3, ...ascii('Cover'), 0, ...JPEG]],
    ])));
    assert.equal(song.title, 'Night Drive');
    assert.equal(song.artist, 'Beyoncé');
    assert.equal(song.cover.type, 'image/jpeg');
    assert.deepEqual([...new Uint8Array(await song.cover.arrayBuffer())], JPEG);
  }
});

test('finds the picture behind a UTF-16 description', async () => {
  const song = await readSong(file(id3(3, [['APIC', [1, ...ascii('image/jpeg'), 0, 3, ...utf16('Front'), 0, 0, ...JPEG]]])));
  assert.equal(song.cover.size, JPEG.length);
});

test('reads title, artist and cover from an M4A', async () => {
  const data = (value) => box('data', big(1), big(0), value);
  const song = await readSong(file([
    ...box('ftyp', ascii('M4A '), big(0)),
    ...box('moov', box('udta', box('meta', big(0), box('ilst',
      box('©nam', data(ascii('Gulf Freeway'))), box('©ART', data(ascii('Somebody'))), box('covr', data(JPEG)))))),
  ], 'x.m4a'));
  assert.equal(song.title, 'Gulf Freeway');
  assert.equal(song.artist, 'Somebody');
  assert.equal(song.cover.size, JPEG.length);
});

test('falls back to the file name', async () => {
  assert.deepEqual(songFromFileName('03 - Somebody - Night_Drive.mp3'), { artist: 'Somebody', title: 'Night Drive' });
  assert.deepEqual(songFromFileName('voice memo.wav'), { artist: '', title: 'voice memo' });
  assert.deepEqual(await readSong(file([1, 2, 3], 'Somebody - Song.flac')), { title: 'Song', artist: 'Somebody', cover: null });
});

test('damaged tags never stop a song', async () => {
  const good = id3(3, [['TIT2', [0, ...ascii('Title')]]]);
  for (let length = 3; length < good.length; length++) assert.ok((await readSong(file(good.slice(0, length)))).title);
  const oversized = [...good];
  oversized[14] = 0x7f;
  assert.ok((await readSong(file(oversized))).title);
  assert.ok((await readSong(file([...box('ftyp', big(0)), ...big(3), ...ascii('moov')]))).title);
});

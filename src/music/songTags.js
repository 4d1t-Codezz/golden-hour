// Title, artist and cover art embedded in a music file: ID3v2 tags (MP3) and iTunes tags (M4A).
// Files are the player's own but may be damaged, so every length is checked against the data.

const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8');
const ID3_DECODERS = [latin1, new TextDecoder('utf-16'), new TextDecoder('utf-16be'), utf8];
const ID3_FIELDS = { TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist' };
const MP4_FIELDS = { '©nam': 'title', '©ART': 'artist' };
// Boxes on the way down to the tags, and the bytes each has before its first child.
const MP4_PATH = { moov: 0, udta: 0, meta: 4, ilst: 0 };

const text = (bytes, start, length) => latin1.decode(bytes.subarray(start, start + length));
const withoutNulls = (value) => value.replace(/\0.*$/s, '').trim();

function picture(bytes) {
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  return png || jpeg ? new Blob([bytes], { type: png ? 'image/png' : 'image/jpeg' }) : null;
}

/** ID3 sizes carry 7 bits per byte. */
const syncsafe = (bytes, at) => (bytes[at] << 21) | (bytes[at + 1] << 14) | (bytes[at + 2] << 7) | bytes[at + 3];

/** An attached picture frame: encoding, MIME type, kind, description, then the image itself. */
function id3Picture(frame, oldFormat) {
  const wide = frame[0] === 1 || frame[0] === 2;
  let at = oldFormat ? 4 : frame.indexOf(0, 1) + 1;
  at += 1;
  while (at < frame.length && !(frame[at] === 0 && (!wide || frame[at + 1] === 0))) at += wide ? 2 : 1;
  return picture(frame.subarray(at + (wide ? 2 : 1)));
}

function readId3(bytes) {
  const version = bytes[3];
  const oldFormat = version === 2;
  const headerSize = oldFormat ? 6 : 10;
  const end = Math.min(bytes.length, 10 + syncsafe(bytes, 6));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tags = {};
  let at = 10;
  if (!oldFormat && bytes[5] & 0x40) at += version === 4 ? syncsafe(bytes, 10) : 4 + view.getUint32(10);
  while (at + headerSize < end) {
    const id = text(bytes, at, oldFormat ? 3 : 4);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    const size = oldFormat ? view.getUint32(at + 2) & 0xffffff : version === 4 ? syncsafe(bytes, at + 4) : view.getUint32(at + 4);
    const frame = bytes.subarray(at + headerSize, Math.min(end, at + headerSize + size));
    if (ID3_FIELDS[id]) tags[ID3_FIELDS[id]] = withoutNulls((ID3_DECODERS[frame[0]] ?? latin1).decode(frame.subarray(1)));
    else if (id === 'APIC' || id === 'PIC') tags.cover ??= id3Picture(frame, oldFormat);
    at += headerSize + size;
  }
  return tags;
}

function readMp4(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tags = {};
  function walk(start, end) {
    let at = start;
    while (at + 8 <= end) {
      const size = view.getUint32(at);
      const type = text(bytes, at + 4, 4);
      if (size < 8) return;
      const next = Math.min(end, at + size);
      if (Object.hasOwn(MP4_PATH, type)) walk(at + 8 + MP4_PATH[type], next);
      else if (MP4_FIELDS[type] || type === 'covr') {
        // Each tag wraps one "data" box: size, name, type and locale come before the value.
        const value = bytes.subarray(at + 24, next);
        if (type === 'covr') tags.cover = picture(value);
        else tags[MP4_FIELDS[type]] = utf8.decode(value);
      }
      at += size;
    }
  }
  walk(0, bytes.length);
  return tags;
}

/** What a file name says when the file has no tags: "Artist - Title.mp3". */
export function songFromFileName(name) {
  const plain = name.replace(/\.[^.]+$/, '').replace(/^\d+[\s._-]+(?=\S)/, '').replaceAll('_', ' ').trim();
  const [, artist, title] = /^(.+?)\s+[-–]\s+(.+)$/.exec(plain) ?? [null, '', plain];
  return { artist, title };
}

/** Resolves to { title, artist, cover }, where cover is a Blob or null. Never rejects. */
export async function readSong(file) {
  let tags = {};
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (text(bytes, 0, 3) === 'ID3') tags = readId3(bytes);
    else if (text(bytes, 4, 4) === 'ftyp') tags = readMp4(bytes);
  } catch {
    // A damaged tag must not stop the song: the file name still says what it is.
  }
  const named = songFromFileName(file.name);
  return { title: tags.title || named.title, artist: tags.artist || (tags.title ? '' : named.artist), cover: tags.cover ?? null };
}

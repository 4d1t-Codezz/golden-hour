import * as THREE from 'three';
import { safeCover } from '../music/cover.js';

// What the cockpit's screens show, and the drawing tools the cars' own faces (cockpits/*.js) share. The
// pictures are drawn once per car; while driving only the small readouts with speed and gear are drawn
// again, and only when one of them changes. Needle, rev bar and the place in the song move in the
// shader (cockpit.js), so they cost no upload at all.

/** Size of the instruments' picture, pixels. A car may spread it over several faces. */
export const FACE = Object.freeze({ width: 1024, height: 416 });
const CENTRE = Object.freeze({ width: 640, height: 512 });
// Speed above, gear below.
const READOUT = Object.freeze({ width: 320, height: 256 });
const READOUT_ASPECT = READOUT.width / (READOUT.height / 2);
// The middle screens are drawn in units of this many to the metre, so letters are equally large on all.
const UNITS_PER_METRE = 2720;
const FONT = '"Helvetica Neue", Arial, sans-serif';
export const WHITE = '#f2f5f8';
export const DIM = '#7d8793';
export const RED = '#ff3b30';

/** Where a readout lies on the face, from its middle and height: [x, y, width, height] in shares from the lower left. */
export function readoutAt(x, y, height) {
  const width = (height * READOUT_ASPECT * FACE.height) / FACE.width;
  return [x - width / 2, y - height / 2, width, height];
}

function drawing({ width, height }) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const texture = new THREE.CanvasTexture(canvas);
  // Decoded in the shader, like every other gamma-encoded input here.
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  return { ctx: canvas.getContext('2d'), texture };
}

export function write(ctx, text, x, y, size, color, { weight = 500, align = 'center' } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function background(ctx, { width, height }) {
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, '#0b0e12');
  shade.addColorStop(1, '#040507');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
}

export function gauge(ctx, x, top, label, value, share, color) {
  const height = 130;
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  for (const [from, stroke] of [[1, '#1d242c'], [share, color]]) {
    ctx.strokeStyle = stroke;
    ctx.beginPath();
    ctx.moveTo(x, top + height);
    ctx.lineTo(x, top + height * (1 - from));
    ctx.stroke();
  }
  write(ctx, label, x, top + height + 38, 24, DIM);
  write(ctx, value, x, top - 34, 30, WHITE);
}

/** `text` cut to `width` at the font that is set. */
function fitted(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let length = text.length;
  while (length > 1 && ctx.measureText(`${text.slice(0, length).trimEnd()}…`).width > width) length--;
  return `${text.slice(0, length).trimEnd()}…`;
}

/** Size of a middle screen in its drawing units. */
export const centreUnits = ({ width, height }) => ({ width: width * UNITS_PER_METRE, height: height * UNITS_PER_METRE });

/** Where the song's bar runs on a middle screen: [x, y, width, height] in shares from the lower left. */
export function songBar(centre) {
  const { width, height } = centreUnits(centre);
  const MARGIN = 18;
  return [MARGIN / width, (MARGIN + 2) / height, 1 - (2 * MARGIN) / width, 6 / height];
}

/** The song: its words beside its picture on a wide screen, below it on a tall or small one. */
function drawSong(ctx, centre, { title, artist, playing }, cover) {
  const { width, height } = centreUnits(centre);
  const margin = 18;
  const beside = width > height * 1.6;
  const scale = beside ? 2 : 1.2;
  const foot = 44;
  const side = beside ? height - foot - margin : Math.min(width - 2 * margin, height - foot - 46 * scale - margin);
  background(ctx, { width, height });
  if (cover) {
    ctx.drawImage(cover, margin, margin, side, side);
  } else {
    // A note, where there is no picture to show.
    ctx.fillStyle = '#1b2129';
    ctx.fillRect(margin, margin, side, side);
    ctx.fillStyle = ctx.strokeStyle = DIM;
    ctx.lineWidth = side * 0.05;
    ctx.beginPath();
    ctx.ellipse(margin + side * 0.42, margin + side * 0.7, side * 0.12, side * 0.09, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(margin + side * 0.52, margin + side * 0.68);
    ctx.lineTo(margin + side * 0.52, margin + side * 0.24);
    ctx.lineTo(margin + side * 0.68, margin + side * 0.34);
    ctx.stroke();
  }
  // A triangle while it plays, two bars while it stands still.
  const [signX, signY, sign] = [2 * margin + side, margin + 4, beside ? 26 : 20];
  ctx.fillStyle = WHITE;
  if (playing) {
    ctx.beginPath();
    ctx.moveTo(signX, signY);
    ctx.lineTo(signX + sign * 0.85, signY + sign / 2);
    ctx.lineTo(signX, signY + sign);
    ctx.fill();
  } else {
    ctx.fillRect(signX, signY, sign * 0.28, sign);
    ctx.fillRect(signX + sign * 0.5, signY, sign * 0.28, sign);
  }
  const x = beside ? signX : margin;
  const y = beside ? margin + side * 0.5 : margin + side + 8 + 12 * scale;
  for (const [line, down, size, weight, color] of [[title, 0, 21 * scale, 600, WHITE], [artist, 23 * scale, 17 * scale, 500, '#b4bdc7']]) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    write(ctx, fitted(ctx, line ?? '', width - x - margin), x, y + down, size, color, { weight, align: 'left' });
  }
  const [barX, barY, barWidth, barHeight] = songBar(centre);
  ctx.fillStyle = '#2b333d';
  ctx.fillRect(barX * width, (1 - barY - barHeight) * height, barWidth * width, barHeight * height);
}

/**
 * Loads a song's picture for drawing. Asked for with crossOrigin, one from a server that does not allow
 * it fails to load instead of tainting the canvas, which WebGL would then refuse with an exception.
 */
function loadCover(url, done) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => done(image);
  image.onerror = () => done(null);
  image.src = url;
}

/**
 * The screens of one cockpit. `textures` holds their pictures (null where there is no canvas, as in
 * tests). setCar() draws a car's screens: { face, centre } of its module and what they are drawn from,
 * { label, redline, dialRpm, accent }. show() takes what instrumentReading() returns and tells whether a
 * readout had to be drawn again. setSong() takes the state of the music player while there is a song,
 * and null for the car's own page.
 */
export function createCockpitDisplays({ load = loadCover } = {}) {
  const face = drawing(FACE);
  const centre = drawing(CENTRE);
  const readout = drawing(READOUT);
  let car = null;
  let shown = {};
  let song = null;
  let cover = { url: null, image: null };

  function drawReadout(row, text, color = WHITE) {
    if (!readout) return;
    const height = READOUT.height / 2;
    readout.ctx.clearRect(0, row * height, READOUT.width, height);
    write(readout.ctx, text, READOUT.width / 2, (row + 0.54) * height, 118, color, { weight: 600 });
    readout.texture.needsUpdate = true;
  }

  function drawCentre() {
    if (!centre || !car) return;
    const units = centreUnits(car.centre);
    centre.ctx.setTransform(CENTRE.width / units.width, 0, 0, CENTRE.height / units.height, 0, 0);
    if (song) drawSong(centre.ctx, car.centre, song, cover.image);
    else car.centre.draw(centre.ctx, units, car);
    centre.texture.needsUpdate = true;
  }

  function setCover(url) {
    if (url === cover.url) return;
    cover = { url, image: null };
    if (!url) return;
    load(url, (image) => {
      // Another song may have begun meanwhile.
      if (!image || cover.url !== url) return;
      cover.image = image;
      drawCentre();
    });
  }

  return {
    textures: { face: face?.texture ?? null, centre: centre?.texture ?? null, readout: readout?.texture ?? null },
    setCar(next) {
      car = next;
      shown = {};
      if (face) {
        background(face.ctx, FACE);
        car.face.draw(face.ctx, car);
        face.texture.needsUpdate = true;
      }
      drawCentre();
    },
    show({ speed, gear }) {
      const isNew = speed !== shown.speed || gear !== shown.gear;
      if (speed !== shown.speed) drawReadout(0, speed, car.face.speed.color);
      if (gear !== shown.gear) drawReadout(1, gear, car.face.gear.color);
      shown = { speed, gear };
      return isNew;
    },
    setSong(next) {
      const before = `${song?.title}\n${song?.artist}\n${song?.playing}\n${cover.url}`;
      song = next;
      setCover(safeCover(next?.artwork));
      // The player also reports volume and place, which are not drawn here.
      if (before !== `${song?.title}\n${song?.artist}\n${song?.playing}\n${cover.url}`) drawCentre();
    },
  };
}

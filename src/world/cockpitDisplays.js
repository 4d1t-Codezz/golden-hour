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

/** A round scale's place on the face in pixels: { x, y, radius, angleOf }; angleOf takes a share of its sweep. */
export function dialOn({ at: [cx, cy], share, sweep: [from, to] }) {
  return { x: cx * FACE.width, y: (1 - cy) * FACE.height, radius: share * FACE.height, angleOf: (part) => -(from + (to - from) * part) };
}

/**
 * Lines and figures of a round scale from 0 to `end`. steps: the distances of small, middle and large
 * lines; figure: what stands at a large one, or null; colorAt: the colour at a value.
 */
export function drawScale(ctx, dial, { end, steps: [small, middle, large], figure, size, weight = 600, colorAt }) {
  const { x, y, radius, angleOf } = dialOn(dial);
  for (let value = 0; value <= end; value += small) {
    const [cos, sin] = [Math.cos(angleOf(value / end)), Math.sin(angleOf(value / end))];
    const isLarge = value % large === 0;
    ctx.strokeStyle = colorAt(value);
    ctx.lineWidth = isLarge ? 6.5 : 3;
    const inner = radius - (isLarge ? 35 : value % middle === 0 ? 26 : 19);
    ctx.beginPath();
    ctx.moveTo(x + cos * (radius - 7), y + sin * (radius - 7));
    ctx.lineTo(x + cos * inner, y + sin * inner);
    ctx.stroke();
    const text = isLarge ? figure(value) : null;
    if (text !== null) write(ctx, text, x + cos * (radius - 60), y + sin * (radius - 60), size, colorAt(value), { weight });
  }
}

export function fillDisc(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/** The car from above between its four tyres and their pressures, 190 * scale high around x, y. */
export function drawTyres(ctx, x, y, scale, { tyre, pressures = [30, 30, 29, 29], size = 40 }) {
  const across = (value) => x + value * scale;
  const down = (value) => y + (value - 95) * scale;
  ctx.strokeStyle = '#aab4bf';
  ctx.lineWidth = 4 * scale;
  ctx.beginPath();
  ctx.moveTo(across(-34), down(12));
  ctx.bezierCurveTo(across(-14), down(0), across(14), down(0), across(34), down(12));
  ctx.bezierCurveTo(across(50), down(44), across(36), down(74), across(46), down(114));
  ctx.bezierCurveTo(across(58), down(154), across(48), down(184), across(34), down(190));
  ctx.lineTo(across(-34), down(190));
  ctx.bezierCurveTo(across(-48), down(184), across(-58), down(154), across(-46), down(114));
  ctx.bezierCurveTo(across(-36), down(74), across(-50), down(44), across(-34), down(12));
  ctx.stroke();
  pressures.forEach((pressure, i) => {
    const side = i % 2 ? 1 : -1;
    const middle = down(i < 2 ? 44 : 152);
    ctx.fillStyle = tyre;
    ctx.fillRect(across(side * 66 - 9), middle - 26 * scale, 18 * scale, 52 * scale);
    write(ctx, String(pressure), across(side * 124), middle, size * scale, WHITE, { weight: 600 });
  });
}

/** A map with the route ahead, for the middle screens. */
export function drawMap(ctx, x, y, width, height, route) {
  const point = ([across, down]) => [x + across * width, y + down * height];
  const line = (points, color, thick) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = thick;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(...point(p)) : ctx.moveTo(...point(p))));
    ctx.stroke();
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.fillStyle = '#10161d';
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = '#12251f';
  ctx.fillRect(...point([0.62, 0.08]), width * 0.26, height * 0.24);
  for (const at of [0.12, 0.3, 0.78, 0.93]) line([[at, 0], [at + 0.05, 1]], '#1f2a35', 3);
  for (const at of [0.18, 0.4, 0.62, 0.84]) line([[0, at], [1, at - 0.07]], '#1f2a35', 3);
  const road = [[0.48, 1.1], [0.5, 0.72], [0.55, 0.46], [0.7, 0.26], [0.74, -0.1]];
  line(road, '#3a4856', 15);
  line(road, route, 7);
  const [carX, carY] = point([0.5, 0.72]);
  ctx.fillStyle = WHITE;
  ctx.beginPath();
  ctx.moveTo(carX, carY - 15);
  ctx.lineTo(carX + 10, carY + 11);
  ctx.lineTo(carX, carY + 5);
  ctx.lineTo(carX - 10, carY + 11);
  ctx.fill();
  ctx.restore();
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

/** `text` in at most two lines of `width`, cut only where the second ends. */
function wrapped(ctx, text, width) {
  const words = text.split(' ');
  let first = words.shift();
  while (words.length && ctx.measureText(`${first} ${words[0]}`).width <= width) first += ` ${words.shift()}`;
  return [first, words.join(' ')].filter(Boolean).map((line) => fitted(ctx, line, width));
}

/** A title at `size` in one line, or else a little smaller in one or two: { lines, size }. */
function setTitle(ctx, text, width, size) {
  ctx.font = `600 ${size}px ${FONT}`;
  if (ctx.measureText(text).width <= width) return { lines: [text], size };
  const smaller = size * 0.84;
  ctx.font = `600 ${smaller}px ${FONT}`;
  return { lines: wrapped(ctx, text, width), size: smaller };
}

/** Size of a middle screen in its drawing units. */
export const centreUnits = ({ width, height }) => ({ width: width * UNITS_PER_METRE, height: height * UNITS_PER_METRE });

/** How much of its left the wheel hides, in the same units. */
const hiddenUnits = ({ hidden = 0 }) => hidden * UNITS_PER_METRE;

/** Where the song's bar runs on a middle screen: [x, y, width, height] in shares from the lower left. */
export function songBar(centre) {
  const { width, height } = centreUnits(centre);
  const MARGIN = 18;
  const left = hiddenUnits(centre) + MARGIN;
  return [left / width, (MARGIN + 2) / height, 1 - (left + MARGIN) / width, 6 / height];
}

/** The song: its words beside its picture on a wide screen, below it on a tall or small one. */
function drawSong(ctx, centre, { title, artist, playing }, cover) {
  const { width, height } = centreUnits(centre);
  const margin = 18;
  const left = hiddenUnits(centre) + margin;
  const free = width - left - margin;
  const beside = width > height * 1.6;
  const foot = 44;
  const square = height - foot - margin;
  const textWidth = beside ? free - square - margin : free;
  const scale = beside ? Math.min(height / 140, textWidth / 140, 2) : 1.2;
  const largest = beside ? square : Math.min(free, square - 46 * scale);
  const heading = setTitle(ctx, title ?? '', textWidth, 21 * scale);
  const secondLine = (heading.lines.length - 1) * heading.size * 1.12;
  // Below the picture, a second line of the title takes its room from the picture.
  const side = beside ? largest : Math.min(largest, square - 46 * scale - secondLine);
  background(ctx, { width, height });
  if (cover) {
    ctx.drawImage(cover, left, margin, side, side);
  } else {
    // A note, where there is no picture to show.
    ctx.fillStyle = '#1b2129';
    ctx.fillRect(left, margin, side, side);
    ctx.fillStyle = ctx.strokeStyle = DIM;
    ctx.lineWidth = side * 0.05;
    ctx.beginPath();
    ctx.ellipse(left + side * 0.42, margin + side * 0.7, side * 0.12, side * 0.09, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(left + side * 0.52, margin + side * 0.68);
    ctx.lineTo(left + side * 0.52, margin + side * 0.24);
    ctx.lineTo(left + side * 0.68, margin + side * 0.34);
    ctx.stroke();
  }
  // A triangle while it plays, two bars while it stands still.
  const [signX, signY, sign] = [left + side + margin, margin + 4, beside ? 26 : 20];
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
  const x = beside ? signX : left;
  const y = beside ? margin + side * 0.5 - secondLine / 2 : margin + side + 8 + 12 * scale;
  heading.lines.forEach((line, i) => write(ctx, line, x, y + i * secondLine, heading.size, WHITE, { weight: 600, align: 'left' }));
  ctx.font = `500 ${17 * scale}px ${FONT}`;
  write(ctx, fitted(ctx, artist ?? '', textWidth), x, y + secondLine + 23 * scale, 17 * scale, '#b4bdc7', { align: 'left' });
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

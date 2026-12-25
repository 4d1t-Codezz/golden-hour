import * as THREE from 'three';
import { safeCover } from '../music/cover.js';
import { drawEmblem } from './carEmblems.js';
import { centreUnits, navigationPlaces, shareOut, songPlaces } from './cockpitLayout.js';

// What the cockpit's screens show, and the drawing tools the cars' own faces (cockpits/*.js) share. The
// pictures are drawn once per car; while driving only the small readouts with speed and gear are drawn
// again, and the navigation's words, each only when they change. Needle, rev bar, map and the place in
// the song move in the shader (cockpit.js), so they cost no upload at all.

/** Size of the instruments' picture, pixels. A car may spread it over several faces. */
export const FACE = Object.freeze({ width: 1024, height: 416 });
/** The maker's sign on the wheel lies below the instruments in the same picture, in its left corner. */
export const SIGN = Object.freeze({ size: 320, height: FACE.height + 320 });
const CENTRE = Object.freeze({ width: 1024, height: 512 });
// Speed above, gear below.
const READOUT = Object.freeze({ width: 320, height: 256 });
const READOUT_ASPECT = READOUT.width / (READOUT.height / 2);
const FONT = '"Helvetica Neue", Arial, sans-serif';
export const WHITE = '#f2f5f8';
export const DIM = '#7d8793';
export const RED = '#ff3b30';

/** Where a readout lies on the face, from its middle and height: [x, y, width, height] in shares from the lower left. */
export function readoutAt(x, y, height) {
  const width = (height * READOUT_ASPECT * FACE.height) / FACE.width;
  return [x - width / 2, y - height / 2, width, height];
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function drawing({ width, height }) {
  if (typeof document === 'undefined') return null;
  const canvas = createCanvas(width, height);
  const texture = new THREE.CanvasTexture(canvas);
  // Decoded in the shader, like every other gamma-encoded input here.
  texture.colorSpace = THREE.NoColorSpace;
  // Seen at a slant, and the writing on them is small.
  texture.anisotropy = 8;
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

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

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

/** An arrow the way the road goes: 'exit' (off to the right), 'right', 'left' or 'straight'; `size` high, its middle at x, y. */
function drawTurn(ctx, turn, x, y, size) {
  const point = (across, up) => [x + across * size * (turn === 'left' ? -1 : 1), y - up * size];
  // Its foot and its bends, the last point being the tip.
  const line = {
    straight: [[0, -0.5], [0, 0.46]],
    exit: [[-0.18, -0.5], [-0.18, -0.08], [0.3, 0.42]],
  }[turn] ?? [[-0.26, -0.5], [-0.26, 0.16], [0.42, 0.16]];
  const [before, tip] = line.slice(-2);
  const angle = Math.atan2(tip[1] - before[1], tip[0] - before[0]);
  const barb = (side) => point(tip[0] - 0.36 * Math.cos(angle + side * 0.75), tip[1] - 0.36 * Math.sin(angle + side * 0.75));
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = size * 0.14;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  line.forEach((place, i) => (i ? ctx.lineTo(...point(...place)) : ctx.moveTo(...point(...place))));
  ctx.moveTo(...barb(1));
  ctx.lineTo(...point(...tip));
  ctx.lineTo(...barb(-1));
  ctx.stroke();
}

/**
 * What comes next and where the car is, over the ground of the map; the roads on it are the shader's.
 * guide: { road, next: { turn, name, number }, distance (as text) }.
 */
function drawNavigation(ctx, area, { road, next, distance }) {
  const places = navigationPlaces(area);
  const [x, y, width, height] = places.words;
  ctx.fillStyle = '#080b0f';
  ctx.fillRect(...area);
  ctx.fillStyle = '#10161d';
  ctx.fillRect(...places.map);
  const line = (text, left, middle, right, size, color, weight = 600) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    write(ctx, fitted(ctx, text, right - left), left, middle, size, color, { weight, align: 'left' });
  };
  const right = x + width - 8;
  const number = next.number ? `Exit ${next.number}` : '';
  // Beside the distance, if there is room for all of it.
  const drawNumber = (left, middle, size) => {
    ctx.font = `600 ${size}px ${FONT}`;
    if (ctx.measureText(number).width <= right - left) write(ctx, number, left, middle, size, '#9aa5b1', { weight: 600, align: 'left' });
  };
  if (places.road) {
    const [arrow, large, small] = [height * 0.62, height * 0.38, height * 0.32];
    const left = x + arrow + 26;
    drawTurn(ctx, next.turn, x + 14 + arrow / 2, y + height / 2, arrow);
    ctx.font = `700 ${large}px ${FONT}`;
    drawNumber(left + ctx.measureText(distance).width + 14, y + height * 0.3, small * 0.86);
    line(distance, left, y + height * 0.3, right, large, WHITE, 700);
    line(next.name, left, y + height * 0.72, right, small, WHITE);
    const [roadX, roadY, roadWidth, roadHeight] = places.road;
    ctx.font = `600 ${roadHeight * 0.68}px ${FONT}`;
    write(ctx, fitted(ctx, road, roadWidth - 16), roadX + roadWidth / 2, roadY + roadHeight / 2, roadHeight * 0.68, '#b4bdc7', { weight: 600 });
    return;
  }
  const [large, middle, small] = [clamp(height * 0.27, 25, 34), clamp(height * 0.21, 20, 28), clamp(height * 0.17, 17, 22)];
  const left = x + 12;
  const top = y + height * 0.23;
  drawTurn(ctx, next.turn, left + large * 0.45, top, large);
  ctx.font = `700 ${large}px ${FONT}`;
  drawNumber(left + large * 1.25 + ctx.measureText(distance).width + 12, top, small);
  line(distance, left + large * 1.25, top, right, large, WHITE, 700);
  line(next.name, left, y + height * 0.54, right, middle, WHITE);
  line(road, left, y + height * 0.81, right, small, '#b4bdc7', 500);
}

/** A song's picture as a sleeve that stands off the page: a shadow under it, a sheen across it and a lit edge. */
function drawCover(ctx, cover, x, y, side) {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
  ctx.shadowBlur = side * 0.08;
  ctx.shadowOffsetY = side * 0.03;
  ctx.drawImage(cover, x, y, side, side);
  ctx.restore();
  const sheen = ctx.createLinearGradient(x, y, x + side, y + side);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  sheen.addColorStop(0.42, 'rgba(255, 255, 255, 0.03)');
  sheen.addColorStop(0.43, 'rgba(0, 0, 0, 0)');
  sheen.addColorStop(1, 'rgba(0, 0, 0, 0.35)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, side, side);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, side, side);
}

/** A note, where there is no picture to show. */
function drawNote(ctx, x, y, side) {
  ctx.fillStyle = '#1b2129';
  ctx.fillRect(x, y, side, side);
  ctx.fillStyle = ctx.strokeStyle = DIM;
  ctx.lineWidth = side * 0.05;
  ctx.beginPath();
  ctx.ellipse(x + side * 0.42, y + side * 0.7, side * 0.12, side * 0.09, -0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + side * 0.52, y + side * 0.68);
  ctx.lineTo(x + side * 0.52, y + side * 0.24);
  ctx.lineTo(x + side * 0.68, y + side * 0.34);
  ctx.stroke();
}

/** The song: its words beside its picture on a wide place, below it on a tall or small one. */
function drawSong(ctx, area, { title, artist, playing }, cover) {
  const [x, y, width, height] = area;
  const { beside, margin, sign: [signX, signY, sign], bar } = songPlaces(area);
  const left = beside ? signX : x + margin;
  const textWidth = x + width - margin - left;
  const size = beside ? clamp(height * 0.21, 21, 32) : 25;
  const heading = setTitle(ctx, title ?? '', textWidth, size);
  const lineHeight = heading.size * 1.12;
  const small = Math.max(size * 0.8, 18);
  const words = heading.lines.length * lineHeight + small * 1.2;
  const above = signY - y - margin;
  const side = beside ? height - 2 * margin : Math.min(textWidth, above - words - 12);
  if (cover) drawCover(ctx, cover, x + margin, y + margin, side);
  else drawNote(ctx, x + margin, y + margin, side);
  const top = beside ? y + margin + (above - words) / 2 : y + margin + side + 6;
  heading.lines.forEach((line, i) => write(ctx, line, left, top + (i + 0.5) * lineHeight, heading.size, WHITE, { weight: 600, align: 'left' }));
  ctx.font = `500 ${small}px ${FONT}`;
  write(ctx, fitted(ctx, artist ?? '', textWidth), left, top + heading.lines.length * lineHeight + small * 0.6, small, '#b4bdc7', { align: 'left' });
  // A triangle while it plays, two bars while it stands still.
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
  ctx.fillStyle = '#2b333d';
  ctx.fillRect(...bar);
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
 * tests). setCar() draws a car's screens and the sign on its wheel: { face, centre } of its module and
 * what they are drawn from, { model, signPicture (if the wheel's file has one), label, redline, dialRpm, accent }. show() takes what
 * instrumentReading() returns and tells whether a readout had to be drawn again; showWay() does the same
 * for { road, next, distance } of the navigation. setSong() takes the state of the music player while
 * there is a song, and null for the car's own page.
 */
export function createCockpitDisplays({ load = loadCover } = {}) {
  const face = drawing({ width: FACE.width, height: SIGN.height });
  const centre = drawing(CENTRE);
  const readout = drawing(READOUT);
  let car = null;
  let shown = {};
  let song = null;
  let way = null;
  let cover = { url: null, image: null };

  function drawReadout(row, text, color = WHITE) {
    if (!readout) return;
    const height = READOUT.height / 2;
    readout.ctx.clearRect(0, row * height, READOUT.width, height);
    write(readout.ctx, text, READOUT.width / 2, (row + 0.54) * height, 118, color, { weight: 600 });
    readout.texture.needsUpdate = true;
  }

  function drawSign() {
    // Painted on a canvas of its own, as drawEmblem() clears and fills one.
    const canvas = createCanvas(SIGN.size, SIGN.size);
    if (car.signPicture) canvas.getContext('2d').drawImage(car.signPicture, 0, 0, SIGN.size, SIGN.size);
    else drawEmblem(canvas.getContext('2d'), SIGN.size, car.model);
    face.ctx.clearRect(0, FACE.height, SIGN.size, SIGN.size);
    face.ctx.drawImage(canvas, 0, FACE.height);
  }

  function drawWay() {
    if (!centre || !way) return;
    drawNavigation(centre.ctx, shareOut(car.centre, Boolean(song)).navigation, way);
    centre.texture.needsUpdate = true;
  }

  function drawCentre() {
    if (!centre || !car) return;
    const { ctx } = centre;
    const units = centreUnits(car.centre);
    const places = shareOut(car.centre, Boolean(song));
    ctx.setTransform(CENTRE.width / units.width, 0, 0, CENTRE.height / units.height, 0, 0);
    background(ctx, units);
    if (places.song) drawSong(ctx, places.song, song, cover.image);
    if (places.page && car.centre.draw) {
      const [x, y, width, height] = places.page;
      ctx.save();
      ctx.translate(x, y);
      car.centre.draw(ctx, { width, height }, car);
      ctx.restore();
    }
    centre.texture.needsUpdate = true;
    drawWay();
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
        drawSign();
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
    showWay(next) {
      const isNew = way?.road !== next.road || way.next.name !== next.next.name || way.distance !== next.distance;
      way = next;
      if (isNew) drawWay();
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

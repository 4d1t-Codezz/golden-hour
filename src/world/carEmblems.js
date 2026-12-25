import { EMBLEM_SHAPES } from './carEmblemShapes.js';

// The maker's sign in the middle of each car's steering wheel, painted in its colours. Everything is
// drawn in a square of 24 units, like the shapes.

const UNITS = 24;
const GOLD = '#d3a94c';
const SILVER = '#d9dde1';
const BLACK = '#0b0b0d';
const RED = '#b5121b';

const shape = (name) => new Path2D(EMBLEM_SHAPES[name]);

function fill(ctx, path, color) {
  ctx.fillStyle = color;
  ctx.fill(path);
}

function disc(ctx, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(12, 12, radius, 0, Math.PI * 2);
  ctx.fill();
}

/** Draws inside `outline` only. */
function within(ctx, outline, draw) {
  ctx.save();
  ctx.clip(outline);
  draw();
  ctx.restore();
}

/** Brushed metal: lighter toward the upper left. */
function metal(ctx, light = '#f4f6f8', dark = '#8d949c') {
  const shade = ctx.createLinearGradient(4, 2, 20, 22);
  shade.addColorStop(0, light);
  shade.addColorStop(0.55, SILVER);
  shade.addColorStop(1, dark);
  return shade;
}

function porsche(ctx) {
  const lines = shape('porsche');
  // Where the shield lies, and its fields within the golden lines.
  const shield = new Path2D('M2.66 1.77Q12-1.77 21.36 1.77L21.15 12.2C21 18.6 16.4 22.4 12 24 7.6 22.4 3 18.6 2.87 12.2Z');
  const name = new Path2D('M3 2.1Q12-1.36 21 2.1V4.37Q12 .91 3 4.37Z');
  const antlers = [
    new Path2D('M3.05 4.66Q7.4 3 11.76 2.96V7.5H8.35V12.45H3.2Z'),
    new Path2D('M12.12 16.25C14.2 15.7 15.6 14 15.7 12.7H20.85C20.6 17.8 17 21.6 12.12 23.4Z'),
  ];
  within(ctx, shield, () => {
    ctx.fillStyle = GOLD;
    ctx.fillRect(0, 0, UNITS, UNITS);
    const stripes = (x, edges) => edges.slice(1).forEach((bottom, i) => {
      ctx.fillStyle = i % 2 ? BLACK : RED;
      ctx.fillRect(x, edges[i], 9.9, bottom - edges[i]);
    });
    stripes(12, [2.5, 5.24, 7.72, 9.96, 12.5]);
    stripes(2.1, [12.5, 15.06, 17.55, 20.02, 24]);
    ctx.fillStyle = BLACK;
    ctx.fill(new Path2D('M8.45 7.6H15.6V12.8A3.57 3.4 0 0 1 8.45 12.8Z'));
  });
  fill(ctx, lines, GOLD);
  for (const field of [name, ...antlers]) {
    within(ctx, field, () => {
      ctx.fillStyle = GOLD;
      ctx.fillRect(0, 0, UNITS, UNITS);
      fill(ctx, lines, BLACK);
    });
  }
}

function bmw(ctx) {
  disc(ctx, 11.9, BLACK);
  fill(ctx, shape('bmw'), metal(ctx));
  const inner = 6.2;
  disc(ctx, 7.1, metal(ctx));
  for (let quarter = 0; quarter < 4; quarter++) {
    ctx.fillStyle = quarter % 2 ? '#f3f5f6' : '#1c69d4';
    ctx.beginPath();
    ctx.moveTo(12, 12);
    ctx.arc(12, 12, inner, (quarter * Math.PI) / 2, ((quarter + 1) * Math.PI) / 2);
    ctx.fill();
  }
}

function lamborghini(ctx) {
  const outline = 'C21.6 14.6 17.4 20.9 12 23.8 6.6 20.9 2.4 14.6 2.6 2.2 8.6.4 15.4.4 21.4 2.2Z';
  fill(ctx, new Path2D(`M21.4 2.2${outline}`), GOLD);
  ctx.save();
  ctx.translate(12, 11.6);
  ctx.scale(0.92, 0.93);
  ctx.translate(-12, -11.6);
  fill(ctx, new Path2D(`M21.4 2.2${outline}`), BLACK);
  ctx.restore();
  ctx.fillStyle = GOLD;
  ctx.font = '700 2.1px "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('LAMBORGHINI', 12, 3.75, 15.6);
  ctx.translate(5.6, 6);
  ctx.scale(0.54, 0.54);
  fill(ctx, shape('lamborghini'), GOLD);
}

function mercedes(ctx) {
  disc(ctx, 11.9, '#101216');
  fill(ctx, shape('mercedes'), metal(ctx, '#ffffff', '#7e858d'));
}

function mclaren(ctx) {
  // The mark over the name comes first in the shape.
  const [mark, ...name] = EMBLEM_SHAPES.mclaren.split(/(?=M6\.967)/);
  fill(ctx, new Path2D(name.join('')), metal(ctx));
  fill(ctx, new Path2D(mark), '#ff5a0a');
}

function bugatti(ctx) {
  ctx.translate(1.4, 1.4);
  ctx.scale(0.88, 0.88);
  fill(ctx, shape('bugatti'), metal(ctx));
}

function ferrari(ctx) {
  const badge = new Path2D();
  badge.roundRect(3.6, 0.3, 16.8, 23.4, 1.3);
  fill(ctx, badge, '#14150f');
  const enamel = new Path2D();
  enamel.roundRect(4.1, 0.8, 15.8, 22.4, 0.9);
  within(ctx, enamel, () => {
    ctx.fillStyle = '#ffd400';
    ctx.fillRect(4, 0, 16, UNITS);
    ['#00843d', '#f5f5f0', '#d2222d'].forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(4.1, 0.8 + i * 0.62, 15.8, 0.62);
    });
  });
  ctx.translate(3.3, 3.9);
  ctx.scale(0.74, 0.74);
  fill(ctx, shape('ferrari'), BLACK);
}

/** Two flags on crossed staffs: the chequered one of the finish, and the red one with the maker's bow tie and a lily. */
function corvette(ctx) {
  const chrome = metal(ctx, '#ffffff', '#767d85');
  const flag = (paint) => {
    // Flies up and to the left of the staff's foot.
    const cloth = new Path2D('M12 15.6 10.2 9.6 1 4.4 3.9 13Z');
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = chrome;
    ctx.lineJoin = 'round';
    ctx.stroke(cloth);
    within(ctx, cloth, paint);
    ctx.lineWidth = 0.75;
    ctx.stroke(new Path2D('M10.2 9.6 13.6 20.6'));
  };
  /** Draws along the cloth: x from its free end to the staff, y down, both 0 to 1. */
  const onCloth = (draw) => {
    ctx.transform(9.2, 5.2, 2.35, 7.3, 1, 4.4);
    draw();
  };
  ctx.save();
  ctx.translate(UNITS, 0);
  ctx.scale(-1, 1);
  flag(() => {
    ctx.fillStyle = '#c8102e';
    ctx.fillRect(0, 0, UNITS, UNITS);
    onCloth(() => {
      ctx.fillStyle = '#f5f5f5';
      ctx.fillRect(0.56, 0.36, 0.34, 0.16);
      ctx.fillRect(0.67, 0.27, 0.12, 0.34);
      ctx.fill(new Path2D('M.27.2C.36.36.33.5.29.56L.45.5 .44.66 .3.64 .31.8 .23.8 .24.64 .1.66 .09.5 .25.56C.21.5.18.36.27.2Z'));
    });
  });
  ctx.restore();
  flag(() => {
    ctx.fillStyle = '#f5f5f5';
    ctx.fillRect(0, 0, UNITS, UNITS);
    onCloth(() => {
      ctx.fillStyle = BLACK;
      for (let row = 0; row < 5; row++) for (let column = row % 2; column < 6; column += 2) ctx.fillRect(column / 6, row / 5, 1 / 6, 1 / 5);
    });
  });
}

function pagani(ctx) {
  const oval = (rx, ry, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(12, 12, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  oval(11.8, 6.4, metal(ctx));
  oval(10.9, 5.6, '#1b3f86');
  oval(10.6, 5.3, metal(ctx, '#fbfcfd', '#a3a9b0'));
  ctx.fillStyle = '#16181c';
  ctx.font = 'italic 700 4.6px "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PAGANI', 12, 12.2, 17);
}

function tesla(ctx) {
  fill(ctx, shape('tesla'), metal(ctx, '#ffffff', '#a4abb3'));
}

/** The wheel of the GT-R wears the car's own sign, not Nissan's. */
function gtr(ctx) {
  fill(ctx, shape('gtrRed'), '#c4121f');
  fill(ctx, shape('gtrMetal'), metal(ctx));
}

/** The car's name, as a racing car carries no badge. */
function redBull(ctx) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f4f5f7';
  ctx.font = '700 6.4px "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('RB22', 12, 12.2, 20);
}

/** Shelby's snake in polished metal on the black cap of the hub. */
function shelby(ctx) {
  disc(ctx, 11.9, metal(ctx));
  disc(ctx, 11.3, '#121315');
  ctx.translate(3.2, 2.6);
  ctx.scale(0.76, 0.78);
  fill(ctx, shape('cobra'), metal(ctx, '#ffffff', '#8a9199'));
  // The hood behind the head, the belly and the upper coil.
  ctx.strokeStyle = '#33373c';
  ctx.lineWidth = 0.55;
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D('M10 .8 10.2 3.4 9.4 6.8M5.6 3.2 9.2 2.6 8.6 6 7.9 6.4M10.2 3.6 11.6 6.4 11 10.6 9.1 16 8.2 20.4M11.8 19.4 12.5 22.4 18.6 21'));
}

/** Three ovals: an upright and a lying one that overlap to a T within the large one. */
function toyota(ctx) {
  ctx.strokeStyle = metal(ctx, '#ffffff', '#7e858d');
  for (const [y, rx, ry, width] of [[12, 11, 7.35, 1.5], [8.7, 6.9, 3, 1.25], [11.9, 2.75, 6.6, 1.25]]) {
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(12, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Four rings side by side, each over the one before it. */
function audi(ctx) {
  const [radius, step] = [3.35, 5.15];
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = metal(ctx, '#ffffff', '#8b9299');
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(12 + step * (i - 1.5), 12, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** The painter of each garage car's sign. */
export const EMBLEMS = {
  gt3: porsche,
  m4: bmw,
  svj: lamborghini,
  '720s': mclaren,
  amgone: mercedes,
  chiron: bugatti,
  c8: corvette,
  488: ferrari,
  huayra: pagani,
  roadster: tesla,
  gtr,
  rb22: redBull,
  sf26: ferrari,
  gt500: shelby,
  supra: toyota,
  r8: audi,
  sf90: ferrari,
};

/** Paints the sign of a garage car, filling a transparent square canvas of `size` pixels. */
export function drawEmblem(ctx, size, model) {
  ctx.save();
  ctx.setTransform(size / UNITS, 0, 0, size / UNITS, 0, 0);
  ctx.clearRect(0, 0, UNITS, UNITS);
  EMBLEMS[model](ctx);
  ctx.restore();
}

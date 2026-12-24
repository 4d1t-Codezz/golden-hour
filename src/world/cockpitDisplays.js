import * as THREE from 'three';

// What the cockpit's screens show. The faces are drawn once per car; while driving only the small
// readout with speed and gear is drawn again, and only when one of them changes. The revs move in the
// shader (cockpit.js), so they cost no upload at all.

const FACE = Object.freeze({ width: 1024, height: 416 });
const CENTRE = Object.freeze({ width: 640, height: 512 });
const READOUT = Object.freeze({ width: 320, height: 256 });
const FONT = '"Helvetica Neue", Arial, sans-serif';
const WHITE = '#f2f5f8';
const DIM = '#7d8793';
const RED = '#ff3b30';

/**
 * Where the moving parts lie on the face, as shares of its width and height from the lower left.
 * readout: [x, y, width, height]. dial: middle x, y, radius as a share of the height, and the angles
 * (radians, counter-clockwise from the right) of no revs and full revs. bar: [x, y, width, height].
 */
export const CLUSTER_LAYOUT = Object.freeze({
  dial: { readout: [0.36, 0.2, 0.28, 0.55], dial: [0.5, 0.5, 0.455], sweep: [(Math.PI * 5) / 4, -Math.PI / 4] },
  bar: { readout: [0.34, 0.09, 0.32, 0.6], bar: [0.05, 0.8, 0.9, 0.11] },
});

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

function write(ctx, text, x, y, size, color, { weight = 500, align = 'center' } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function background(ctx, { width, height }) {
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, '#0b0e12');
  shade.addColorStop(1, '#040507');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
}

// Upper end of the small gauges, clear of the figures of the rev counter.
const DIAL_GAUGES = 150;
const BAR_GAUGES = 206;

function gauge(ctx, x, top, label, value, share, color) {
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

function drawDial(ctx, { redline, dialRpm, accent }) {
  const { dial: [cx, cy, share], sweep: [from, to] } = CLUSTER_LAYOUT.dial;
  const [x, y, radius] = [cx * FACE.width, (1 - cy) * FACE.height, share * FACE.height];
  const angleOf = (rpm) => -(from + (to - from) * (rpm / dialRpm));
  const arc = (r, start, end, width, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(x, y, r, angleOf(start), angleOf(end));
    ctx.stroke();
  };
  arc(radius - 3, 0, dialRpm, 4, accent);
  arc(radius - 14, redline, dialRpm, 16, RED);
  for (let rpm = 0; rpm <= dialRpm; rpm += 250) {
    const major = rpm % 1000 === 0;
    const angle = angleOf(rpm);
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    ctx.strokeStyle = rpm >= redline ? RED : WHITE;
    ctx.lineWidth = major ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(x + cos * (radius - 8), y + sin * (radius - 8));
    ctx.lineTo(x + cos * (radius - (major ? 30 : 19)), y + sin * (radius - (major ? 30 : 19)));
    ctx.stroke();
    if (major) write(ctx, String(rpm / 1000), x + cos * (radius - 52), y + sin * (radius - 52), 32, rpm >= redline ? RED : WHITE, { weight: 600 });
  }
  write(ctx, 'rpm ×1000', x, y + radius * 0.8, 20, DIM);
  gauge(ctx, FACE.width * 0.09, DIAL_GAUGES, 'FUEL', '¾', 0.75, accent);
  gauge(ctx, FACE.width * 0.18, DIAL_GAUGES, 'OIL', '98°', 0.55, accent);
  gauge(ctx, FACE.width * 0.82, DIAL_GAUGES, 'WATER', '90°', 0.5, accent);
  gauge(ctx, FACE.width * 0.91, DIAL_GAUGES, 'BAR', '5.2', 0.65, accent);
}

function drawBar(ctx, { redline, dialRpm, accent }) {
  const [left, bottom, width, height] = CLUSTER_LAYOUT.bar.bar;
  const [x, y, w, h] = [left * FACE.width, (1 - bottom - height) * FACE.height, width * FACE.width, height * FACE.height];
  ctx.fillStyle = '#151a20';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#4a1512';
  ctx.fillRect(x + (w * redline) / dialRpm, y, w * (1 - redline / dialRpm), h);
  for (let rpm = 0; rpm <= dialRpm; rpm += 1000) {
    const at = x + (w * rpm) / dialRpm;
    ctx.fillStyle = rpm >= redline ? RED : WHITE;
    ctx.fillRect(at - 1.5, y + h + 5, 3, 10);
    write(ctx, String(rpm / 1000), at, y + h + 32, 26, rpm >= redline ? RED : WHITE, { weight: 600 });
  }
  gauge(ctx, FACE.width * 0.1, BAR_GAUGES, 'FUEL', '¾', 0.75, accent);
  gauge(ctx, FACE.width * 0.21, BAR_GAUGES, 'OIL', '98°', 0.55, accent);
  gauge(ctx, FACE.width * 0.79, BAR_GAUGES, 'WATER', '90°', 0.5, accent);
  gauge(ctx, FACE.width * 0.9, BAR_GAUGES, 'BAR', '5.2', 0.65, accent);
}

/** The middle screen: the car from above with its tyre pressures. centre: the screen's size in metres. */
function drawCentre(ctx, { label, accent, centre }) {
  // Laid out in the screen's own proportions, whatever the picture's.
  const width = centre.width > centre.height ? 640 : 400;
  const height = (width * centre.height) / centre.width;
  ctx.setTransform(CENTRE.width / width, 0, 0, CENTRE.height / height, 0, 0);
  background(ctx, { width, height });
  write(ctx, label, 24, 34, 28, WHITE, { weight: 600, align: 'left' });
  write(ctx, 'psi', width - 24, 34, 22, DIM, { align: 'right' });
  ctx.fillStyle = accent;
  ctx.fillRect(24, 58, width - 48, 3);
  const size = Math.min((height - 90) / 372, 1);
  const [x, y] = [width / 2, (height + 62) / 2];
  const outline = (scale) => {
    ctx.beginPath();
    ctx.moveTo(x - 46 * scale, y - 168 * scale);
    ctx.bezierCurveTo(x - 20 * scale, y - 186 * scale, x + 20 * scale, y - 186 * scale, x + 46 * scale, y - 168 * scale);
    ctx.bezierCurveTo(x + 84 * scale, y - 140 * scale, x + 70 * scale, y - 50 * scale, x + 74 * scale, y);
    ctx.bezierCurveTo(x + 92 * scale, y + 70 * scale, x + 84 * scale, y + 140 * scale, x + 64 * scale, y + 168 * scale);
    ctx.bezierCurveTo(x + 30 * scale, y + 178 * scale, x - 30 * scale, y + 178 * scale, x - 64 * scale, y + 168 * scale);
    ctx.bezierCurveTo(x - 84 * scale, y + 140 * scale, x - 92 * scale, y + 70 * scale, x - 74 * scale, y);
    ctx.bezierCurveTo(x - 70 * scale, y - 50 * scale, x - 84 * scale, y - 140 * scale, x - 46 * scale, y - 168 * scale);
    ctx.closePath();
  };
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#aab4bf';
  outline(size);
  ctx.fillStyle = '#141a21';
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#06080a';
  ctx.beginPath();
  ctx.ellipse(x, y + 14 * size, 48 * size, 86 * size, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const [side, end, pressure] of [[-1, -1, 32], [1, -1, 32], [-1, 1, 34], [1, 1, 34]]) {
    ctx.fillStyle = accent;
    const [tyreX, tyreY] = [x + side * 84 * size, y + end * 104 * size];
    ctx.fillRect(tyreX - 7 * size, tyreY - 28 * size, 14 * size, 56 * size);
    write(ctx, String(pressure), tyreX + side * 56, tyreY, 44, WHITE, { weight: 600 });
  }
}

/** Speed, unit and gear between the gauges; `cluster` tells how they are arranged. */
function drawReadout(ctx, cluster, { speed, gear }) {
  const { width, height } = READOUT;
  ctx.clearRect(0, 0, width, height);
  // The gear leads in a dial, the speed on a flat screen.
  const [large, small] = cluster === 'dial' ? [gear, speed] : [speed, gear];
  write(ctx, large, width / 2, height * 0.36, 156, WHITE, { weight: 600 });
  write(ctx, small, width / 2, height * 0.8, 72, WHITE, { weight: 600 });
  write(ctx, cluster === 'dial' ? 'mph' : 'gear', width / 2 + 68, height * 0.82, 26, DIM, { align: 'left' });
}

/**
 * The screens of one cockpit. `textures` holds the faces and the readout (null where there is no
 * canvas, as in tests); setCar() draws a car's faces (centre: size of its middle screen, if it has
 * one); show() takes what instrumentReading() returns and tells whether the readout had to be drawn
 * again.
 */
export function createCockpitDisplays() {
  const face = drawing(FACE);
  const centre = drawing(CENTRE);
  const readout = drawing(READOUT);
  let cluster = 'dial';
  let shown = '';
  return {
    textures: { face: face?.texture ?? null, centre: centre?.texture ?? null, readout: readout?.texture ?? null },
    setCar(car) {
      cluster = car.cluster;
      shown = '';
      if (!face) return;
      background(face.ctx, FACE);
      (cluster === 'dial' ? drawDial : drawBar)(face.ctx, car);
      face.texture.needsUpdate = true;
      if (!car.centre) return;
      drawCentre(centre.ctx, car);
      centre.texture.needsUpdate = true;
    },
    show(reading) {
      const next = `${reading.speed} ${reading.gear}`;
      if (next === shown) return false;
      shown = next;
      if (readout) {
        drawReadout(readout.ctx, cluster, reading);
        readout.texture.needsUpdate = true;
      }
      return true;
    },
  };
}

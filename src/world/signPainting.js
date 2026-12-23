/** Lettering and symbols of highway signs, drawn on a 2D canvas whose units are metres. */

const GREEN = '#00583a';
const WHITE = '#eef1ea';
const FONT = '"Overpass", "Interstate", "Helvetica Neue", Arial, sans-serif';

export const text = (g, words, x, y, size, { align = 'left', max, weight = 600 } = {}) => {
  g.font = `${weight} ${size}px ${FONT}`;
  g.textAlign = align;
  g.textBaseline = 'alphabetic';
  g.fillText(words, x, y, max);
};

/** Sign panel with a border and rounded corners. */
export function face(g, x, y, w, h, fill = GREEN, line = WHITE) {
  g.fillStyle = line;
  g.beginPath();
  g.roundRect(x, y, w, h, 0.24);
  g.fill();
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x + 0.055, y + 0.055, w - 0.11, h - 0.11, 0.19);
  g.fill();
  g.fillStyle = WHITE;
}

/** White sign for rules, with a thin black line just inside its edge; leaves black as the colour to write in. */
export function placard(g, w, h) {
  const LINE = 0.032;
  const MARGIN = 0.02;
  g.fillStyle = WHITE;
  g.beginPath();
  g.roundRect(0, 0, w, h, 0.076);
  g.fill();
  g.fillStyle = g.strokeStyle = '#15140f';
  g.lineWidth = LINE;
  const inset = MARGIN + LINE / 2;
  g.beginPath();
  g.roundRect(inset, inset, w - 2 * inset, h - 2 * inset, 0.05);
  g.stroke();
}

/** Interstate shield, `size` metres square, centred on x with its top at y. */
export function shield(g, route, x, y, size) {
  const outline = (inset) => {
    const w = size / 2 - inset;
    const top = y + inset;
    g.beginPath();
    g.moveTo(x - w * 0.78, top);
    g.quadraticCurveTo(x - w * 0.4, top + size * 0.1, x, top + size * 0.02);
    g.quadraticCurveTo(x + w * 0.4, top + size * 0.1, x + w * 0.78, top);
    g.bezierCurveTo(x + w * 1.12, top + size * 0.34, x + w * 1.05, top + size * 0.72, x, y + size - inset);
    g.bezierCurveTo(x - w * 1.05, top + size * 0.72, x - w * 1.12, top + size * 0.34, x - w * 0.78, top);
    g.closePath();
  };
  g.fillStyle = WHITE;
  outline(0);
  g.fill();
  g.save();
  outline(0.03);
  g.clip();
  g.fillStyle = '#143f87';
  g.fillRect(x - size, y, size * 2, size);
  g.fillStyle = '#a5202a';
  g.fillRect(x - size, y, size * 2, size * 0.27);
  g.restore();
  g.fillStyle = WHITE;
  text(g, 'INTERSTATE', x, y + size * 0.215, size * 0.115, { align: 'center' });
  text(g, route, x, y + size * 0.72, size * (route.length > 2 ? 0.4 : 0.5), { align: 'center' });
}

/** Arrow with its tip at (x, y), pointing along `angle` (0 is up). */
export function arrow(g, x, y, size, angle) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  for (const [px, py] of [[0, 0], [0.42, 0.46], [0.2, 0.42], [0.13, 1], [-0.13, 1], [-0.2, 0.42], [-0.42, 0.46]]) g.lineTo(px * size, py * size);
  g.fill();
  g.restore();
}

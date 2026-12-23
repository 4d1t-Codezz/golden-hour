import { cellOf, paintedTexture, texturePatch } from './signAtlas.js';

/** Signs of the freeway tunnels, painted into one small atlas. Names and wording are invented. */
const SIZE = [1024, 512];

export const TUNNEL_NAMES = Object.freeze(['LIVE OAK TUNNEL', 'HERON POND TUNNEL', 'PECAN ROW TUNNEL', 'COTTON GIN TUNNEL']);
/** Height of the lowest part over the lanes that a driver must fit under, as a US sign gives it. */
export const CLEARANCE = Object.freeze({ metres: 4.72, text: '15\'-6"' });
const METRES_PER_FOOT = 0.3048;

const NAME = { width: 512, height: 48, columns: 2, top: 0 };
const PLATE = { width: 256, height: 48, columns: 4, top: 96 };
const EXIT = { width: 256, height: 96, columns: 4, top: 144 };
const SMALL = { width: 128, height: 128, columns: 8, top: 336 };

/** Distances on the exit signs, in feet, to the exit behind and the one ahead. */
const EXIT_STEPS = 6;

const GREEN = '#0b8f4a';
const PLATES = [
  [`CLEARANCE ${CLEARANCE.text}`, '#f6c915', '#141414'], ['EMERGENCY EXIT', GREEN, '#ffffff'],
  ['FIRE HOSE', '#c4161c', '#ffffff'], ['NO STOPPING', '#f3f3ef', '#15171a'],
];

/** The running figure of an emergency exit, in a box `size` high centred on (x, y). */
function runner(g, x, y, size, mirrored) {
  g.save();
  g.translate(x, y);
  g.scale((mirrored ? -size : size) / 100, size / 100);
  g.lineCap = g.lineJoin = 'round';
  g.beginPath();
  g.arc(16, -36, 9.5, 0, Math.PI * 2);
  g.fill();
  const limb = (width, ...points) => {
    g.lineWidth = width;
    g.beginPath();
    points.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
    g.stroke();
  };
  limb(15, [8, -18], [-4, 8]);
  limb(8, [9, -19], [25, -8], [35, -16]);
  limb(8, [6, -20], [-14, -16], [-22, -1]);
  limb(10, [-3, 9], [14, 20], [10, 42]);
  limb(10, [-5, 9], [-12, 28], [-34, 32]);
  g.restore();
}

function arrow(g, x, y, size, direction) {
  g.beginPath();
  g.moveTo(x + direction * size, y);
  g.lineTo(x - direction * size * 0.4, y - size);
  g.lineTo(x - direction * size * 0.4, y + size);
  g.fill();
}

const patchesOf = (layout, count) => Object.freeze(Array.from({ length: count }, (_, i) => Object.freeze(texturePatch(SIZE, layout, i))));
export const NAME_PATCHES = patchesOf(NAME, TUNNEL_NAMES.length);
const plates = patchesOf(PLATE, PLATES.length);
const small = patchesOf(SMALL, 3);
export const PLATE_PATCHES = Object.freeze({ clearance: plates[0], exit: plates[1], hose: plates[2], noStopping: plates[3] });
export const LANE_OPEN = small[0];
export const EXIT_FLAG = small[1];
export const TELEPHONE = small[2];
const exits = patchesOf(EXIT, EXIT_STEPS);

/** The sign for a place `behind` metres after an emergency exit and `ahead` metres before the next. */
export function exitSignFor(behind, ahead) {
  const step = Math.round((behind / (behind + ahead)) * (EXIT_STEPS + 1));
  return exits[Math.min(Math.max(step, 1), EXIT_STEPS) - 1];
}

/** @param {number} spacing metres between emergency exits */
export function createTunnelSignTexture(spacing) {
  return paintedTexture(SIZE, (g) => {
    const write = (text, x, y, width, size, colour, style = '700') => {
      g.font = `${style} ${size}px "Helvetica Neue", Arial, sans-serif`;
      g.fillStyle = colour;
      g.fillText(text, x, y, width);
    };
    const ground = ({ x, y, width, height }, colour) => {
      g.fillStyle = colour;
      g.fillRect(x, y, width, height);
    };
    for (const [i, name] of TUNNEL_NAMES.entries()) {
      const { x, y, width, height } = cellOf(NAME, i);
      g.letterSpacing = '5px';
      write(name, x + width / 2, y + height / 2 + 2, width - 40, 38, '#f4f1e8', '600');
      g.letterSpacing = '0px';
    }
    for (const [i, [text, board, ink]] of PLATES.entries()) {
      const cell = cellOf(PLATE, i);
      ground(cell, board);
      write(text, cell.x + cell.width / 2, cell.y + cell.height / 2 + 1, cell.width - 20, 33, ink, '800');
    }
    for (let i = 0; i < EXIT_STEPS; i++) {
      const cell = cellOf(EXIT, i);
      const { x, y } = cell;
      ground(cell, GREEN);
      const share = (i + 1) / (EXIT_STEPS + 1);
      const feet = (metres) => `${Math.round(metres / METRES_PER_FOOT / 10) * 10}`;
      g.fillStyle = g.strokeStyle = '#ffffff';
      runner(g, x + 128, y + 48, 82, share < 0.5);
      arrow(g, x + 20, y + 26, 13, -1);
      arrow(g, x + 236, y + 26, 13, 1);
      write(feet(spacing * share), x + 46, y + 68, 76, 38, '#ffffff');
      write(feet(spacing * (1 - share)), x + 210, y + 68, 76, 38, '#ffffff');
    }
    const [lane, flag, telephone] = [0, 1, 2].map((i) => cellOf(SMALL, i));
    ground(lane, '#050706');
    g.fillStyle = '#2bff7c';
    g.fillRect(lane.x + 53, lane.y + 18, 22, 52);
    g.beginPath();
    g.moveTo(lane.x + 24, lane.y + 62);
    g.lineTo(lane.x + 104, lane.y + 62);
    g.lineTo(lane.x + 64, lane.y + 112);
    g.fill();
    ground(flag, GREEN);
    g.fillStyle = g.strokeStyle = '#ffffff';
    runner(g, flag.x + 64, flag.y + 50, 84, false);
    write('EXIT', flag.x + 64, flag.y + 110, 110, 30, '#ffffff', '800');
    ground(telephone, '#1257b8');
    write('SOS', telephone.x + 64, telephone.y + 66, 110, 56, '#ffffff', '800');
  });
}

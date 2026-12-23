import * as THREE from 'three';
import { LINING } from './tunnelMaterial.js';
import { FACING } from './tunnelGeometry.js';
import { BORE, ONCOMING_BORE, every } from './tunnelProfile.js';
import { NAME_PATCHES, PLATE_PATCHES } from './tunnelSigns.js';
import { sceneryRandom } from './random.js';

/** The headwall spans both bores; the lid behind it is planted. */
const HEADWALL = Object.freeze({ left: -34.4, right: 15.2, foot: -2, top: 10.4, face: 1.3, back: -0.5 });
const FRAME = Object.freeze({ width: 0.8, proud: 0.25 });
const LID = 9.6;
/** Top of the low wall along the lid's edge, and heights of the rails over it. */
const PARAPET = 11.05;
const RAILS = [11.3, 11.55];
/** Street level beside the freeway lies this far below the road at most. */
const STREET = -1.1;
/** Stepped retaining walls beside the approach, from the headwall outward. */
const WING = Object.freeze({ step: 4, tops: [5.2, 4.4, 3.6, 2.8, 2, 1.4], thickness: 0.45, right: 13.3, left: -31.95 });
/** Where the planted banks beside the tunnel meet the street, clear of the frontage road and the lots. */
const BANK_FOOT = Object.freeze({ right: 20.8, left: -36.4 });

/**
 * @param {number} mouth metres along the tunnel of this end
 * @param {number} out +1 when leaving the tunnel here leads along the road, -1 when against it
 */
function buildHeadwall(tunnel, mouth, out, name) {
  const at = (...outside) => outside.map((d) => mouth + out * d).sort((a, b) => a - b);
  const { left, right, foot, top, face, back } = HEADWALL;
  const block = (lateral, height, finish = LINING.PORTAL, depth = [back, face]) => tunnel.box(at(...depth), lateral, height, finish);
  block([BORE.right, right], [foot, top]);
  block([ONCOMING_BORE.right, BORE.left], [foot, top]);
  block([left, ONCOMING_BORE.left], [foot, top]);
  for (const bore of [BORE, ONCOMING_BORE]) {
    block([bore.left, bore.right], [bore.ceiling, top]);
    // Cast surround, proud of the wall.
    const depth = [face, face + FRAME.proud];
    const outer = [bore.left - FRAME.width, bore.right + FRAME.width];
    block(outer, [bore.ceiling, bore.ceiling + FRAME.width], LINING.COPING, depth);
    block([outer[0], bore.left], [foot, bore.ceiling], LINING.COPING, depth);
    block([bore.right, outer[1]], [foot, bore.ceiling], LINING.COPING, depth);
  }
  // Cornice with a strip of light under it, then the parapet and its railing.
  block([left - 0.4, right + 0.4], [top, top + 0.42], LINING.COPING, [back - 0.4, face + 0.45]);
  block([left + 0.3, right - 0.3], [top - 0.07, top], LINING.GUIDE, [face + 0.3, face + 0.38]);
  block([left, right], [top + 0.42, PARAPET], LINING.PORTAL, [face - 0.55, face - 0.2]);
  for (const height of RAILS) block([left, right], [height - 0.03, height + 0.03], LINING.TRAY, [face - 0.41, face - 0.35]);
  const posts = Math.round((right - left) / 2.4);
  for (let i = 0; i <= posts; i++) {
    const lateral = left + 0.05 + ((right - left - 0.1) * i) / posts;
    block([lateral - 0.03, lateral + 0.03], [PARAPET, RAILS.at(-1)], LINING.TRAY, [face - 0.41, face - 0.35]);
  }

  const facing = out < 0 ? FACING.BACK : FACING.AHEAD;
  const [front] = at(face + 0.03);
  tunnel.sign([front, 0, 9.86], facing, 8.6, name, LINING.LETTERS);
  const [plate] = at(face + FRAME.proud + 0.02);
  tunnel.sign([plate, 0, BORE.ceiling + 0.4], facing, 3.4, PLATE_PATCHES.clearance, LINING.PLATE);
}

/** Dome of leaves, sunk a little into the bank. */
function plantShrub(tunnel, [along, lateral, height], radius, squash) {
  const dome = new THREE.SphereGeometry(radius, 7, 3, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(1, squash, 1).rotateX(Math.PI / 2);
  tunnel.solid(dome, along, lateral, height, LINING.PLANTING);
}

/** Planted bank from a crest at the wall down to the street; both ends are { along, crest: [lateral, height] }. */
function buildBank(tunnel, from, to, foot, random) {
  const side = Math.sign(foot);
  const corner = ({ along, crest }) => [along, ...crest];
  const toe = ({ along }) => [along, foot, STREET];
  const width = Math.abs(foot - from.crest[0]);
  const rise = from.crest[1] - STREET;
  const slope = Math.hypot(width, rise);
  tunnel.face([corner(from), corner(to), toe(to), toe(from)], [0, (side * rise) / slope, width / slope], LINING.PLANTING);
  const length = Math.abs(to.along - from.along);
  for (let i = 0; i < (length * width) / 16; i++) {
    const [u, v] = [random.next(), random.between(0.08, 0.83)];
    const mix = (a, b, t) => a + (b - a) * t;
    const crest = [mix(from.crest[0], to.crest[0], u), mix(from.crest[1], to.crest[1], u)];
    plantShrub(tunnel, [mix(from.along, to.along, u), mix(crest[0], foot, v), mix(crest[1], STREET, v) - 0.15], random.between(0.5, 1.2), random.between(0.6, 1));
  }
}

/** Retaining walls that step down along the approach and hold the banks back. */
function buildWings(tunnel, mouth, out, random) {
  const { face } = HEADWALL;
  for (const side of [1, -1]) {
    const inner = side > 0 ? WING.right : WING.left;
    const lateral = [inner, inner + side * WING.thickness].sort((a, b) => a - b);
    const crest = inner + side * WING.thickness;
    const foot = side > 0 ? BANK_FOOT.right : BANK_FOOT.left;
    WING.tops.forEach((top, i) => {
      const ends = [mouth + out * (face + i * WING.step), mouth + out * (face + (i + 1) * WING.step)];
      const along = [...ends].sort((a, b) => a - b);
      tunnel.box([along[0] + 0.015, along[1] - 0.015], lateral, [HEADWALL.foot, top], LINING.PORTAL);
      tunnel.box(along, [lateral[0] - 0.08, lateral[1] + 0.08], [top, top + 0.16], LINING.COPING);
      const next = WING.tops[i + 1] ?? 0.4;
      buildBank(tunnel, { along: ends[0], crest: [crest, top - 0.3] }, { along: ends[1], crest: [crest, next - 0.3] }, foot, random);
    });
  }
  // A planter in the median leads up to the pier between the bores.
  const along = [mouth + out * face, mouth + out * (face + 6.5)].sort((a, b) => a - b);
  tunnel.box(along, [-14.7, -12], [HEADWALL.foot, 0.95], LINING.PORTAL);
  tunnel.box([along[0] + 0.12, along[1] - 0.12], [-14.55, -12.15], [0.9, 1.75], LINING.PLANTING);
}

/** Both portals, the lid between them and the banks along its sides. */
export function buildPortals(tunnel, length, index) {
  const random = sceneryRandom(7100 + index);
  for (const [mouth, out] of [[0, -1], [length, 1]]) {
    buildHeadwall(tunnel, mouth, out, NAME_PATCHES[index]);
    buildWings(tunnel, mouth, out, random);
  }
  const { left, right, foot } = HEADWALL;
  const stations = [...every(18, 0, length), length];
  tunnel.sweep([
    { a: [left, foot], b: [left, LID], part: LINING.PORTAL },
    { a: [left, LID], b: [right, LID], part: LINING.PLANTING },
    { a: [right, LID], b: [right, foot], part: LINING.PORTAL },
  ], stations);
  for (let i = 1; i < stations.length; i++) {
    for (const [wall, bankFoot, crest] of [[right, BANK_FOOT.right, 3.2], [left, BANK_FOOT.left, 1.2]]) {
      buildBank(tunnel, { along: stations[i - 1], crest: [wall, crest] }, { along: stations[i], crest: [wall, crest] }, bankFoot, random);
    }
  }
}

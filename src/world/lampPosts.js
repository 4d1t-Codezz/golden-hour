import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { STREET_LAMPS } from '../render/nightLights.js';
import { FINISH, box, finished } from './roadsideParts.js';

/** Top of the concrete foot a post stands on, metres above the road: level with the barriers. */
const FOOT = 1;
/** Radii of the pole at its foot and at its top, and how high it reaches. */
const POLE = Object.freeze({ foot: 0.115, top: 0.06, height: 10.95 });
/** Where the arms are clamped to the pole. */
const CLAMP = 10.45;
/** The lens, or the rim of the drop glass, is where the light comes from. */
const HEAD = Object.freeze({ x: -STREET_LAMPS.arm, y: STREET_LAMPS.height });

const { STEEL, CONCRETE, LENS, BOWL, PIPE } = FINISH;

const poleRadius = (y) => POLE.foot + ((POLE.top - POLE.foot) * (y - FOOT)) / (POLE.height - FOOT);

/** Round pipe along `curve` whose radius changes evenly from one end to the other. */
function taperedPipe(curve, segments, sides, from, to) {
  const pipe = new THREE.TubeGeometry(curve, segments, 1, sides).toNonIndexed();
  const { position, normal, uv } = pipe.attributes;
  const radii = Array.from({ length: position.count }, (_, i) => from + (to - from) * uv.getX(i));
  // Pulls the wall of a pipe of radius 1 in toward its axis.
  radii.forEach((radius, i) => {
    const inward = radius - 1;
    position.setXYZ(i, position.getX(i) + normal.getX(i) * inward, position.getY(i) + normal.getY(i) * inward, position.getZ(i) + normal.getZ(i) * inward);
  });
  return finished(pipe, PIPE).setAttribute('thickness', new THREE.Float32BufferAttribute(radii, 1));
}

const round = (top, bottom, height, sides, [x, y, z], finish) =>
  finished(new THREE.CylinderGeometry(top, bottom, height, sides).translate(x, y, z), finish, sides > 6);

/** Rounded shell: half a sphere above its rim and another below, each squashed to its own height. */
function shell([length, above, below, width], [x, y, z], finish) {
  const geometry = new THREE.SphereGeometry(1, 14, 8);
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const up = position.getY(i);
    position.setXYZ(i, position.getX(i) * length, up * (up > 0 ? above : below), position.getZ(i) * width);
  }
  geometry.computeVertexNormals();
  return finished(geometry.translate(x, y, z), finish, true);
}

/** Outline swept across the arm; [x, y] pairs anticlockwise, measured from the lens. */
function profile(outline, width) {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(HEAD.x + x, HEAD.y + y)));
  return finished(new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, steps: 1 }).translate(0, 0, -width / 2), STEEL);
}

/** What hangs on the end of the arm, and where the arm meets it: metres back from the lens and up. */
const HEADS = {
  /** Flat LED cobra head: a slim plate of lenses, and behind it the bay with the electronics. */
  led: {
    socket: [0.45, 0.04],
    body: () => [
      profile([[-0.41, 0.014], [-0.37, 0], [0.15, 0], [0.18, -0.022], [0.43, -0.022], [0.47, 0.01], [0.47, 0.07], [0.42, 0.105], [0.18, 0.105], [0.13, 0.066], [-0.35, 0.05], [-0.41, 0.036]], 0.34),
      box([0.46, 0.012, 0.28], [HEAD.x - 0.11, HEAD.y - 0.004, 0], LENS),
    ],
    detail: () => Array.from({ length: 9 }, (_, i) => box([0.42, 0.03, 0.006], [HEAD.x - 0.12, HEAD.y + 0.068, (i - 4) * 0.035], STEEL)),
  },
  /** Older cobra head: a rounded cast shell over a bowl of prismatic glass that hangs below it. */
  sodium: {
    socket: [0.5, 0.05],
    body: () => [
      shell([0.37, 0.125, 0.07, 0.165], [HEAD.x + 0.06, HEAD.y + 0.035, 0], STEEL),
      finished(new THREE.CylinderGeometry(0.042, 0.072, 0.32, 10).rotateZ(-Math.PI / 2).translate(HEAD.x + 0.4, HEAD.y + 0.05, 0), STEEL, true),
      shell([0.23, 0.01, 0.19, 0.145], [HEAD.x - 0.04, HEAD.y + 0.01, 0], BOWL),
    ],
    detail: () => [box([0.05, 0.04, 0.05], [HEAD.x + 0.21, HEAD.y - 0.03, 0], STEEL)],
  },
};

/** Arm that sweeps up from the clamp and levels out where the head sits on it. */
function arm([back, up]) {
  const path = new THREE.CatmullRomCurve3([
    [-0.04, CLAMP], [-0.3, CLAMP + 0.5], [-0.95, CLAMP + 1], [-1.8, CLAMP + 1.25], [HEAD.x + back - 0.05, HEAD.y + up],
  ].map(([x, y]) => new THREE.Vector3(x, y, 0)));
  return taperedPipe(path, 10, 8, 0.055, 0.03);
}

/** The same parts once more for the arm on the other side. */
const mirrored = (parts, twin) => (twin ? [...parts(), ...parts().map((part) => part.rotateY(Math.PI))] : parts());

/**
 * Street lamp on a tapered galvanised pole, as seen from any distance. Its arm reaches toward -x; with
 * `twin` a second one reaches the other way.
 */
function lampPost(head, twin) {
  const pole = new THREE.LineCurve3(new THREE.Vector3(0, FOOT, 0), new THREE.Vector3(0, POLE.height, 0));
  return mergeGeometries([
    taperedPipe(pole, 1, 10, POLE.foot, POLE.top),
    round(0.082, 0.082, 0.34, 10, [0, CLAMP, 0], STEEL),
    round(0.02, POLE.top + 0.012, 0.05, 10, [0, POLE.height + 0.02, 0], STEEL),
    ...mirrored(() => [arm(head.socket), ...head.body()], twin),
  ]);
}

/** What only shows from close by: base plate and bolts, hand hole, flange of the arm, cooling fins, light sensor. */
function lampPostDetail(head, twin) {
  const bolts = [[-1, -1], [-1, 1], [1, 1], [1, -1]].flatMap(([x, z]) => [
    round(0.015, 0.015, 0.15, 6, [x * 0.155, FOOT + 0.06, z * 0.155], STEEL),
    round(0.031, 0.031, 0.028, 6, [x * 0.155, FOOT + 0.055, z * 0.155], STEEL),
  ]);
  const handHole = FOOT + 0.55;
  const wall = -poleRadius(handHole);
  return mergeGeometries([
    box([0.42, 0.04, 0.42], [0, FOOT + 0.02, 0], STEEL),
    ...bolts,
    round(POLE.foot + 0.006, POLE.foot + 0.03, 0.05, 10, [0, FOOT + 0.065, 0], STEEL),
    // Frame and lid of the hand hole, on the side of the traffic.
    box([0.05, 0.27, 0.13], [wall + 0.012, handHole, 0], STEEL),
    box([0.05, 0.2, 0.085], [wall + 0.004, handHole, 0], STEEL),
    ...mirrored(() => [
      box([0.03, 0.3, 0.13], [-0.085, CLAMP, 0], STEEL),
      round(0.04, 0.045, 0.07, 8, [HEAD.x + 0.3, HEAD.y + 0.14, 0], STEEL),
      ...head.detail(),
    ], twin),
  ]);
}

/** Name of the part that is the post for a lamp of this kind, alone or with a second arm. */
export const lampPostName = (kind, twin) => `${kind}${twin ? 'Twin' : ''}LampPost`;

/**
 * The posts and their concrete foot as roadside parts (see PARTS in roadsideParts.js). Each post has a second part of the name plus
 * 'Detail' for what is lost from afar.
 */
export const LAMP_POSTS = Object.freeze({
  // Beyond its reach the barriers hide it.
  lampFoot: { create: () => finished(new THREE.CylinderGeometry(0.36, 0.38, FOOT + 0.3, 8).rotateY(Math.PI / 8).translate(0, (FOOT - 0.3) / 2, 0), CONCRETE), reach: 300, small: true },
  ...Object.fromEntries(Object.entries(HEADS).flatMap(([kind, head]) => [false, true].flatMap((twin) => [
  [lampPostName(kind, twin), { create: () => lampPost(head, twin), reach: 2000 }],
  [`${lampPostName(kind, twin)}Detail`, { create: () => lampPostDetail(head, twin), reach: 300, small: true }],
]))),
});

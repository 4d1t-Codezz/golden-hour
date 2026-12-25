import { Vector3 } from 'three';

// How the cockpit is fitted to a car: the `fit` of its module in cockpits/. Car space, metres: ground at
// y 0, nose toward +z, the driver on +x. The windscreen and the side windows are measured from the
// car's own glass, so the pillars stand where they do outside and the bonnet shows as far as it would.
//   open     instead of all that follows but the wheel and the colours, for a car without a roof, whose own body
//            stays in view: { edge: [x from the driver, y, z of its front] } of the opening the driver sits in
//   eye      the driver's eyes
//   screen   windscreen: [y, z] in the middle of its lower and upper edge, [x, y, z] of its corners
//   belt     lower edge of the side window: x, then y beside the dashboard and beside the seat
//   mirror   how far outside the belt's x the door mirror begins, clear of the window's struts
//   dash     height of the dashboard's top and z of the edge that faces the driver; hood: half the width
//            of the hood over the instruments, if it is not 0.185, or 0 for none
//   wipers   'single' for a car with one long wiper; two if it does not say (game/wipers.js)
//   wheel    middle of the steering wheel [y, z], its radius, how far its top leans away (radians); held: how
//            far above its middle the hands hold it (radians), if not as driverHands.js has it;
//            marked: whether a modelled rim has a mark in the accent's colour at its top
//   trim     what the band along the doors is made of (a key of COCKPIT_PART)
//   lightLine  height of a line of light along the dashboard and the doors, in the colour colors.light, and how
//            far it falls with each metre back along the doors; none if left out
//   colors   leather, second (leather in the second colour), stitching, and the accent of the instruments
//            and small parts; light: the colour of the light under the trim at night, if the car has any;
//            sign: the metal of a sign that is part of a modelled wheel, if not silver

/** Where the windscreen meets the dashboard at x: [y, z]. */
export function screenBaseAt({ base, baseSide }, x) {
  const share = Math.min(Math.abs(x) / baseSide[0], 1.05) ** 2.3;
  return [base[0] + (baseSide[1] - base[0]) * share, base[1] + (baseSide[2] - base[1]) * share];
}

/**
 * For a point of the car's body: whether the driver may see it from inside. That is what lies ahead of
 * the windscreen, and beside the side windows the door mirrors and the shoulders of the doors.
 */
export function aheadOfCabin({ screen, belt, dash, mirror }) {
  const [beltX, beltY] = belt;
  return (x, y, z) => {
    if (z > screenBaseAt(screen, x)[1] - 0.02) return true;
    if (z < dash.z - 0.45 || y < beltY - 0.2) return false;
    const out = Math.abs(x) - beltX;
    const isShoulder = out > -0.02 && y < beltY - 0.03;
    // The mirror stands clear of the door; the window's frame, which must go, closes in on it forward.
    const isMirror = out > mirror + 2 * Math.max(z - dash.z - 0.2, 0) && z < dash.z + 0.3;
    return isShoulder || isMirror;
  };
}

// Where the cabin ends behind the driver.
const CABIN_END = -1.6;
const normal = new Vector3();
const axis = new Vector3();

/**
 * Whether a box in car space (its middle, turn and half size) reaches through the windscreen into the
 * cabin.
 */
export function reachesCabin({ screen, belt, open, eye }, middle, quaternion, half) {
  // In an open car nothing keeps a piece out: it goes before it fills the picture.
  if (open) return middle.distanceTo(axis.fromArray(eye)) < 0.45 + Math.max(half.x, half.y, half.z);
  const { base, top } = screen;
  /** Half the thickness of the box as seen along `direction`. */
  const thickness = (direction) =>
    ['x', 'y', 'z'].reduce((sum, name) => sum + Math.abs(axis.set(+(name === 'x'), +(name === 'y'), +(name === 'z')).applyQuaternion(quaternion).dot(direction)) * half[name], 0);
  if (Math.abs(middle.x) - thickness(normal.set(1, 0, 0)) > belt[0]) return false;
  if (middle.z + thickness(normal.set(0, 0, 1)) < CABIN_END) return false;
  if (middle.y - thickness(normal.set(0, 1, 0)) > top[0]) return false;
  // Forward and up, square to the glass.
  normal.set(0, base[1] - top[1], top[0] - base[0]).normalize();
  const ahead = (middle.y - base[0]) * normal.y + (middle.z - base[1]) * normal.z;
  return ahead < thickness(normal);
}

/** The space of a rear-view mirror with what it hangs from: two corners [x, y, z], metres from its middle. */
export const MIRROR_SPACE = Object.freeze({ from: [-0.25, -0.055, -0.035], to: [0.25, 0.1, 0.21] });

// Metres ahead of the cabin's camera, which swings forward under braking, that a mirror needs to be seen whole.
const MIRROR_ROOM = 0.17;

/** Whether a camera at `seat` [x, y, z] is as good as past the rear-view mirror, if there is one. */
export const passesMirror = (mirrorAt, seat) => Boolean(mirrorAt) && mirrorAt.z - seat[2] < MIRROR_ROOM;

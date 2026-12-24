// How the cockpit is fitted to a car: the `fit` of its module in cockpits/. Car space, metres: ground at
// y 0, nose toward +z, the driver on +x. The windscreen and the side windows are measured from the
// car's own glass, so the pillars stand where they do outside and the bonnet shows as far as it would.
//   eye      the driver's eyes
//   screen   windscreen: [y, z] in the middle of its lower and upper edge, [x, y, z] of its corners
//   belt     lower edge of the side window: x, then y beside the dashboard and beside the seat
//   mirror   how far outside the belt's x the door mirror begins, clear of the window's struts
//   dash     height of the dashboard's top and z of the edge that faces the driver; hood: half the width
//            of the hood over the instruments, if it is not 0.185, or 0 for none
//   wheel    middle of the steering wheel [y, z], its radius, how far its top leans away (radians)
//   trim     what the band along the doors is made of (a key of COCKPIT_PART)
//   colors   leather, second (leather in the second colour), stitching, and the accent of the instruments
//            and small parts; light: the colour of the light under the trim at night, if the car has any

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

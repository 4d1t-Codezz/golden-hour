// How the one cockpit (cockpitGeometry.js) is fitted to each garage car. Car space, metres: ground at
// y 0, nose toward +z, the driver on +x. The windscreen and the side windows are measured from the
// car's own glass, so the pillars stand where they do outside and the bonnet shows as far as it would.
//   eye      the driver's eyes
//   screen   windscreen: [y, z] in the middle of its lower and upper edge, [x, y, z] of its corners
//   belt     lower edge of the side window: x, then y beside the dashboard and beside the seat
//   mirror   how far outside the belt's x the door mirror begins, clear of the window's struts
//   dash     height of the dashboard's top and z of the edge that faces the driver
//   wheel    middle of the steering wheel [y, z], its radius, how far its top leans away (radians),
//            its outline ('round', 'flat' at the bottom, 'square') and what the rim is covered with
//   cluster  'dial' for a round rev counter in the middle, 'bar' for a flat screen with a rev bar
//   screen2  the screen in the middle of the dashboard: 'tablet' stands on it, 'portrait' runs down
//            the centre stack, 'flush' lies in it
//   vents    'round' or 'slats'
//   trim     what the band across the dashboard is made of
//   colors   leather, stitching, and the accent of the instruments and small parts

export const COCKPIT_FITS = Object.freeze({
  '488': {
    eye: [0.37, 1.003, -0.1],
    screen: { base: [0.78, 1.42], baseSide: [0.735, 0.775, 1.14], top: [1.125, 0.42], topSide: [0.55, 1.09, 0.36] },
    belt: [0.72, 0.815, 0.86],
    mirror: 0.01,
    dash: { y: 0.845, z: 0.56 },
    wheel: { at: [0.745, 0.34], radius: 0.178, lean: 0.4, outline: 'flat', cover: 'LEATHER' },
    cluster: 'dial',
    screen2: 'none',
    vents: 'round',
    trim: 'CARBON',
    colors: { leather: '#17171a', stitching: '#c4161c', accent: '#f2c200' },
  },
  gt3: {
    eye: [0.36, 1.15, -0.25],
    screen: { base: [0.925, 0.94], baseSide: [0.7, 0.92, 0.66], top: [1.285, 0.21], topSide: [0.54, 1.245, 0.14] },
    belt: [0.72, 0.945, 0.955],
    mirror: 0.01,
    dash: { y: 0.965, z: 0.44 },
    wheel: { at: [0.865, 0.215], radius: 0.18, lean: 0.4, outline: 'round', cover: 'SUEDE' },
    cluster: 'dial',
    screen2: 'flush',
    vents: 'slats',
    trim: 'CARBON',
    colors: { leather: '#151517', stitching: '#b3b6ba', accent: '#f0b400' },
  },
  m4: {
    eye: [0.37, 1.158, -0.26],
    screen: { base: [0.985, 0.8], baseSide: [0.7, 0.985, 0.62], top: [1.265, 0.27], topSide: [0.57, 1.265, 0.17] },
    belt: [0.78, 0.965, 0.985],
    mirror: 0.01,
    dash: { y: 1.0, z: 0.4 },
    wheel: { at: [0.895, 0.18], radius: 0.185, lean: 0.4, outline: 'round', cover: 'LEATHER' },
    cluster: 'bar',
    screen2: 'tablet',
    vents: 'slats',
    trim: 'CARBON',
    colors: { leather: '#18181b', stitching: '#3b78c4', accent: '#e23a2e' },
  },
  svj: {
    eye: [0.37, 0.93, 0.064],
    screen: { base: [0.715, 1.44], baseSide: [0.79, 0.75, 1.2], top: [1.035, 0.54], topSide: [0.57, 1.01, 0.47] },
    belt: [0.76, 0.765, 0.86],
    mirror: 0.07,
    dash: { y: 0.785, z: 0.66 },
    wheel: { at: [0.68, 0.47], radius: 0.178, lean: 0.42, outline: 'flat', cover: 'SUEDE' },
    cluster: 'bar',
    screen2: 'flush',
    vents: 'slats',
    trim: 'CARBON',
    colors: { leather: '#141416', stitching: '#d8d8d4', accent: '#ff8a1c' },
  },
  '720s': {
    eye: [0.36, 1.024, -0.105],
    screen: { base: [0.8, 1.39], baseSide: [0.695, 0.82, 1.04], top: [1.18, 0.48], topSide: [0.49, 1.13, 0.47] },
    belt: [0.725, 0.835, 0.9],
    mirror: 0.01,
    dash: { y: 0.86, z: 0.59 },
    wheel: { at: [0.755, 0.36], radius: 0.18, lean: 0.38, outline: 'flat', cover: 'SUEDE' },
    cluster: 'bar',
    screen2: 'portrait',
    vents: 'slats',
    trim: 'METAL',
    colors: { leather: '#17181a', stitching: '#e0701c', accent: '#ff7a1a' },
  },
  amgone: {
    eye: [0.34, 0.91, 0.07],
    screen: { base: [0.77, 1.13], baseSide: [0.68, 0.77, 0.72], top: [1.025, 0.6], topSide: [0.53, 0.975, 0.48] },
    belt: [0.725, 0.76, 0.76],
    mirror: 0.01,
    dash: { y: 0.785, z: 0.56 },
    wheel: { at: [0.67, 0.44], radius: 0.172, lean: 0.36, outline: 'square', cover: 'SUEDE' },
    cluster: 'bar',
    screen2: 'tablet',
    vents: 'round',
    trim: 'CARBON',
    colors: { leather: '#151618', stitching: '#e8d32a', accent: '#19c3b2' },
  },
  c8: {
    eye: [0.37, 0.991, 0],
    screen: { base: [0.8, 1.2], baseSide: [0.705, 0.815, 0.92], top: [1.095, 0.49], topSide: [0.56, 1.075, 0.4] },
    belt: [0.77, 0.83, 0.88],
    mirror: 0.01,
    dash: { y: 0.855, z: 0.55 },
    wheel: { at: [0.755, 0.38], radius: 0.177, lean: 0.4, outline: 'square', cover: 'LEATHER' },
    cluster: 'dial',
    screen2: 'tablet',
    vents: 'slats',
    trim: 'METAL',
    colors: { leather: '#1a1a1d', stitching: '#d5a021', accent: '#e8262a' },
  },
});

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

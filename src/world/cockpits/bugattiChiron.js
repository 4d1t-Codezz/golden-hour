import { COCKPIT_PART as PART, RIM } from '../cockpitParts.js';
import { CENTRE_SCREENS, DIAL_FACE, drawTyrePage, standardInterior } from './standard.js';

const { flush: screen } = CENTRE_SCREENS;

export default Object.freeze({
  fit: {
    eye: [0.37, 1.04, 0.03],
    screen: { base: [0.855, 1.28], baseSide: [0.735, 0.87, 0.94], top: [1.145, 0.47], topSide: [0.6, 1.1, 0.44] },
    belt: [0.8, 0.87, 0.875],
    mirror: 0.01,
    dash: { y: 0.9, z: 0.6 },
    wheel: { at: [0.795, 0.38], radius: 0.178, lean: 0.4 },
    trim: 'METAL',
    colors: { leather: '#19181a', stitching: '#a56a3c', accent: '#3f8fd6' },
  },
  interior: standardInterior({ outline: RIM.flatBottomed, cover: PART.LEATHER, screen, ventKind: 'slats', trim: PART.METAL }),
  face: DIAL_FACE,
  centre: { width: screen.width, height: screen.height, draw: drawTyrePage },
});

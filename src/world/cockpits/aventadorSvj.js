import { COCKPIT_PART as PART, RIM } from '../cockpitParts.js';
import { BAR_FACE, CENTRE_SCREENS, drawTyrePage, standardInterior } from './standard.js';

const { flush: screen } = CENTRE_SCREENS;

export default Object.freeze({
  fit: {
    eye: [0.37, 0.93, 0.064],
    screen: { base: [0.715, 1.44], baseSide: [0.79, 0.75, 1.2], top: [1.035, 0.54], topSide: [0.57, 1.01, 0.47] },
    belt: [0.76, 0.765, 0.86],
    mirror: 0.07,
    dash: { y: 0.785, z: 0.66 },
    wheel: { at: [0.68, 0.47], radius: 0.178, lean: 0.42 },
    trim: 'CARBON',
    colors: { leather: '#141416', stitching: '#d8d8d4', accent: '#ff8a1c' },
  },
  interior: standardInterior({ outline: RIM.flatBottomed, cover: PART.SUEDE, screen, ventKind: 'slats', trim: PART.CARBON }),
  face: BAR_FACE,
  centre: { width: screen.width, height: screen.height, draw: drawTyrePage },
});

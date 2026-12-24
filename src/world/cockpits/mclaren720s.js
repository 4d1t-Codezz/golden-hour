import { COCKPIT_PART as PART, RIM } from '../cockpitParts.js';
import { BAR_FACE, CENTRE_SCREENS, drawTyrePage, standardInterior } from './standard.js';

const { portrait: screen } = CENTRE_SCREENS;

export default Object.freeze({
  fit: {
    eye: [0.36, 1.024, -0.105],
    screen: { base: [0.8, 1.39], baseSide: [0.695, 0.82, 1.04], top: [1.18, 0.48], topSide: [0.49, 1.13, 0.47] },
    belt: [0.725, 0.835, 0.9],
    mirror: 0.01,
    dash: { y: 0.86, z: 0.59 },
    wheel: { at: [0.755, 0.36], radius: 0.18, lean: 0.38 },
    trim: 'METAL',
    colors: { leather: '#17181a', stitching: '#e0701c', accent: '#ff7a1a' },
  },
  interior: standardInterior({ outline: RIM.flatBottomed, cover: PART.SUEDE, screen, ventKind: 'slats', trim: PART.METAL }),
  face: BAR_FACE,
  centre: { width: screen.width, height: screen.height, draw: drawTyrePage },
});

import { COCKPIT_PART as PART, RIM } from '../cockpitParts.js';
import { DIAL_FACE, CENTRE_SCREENS, drawTyrePage, standardInterior } from './standard.js';

const { tablet: screen } = CENTRE_SCREENS;

export default Object.freeze({
  fit: {
    eye: [0.37, 0.991, 0],
    screen: { base: [0.8, 1.2], baseSide: [0.705, 0.815, 0.92], top: [1.095, 0.49], topSide: [0.56, 1.075, 0.4] },
    belt: [0.77, 0.83, 0.88],
    mirror: 0.01,
    dash: { y: 0.855, z: 0.55 },
    wheel: { at: [0.755, 0.38], radius: 0.177, lean: 0.4 },
    trim: 'METAL',
    colors: { leather: '#1a1a1d', stitching: '#d5a021', accent: '#e8262a' },
  },
  interior: standardInterior({ outline: RIM.square, cover: PART.LEATHER, lowerSpokes: [-0.62, 0.62], screen, ventKind: 'slats', trim: PART.METAL }),
  face: DIAL_FACE,
  centre: { width: screen.width, height: screen.height, draw: drawTyrePage },
});

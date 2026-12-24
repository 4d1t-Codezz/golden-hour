import { COCKPIT_PART as PART, RIM } from '../cockpitParts.js';
import { BAR_FACE, CENTRE_SCREENS, drawTyrePage, standardInterior } from './standard.js';

const { tablet: screen } = CENTRE_SCREENS;

export default Object.freeze({
  fit: {
    eye: [0.34, 0.91, 0.07],
    screen: { base: [0.77, 1.13], baseSide: [0.68, 0.77, 0.72], top: [1.025, 0.6], topSide: [0.53, 0.975, 0.48] },
    belt: [0.725, 0.76, 0.76],
    mirror: 0.01,
    dash: { y: 0.785, z: 0.56 },
    wheel: { at: [0.67, 0.44], radius: 0.172, lean: 0.36 },
    trim: 'CARBON',
    colors: { leather: '#151618', stitching: '#e8d32a', accent: '#19c3b2' },
  },
  interior: standardInterior({ outline: RIM.square, cover: PART.SUEDE, lowerSpokes: [-0.62, 0.62], screen, ventKind: 'round', trim: PART.CARBON }),
  face: BAR_FACE,
  centre: { width: screen.width, height: screen.height, draw: drawTyrePage },
});

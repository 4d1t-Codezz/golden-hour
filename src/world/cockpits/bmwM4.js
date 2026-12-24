import { COCKPIT_PART as PART, RIM } from '../cockpitParts.js';
import { BAR_FACE, CENTRE_SCREENS, drawTyrePage, standardInterior } from './standard.js';

const { tablet: screen } = CENTRE_SCREENS;

export default Object.freeze({
  fit: {
    eye: [0.37, 1.158, -0.26],
    screen: { base: [0.985, 0.8], baseSide: [0.7, 0.985, 0.62], top: [1.265, 0.27], topSide: [0.57, 1.265, 0.17] },
    belt: [0.78, 0.965, 0.985],
    mirror: 0.01,
    dash: { y: 1.0, z: 0.4 },
    wheel: { at: [0.895, 0.18], radius: 0.185, lean: 0.4 },
    trim: 'CARBON',
    colors: { leather: '#18181b', stitching: '#3b78c4', accent: '#e23a2e' },
  },
  interior: standardInterior({ outline: RIM.round, cover: PART.LEATHER, screen, ventKind: 'slats', trim: PART.CARBON }),
  face: BAR_FACE,
  centre: { width: screen.width, height: screen.height, draw: drawTyrePage },
});

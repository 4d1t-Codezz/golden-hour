import { COCKPIT_PART as PART, RIM } from '../cockpitParts.js';
import { DIAL_FACE, CENTRE_SCREENS, drawTyrePage, standardInterior } from './standard.js';

const { flush: screen } = CENTRE_SCREENS;

export default Object.freeze({
  fit: {
    eye: [0.36, 1.15, -0.25],
    screen: { base: [0.925, 0.94], baseSide: [0.7, 0.92, 0.66], top: [1.285, 0.21], topSide: [0.54, 1.245, 0.14] },
    belt: [0.72, 0.945, 0.955],
    mirror: 0.01,
    dash: { y: 0.965, z: 0.44 },
    wheel: { at: [0.865, 0.215], radius: 0.18, lean: 0.4 },
    trim: 'CARBON',
    colors: { leather: '#151517', stitching: '#b3b6ba', accent: '#f0b400' },
  },
  interior: standardInterior({ outline: RIM.round, cover: PART.SUEDE, screen, ventKind: 'slats', trim: PART.CARBON }),
  face: DIAL_FACE,
  centre: { width: screen.width, height: screen.height, draw: drawTyrePage },
});

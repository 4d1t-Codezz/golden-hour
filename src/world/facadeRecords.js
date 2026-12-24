import * as THREE from 'three';

/** How a face is drawn. Everything with windows is a FACADE; the rest are simpler finishes. */
export const FINISH = Object.freeze({ FACADE: 0, PLAIN: 1, LOUVRE: 2, SIGN: 3, GLOW: 4, LOT: 5 });

/** Texels per record. Must match readRecord() in facadeMaterial.js. */
export const RECORD_TEXELS = 11;
const RECORDS_PER_ROW = 128;
const MOST_RECORDS = 65536;
export const RECORD_TEXTURE_WIDTH = RECORDS_PER_ROW * RECORD_TEXELS;

const DEFAULTS = Object.freeze({
  finish: FINISH.FACADE,
  /** Average colour of the wall, linear, and the photo that varies it. */
  wall: [0.4, 0.38, 0.34],
  surface: 0,
  /** Window frames and mullions. */
  frame: [0.3, 0.3, 0.3],
  /** 0 matt masonry, 1 polished metal panel. */
  gloss: 0,
  /** Colour of the light the glass reflects, and how much it reflects seen square on (0: no glass). */
  glass: [0.9, 0.96, 1],
  reflectance: 0.09,
  /** Opaque panel between floors: colour, and its top as a share of the storey. */
  spandrel: [0.1, 0.1, 0.1],
  spandrelTop: 0,
  /** Window opening as shares of a bay and a storey: left, right, sill, head. */
  opening: [0.2, 0.8, 0.28, 0.8],
  /** How far the glass sits behind the wall face, metres. */
  recess: 0.2,
  panes: 2,
  frameWidth: 0.06,
  /** Height of a horizontal bar, as a share of the glass (0: none). */
  transom: 0,
  seed: 0,
  /** Share of bays that have a window at all. */
  presence: 1,
  /** Share of rooms with their lights on at night. */
  lit: 0.35,
  /** Bays per room, and the room's depth in metres. */
  roomBays: 2,
  roomDepth: 6,
  /** Lamp colour, 0 cool office white to 1 amber. */
  warmth: 0.4,
  /** Share of windows with a blind or curtain drawn, and which of the two they are. */
  blinds: 0.4,
  curtains: false,
  /** Panel joints along the bays and storeys: 0 none, 1 hairlines, 2 the wide gaps and differing tones of walls cast in panels. */
  joints: 0,
  /** Dirt and rain streaks. */
  soil: 0.5,
  /** Floodlighting from the foot of the wall upward. */
  glow: 0,
  /**
   * Slats per metre for LOUVRE (negative: upright pickets), brightness for GLOW, stall depth for LOT.
   * For a FACADE: the share of rooms that are stocked shops (0: ordinary rooms).
   */
  scale: 0,
  /**
   * Lamps on the wall: how high they hang in metres (0: none; negative: floodlights standing at that
   * height that shine up the wall instead), how far apart in metres (negative: that many bays, on the
   * piers between the windows), their colour like `warmth`, and their brightness.
   */
  lampHeight: 0,
  lampEvery: 12,
  lampWarmth: 0.4,
  lampPower: 1,
  /**
   * Another finish on the wall between the windows, and how much of the wall's own it replaces:
   * 1 joins the windows above each other into columns, -1 those beside each other into bands.
   */
  inlay: [0.3, 0.3, 0.3],
  inlayShare: 0,
});

/** The city's facade descriptions, one row of texels each, looked up by the vertices' record number. */
export class FacadeRecords {
  constructor() {
    this.values = [];
  }

  get count() {
    return this.values.length / (RECORD_TEXELS * 4);
  }

  add(options) {
    const r = { ...DEFAULTS, ...options };
    const id = this.count;
    if (id >= MOST_RECORDS) throw new RangeError('Too many facade records for a 16-bit number');
    this.values.push(
      ...r.wall, r.surface,
      ...r.frame, r.gloss,
      ...r.glass, r.reflectance,
      ...r.spandrel, r.spandrelTop,
      ...r.opening,
      r.recess, r.panes, r.frameWidth, r.transom,
      r.seed, r.presence, r.lit, r.roomBays,
      // Negative for curtains.
      r.roomDepth, r.warmth, r.curtains ? -r.blinds : r.blinds, r.finish,
      r.joints, r.soil, r.glow, r.scale,
      r.lampHeight, r.lampEvery, r.lampWarmth, r.lampPower,
      ...r.inlay, r.inlayShare,
    );
    return id;
  }

  texture() {
    const rows = Math.max(1, Math.ceil(this.count / RECORDS_PER_ROW));
    const data = new Float32Array(RECORD_TEXTURE_WIDTH * rows * 4);
    data.set(this.values);
    const texture = new THREE.DataTexture(data, RECORD_TEXTURE_WIDTH, rows, THREE.RGBAFormat, THREE.FloatType);
    texture.needsUpdate = true;
    return texture;
  }
}

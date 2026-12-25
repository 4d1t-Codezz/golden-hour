import amgOne from './amgOne.js';
import audiR8 from './audiR8.js';
import aventadorSvj from './aventadorSvj.js';
import bmwM4 from './bmwM4.js';
import bugattiChiron from './bugattiChiron.js';
import corvetteC8 from './corvetteC8.js';
import ferrari488 from './ferrari488.js';
import ferrariSf26 from './ferrariSf26.js';
import ferrariSf90 from './ferrariSf90.js';
import mclaren720s from './mclaren720s.js';
import nissanGtr from './nissanGtr.js';
import paganiHuayra from './paganiHuayra.js';
import porsche911Gt3 from './porsche911Gt3.js';
import redBullRb22 from './redBullRb22.js';
import shelbyGt500 from './shelbyGt500.js';
import teslaRoadster from './teslaRoadster.js';
import toyotaSupra from './toyotaSupra.js';

/**
 * The inside of every garage car, by its key in carModels.js. Each module exports
 *   fit       its measurements (cockpitFits.js)
 *   interior  (space) => { cabin, wheel, displays }: lists of geometries made with cockpitParts.js and
 *             cockpitShapes.js. The cabin and the displays are in car space, the wheel in its own frame
 *             (x to the driver's right, y up, z toward the driver). The displays need a face that shows
 *             DISPLAY.CLUSTER and one that shows DISPLAY.CENTRE.
 *   face      the instruments. draw(ctx, { label, redline, dialRpm, accent }) paints FACE.width by
 *             FACE.height pixels once. What moves lies over it, in shares of the face from its lower left:
 *             speed and gear: { at: readoutAt(x, y, height), color }, and either or both of
 *             needle: { at: [x, y], radius (share of the height), sweep: [angle at 0, angle at the end],
 *                       from, to (its ends, shares of the radius), width (share of the height), color,
 *                       hasBand (fills up behind it), shows: 'revs' or 'mph', end (mph at the end) }
 *             or a list of two such needles,
 *             bar: [x, y, width, height], which fills with the revs
 *   centre    the picture with the navigation and the music: { width, height } in metres as its face has
 *             them. The rest may be left out:
 *             navigation({ width, height }): the place of the navigation without a song, [x, y, width, height]
 *             from the upper left in units of centreUnits(); otherwise it has the whole screen. On a face of its
 *             own (apart) it keeps that place with a song too
 *             draw(ctx, { width, height }, car): the car's own page without a song, in the same units
 *             hidden: metres at its left that lie behind the wheel and stay free
 *             apart: for screens too small for both, the metres at the top of the picture that belong to the
 *             navigation alone. The interior shows them on a face of their own; draw() gets the rest.
 *   wheel     file in assets/cockpit with the real wheel, sign included (cockpitWheel.js). interior() then only
 *             adds what that lacks, such as paddles, and badge is for a wheel that comes without a sign.
 *   cabin     file in assets/cockpit with the real cabin (cockpitCabin.js). interior() then only returns the
 *             displays, at the places prepare-car.py prints for the real ones, and among them the mirror
 *             (DISPLAY.MIRROR) if that cabin has one.
 *   badge     the maker's sign on the wheel, if not as badge() in cockpitParts.js has it: { width, height, at }
 *   dialRpm   where the rev counter ends, if not at dialRpmFor(redline)
 */
export const COCKPITS = Object.freeze({
  '488': ferrari488,
  gt3: porsche911Gt3,
  m4: bmwM4,
  svj: aventadorSvj,
  '720s': mclaren720s,
  amgone: amgOne,
  chiron: bugattiChiron,
  huayra: paganiHuayra,
  rb22: redBullRb22,
  sf26: ferrariSf26,
  c8: corvetteC8,
  gt500: shelbyGt500,
  roadster: teslaRoadster,
  gtr: nissanGtr,
  supra: toyotaSupra,
  r8: audiR8,
  sf90: ferrariSf90,
});

import amgOne from './amgOne.js';
import aventadorSvj from './aventadorSvj.js';
import bmwM4 from './bmwM4.js';
import bugattiChiron from './bugattiChiron.js';
import corvetteC8 from './corvetteC8.js';
import ferrari488 from './ferrari488.js';
import mclaren720s from './mclaren720s.js';
import paganiHuayra from './paganiHuayra.js';
import porsche911Gt3 from './porsche911Gt3.js';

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
 *   centre    the screen that also shows the music: { width, height } in metres as its face has them, and
 *             draw(ctx, { width, height }, car) for its page without a song, in units of centreUnits();
 *             hidden: metres at its left that lie behind the wheel, which the song leaves free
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
  c8: corvetteC8,
});

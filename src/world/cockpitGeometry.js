import * as THREE from 'three';
import { COCKPIT_PART as PART, DISPLAY, badge, dashShape, displayFace, facing, moved, range, roundedSection, secondLeather, tipped, vector, wheelPlace } from './cockpitParts.js';
import { merge, oval, plate, rectangle, sheet, stitches, sweep } from './cockpitShapes.js';

// The cabin around a car's interior: door tops, windscreen pillars, roof edge with sun visors, rear-view
// mirror and steering column, shaped to the car by its fit, and the light that falls in. The interior
// itself is the car's own (cockpits/*.js). Only what the driver can see is built: nothing below the knees
// or behind the seat.

const { clamp, lerp, smoothstep } = THREE.MathUtils;
// The metal frame of a middle screen that stands by itself, metres wide.
const FRAME = 0.0028;
const MIRROR = Object.freeze({ width: 0.225, height: 0.056 });

function doorTop(fit, side, viewer) {
  const { belt: [beltX, front, back], dash, screen } = fit;
  // From the foot of the pillar to behind the seat.
  const stations = range(30, (t) => lerp(screen.baseSide[2], -0.62, t));
  const height = (z) => lerp(front, back, clamp((dash.z - z) / (dash.z + 0.4), 0, 1.2));
  // Points as [distance in from the window, height over its lower edge].
  const strip = (part, profile) =>
    sheet(stations.map((z) => profile.map(([inward, dy]) => [side * (beltX - inward), height(z) + dy, z])), part, { viewer });
  return [
    strip(PART.SOFT, [[-0.05, -0.05], [-0.01, 0.002], [0, 0.006], [0.006, 0.004]]),
    strip(PART.LEATHER, [[0.006, 0], [0.009, 0.008], [0.018, 0.0125], [0.032, 0.014], [0.045, 0.0125], [0.055, 0.007], [0.061, -0.003], [0.063, -0.016], [0.06, -0.028], [0.052, -0.036]]),
    strip(PART[fit.trim], [[0.052, -0.035], [0.047, -0.04], [0.045, -0.06], [0.046, -0.085], [0.05, -0.095]]),
    strip(secondLeather(fit), [[0.05, -0.094], [0.058, -0.098], [0.066, -0.11], [0.07, -0.13], [0.082, -0.15], [0.105, -0.163], [0.12, -0.175], [0.124, -0.195], [0.112, -0.22], [0.08, -0.26], [0.066, -0.33], [0.066, -0.45]]),
    // The handle to pull the door shut by.
    sweep(range(22, (t) => {
      const z = lerp(dash.z - 0.1, dash.z - 0.36, t);
      return vector(side * (beltX - 0.05 - 0.024 * smoothstep(Math.sin(t * Math.PI), 0, 0.5)), height(z) - 0.075, z);
    }), () => oval(0.005, 0.008, 10), PART.METAL, vector(0, 1, 0)),
    stitches(stations.map((z) => vector(side * (beltX - 0.0415), height(z) + 0.0135, z)), PART.STITCHING, vector(0, 1, 0)),
  ];
}

// The lining and the pillars' upper ends stand this far (metres) above the edge of the car's own glass. A
// screen shows less than a driver sees, who would look past a roof edge just over the eyes.
const HEADROOM = 0.045;

/** A fit with that headroom. */
export function withHeadroom(fit) {
  const { top: [topY, topZ], topSide: [sideX, sideY, sideZ] } = fit.screen;
  return { ...fit, screen: { ...fit.screen, top: [topY + HEADROOM, topZ], topSide: [sideX, sideY + HEADROOM, sideZ] } };
}

/** The windscreen's upper edge at x. */
export function roofEdge({ top, topSide }, x) {
  const share = Math.min(Math.abs(x) / topSide[0], 1) ** 2.2;
  return vector(x, lerp(top[0], topSide[1], share), lerp(top[1], topSide[2], share));
}

function pillarsAndRoof(fit, viewer) {
  const { baseSide, topSide } = fit.screen;
  const inside = vector(0, fit.eye[1] - 0.1, 0.1);
  const parts = [];
  for (const side of [-1, 1]) {
    const near = ([x, y, z], dx, dy, dz) => vector(side * (x + dx), y + dy, z + dz);
    const line = new THREE.CatmullRomCurve3([
      near(baseSide, 0.035, -0.07, 0.1), near(baseSide, 0.004, 0, 0),
      vector(side * lerp(baseSide[0], topSide[0], 0.5), lerp(baseSide[1], topSide[1], 0.5) + 0.006, lerp(baseSide[2], topSide[2], 0.5)),
      near(topSide, 0, 0, 0), near(topSide, 0.012, 0.022, -0.2), near(topSide, 0.01, 0.026, -0.45), near(topSide, -0.02, 0.01, -0.8),
    ], false, 'centripetal');
    // Slim toward the eye, deep along the glass, wider where it stands on the dashboard.
    const section = (t) => {
      const foot = 1 - smoothstep(t, 0.08, 0.3);
      return roundedSection(0.018 + 0.004 * foot, 0.027 + 0.01 * foot);
    };
    parts.push(sweep(line.getPoints(44), section, PART.LINING, (point) => inside.clone().sub(point)));

    // The visor lies along the falling edge of the roof, just clear of the lining: a level one cuts through it.
    const visor = roofEdge(fit.screen, side * topSide[0] * 0.55);
    const [outer, inner] = [0.85, 0.25].map((share) => roofEdge(fit.screen, topSide[0] * share));
    const fall = new THREE.Matrix4().makeRotationZ(side * Math.atan2(inner.y - outer.y, outer.x - inner.x));
    parts.push(plate(rectangle(topSide[0] * 0.72, 0.11, 0.018), { depth: 0.012, bevel: 0.005, crown: 0.001, reach: 0.055 }, PART.LINING,
      facing([visor.x, visor.y - 0.012, visor.z - 0.09]).multiply(fall).multiply(tipped(Math.PI / 2 - 0.1))));
  }
  const across = range(25, (t) => roofEdge(fit.screen, lerp(topSide[0], -topSide[0], t) * 1.01));
  parts.push(
    // Thinner at its ends, where it runs into the pillars.
    sweep(across, (t) => {
      const size = 0.7 + 0.3 * smoothstep(Math.min(t, 1 - t), 0, 0.1);
      return roundedSection(0.012 * size, 0.024 * size);
    }, PART.LINING, vector(0, -1, -0.45)),
    sheet(across.map(({ x, y, z }) => range(9, (t) =>
      [x * 1.04, y + 0.004 + 0.04 * smoothstep(t, 0, 0.5) * (1 - 0.5 * (x / topSide[0]) ** 2), lerp(z - 0.01, topSide[2] - 0.8, t)])), PART.LINING, { viewer }),
  );
  return parts;
}

/** The rear-view mirror hangs from the top of the windscreen and is turned toward the driver. */
function mirrorPlace({ eye, screen }) {
  const place = vector(0.03, screen.top[0] - 0.054, screen.top[1] + 0.05);
  const normal = vector(...eye).sub(place).normalize().add(vector(0, 0.02, -1)).normalize();
  const right = vector(0, 1, 0).cross(normal).normalize();
  return new THREE.Matrix4().makeBasis(right, normal.clone().cross(right), normal).setPosition(place);
}

function mirrorBody(fit) {
  const place = mirrorPlace(fit);
  const top = roofEdge(fit.screen, 0);
  const back = vector(0, 0, -0.018).applyMatrix4(place);
  return [
    plate(rectangle(MIRROR.width + 0.009, MIRROR.height + 0.009, 0.026), { depth: 0.02, bevel: 0.006, reach: MIRROR.height / 2 }, PART.GLOSS, place),
    sweep([top.clone().add(vector(0, 0.01, 0.02)), top.clone().lerp(back, 0.5).add(vector(0, 0, 0.012)), back],
      (t) => oval(0.012 - 0.004 * t, 0.016 - 0.006 * t, 10), PART.SOFT, vector(0, 0, 1)),
  ];
}

/**
 * Floor, bulkhead and sills around a modelled cabin, whose maker left openings where nobody was meant to
 * look: without them the road shows through beside the pedals and the console.
 */
function floorPan(fit, cabin, viewer) {
  cabin.computeBoundingBox();
  const { min, max } = cabin.boundingBox;
  // Outside all that is modelled, and too low to be seen over the doors or the dashboard.
  const [side, top] = [Math.max(max.x, -min.x) + 0.01, Math.min(...fit.belt.slice(1), fit.screen.base[0]) - 0.2];
  const [front, back, floor] = [Math.max(fit.screen.base[1], max.z), fit.eye[2] - 0.5, min.y - 0.01];
  // From sill to sill, and from the bulkhead's top to behind the seat.
  const across = [[side, top], [side, floor], [-side, floor], [-side, top]];
  return [
    sheet([front, back].map((z) => across.map(([x, y]) => [x, y, z])), PART.SOFT, { viewer }),
    sheet([top, floor].map((y) => [side, -side].map((x) => [x, y, front])), PART.SOFT, { viewer }),
  ];
}

/** A thin metal frame around the middle screen, unless it is one of the instruments' own faces. */
function screenFrame(displays) {
  const [instruments, middle] = lightsOf(displays);
  if (instruments.at.distanceTo(middle.at) < 0.2) return [];
  const { width, height, radius, place } = displays.find(({ userData }) => userData.shows === DISPLAY.CENTRE).userData;
  return [plate(rectangle(width + 2 * FRAME, height + 2 * FRAME, radius + FRAME), { depth: 0.005, bevel: 0.0008, hole: FRAME }, PART.METAL, moved(place, 0, 0, 0.0012))];
}

function column(fit) {
  const place = wheelPlace(fit);
  const start = vector(0, -0.018, -0.045).applyMatrix4(place);
  // Low enough to leave the instruments in view.
  const end = vector(fit.eye[0], fit.dash.y - 0.215, fit.dash.z + 0.12);
  const line = (from, to) => range(10, (t) => from.clone().lerp(to, t));
  const stalk = (side) => sweep(line(vector(side * 0.035, 0, -0.075).applyMatrix4(place), vector(side * 0.155, 0.012, -0.06).applyMatrix4(place)), (t) => {
    const knob = smoothstep(t, 0.55, 0.75);
    return oval(0.0045 + 0.0035 * knob, 0.004 + 0.0025 * knob, 10);
  }, PART.SOFT, vector(0, 1, 0));
  return [sweep(line(start, end), (t) => roundedSection(0.034 + 0.012 * t, 0.036 + 0.014 * t), PART.SOFT, vector(0, 1, 0)), stalk(-1), stalk(1)];
}

// ---------------------------------------------------------------------------------------------
// Light through the windows

/** The openings daylight comes in through, each a flat four-cornered pane in car space. */
function windowPanes({ screen: { baseSide, topSide }, belt }) {
  const mirrored = ([x, y, z]) => [-x, y, z];
  const side = [[belt[0], belt[1], baseSide[2] - 0.08], [topSide[0] + 0.02, topSide[1] - 0.02, topSide[2] - 0.05], [topSide[0], topSide[1] - 0.02, -0.55], [belt[0], belt[2], -0.6]];
  return [[baseSide, topSide, mirrored(topSide), mirrored(baseSide)], side, side.map(mirrored)]
    .map((corners) => corners.map((corner) => vector(...corner)));
}

/**
 * A pane as five planes (normal, distance): its own, then its four edges looking inward. The shader
 * and leavesThrough() test rays against them alike.
 */
function panePlanes(corners) {
  const middle = corners.reduce((sum, corner) => sum.add(corner), vector(0, 0, 0)).multiplyScalar(0.25);
  const normal = corners[2].clone().sub(corners[0]).cross(corners[3].clone().sub(corners[1])).normalize();
  const plane = (n, through) => new THREE.Vector4(n.x, n.y, n.z, -n.dot(through));
  return [plane(normal, middle), ...corners.map((corner, i) => {
    const inward = normal.clone().cross(corners[(i + 1) % 4].clone().sub(corner)).normalize();
    if (inward.dot(middle.clone().sub(corner)) < 0) inward.negate();
    return plane(inward, corner);
  })];
}

/** Whether a ray from `p` along `d` leaves the cabin through one of the panes. */
export function leavesThrough(panes, p, d) {
  for (const planes of panes) {
    const own = planes[0];
    const toward = own.x * d.x + own.y * d.y + own.z * d.z;
    if (Math.abs(toward) < 1e-6) continue;
    const travel = -(own.x * p.x + own.y * p.y + own.z * p.z + own.w) / toward;
    if (travel <= 0) continue;
    const x = p.x + d.x * travel;
    const y = p.y + d.y * travel;
    const z = p.z + d.z * travel;
    let edge = 1;
    while (edge < planes.length && planes[edge].x * x + planes[edge].y * y + planes[edge].z * z + planes[edge].w > 0) edge++;
    if (edge === planes.length) return true;
  }
  return false;
}

/** Tells whether the dashboard or the hood over the instruments stands in the way of a ray. */
function blockers({ dash, eye, screen }, { half, hood }) {
  const profile = [[screen.base[1] - 0.02, screen.base[0] - 0.02], [dash.z + 0.05, dash.y - 0.006], [dash.z + 0.012, dash.y - 0.03], [dash.z + 0.045, dash.y - 0.16], [dash.z + 0.1, dash.y - 0.4]];
  const hitsDash = (p, d) => {
    for (let i = 0; i + 1 < profile.length; i++) {
      const [z0, y0] = profile[i];
      const [z1, y1] = profile[i + 1];
      const across = d.z * (y1 - y0) - d.y * (z1 - z0);
      if (Math.abs(across) < 1e-9) continue;
      const travel = ((z0 - p.z) * (y1 - y0) - (y0 - p.y) * (z1 - z0)) / across;
      const share = ((z0 - p.z) * d.y - (y0 - p.y) * d.z) / across;
      if (travel > 0.012 && share >= 0 && share <= 1 && Math.abs(p.x + d.x * travel) < half) return true;
    }
    return false;
  };
  const hoodTop = dash.y + 0.024;
  const hitsHood = (p, d) => {
    if (d.y <= 0 || p.y > hoodTop) return false;
    const travel = (hoodTop - p.y) / d.y;
    const z = p.z + d.z * travel;
    return Math.abs(p.x + d.x * travel - eye[0]) < hood - 0.01 && z > dash.z - 0.04 && z < dash.z + 0.2;
  };
  return (p, d) => {
    if (hitsHood(p, d)) return true;
    // The recess of the instruments lies inside the plain body tested here: it is open only backward.
    const inRecess = Math.abs(p.x - eye[0]) < hood - 0.004 && p.y < hoodTop - 0.006 && p.z > dash.z - 0.036;
    return inRecess ? d.z > 0.1 : hitsDash(p, d);
  };
}

// Spread over a hemisphere around z, denser near its pole, as a matt surface weighs the light.
const SKY_RAYS = range(28, (_, i) => {
  const angle = i * 2.399963;
  const out = Math.sqrt((i + 0.5) / 28);
  return vector(Math.cos(angle) * out, Math.sin(angle) * out, Math.sqrt(1 - out * out));
});

/**
 * Adds aOpen: xyz the mean direction in which a vertex sees out of the windows (car space), w the share
 * of the light in the open that still arrives. place: the geometry's frame in the car.
 */
function bakeOpenness(geometry, panes, blocked, place = new THREE.Matrix4()) {
  const { position, normal } = geometry.attributes;
  const open = new Float32Array(position.count * 4);
  const [p, n, tangent, side, ray, sum] = Array.from({ length: 6 }, () => new THREE.Vector3());
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i).transformDirection(place);
    p.fromBufferAttribute(position, i).applyMatrix4(place).addScaledVector(n, 0.004);
    if (Math.abs(n.y) < 0.9) tangent.set(0, 1, 0);
    else tangent.set(1, 0, 0);
    tangent.cross(n).normalize();
    side.crossVectors(n, tangent);
    sum.set(0, 0, 0);
    let seen = 0;
    for (const { x, y, z } of SKY_RAYS) {
      ray.set(0, 0, 0).addScaledVector(tangent, x).addScaledVector(side, y).addScaledVector(n, z);
      if (!leavesThrough(panes, p, ray) || blocked(p, ray)) continue;
      seen++;
      sum.add(ray);
    }
    if (seen) sum.normalize();
    else sum.copy(n);
    open.set([sum.x, sum.y, sum.z, seen / SKY_RAYS.length], i * 4);
  }
  geometry.setAttribute('aOpen', new THREE.BufferAttribute(open, 4));
  return geometry;
}

/** Where the light of the instruments and of the middle screen comes from, and the way it shines: [{ at, toward }]. */
function lightsOf(displays) {
  return [DISPLAY.CLUSTER, DISPLAY.CENTRE].map((shows) => {
    const box = new THREE.Box3();
    const toward = vector(0, 0, 0);
    for (const { attributes: { position, normal, aPart } } of displays) {
      if (aPart.getX(0) !== shows) continue;
      box.union(new THREE.Box3().setFromBufferAttribute(position));
      toward.add(vector(normal.getX(0), normal.getY(0), normal.getZ(0)));
    }
    return { at: box.getCenter(vector(0, 0, 0)), toward: toward.normalize() };
  });
}

/** For a car without a roof: the sky all around, as panes that rays to every side but the ground pass. */
function openPanes() {
  const FAR = 60;
  const ABOVE = 3;
  const wall = (z) => [[FAR, -FAR, z], [FAR, FAR, z], [-FAR, FAR, z], [-FAR, -FAR, z]];
  return [[[FAR, ABOVE, FAR], [FAR, ABOVE, -FAR], [-FAR, ABOVE, -FAR], [-FAR, ABOVE, FAR]], wall(FAR), wall(-FAR)]
    .map((corners) => panePlanes(corners.map((corner) => vector(...corner))));
}

/**
 * The cockpit of a car that is open to the sky (fit.open): its own body stays in view all around, and only the
 * modelled wheel, with the instruments on it, and what interior() adds are drawn here.
 */
function buildOpenCockpit(fit, interior, { wheel }) {
  const { edge: [side, height, front] } = fit.open;
  const panes = openPanes();
  // Light comes in over the edge of the tub alone.
  const blocked = (p, d) => {
    if (p.y > height) return false;
    if (d.y <= 0) return true;
    const travel = (height - p.y) / d.y;
    return Math.abs(p.x + d.x * travel - fit.eye[0]) > side || p.z + d.z * travel > front;
  };
  const { cabin, displays } = interior({ fit });
  return {
    panes,
    screenLights: lightsOf(displays),
    cabin: bakeOpenness(merge(cabin), panes, blocked),
    wheel: bakeOpenness(wheel, panes, blocked, wheelPlace(fit)),
    displays: bakeOpenness(merge(displays), panes, blocked),
  };
}

/**
 * What a car of cockpits/ makes: geometries for the cabin, the wheel (in its own frame) and the displays, and
 * its window panes. The sign on the wheel is among the displays, whose picture it shares, as the wheel stands at rest.
 * modelled: the car's wheel from a file, as readWheel() returns it, for a car that names one.
 * modelledCabin: the same for its cabin, from readCabin(). It takes the place of the doors, pillars and roof that
 * are built otherwise. The mirror is built too, unless interior() has a face for one.
 */
export function buildCockpit({ fit: carFit, interior, badge: sign }, modelled = null, modelledCabin = null) {
  if (carFit.open) return buildOpenCockpit(carFit, interior, modelled);
  const fit = withHeadroom(carFit);
  const viewer = vector(...fit.eye);
  const shape = dashShape(fit);
  const panes = windowPanes(fit).map(panePlanes);
  const blocked = blockers(fit, shape);
  const { cabin = [], wheel = [], displays } = interior({ fit, shape, viewer });
  // A modelled wheel has its own sign, as a picture or as a part of itself, unless the car names one.
  const signs = [modelled?.badge ?? (sign || !modelled ? badge(sign) : null)].filter(Boolean);
  const surroundings = () => [doorTop(fit, -1, viewer), doorTop(fit, 1, viewer), pillarsAndRoof(fit, viewer), column(fit)].flat();
  const ownMirror = displays.find(({ userData }) => userData.shows === DISPLAY.MIRROR);
  const hasMirror = Boolean(ownMirror);
  const mirror = hasMirror ? [] : [displayFace({ ...MIRROR, radius: 0.022, shows: DISPLAY.MIRROR }, moved(mirrorPlace(fit), 0, 0, 0.0006))];
  const built = [...cabin, ...(modelledCabin ? floorPan(fit, modelledCabin, viewer) : [...surroundings(), ...screenFrame(displays)]), ...(hasMirror ? [] : [mirrorBody(fit)].flat())];
  const light = (geometries, place) => bakeOpenness(merge(geometries), panes, blocked, place);
  return {
    panes,
    // The middle of the rear-view mirror.
    mirrorAt: vector(0, 0, 0).setFromMatrixPosition((ownMirror ?? mirror[0]).userData.place),
    screenLights: lightsOf(displays),
    cabin: merge([modelledCabin, light(built)].filter(Boolean)),
    wheel: light(modelled ? [modelled.wheel, ...wheel] : wheel, wheelPlace(fit)),
    displays: light([...displays, ...mirror, ...signs.map((geometry) => geometry.clone().applyMatrix4(wheelPlace(fit)))]),
  };
}

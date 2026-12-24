import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { MAST } from './exitFurniture.js';
import { EXIT_LENGTH, HOUSTON_EXITS, JUNCTION, RAMP, ROAD_EDGE, exitAt, exitWidthAt, frontageAt, rampAt } from './houstonExits.js';
import { FREEWAY_TUNNELS, tunnelNear } from './freewayTunnels.js';
import { buildGantry } from './freewayStructures.js';
import { arrow, face, placard, shield, text } from './signPainting.js';

/**
 * Texels per metre: about one per screen pixel when a sign over the road is 15 m away. The small ones
 * beside the road are passed at 6 m.
 */
const detailOf = ([width]) => (width < 2 ? 180 : 72);
const ATLAS_WIDTH = 2048;
const MILE = 1609.34;

/** Streets whose bridges cross the freeway, in turn. */
const STREETS = [
  'Memorial Dr', 'Woodway Dr', 'Post Oak Blvd', 'Westheimer Rd', 'Richmond Ave', 'Durham Dr', 'Shepherd Dr', 'Heights Blvd',
  'Yale St', 'Studemont St', 'Houston Ave', 'Kirby Dr', 'Buffalo Speedway', 'Weslayan St', 'Chimney Rock Rd', 'Hillcroft Ave',
];
const MESSAGES = [
  ['TRAVEL TIME TO', 'DOWNTOWN  9 MIN', 'AIRPORT  24 MIN'],
  ['STOPPED VEHICLE?', 'MOVE OVER', 'OR SLOW DOWN'],
  ['BUCKLE UP', 'EVERY SEAT', 'EVERY TRIP'],
  ['HIGH WATER', 'ON THE ROAD?', 'TURN AROUND'],
];
/** For each route: where it leads, as the pull-through signs name it. */
const ROUTES = {
  610: [['NORTH', 'West Loop'], ['NORTH', 'Dallas']],
  10: [['EAST', 'Downtown'], ['EAST', 'Beaumont']],
  69: [['SOUTH', 'Southwest Fwy'], ['SOUTH', 'Victoria']],
};

/** What to draw and how large each sign is, in metres; pictures are drawn with metres as units. */
const pullThrough = (route, direction, city) => ({
  size: [6.4, 2.75],
  draw(g) {
    face(g, 0, 0, 6.4, 2.75);
    shield(g, route, 1.15, 0.28, 1.45);
    text(g, direction, 2.2, 0.95, 0.52);
    text(g, city, 2.2, 1.72, 0.72, { max: 3.9 });
    for (const x of [1.7, 4.7]) arrow(g, x, 2.6, 0.62, Math.PI);
  },
});

const exitGuide = ({ name, number }, when) => ({
  size: [5.4, 3.35],
  draw(g) {
    face(g, 3.3, 0, 2.1, 0.68);
    text(g, `EXIT ${number}`, 4.35, 0.49, 0.38, { align: 'center', max: 1.85 });
    face(g, 0, 0.62, 5.4, 2.73);
    text(g, name, 0.35, 1.72, 0.76, { max: 4.7 });
    if (when) {
      text(g, when, 0.35, 2.85, 0.62);
    } else {
      g.fillStyle = '#e5b823';
      g.fillRect(0.2, 2.2, 5, 0.95);
      g.fillStyle = '#15140f';
      text(g, 'EXIT', 1.45, 2.88, 0.56, { align: 'center' });
      text(g, 'ONLY', 3.95, 2.88, 0.56, { align: 'center' });
      arrow(g, 3.02, 2.36, 0.68, 0.7);
    }
  },
});

const tunnelNotice = {
  size: [5.6, 1.5],
  draw(g) {
    face(g, 0, 0, 5.6, 1.5);
    text(g, 'TUNNEL', 2.8, 0.68, 0.5, { align: 'center' });
    text(g, 'Turn on headlights', 2.8, 1.22, 0.42, { align: 'center' });
  },
};

/** Overhead board of lamps with a message in amber letters. */
const messageBoard = (lines) => ({
  size: [8.6, 2.35],
  glows: true,
  draw(g) {
    g.fillStyle = '#050505';
    g.fillRect(0, 0, 8.6, 2.35);
    g.fillStyle = '#ffae1a';
    // Lamp matrices make wide letters.
    g.scale(1.45, 1);
    lines.forEach((line, i) => text(g, line, 4.3 / 1.45, 0.72 + i * 0.7, 0.62, { align: 'center', max: 8.1 / 1.45, weight: 600 }));
  },
});

const speedLimit = (value) => ({
  size: [1.22, 1.52],
  draw(g) {
    placard(g, 1.22, 1.52);
    text(g, 'SPEED', 0.61, 0.356, 0.284, { align: 'center', max: 0.98, weight: 700 });
    text(g, 'LIMIT', 0.61, 0.66, 0.284, { align: 'center', max: 0.98, weight: 700 });
    text(g, value, 0.61, 1.372, 0.71, { align: 'center', weight: 700 });
  },
});

const mileMarker = (mile) => ({
  size: [0.36, 0.92],
  draw(g) {
    face(g, 0, 0, 0.36, 0.92);
    text(g, 'MILE', 0.18, 0.2, 0.1, { align: 'center' });
    [...String(mile)].forEach((digit, i) => text(g, digit, 0.18, 0.44 + i * 0.22, 0.24, { align: 'center' }));
  },
});

const exitSign = (number) => ({
  size: [1.7, 1.55],
  draw(g) {
    face(g, 0, 0, 1.7, 1.55);
    text(g, 'EXIT', 0.85, 0.5, 0.4, { align: 'center' });
    text(g, number, 0.6, 1.2, 0.46, { align: 'center', max: 0.95 });
    arrow(g, 1.42, 0.78, 0.46, 0.7);
  },
});

/** Yellow warning plates. */
function warning(g, w, h) {
  g.fillStyle = '#15140f';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#f2b81c';
  g.fillRect(0.03, 0.03, w - 0.06, h - 0.06);
  g.fillStyle = '#15140f';
}

const rampSpeed = {
  size: [1.22, 1.52],
  draw(g) {
    warning(g, 1.22, 1.52);
    text(g, 'EXIT', 0.61, 0.42, 0.34, { align: 'center', max: 1, weight: 700 });
    text(g, '40', 0.61, 1.08, 0.62, { align: 'center', weight: 700 });
    text(g, 'MPH', 0.61, 1.39, 0.24, { align: 'center', weight: 700 });
  },
};

/** A lane that joins from the right, on a diamond. */
const merge = {
  size: [1.72, 1.72],
  draw(g) {
    const diamond = (reach, color) => {
      g.fillStyle = color;
      g.beginPath();
      for (const [x, y] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) g.lineTo(0.86 + x * reach, 0.86 + y * reach);
      g.fill();
    };
    diamond(0.86, '#15140f');
    diamond(0.8, '#f2b81c');
    g.fillStyle = '#15140f';
    arrow(g, 0.76, 0.3, 1.1, 0);
    g.lineWidth = 0.13;
    g.strokeStyle = '#15140f';
    g.beginPath();
    g.moveTo(1.12, 1.3);
    g.quadraticCurveTo(1.1, 1.0, 0.8, 0.8);
    g.stroke();
  },
};

const oneWay = {
  size: [0.92, 0.31],
  draw(g) {
    g.fillStyle = '#121212';
    g.fillRect(0, 0, 0.92, 0.31);
    g.fillStyle = '#eceae2';
    g.beginPath();
    for (const [x, y] of [[0.88, 0.155], [0.68, 0.03], [0.68, 0.09], [0.05, 0.09], [0.05, 0.22], [0.68, 0.22], [0.68, 0.28]]) g.lineTo(x, y);
    g.fill();
    g.fillStyle = '#121212';
    text(g, 'ONE WAY', 0.36, 0.193, 0.1, { align: 'center', weight: 700 });
  },
};

/** The way back to the freeway, on the frontage road. */
const wayBack = (route, direction) => ({
  size: [1.3, 2.1],
  draw(g) {
    face(g, 0, 0, 1.3, 2.1);
    text(g, direction, 0.65, 0.34, 0.27, { align: 'center', max: 1.1 });
    shield(g, route, 0.65, 0.44, 0.92);
    arrow(g, 0.65, 1.47, 0.5, -0.8);
  },
});

/** Three lamps in a black housing with a yellow edge; the frontage road has green. */
const trafficLight = {
  size: [0.5, 1.3],
  glows: true,
  draw(g) {
    g.fillStyle = '#c99a12';
    g.fillRect(0, 0, 0.5, 1.3);
    g.fillStyle = '#080808';
    g.fillRect(0.05, 0.05, 0.4, 1.2);
    ['#2a0705', '#2a1b04', '#25ff9c'].forEach((lamp, i) => {
      g.fillStyle = lamp;
      g.beginPath();
      g.arc(0.25, 0.25 + i * 0.4, 0.15, 0, 2 * Math.PI);
      g.fill();
    });
  },
};

const streetName = (name) => ({
  size: [3.7, 0.62],
  draw(g) {
    face(g, 0, 0, 3.7, 0.62);
    text(g, name, 1.85, 0.45, 0.4, { align: 'center', max: 3.4 });
  },
});

/** Metres past the start of an exit at which the last sign bridge stands over the lane that leaves. */
const EXIT_ONLY = RAMP.PAINT - 70;

/** Signs of an exit beyond those over the freeway; `ground` where they stand on that instead of beside the freeway. */
function planExitSigns({ start, name, number, street }, route, direction) {
  const at = (along, lateral, y, key, sign, rest) => ({ key, sign, s: start + along, lateral, y, ...rest });
  const onRamp = { posts: 2, ground: true };
  const post = { posts: 1, ground: true };
  const gore = RAMP.NOSE + 14;
  const [inner, outer] = [ROAD_EDGE + 0.6, rampAt(start + gore).left - 0.6];
  const right = (along) => rampAt(start + along).right;
  const near = (along) => frontageAt(start + along)[0];
  const far = (along) => frontageAt(start + along)[1];
  const mast = JUNCTION + MAST.past;
  const over = { over: true, ground: true };
  return [
    at(gore, (inner + outer) / 2, 2.5, `gore ${name}`, exitSign(number), { posts: 2 }),
    at(RAMP.NOSE + 22, right(RAMP.NOSE + 22) + 1.6, 2.3, 'ramp speed', rampSpeed, post),
    at(EXIT_LENGTH - RAMP.PAINT - 130, 12.6, 2.7, 'merge', merge, { posts: 1 }),
    at(RAMP.JOIN + 60, far(RAMP.JOIN + 60) + 2.6, 2.4, `back ${route} ${direction}`, wayBack(route, direction), onRamp),
    at(EXIT_LENGTH - RAMP.JOIN - 45, far(EXIT_LENGTH - RAMP.JOIN - 45) + 2.6, 2.4, 'limit 45', speedLimit('45'), post),
    at(mast + 0.3, far(mast) + 1.6, 2.6, 'one way', oneWay, post),
    ...[-1.2, 2.4, 6.4].map((lane) => at(mast, near(mast) + lane, MAST.arm - 0.55, 'traffic light', trafficLight, over)),
    at(mast, far(mast) - 0.3, MAST.arm + 0.55, street, streetName(street), over),
  ];
}

/**
 * Everything that stands beside or over the road: { key, sign, s, lateral, y } with y the middle above the
 * freeway, or above the ground where it stands with `ground`. `over` hangs from an arm.
 */
export function planSigns(track, crossings) {
  const signs = [];
  const gantries = new Map();
  const clear = (s) => !tunnelNear(s, 130) && !crossings.some((station) => Math.abs(station - s) < 45);
  const routeAt = (s) => track.sectionAt(s).kind.match(/\d+/)[0];
  /** The nearest free spot at or before s. */
  function gantryAt(s) {
    for (let back = 0; back < 400; back += 15) {
      const station = (s - back + track.length) % track.length;
      if (!clear(station) || [...gantries.keys()].some((other) => Math.abs(other - station) < 60)) continue;
      gantries.set(station, 11.75 + exitWidthAt(station));
      return station;
    }
    return null;
  }
  const overhead = (s, key, sign, lateral) => signs.push({ key, sign, s, lateral, y: 7.15 + (sign.size[1] - 2.75) / 2 });
  let turn = 0;
  const addPullThrough = (s, lateral) => {
    const route = routeAt(s);
    const [direction, city] = ROUTES[route][turn++ % 2];
    overhead(s, `${route} ${city}`, pullThrough(route, direction, city), lateral);
  };

  for (const exit of HOUSTON_EXITS) {
    const { start, name } = exit;
    for (const [distance, when] of [[MILE, '1 MILE'], [MILE / 2, '1/2 MILE'], [-EXIT_ONLY, '']]) {
      const s = gantryAt(start - distance);
      if (s === null) continue;
      overhead(s, `${name} ${when}`, exitGuide(exit, when), when ? 6 : 11.1);
      addPullThrough(s, -2.6);
    }
    const route = routeAt(start + EXIT_LENGTH);
    signs.push(...planExitSigns(exit, route, ROUTES[route][0][0]));
  }
  // Fill the long gaps, so a sign bridge comes past about every kilometre; every other one of these
  // carries a message board.
  let boards = 0;
  for (let s = 400; s < track.length; s += 1050) {
    if ([...gantries.keys()].some((other) => Math.abs(other - s) < 520)) continue;
    const station = gantryAt(s);
    if (station === null) continue;
    if (boards % 2) addPullThrough(station, -1.9);
    else overhead(station, `board ${boards}`, messageBoard(MESSAGES[(boards / 2) % MESSAGES.length]), 0);
    boards++;
  }
  for (const { start } of FREEWAY_TUNNELS) signs.push({ key: 'tunnel', sign: tunnelNotice, s: start - 1.7, lateral: 0, y: 8.6 });
  for (let s = 620; s < track.length; s += 2350) {
    if (!clear(s) || exitAt(s)) continue;
    signs.push({ key: 'limit', sign: speedLimit('65'), s, lateral: 12.1, y: 2.75, posts: 1 });
  }
  for (let mile = 1; mile * MILE < track.length; mile++) {
    const s = mile * MILE;
    if (tunnelNear(s, 6)) continue;
    signs.push({ key: `mile ${mile}`, sign: mileMarker(mile), s, lateral: 11.75 + exitWidthAt(s), y: 1.85, posts: 1 });
  }
  return { signs, gantries };
}

/** Draws every distinct sign once into one picture, on shelves. */
function paintAtlas(signs) {
  const slots = new Map();
  const distinct = [...new Map(signs.map(({ key, sign }) => [key, sign]))].sort((a, b) => b[1].size[1] - a[1].size[1]);
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const [key, { size }] of distinct) {
    const w = Math.ceil(size[0] * detailOf(size)) + 4;
    const h = Math.ceil(size[1] * detailOf(size)) + 4;
    if (x + w > ATLAS_WIDTH) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    slots.set(key, { x: x + 2, y: y + 2 });
    x += w;
    shelf = Math.max(shelf, h);
  }
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_WIDTH;
  canvas.height = y + shelf;
  const g = canvas.getContext('2d');
  for (const [key, { size, draw }] of distinct) {
    const slot = slots.get(key);
    g.setTransform(detailOf(size), 0, 0, detailOf(size), slot.x, slot.y);
    draw(g);
  }
  return { canvas, slots };
}

const vertexShader = /* glsl */ `
// 1 where the picture is made of lamps rather than reflective sheeting.
attribute float glow;
varying vec2 vUv;
varying float vGlow;
varying vec3 vWorld, vNormal;
void main() {
  vUv = uv;
  vGlow = glow;
  vWorld = position;
  vNormal = normal;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
uniform sampler2D uSigns;
varying vec2 vUv;
varying float vGlow;
varying vec3 vWorld, vNormal;
void main() {
  vec4 texel = texture2D(uSigns, vUv, texelBias());
  // The corners between a sign's panels are cut away.
  if (texel.a < 0.5) discard;
  vec3 albedo = srgbToLinear(texel.rgb) * 0.82;
  vec3 color = shadeDiffuse(albedo, normalize(vNormal), vWorld, 1.0);
  // Prismatic sheeting returns the headlights to the driver from far beyond their pool on the road.
  float away = distance(cameraPosition, vWorld);
  color += albedo * uNight * (0.16 + 0.5 * exp(-away / 130.0)) * (1.0 - vGlow);
  color += albedo * vGlow * mix(2.4, 1.1, uNight);
  gl_FragColor = finalColor(applyFog(color, vWorld), TAG_WORLD);
}`;

/** Sign bridges and roadside signs as planned by planSigns(), and the street names on the bridges. */
export function buildSigns(track, kit, { signs, gantries }, bridgeSigns) {
  for (const [s, right] of gantries) buildGantry(track, kit, s, right);

  const placed = signs.map(({ key, sign, s, lateral, y, posts, ground, over }) => {
    const pose = track.lanePose(s, lateral);
    const middle = { x: pose.x, y: (ground ? track.groundHeightAt(s, lateral) : track.roadHeightAt(s)) + y, z: pose.z, heading: pose.heading };
    if (y > 5 && !over) {
      // Hung on the near face of the truss.
      middle.x -= Math.sin(pose.heading) * 0.66;
      middle.z -= Math.cos(pose.heading) * 0.66;
    }
    const [w, h] = sign.size;
    const across = [Math.cos(pose.heading), -Math.sin(pose.heading)];
    for (let i = 0; i < (posts ?? 0); i++) {
      const x = posts === 1 ? 0 : (i - 0.5) * w * 0.6;
      const foot = new THREE.Vector3(middle.x + across[0] * x + Math.sin(pose.heading) * 0.06, -0.3, middle.z + across[1] * x + Math.cos(pose.heading) * 0.06);
      kit.bar(foot, foot.clone().setY(middle.y + h * 0.45), 0.035, { station: s });
    }
    return { key, sign, pose: middle };
  });
  bridgeSigns.forEach((pose, i) => {
    const name = pose.street ?? STREETS[i % STREETS.length];
    // A bridge's own frame has x facing the traffic.
    placed.push({ key: name, sign: streetName(name), pose: { ...pose, heading: pose.heading - Math.PI / 2 } });
  });

  const { canvas, slots } = paintAtlas(placed);
  const positions = [];
  const normals = [];
  const uvs = [];
  const glows = [];
  for (const { key, sign, pose } of placed) {
    const [w, h] = sign.size;
    const forward = [Math.sin(pose.heading), Math.cos(pose.heading)];
    // Seen by a driver travelling forward, right is (-forward.z, forward.x).
    const right = [-forward[1], forward[0]];
    const slot = slots.get(key);
    const detail = detailOf(sign.size);
    const corner = (u, v) => {
      const x = (u - 0.5) * w;
      positions.push(pose.x + right[0] * x, pose.y + (0.5 - v) * h, pose.z + right[1] * x);
      normals.push(-forward[0], 0, -forward[1]);
      glows.push(sign.glows ? 1 : 0);
      uvs.push((slot.x + u * w * detail) / canvas.width, 1 - (slot.y + v * h * detail) / canvas.height);
    };
    for (const [u, v] of [[0, 1], [1, 1], [1, 0], [0, 1], [1, 0], [0, 0]]) corner(u, v);
    kit.place('plate', { ...pose, x: pose.x + forward[0] * 0.05, z: pose.z + forward[1] * 0.05 }, { scale: [w * 0.97, h * 0.97, 0.04], color: 0x9ea2a4 });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('glow', new THREE.Float32BufferAttribute(glows, 1));
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: withShared({ uSigns: { value: texture } }),
    vertexShader,
    fragmentShader,
    // The sheet lies on an aluminium plate that the depth buffer cannot separate from it far away.
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -40,
  }));
  mesh.name = 'signs';
  mesh.layers.enable(LAYER.MIRROR);
  return mesh;
}

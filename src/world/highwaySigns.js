import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { HOUSTON_EXITS, exitWidthAt } from './houstonExits.js';
import { FREEWAY_TUNNELS, tunnelNear } from './freewayTunnels.js';
import { buildGantry } from './freewayStructures.js';

const GREEN = '#00583a';
const WHITE = '#eef1ea';
const FONT = '"Overpass", "Interstate", "Helvetica Neue", Arial, sans-serif';
/** Picture detail: about one texel per screen pixel when a sign is 15 m away. */
const TEXELS_PER_METRE = 72;
const ATLAS_WIDTH = 2048;
const MILE = 1609.34;

const EXIT_NUMBERS = {
  'San Felipe St': '9A', 'Washington Ave': '765B', 'Taylor St': '767A', Downtown: '768A', 'Gray Ave': '129B', 'Greenway Plaza': '126',
};
/** Streets whose bridges cross the freeway, in turn. */
const STREETS = [
  'Memorial Dr', 'Woodway Dr', 'Post Oak Blvd', 'Westheimer Rd', 'Richmond Ave', 'Durham Dr', 'Shepherd Dr', 'Heights Blvd',
  'Yale St', 'Studemont St', 'Houston Ave', 'Montrose Blvd', 'Kirby Dr', 'Buffalo Speedway', 'Weslayan St', 'Chimney Rock Rd', 'Hillcroft Ave',
];
/** For each route: where it leads, as the pull-through signs name it. */
const ROUTES = {
  610: [['NORTH', 'West Loop'], ['NORTH', 'Dallas']],
  10: [['EAST', 'Downtown'], ['EAST', 'Beaumont']],
  69: [['SOUTH', 'Southwest Fwy'], ['SOUTH', 'Victoria']],
};

/** What to draw and how large each sign is, in metres; pictures are drawn with metres as units. */
const text = (g, words, x, y, size, { align = 'left', max, weight = 600 } = {}) => {
  g.font = `${weight} ${size}px ${FONT}`;
  g.textAlign = align;
  g.textBaseline = 'alphabetic';
  g.fillText(words, x, y, max);
};

function face(g, x, y, w, h, fill = GREEN, line = WHITE) {
  g.fillStyle = line;
  g.beginPath();
  g.roundRect(x, y, w, h, 0.24);
  g.fill();
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x + 0.055, y + 0.055, w - 0.11, h - 0.11, 0.19);
  g.fill();
  g.fillStyle = WHITE;
}

function shield(g, route, x, y, size) {
  const outline = (inset) => {
    const w = size / 2 - inset;
    const top = y + inset;
    g.beginPath();
    g.moveTo(x - w * 0.78, top);
    g.quadraticCurveTo(x - w * 0.4, top + size * 0.1, x, top + size * 0.02);
    g.quadraticCurveTo(x + w * 0.4, top + size * 0.1, x + w * 0.78, top);
    g.bezierCurveTo(x + w * 1.12, top + size * 0.34, x + w * 1.05, top + size * 0.72, x, y + size - inset);
    g.bezierCurveTo(x - w * 1.05, top + size * 0.72, x - w * 1.12, top + size * 0.34, x - w * 0.78, top);
    g.closePath();
  };
  g.fillStyle = WHITE;
  outline(0);
  g.fill();
  g.save();
  outline(0.03);
  g.clip();
  g.fillStyle = '#143f87';
  g.fillRect(x - size, y, size * 2, size);
  g.fillStyle = '#a5202a';
  g.fillRect(x - size, y, size * 2, size * 0.27);
  g.restore();
  g.fillStyle = WHITE;
  text(g, 'INTERSTATE', x, y + size * 0.215, size * 0.115, { align: 'center' });
  text(g, route, x, y + size * 0.72, size * (route.length > 2 ? 0.4 : 0.5), { align: 'center' });
}

/** Arrow with its tip at (x, y), pointing along `angle` (0 is up). */
function arrow(g, x, y, size, angle) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  for (const [px, py] of [[0, 0], [0.42, 0.46], [0.2, 0.42], [0.13, 1], [-0.13, 1], [-0.2, 0.42], [-0.42, 0.46]]) g.lineTo(px * size, py * size);
  g.fill();
  g.restore();
}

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

const exitGuide = (name, when) => ({
  size: [5.4, 3.35],
  draw(g) {
    face(g, 3.3, 0, 2.1, 0.68);
    text(g, `EXIT ${EXIT_NUMBERS[name]}`, 4.35, 0.49, 0.38, { align: 'center', max: 1.85 });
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

const speedLimit = (value) => ({
  size: [1.22, 1.52],
  draw(g) {
    face(g, 0, 0, 1.22, 1.52, WHITE, '#15140f');
    g.fillStyle = '#15140f';
    text(g, 'SPEED', 0.61, 0.38, 0.25, { align: 'center' });
    text(g, 'LIMIT', 0.61, 0.63, 0.25, { align: 'center' });
    text(g, value, 0.61, 1.34, 0.72, { align: 'center', weight: 700 });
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

const exitSign = (name) => ({
  size: [1.7, 1.55],
  draw(g) {
    face(g, 0, 0, 1.7, 1.55);
    text(g, 'EXIT', 0.85, 0.5, 0.4, { align: 'center' });
    text(g, EXIT_NUMBERS[name], 0.6, 1.2, 0.46, { align: 'center', max: 0.95 });
    arrow(g, 1.42, 0.78, 0.46, 0.7);
  },
});

const streetName = (name) => ({
  size: [3.7, 0.62],
  draw(g) {
    face(g, 0, 0, 3.7, 0.62);
    text(g, name, 1.85, 0.45, 0.4, { align: 'center', max: 3.4 });
  },
});

/** Everything that stands beside or over the road: { key, sign, s, lateral, y } with y the middle. */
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

  for (const { start, name } of HOUSTON_EXITS) {
    for (const [distance, when] of [[MILE, '1 MILE'], [MILE / 2, '1/2 MILE'], [-40, '']]) {
      const s = gantryAt(start - distance);
      if (s === null) continue;
      overhead(s, `${name} ${when}`, exitGuide(name, when), when ? 6 : 8.4);
      addPullThrough(s, -2.6);
    }
    // The ramp runs right beside the through lanes, so its sign stands beyond it instead of in the gore.
    const split = start + 230;
    signs.push({ key: `split ${name}`, sign: exitSign(name), s: split, lateral: 12.3 + exitWidthAt(split), y: 2.1, posts: 2 });
  }
  // Fill the long gaps, so a sign bridge comes past about every kilometre.
  for (let s = 400; s < track.length; s += 1050) {
    if ([...gantries.keys()].some((other) => Math.abs(other - s) < 520)) continue;
    const station = gantryAt(s);
    if (station !== null) addPullThrough(station, -1.9);
  }
  for (const { start } of FREEWAY_TUNNELS) signs.push({ key: 'tunnel', sign: tunnelNotice, s: start - 1.7, lateral: 0, y: 8.6 });
  for (let s = 620; s < track.length; s += 2350) {
    if (!clear(s) || exitWidthAt(s) > 0) continue;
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
    const w = Math.ceil(size[0] * TEXELS_PER_METRE) + 4;
    const h = Math.ceil(size[1] * TEXELS_PER_METRE) + 4;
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
  for (const [key, { draw }] of distinct) {
    const slot = slots.get(key);
    g.setTransform(TEXELS_PER_METRE, 0, 0, TEXELS_PER_METRE, slot.x, slot.y);
    draw(g);
  }
  return { canvas, slots };
}

const vertexShader = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld, vNormal;
void main() {
  vUv = uv;
  vWorld = position;
  vNormal = normal;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

const fragmentShader = /* glsl */ `
${LIGHTING_GLSL}
uniform sampler2D uSigns;
varying vec2 vUv;
varying vec3 vWorld, vNormal;
void main() {
  vec4 texel = texture2D(uSigns, vUv);
  // The corners between a sign's panels are cut away.
  if (texel.a < 0.5) discard;
  vec3 albedo = srgbToLinear(texel.rgb) * 0.82;
  vec3 color = shadeDiffuse(albedo, normalize(vNormal), vWorld, 1.0);
  // Prismatic sheeting returns the headlights to the driver from far beyond their pool on the road.
  float away = distance(cameraPosition, vWorld);
  color += albedo * uNight * (0.16 + 0.5 * exp(-away / 130.0));
  gl_FragColor = finalColor(applyFog(color, vWorld), TAG_WORLD);
}`;

/** Sign bridges, roadside signs and the street names on the bridges. */
export function buildSigns(track, kit, crossings, bridgeSigns) {
  const { signs, gantries } = planSigns(track, crossings);
  for (const [s, right] of gantries) buildGantry(track, kit, s, right);

  const placed = signs.map(({ key, sign, s, lateral, y, posts }) => {
    const pose = track.lanePose(s, lateral);
    const middle = { x: pose.x, y: track.roadHeightAt(s) + y, z: pose.z, heading: pose.heading };
    if (y > 5) {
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
    const name = STREETS[i % STREETS.length];
    // A bridge's own frame has x facing the traffic.
    placed.push({ key: name, sign: streetName(name), pose: { ...pose, heading: pose.heading - Math.PI / 2 } });
  });

  const { canvas, slots } = paintAtlas(placed);
  const positions = [];
  const normals = [];
  const uvs = [];
  for (const { key, sign, pose } of placed) {
    const [w, h] = sign.size;
    const forward = [Math.sin(pose.heading), Math.cos(pose.heading)];
    // Seen by a driver travelling forward, right is (-forward.z, forward.x).
    const right = [-forward[1], forward[0]];
    const slot = slots.get(key);
    const corner = (u, v) => {
      const x = (u - 0.5) * w;
      positions.push(pose.x + right[0] * x, pose.y + (0.5 - v) * h, pose.z + right[1] * x);
      normals.push(-forward[0], 0, -forward[1]);
      uvs.push((slot.x + u * w * TEXELS_PER_METRE) / canvas.width, 1 - (slot.y + v * h * TEXELS_PER_METRE) / canvas.height);
    };
    for (const [u, v] of [[0, 1], [1, 1], [1, 0], [0, 1], [1, 0], [0, 0]]) corner(u, v);
    kit.place('plate', { ...pose, x: pose.x + forward[0] * 0.05, z: pose.z + forward[1] * 0.05 }, { scale: [w * 0.97, h * 0.97, 0.04], color: 0x9ea2a4 });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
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

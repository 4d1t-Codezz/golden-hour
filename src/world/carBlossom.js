import * as THREE from 'three';

// Cherry branches in bloom for the 'blossom' livery, drawn once into a canvas in metres of the car.
// The upper strip is laid on both flanks from the side; the lower one on the rest of the body from
// above, unrolled over nose and tail. The paint shader (car.js) reads it through BLOSSOM_GLSL.

const PIXELS_PER_METRE = 440;
// Metres: along the car, and across the strip.
const FLANK = { long: 6.6, tall: 1.1, floor: 0.2 };
const TOP = { long: 6.6, wide: 2 };
const TOTAL = FLANK.tall + TOP.wide;
/** The height from which nose and tail are unrolled: the roof's. */
const CREST = 1.3;

const metres = (value) => value.toFixed(3);

export const BLOSSOM_GLSL = /* glsl */ `
uniform sampler2D uBlossom;
uniform float uBlossomOn;

vec4 blossom(vec3 p, vec3 localNormal) {
  if (uBlossomOn < 0.5) return vec4(0.0);
  vec4 flank = texture2D(uBlossom, vec2(p.z / ${metres(FLANK.long)} + 0.5,
    1.0 - (clamp(${metres(FLANK.floor + FLANK.tall)} - p.y, 0.0, ${metres(FLANK.tall)})) / ${metres(TOTAL)}));
  float along = p.z + sign(p.z) * (${metres(CREST)} - p.y);
  vec4 top = texture2D(uBlossom, vec2(along / ${metres(TOP.long)} + 0.5,
    1.0 - (${metres(FLANK.tall)} + clamp(${metres(TOP.wide / 2)} - p.x, 0.0, ${metres(TOP.wide)})) / ${metres(TOTAL)}));
  vec4 art = mix(top, flank, smoothstep(0.6, 0.75, abs(localNormal.x)));
  return vec4(art.a > 0.0 ? srgbToLinear(art.rgb) : vec3(0.0), art.a);
}
`;

const TWIG = '#8b1f7c';
const PETAL = { heart: '#cf3d9d', middle: '#f08fca', edge: '#f7bfe0' };

/** The same branches every time: a small generator with a seed. */
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Five long, notched petals of `radius` metres that lie open a little unevenly. */
function flower(ctx, x, y, radius, random) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(random() * Math.PI * 2);
  // Seen from the side a flower looks flat.
  ctx.scale(1, 0.72 + 0.28 * random());
  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / 5 + (random() - 0.5) * 0.22);
    const long = radius * (0.85 + 0.3 * random());
    const wide = long * 0.44;
    const shade = ctx.createLinearGradient(0, 0, long, 0);
    shade.addColorStop(0, PETAL.heart);
    shade.addColorStop(0.35, PETAL.middle);
    shade.addColorStop(1, PETAL.edge);
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(long * 0.3, -wide * 0.5, long * 0.6, -wide * 1.2, long, -wide * 0.42);
    ctx.lineTo(long * 0.88, 0);
    ctx.lineTo(long, wide * 0.42);
    ctx.bezierCurveTo(long * 0.6, wide * 1.2, long * 0.3, wide * 0.5, 0, 0);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = PETAL.heart;
  ctx.lineWidth = radius * 0.035;
  ctx.fillStyle = TWIG;
  for (let i = 0; i < 7; i++) {
    const angle = random() * Math.PI * 2;
    const reach = radius * (0.25 + 0.2 * random());
    const [tipX, tipY] = [Math.cos(angle) * reach, Math.sin(angle) * reach];
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(tipX, tipY, radius * 0.045, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A knotty branch from one point to another, thinning out, with twigs that carry the flowers. */
function branch(ctx, [x0, y0], [x1, y1], seed, bloom = 0.06) {
  const random = seeded(seed);
  const length = Math.hypot(x1 - x0, y1 - y0);
  const [alongX, alongY] = [(x1 - x0) / length, (y1 - y0) / length];
  const steps = Math.max(4, Math.round(length / 0.075));
  const flowers = [];
  let [x, y] = [x0, y0];
  ctx.strokeStyle = TWIG;
  ctx.lineCap = 'round';
  for (let i = 1; i <= steps; i++) {
    const share = i / steps;
    // It wanders off the straight line and comes back to it at its end.
    const off = (random() - 0.5) * 0.075 * (1 - share * share);
    const [nextX, nextY] = [x0 + alongX * length * share - alongY * off, y0 + alongY * length * share + alongX * off];
    ctx.lineWidth = 0.026 * (1 - 0.7 * share) * (0.75 + 0.5 * random());
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(nextX, nextY);
    ctx.stroke();
    [x, y] = [nextX, nextY];
    if (i === steps || random() < 0.88) {
      const side = i % 2 ? 1 : -1;
      const reach = i === steps ? 0 : 0.035 + 0.07 * random();
      const [tipX, tipY] = [x + (alongX * 0.6 - alongY * side) * reach, y + (alongY * 0.6 + alongX * side) * reach];
      ctx.lineWidth = 0.007;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
      flowers.push([tipX, tipY, bloom * (0.75 + 0.6 * random())]);
    }
  }
  for (const [atX, atY, radius] of flowers) flower(ctx, atX, atY, radius, random);
}

// [from, to, seed, size of the flowers]. On the flanks a point is [z, y]; above [z unrolled, x].
const FLANK_BRANCHES = [
  [[0.86, 0.9], [0.02, 0.66], 11, 0.065],
  [[0.8, 0.72], [0.34, 0.52], 23, 0.045],
  [[-0.5, 0.74], [-1.75, 0.92], 37, 0.07],
  [[-1.2, 0.88], [-2.25, 0.72], 41, 0.055],
  [[2.2, 0.6], [1.62, 0.78], 53, 0.045],
];
const TOP_BRANCHES = [
  // Bonnet, from the windscreen forward, then the nose above the bumper.
  [[1.12, 0.62], [2.15, 0.12], 61, 0.075],
  [[1.12, -0.25], [1.75, -0.6], 67, 0.06],
  [[2.95, -0.8], [2.62, -0.15], 71, 0.06],
  [[2.95, 0.82], [2.6, 0.3], 73, 0.055],
  // Roof, engine lid and tail.
  [[-0.15, 0.45], [-0.85, 0.1], 79, 0.05],
  [[-2.35, 0.8], [-2.55, -0.25], 83, 0.06],
  [[-2.75, -0.85], [-2.6, 0.05], 89, 0.06],
];

/** Browsers only: without a DOM (the unit tests) there are no blossoms, and the shader skips them. */
export function createBlossom() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(FLANK.long * PIXELS_PER_METRE);
  canvas.height = Math.round(TOTAL * PIXELS_PER_METRE);
  const ctx = canvas.getContext('2d');
  /** Runs `draw` in metres of the car: right is forward, up is up on the flanks and left above. */
  const inMetres = (top, zeroBelowTop, height, draw) => {
    ctx.save();
    ctx.scale(PIXELS_PER_METRE, PIXELS_PER_METRE);
    ctx.beginPath();
    // An empty border, or the clamped edge would smear over what lies beyond the strip.
    ctx.rect(0.01, top + 0.01, FLANK.long - 0.02, height - 0.02);
    ctx.clip();
    ctx.translate(FLANK.long / 2, top + zeroBelowTop);
    ctx.scale(1, -1);
    draw();
    ctx.restore();
  };
  inMetres(0, FLANK.floor + FLANK.tall, FLANK.tall, () => FLANK_BRANCHES.forEach((args) => branch(ctx, ...args)));
  inMetres(FLANK.tall, TOP.wide / 2, TOP.wide, () => TOP_BRANCHES.forEach((args) => branch(ctx, ...args)));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 16;
  return texture;
}

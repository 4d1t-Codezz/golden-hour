import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Cross sections run from tail to nose. Clockwise contours viewed from behind.
export function loft(sections) {
  const g = new T.BufferGeometry();
  const vertices = [],
    indices = [],
    n = sections[0].length;
  sections.forEach((ring, j) =>
    ring.forEach((point, i) => {
      vertices.push(...point);
      const a = j * n + i,
        b = j * n + ((i + 1) % n);
      if (j) indices.push(a - n, b - n, a, b - n, b, a);
    }),
  );
  for (let i = 1; i < n - 1; i++) {
    const k = (sections.length - 1) * n;
    indices.push(0, i + 1, i, k, k + i, k + i + 1);
  }
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array((vertices.length / 3) * 2), 2));
  g.setIndex(indices.reverse());
  g.computeVertexNormals();
  return g;
}

export function berlinetta(P, prepare, merge, paint, trim, race, plateGeometry) {
  const shell = new T.Group();
  const panels = [],
    fittings = [];
  function add(part, g) {
    if (typeof part === 'string') panels.push(prepare(g, Number(part === 'accent')));
    else fittings.push(prepare(g, part));
  }
  function box(part, x, y, z, w, h, d, r = 0.012, tilt = 0) {
    add(part, new RoundedBoxGeometry(w, h, d, 2, r).rotateX(tilt).translate(x, y, z));
  }
  const dark = P.GLOSS_BLACK,
    rubber = P.SATIN_BLACK;
  const sections = [];
  for (let i = 0; i <= 224; i++) {
    const z = -2.24 + i * 0.02;
    const axle = Math.abs(Math.abs(z) - 1.228);
    const crown = Math.exp((-axle * axle) / 0.26);
    const w = 0.927 + 0.065 * crown - 0.126 * Math.pow(Math.abs(z) / 2.24, 8);
    const y = 0.818 - 0.065 * z + 0.052 * crown - 0.14 * Math.max(0, z - 1.5);
    const bottom = axle < 0.402 ? 0.35 + Math.sqrt(0.402 ** 2 - axle ** 2) : 0.155;
    const side = [
      [0.69, 0.13],
      [0.693, bottom],
      [w - 0.048, bottom],
      [w - 0.018, bottom + 0.012],
      [w, y - 0.115],
      [w, y - 0.069],
      [w - 0.024, y - 0.025],
      [w - 0.081, y],
      [w * 0.74, y - 0.006],
    ];
    sections.push(
      [
        ...side,
        ...side
          .slice()
          .reverse()
          .map(([x, y]) => [-x, y]),
      ].map(([x, y]) => [x, y, z]),
    );
  }
  add('body', loft(sections));
  const cabin = [
    [-1.65, 0.88, 0.69],
    [-1.55, 0.965, 0.7],
    [-0.68, 1.246, 0.625],
    [-0.56, 1.267, 0.62],
    [-0.02, 1.254, 0.61],
    [0.088, 1.221, 0.61],
    [1.06, 0.773, 0.74],
    [1.08, 0.715, 0.74],
  ];
  add(
    dark,
    loft(
      cabin.map(([z, y, w]) => {
        const side = [
          [0.79, 0.63],
          [0.806, 0.81 - 0.06 * z],
          [w + 0.035, y - 0.036],
          [w, y],
          [0.42, y + 0.012],
        ];
        return [
          ...side,
          ...side
            .slice()
            .reverse()
            .map(([x, y]) => [-x, y]),
        ].map(([x, y]) => [x, y, z]);
      }),
    ),
  );
  box('body', 0, 1.26, -0.275, 1.264, 0.058, 0.691, 0.028, 0.015);
  for (const s of [-1, 1]) {
    function rail(points, r, part) {
      const path = new T.CatmullRomCurve3(points.map(([x, y, z]) => new T.Vector3(x * s, y, z)));
      add(part, new T.TubeGeometry(path, 20, r, 10, false));
    }
    rail(
      [
        [0.79, 0.78, 1.03],
        [0.64, 1.238, 0.05],
        [0.64, 1.25, -0.62],
        [0.758, 0.93, -1.68],
      ],
      0.032,
      'body',
    );
    rail(
      [
        [0.78, 0.855, -0.49],
        [0.65, 1.24, -0.56],
      ],
      0.052,
      'body',
    );
    rail(
      [
        [0.8, 0.805, 0.61],
        [0.973, 0.91, 0.59],
      ],
      0.022,
      rubber,
    );
    box('accent', s * 0.991, 0.922, 0.59, 0.203, 0.095, 0.147, 0.042);
    box(P.MIRROR_GLASS, s * 0.99, 0.922, 0.514, 0.17, 0.067, 0.01);
    box(rubber, s * 0.921, 0.16, 0, 0.09, 0.095, 1.68);
    box(dark, s * 0.937, 0.515, -0.595, 0.046, 0.256, 0.422, 0.022);
    for (let i = 0; i < 5; i++) box('body', s * 0.962, 0.405 + i * 0.054, -0.587, 0.014, 0.016, 0.427);
    box(P.DARK_CHROME, s * 0.947, 0.727, -0.387, 0.02, 0.027, 0.18);
    box(dark, s * 0.554, 0.609, 2.104, 0.49, 0.055, 0.26, 0.024, 0.24);
    box(P.DRL, s * 0.548, 0.526, 2.249, 0.435, 0.037, 0.027);
    box(rubber, s * 0.555, 0.298, 2.239, 0.411, 0.122, 0.056);
    for (const x of [0.413, 0.664]) {
      const disc = (part, r, z) => add(part, new T.CylinderGeometry(r, r, 0.036, 48).rotateX(Math.PI / 2).translate(s * x, 0.687, z));
      disc(P.DARK_CHROME, 0.115, -2.278);
      disc(P.BRAKE_LIGHT, 0.094, -2.301);
      add(P.TAIL_LIGHT, new T.TorusGeometry(0.085, 0.013, 10, 48).translate(s * x, 0.687, -2.324));
    }
    for (const x of [0.549, 0.694]) {
      add(P.DARK_CHROME, new T.TorusGeometry(0.061, 0.01, 10, 36).translate(s * x, 0.245, -2.32));
      add(P.EXHAUST, new T.CylinderGeometry(0.058, 0.058, 0.18, 32).rotateX(Math.PI / 2).translate(s * x, 0.245, -2.22));
    }
    box(P.LAMP, s * 0.285, 0.423, -2.256, 0.112, 0.034, 0.027);
    if (race) box(rubber, s * 0.54, 1.047, -2, 0.044, 0.31, 0.143, 0.01, -0.25);
  }
  if (race) box('accent', 0, 1.207, -2.042, 1.963, 0.058, 0.295, 0.028, -0.12);
  box(rubber, 0, 0.158, 2.154, 1.734, 0.06, 0.293);
  box(dark, 0, 0.319, 2.236, 0.62, 0.188, 0.061);
  box(dark, 0, 0.686, -2.238, 1.613, 0.312, 0.081, 0.033);
  fittings.push(plateGeometry({ size: [0.495, 0.111], at: [0.664, -2.306], depth: 0.024 }));
  box(P.THIRD_BRAKE_LIGHT, 0, 0.835, -2.286, 0.45, 0.018, 0.012);
  box('accent', 0, 0.961, -2.177, 1.71, 0.063, 0.195, 0.024, 0.09);
  box(rubber, 0, 0.219, -2.215, 1.588, 0.198, 0.118);
  for (let i = -3; i <= 3; i++) box(rubber, i * 0.126, 0.181, -2.217, 0.022, 0.18, 0.251);
  for (let i = 0; i < 9; i++) box(rubber, 0, 0.968 + i * 0.032, -1.562 + i * 0.098, 1.387 - i * 0.013, 0.024, 0.084, 0.008, -0.29);
  shell.add(new T.Mesh(merge(panels, 'coachwork'), paint), new T.Mesh(merge(fittings, 'hardware'), trim));
  return shell;
}

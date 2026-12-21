import { createTrack } from './track.js';
import { wrapS, circularBoxFilter } from './trackLayout.js';
import { exitWidthAt } from './houstonExits.js';
import { corridors } from './houstonRouteData.js';

export const HOUSTON_START = 13000;

const names = ['I-610 West Loop', 'I-10 Katy Fwy', 'I-69 Southwest'];

export function createHoustonTrack() {
  const vertices = corridors.flat();
  const stations = [0];
  for (let i = 0; i < vertices.length; i++) {
    const [x, z] = vertices[i];
    const [nx, nz] = vertices[(i + 1) % vertices.length];
    stations.push(stations[i] + Math.hypot(nx - x, nz - z));
  }
  const length = stations.at(-1);
  const count = Math.round(length / 3);
  const spacing = length / count;
  const sections = names.map((kind, index) => ({
    kind,
    start: stations[corridors.slice(0, index).flat().length],
    end: stations[corridors.slice(0, index + 1).flat().length],
  }));
  const xs = new Float64Array(count);
  const zs = new Float64Array(count);
  const heights = new Float32Array(count);
  const kinds = [];
  let segment = 0;
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    while (stations[segment + 1] <= s) segment++;
    const [x, z] = vertices[segment];
    const [nx, nz] = vertices[(segment + 1) % vertices.length];
    const t = (s - stations[segment]) / (stations[segment + 1] - stations[segment]);
    xs[i] = x + (nx - x) * t;
    zs[i] = z + (nz - z) * t;
    kinds[i] = sections.find((section) => s < section.end).kind;
    const distanceToInterchange = Math.min(
      ...sections.map(({ start }) => Math.abs(wrapS(s - start + length / 2, length) - length / 2)),
    );
    heights[i] = 0.64 + 5.1 * Math.exp(-Math.pow(distanceToInterchange / 176, 2)) + 0.3 * Math.sin((s * Math.PI * 26) / length);
  }
  // Smooth out survey vertices so the ribbon and the steering see a continuous curve.
  const smooth = (values) => circularBoxFilter(circularBoxFilter(values, 8), 8);
  const x = smooth(xs),
    z = smooth(zs);
  const samplesXZ = new Float32Array(count * 2);
  const tangentsXZ = new Float32Array(count * 2);
  const curvature = new Float32Array(count);
  const banking = new Float32Array(count);
  const bounds = { minX: Math.min(...x), maxX: Math.max(...x), minZ: Math.min(...z), maxZ: Math.max(...z) };
  for (let i = 0; i < count; i++) {
    const last = (i + count - 1) % count;
    const next = (i + 1) % count;
    const dx = x[next] - x[last];
    const dz = z[next] - z[last];
    const norm = Math.hypot(dx, dz);
    samplesXZ.set([x[i], z[i]], 2 * i);
    tangentsXZ.set([dx / norm, dz / norm], 2 * i);
  }
  for (let i = 0; i < count; i++) {
    const last = 2 * ((i + count - 1) % count);
    const next = 2 * ((i + 1) % count);
    const cross = tangentsXZ[last + 1] * tangentsXZ[next] - tangentsXZ[last] * tangentsXZ[next + 1];
    curvature[i] = Math.asin(Math.max(-1, Math.min(1, cross))) / (2 * spacing);
    banking[i] = Math.max(-0.047, Math.min(0.047, -5 * curvature[i]));
  }
  const track = createTrack(
    { length, count, spacing, sections, pieces: sections, kinds, samplesXZ, tangentsXZ, heights, banking, curvature, bounds },
    true,
  );
  const mainBounds = track.boundsAt;
  track.boundsAt = (s) => {
    const bounds = mainBounds(s);
    bounds.right += exitWidthAt(wrapS(s, length));
    return bounds;
  };
  return track;
}

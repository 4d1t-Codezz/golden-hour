import { createTrack } from './track.js';
import { wrapS, circularBoxFilter } from './trackLayout.js';
import { oncomingHeightAt } from '../game/traffic.js';
import { ROAD_EDGE, carriagewaysAt, descentAt, exitRiseAt, frontageAt, rampAt } from './houstonExits.js';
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
    heights[i] = 0.64 + 5.1 * Math.exp(-Math.pow(distanceToInterchange / 176, 2)) + 0.3 * Math.sin((s * Math.PI * 26) / length) + exitRiseAt(s);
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
  const { project } = track;

  /** Height of the road or the ground at a station, `lateral` metres right of the centre line; follows ramps and the frontage road. */
  track.groundHeightAt = (s, lateral) => {
    if (lateral <= ROAD_EDGE) return track.surfaceHeightAt(s, lateral);
    const [near] = frontageAt(s);
    const street = oncomingHeightAt(track, s);
    const ramp = rampAt(s);
    const between = (from, to, a, b) => a + (b - a) * Math.min(1, (lateral - from) / (to - from));
    if (!ramp) return between(ROAD_EDGE, near, track.surfaceHeightAt(s, ROAD_EDGE), street);
    const level = (at) => {
      const freeway = track.surfaceHeightAt(s, at);
      return freeway + (street - freeway) * descentAt(ramp.from);
    };
    if (lateral < ramp.left) return between(ROAD_EDGE, ramp.left, track.surfaceHeightAt(s, ROAD_EDGE), level(ramp.left));
    if (lateral <= ramp.right) return level(lateral);
    return between(ramp.right, near, level(ramp.right), street);
  };

  track.project = (x, z) => {
    const at = project(x, z);
    if (at.lateral > ROAD_EDGE) at.height = track.groundHeightAt(at.s, at.lateral);
    return at;
  };

  /** Barriers of the carriageway that `lateral` is on, or nearest to. `left` counts leftward from the centre line. */
  track.boundsAt = (s, lateral = 0) => {
    const roads = carriagewaysAt(wrapS(s, length));
    const road = roads.find((one, i) => i === roads.length - 1 || lateral < (one.right + roads[i + 1].left) / 2);
    return { ...road, left: -road.left, kind: road.leftKind };
  };
  return track;
}

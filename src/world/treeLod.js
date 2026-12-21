import * as THREE from 'three';

/** Groups triangles that share vertices: one group per leaf cluster or branch, largest first. */
function connectedParts(index, vertexCount) {
  const parent = Uint32Array.from({ length: vertexCount }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < index.count; i += 3) {
    parent[find(index.getX(i))] = find(index.getX(i + 1));
    parent[find(index.getX(i + 1))] = find(index.getX(i + 2));
  }
  const parts = new Map();
  for (let i = 0; i < index.count; i++) {
    const root = find(index.getX(i));
    if (!parts.has(root)) parts.set(root, []);
    parts.get(root).push(index.getX(i));
  }
  return [...parts.values()].sort((a, b) => b.length - a.length);
}

/**
 * Distant version of a leaf mesh: keeps every `step`-th leaf cluster and enlarges it so the canopy
 * covers the same area.
 */
export function thinLeaves(geometry, step) {
  const kept = connectedParts(geometry.index, geometry.attributes.position.count).filter((_, i) => i % step === 0);
  return buildGeometry(geometry, kept, Math.sqrt(step));
}

/** Distant version of a branch mesh: only its `count` largest pieces. */
export function largestParts(geometry, count) {
  return buildGeometry(geometry, connectedParts(geometry.index, geometry.attributes.position.count).slice(0, count), 1);
}

function buildGeometry(source, parts, scale) {
  const { position, normal, uv } = source.attributes;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const centre = new THREE.Vector3();
  const point = new THREE.Vector3();
  for (const part of parts) {
    const vertices = [...new Set(part)];
    centre.set(0, 0, 0);
    for (const v of vertices) centre.add(point.fromBufferAttribute(position, v));
    centre.divideScalar(vertices.length);
    const renumbered = new Map();
    for (const v of vertices) {
      renumbered.set(v, positions.length / 3);
      point.fromBufferAttribute(position, v).sub(centre).multiplyScalar(scale).add(centre);
      positions.push(point.x, point.y, point.z);
      normals.push(normal.getX(v), normal.getY(v), normal.getZ(v));
      uvs.push(uv.getX(v), uv.getY(v));
    }
    for (const v of part) indices.push(renumbered.get(v));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

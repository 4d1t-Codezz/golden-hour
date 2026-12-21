import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { largestParts, thinLeaves } from '../src/world/treeLod.js';

/** Separate 1x1 cards, ten metres apart. */
function cards(count) {
  const positions = [];
  const indices = [];
  for (let i = 0; i < count; i++) {
    positions.push(i * 10, 0, 0, i * 10 + 1, 0, 0, i * 10 + 1, 1, 0, i * 10, 1, 0);
    indices.push(...[0, 1, 2, 0, 2, 3].map((v) => v + i * 4));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(count * 8).fill(0), 2));
  geometry.setIndex(indices);
  return geometry;
}

function area(geometry) {
  const flat = geometry.toNonIndexed().attributes.position;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let total = 0;
  for (let i = 0; i < flat.count; i += 3) {
    total += new THREE.Triangle(
      a.fromBufferAttribute(flat, i),
      b.fromBufferAttribute(flat, i + 1),
      c.fromBufferAttribute(flat, i + 2),
    ).getArea();
  }
  return total;
}

test('a distant canopy uses a quarter of the triangles and covers the same area', () => {
  const near = cards(16);
  const far = thinLeaves(near, 4);
  assert.equal(far.index.count, near.index.count / 4);
  assert.ok(Math.abs(area(far) - area(near)) < 1e-4);
});

test('distant branches keep the largest pieces unchanged', () => {
  const branches = cards(3);
  // Two more triangles make the last card the largest piece.
  branches.setIndex([...branches.index.array, 8, 9, 10, 8, 10, 11]);
  const far = largestParts(branches, 1);
  assert.equal(far.index.count, 12);
  far.computeBoundingBox();
  assert.equal(far.boundingBox.min.x, 20);
  assert.equal(far.boundingBox.max.x, 21);
});

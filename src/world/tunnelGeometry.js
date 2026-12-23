import * as THREE from 'three';
import { PartGeometryBuilder } from './structureGeometry.js';

const UP = new THREE.Vector3(0, 1, 0);
const quarterTurn = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

/** Directions in which a sign can face: against the traffic, with it, or to either side of the road. */
export const FACING = Object.freeze({ BACK: [-1, 0], AHEAD: [1, 0], LEFT: [0, -1], RIGHT: [0, 1] });

/**
 * Builds a tunnel as if its road were straight and level, from ranges [from, to] of metres along
 * the tunnel, right of the road's centre line and above it. build() then lays it along the track.
 */
export class TunnelGeometry {
  constructor() {
    this.parts = new PartGeometryBuilder();
  }

  /** The builder's axes: x to the right, y up, z back along the road. */
  static place(along, lateral, height) {
    return [lateral, height, -along];
  }

  box([from, to], [left, right], [bottom, top], finish) {
    this.parts.box([left, bottom, -to], [right, top, -from], finish);
  }

  /** Cross-section drawn along the road; `profile` runs with the surface's front on its left, see PartGeometryBuilder.sweep(). */
  sweep(profile, stations) {
    const right = new THREE.Vector3(1, 0, 0);
    this.parts.sweep(stations.map((along) => ({ origin: new THREE.Vector3(0, 0, -along), right, along })), profile);
  }

  /** Round bar along the road, open at both ends. */
  pipe([from, to], lateral, height, radius, finish, sides = 8) {
    const geometry = new THREE.CylinderGeometry(radius, radius, to - from, sides, 1, true);
    this.solid(geometry, (from + to) / 2, lateral, height, finish);
  }

  /** Any geometry that stands along y, laid down along the road with its middle at the given place. */
  solid(geometry, along, lateral, height, finish) {
    const middle = new THREE.Matrix4().makeTranslation(...TunnelGeometry.place(along, lateral, height));
    this.parts.geometry(geometry, finish, middle.multiply(quarterTurn));
    geometry.dispose();
  }

  /** Four corners [along, lateral, height] of a flat face that looks toward `normal`, in the same axes. */
  face(corners, normal, finish, uvs = null, occlusion = null) {
    this.parts.facingQuad(...corners.map((corner) => TunnelGeometry.place(...corner)), TunnelGeometry.place(...normal), finish, uvs, occlusion);
  }

  /** Flat sign of the given width with a picture from the atlas, centred on [along, lateral, height]. */
  sign([along, lateral, height], [facingAlong, facingLateral], width, patch, finish, tall = width / patch.aspect) {
    const normal = new THREE.Vector3(...TunnelGeometry.place(facingAlong, facingLateral, 0));
    const right = new THREE.Vector3().crossVectors(UP, normal);
    const middle = TunnelGeometry.place(along, lateral, height);
    const corner = (across, up) => [middle[0] + right.x * across, middle[1] + up, middle[2] + right.z * across];
    const [w, h] = [width / 2, tall / 2];
    this.parts.quad(corner(-w, -h), corner(w, -h), corner(w, h), corner(-w, h), normal.toArray(), finish,
      [[patch.left, patch.bottom], [patch.right, patch.bottom], [patch.right, patch.top], [patch.left, patch.top]]);
  }

  /** Lays everything along the track from station `start` on. */
  build(track, start) {
    const { positions, normals, uvs, parts, occlusions } = this.parts;
    const { index, kept } = sharedCorners(this.parts);
    const frames = new Map();
    const frameAt = (along) => {
      let frame = frames.get(along);
      if (!frame) {
        const { x, z, heading } = track.lanePose(start + along, 0);
        frame = { x, z, y: track.roadHeightAt(start + along), rightX: -Math.cos(heading), rightZ: Math.sin(heading) };
        frames.set(along, frame);
      }
      return frame;
    };
    const world = new Float32Array(kept.length * 3);
    const tube = new Float32Array(kept.length * 3);
    const facing = new Int8Array(kept.length * 4);
    const surface = new Float32Array(kept.length * 3);
    kept.forEach((from, to) => {
      const lateral = positions[from * 3];
      const height = positions[from * 3 + 1];
      const along = -positions[from * 3 + 2];
      const { x, y, z, rightX, rightZ } = frameAt(along);
      world[to * 3] = x + rightX * lateral;
      world[to * 3 + 1] = y + height;
      world[to * 3 + 2] = z + rightZ * lateral;
      tube[to * 3] = along;
      tube[to * 3 + 1] = lateral;
      tube[to * 3 + 2] = height;
      facing[to * 4] = Math.round(-normals[from * 3 + 2] * 127);
      facing[to * 4 + 1] = Math.round(normals[from * 3] * 127);
      facing[to * 4 + 2] = Math.round(normals[from * 3 + 1] * 127);
      facing[to * 4 + 3] = Math.round(occlusions[from] * 127);
      surface[to * 3] = uvs[from * 2];
      surface[to * 3 + 1] = uvs[from * 2 + 1];
      surface[to * 3 + 2] = parts[from];
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(world, 3));
    // Metres along the tunnel, right of the centre line and above the road.
    geometry.setAttribute('tube', new THREE.BufferAttribute(tube, 3));
    // The normal in the same axes, and how open the spot is to the light around it.
    geometry.setAttribute('facing', new THREE.BufferAttribute(facing, 4, true));
    // Place on a sign, and the finish.
    geometry.setAttribute('surface', new THREE.BufferAttribute(surface, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Indexes the corners that the two triangles of a face share; they follow each other closely. */
function sharedCorners({ positions, normals, uvs, parts }) {
  const count = parts.length;
  const index = new Uint32Array(count);
  const kept = [];
  const same = (values, size, a, b) => {
    for (let k = 0; k < size; k++) if (values[a * size + k] !== values[b * size + k]) return false;
    return true;
  };
  for (let i = 0; i < count; i++) {
    let shared = -1;
    for (let k = kept.length - 1; k >= Math.max(0, kept.length - 4) && shared < 0; k--) {
      const j = kept[k];
      if (parts[i] === parts[j] && same(positions, 3, i, j) && same(normals, 3, i, j) && same(uvs, 2, i, j)) shared = k;
    }
    index[i] = shared < 0 ? kept.push(i) - 1 : shared;
  }
  return { index, kept };
}

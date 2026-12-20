import * as T from 'three';
import { shapes } from './sculpted.js';
export function sculpture(name) {
  const [coords, indices] = shapes[name];
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(coords, 3));
  g.setIndex(indices);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

import * as THREE from 'three';

/** Share of triangles whose winding agrees with their stored vertex normal. */
export function windingAgreement(geometry) {
  const p = geometry.getAttribute('position');
  const n = geometry.getAttribute('normal');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const normal = new THREE.Vector3();
  let agree = 0;
  let total = 0;
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1).sub(a);
    c.fromBufferAttribute(p, i + 2).sub(a);
    const face = new THREE.Vector3().crossVectors(b, c);
    if (face.lengthSq() < 1e-10) continue;
    normal.fromBufferAttribute(n, i).add(new THREE.Vector3().fromBufferAttribute(n, i + 1)).add(new THREE.Vector3().fromBufferAttribute(n, i + 2));
    total++;
    if (face.dot(normal) > 0) agree++;
  }
  return agree / total;
}


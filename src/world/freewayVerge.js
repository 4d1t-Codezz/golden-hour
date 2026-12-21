import * as T from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { surfaceTexture } from './surfaceTexture.js';
import { exitWidthAt } from './houstonExits.js';

// Mixed crowns along the frontage roads. Each cluster uses several intersecting
// leaf sprays, so the silhouette and parallax hold up from both directions.
export function freewayVerge(track, put) {
  const group = new T.Group();
  const batches = new Map();
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: withShared({ branches: { value: surfaceTexture('canopy.png') } }),
    vertexShader: `
      varying vec3 p, tint;
      varying vec2 leaf;
      void main() {
        p = (instanceMatrix * vec4(position, 1.)).xyz;
        tint = instanceColor;
        leaf = uv;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
      }`,
    fragmentShader: `
      ${LIGHTING_GLSL}
      uniform sampler2D branches;
      varying vec3 p, tint;
      varying vec2 leaf;
      void main() {
        vec4 albedo = texture2D(branches, vec2((leaf.x + step(.5,tint.b))/3., leaf.y));
        if (albedo.a < .37) discard;
        if (uPass == PASS_SHADOW) { gl_FragColor = vec4(1.); return; }
        vec3 rgb = albedo.rgb * vec3(tint.r, tint.g, .53);
        vec3 N = normalize(vec3(leaf.x-.5,.55,leaf.y-.5));
        vec3 c = shadeDiffuse(rgb, N, p, .6+.38*leaf.y);
        c += rgb * uNight * vec3(.28,.16,.055) * (1.-leaf.y);
        gl_FragColor = finalColor(applyFog(c,p), TAG_WORLD);
      }`,
  });
  const geometry = new T.PlaneGeometry(1, 1);
  const dummy = new T.Object3D();
  let seed = 4149;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let s = 0; s < track.length; s += 6 + random() * 9) {
    for (const side of [-1, 1]) {
      if (Math.sin(s / 105 + side * 2) + random() < 0.08) continue;
      const outer = side < 0 || exitWidthAt(s) > 0 || random() < 0.35;
      const offset = outer ? 36 + random() * 9 : 15.5 + random() * 3;
      const p = track.lanePose(s, side * offset);
      if (track.project(p.x, p.z).distance < offset - 2) continue;
      const height = (outer ? 6 : 4) + random() * 6;
      const width = height * (0.55 + random() * 0.71);
      put(0, p.x, height * 0.28, p.z, 0.31, height * 0.6, 0.31, random() * 3, 0x493c31);
      const key = Math.floor(s / 240);
      if (!batches.has(key)) batches.set(key, []);
      const items = batches.get(key);
      const hue = 0.54 + random() * 0.48;
      if (random() < 0.72) {
        for (let j = 0; j < 4; j++) {
          dummy.position.set(p.x + random() * 5 - 2.5, 1 + random() * 0.7, p.z + random() * 5 - 2.5);
          dummy.scale.set(4 + 3 * random(), 3.3, 1);
          dummy.rotation.set(0, j * 1.37, random() * 0.3, 'YXZ');
          dummy.updateMatrix();
          items.push([dummy.matrix.clone(), new T.Color(0.45, 0.57, 0.17)]);
        }
      }
      for (let i = 0; i < 10; i++) {
        const angle = i * 2.4;
        const radius = width * (i < 7 ? 0.14 + 0.23 * random() : 0.12);
        dummy.position.set(
          p.x + Math.sin(angle) * radius,
          height * (i < 7 ? 0.43 : 0.7) + random() * height * 0.24,
          p.z + Math.cos(angle) * radius,
        );
        dummy.scale.set(width * 0.9, height * 0.7, 1);
        dummy.rotation.set(random() * 0.85 - 0.42, angle, random() * 0.9 - 0.45, 'YXZ');
        dummy.updateMatrix();
        items.push([dummy.matrix.clone(), new T.Color(hue, 0.65 + random() * 0.29, random())]);
      }
    }
  }
  for (const items of batches.values()) {
    const mesh = new T.InstancedMesh(geometry, material, items.length);
    items.forEach(([matrix, tint], i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, tint);
    });
    mesh.layers.enable(LAYER.SHADOW_CASTER);
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
    group.add(mesh);
  }
  return group;
}

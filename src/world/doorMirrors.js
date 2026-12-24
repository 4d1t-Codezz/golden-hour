import * as THREE from 'three';
import { LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { REAR_VIEW } from '../render/rearView.js';

// The road behind in the door mirrors, as the driver sees it: another part of the picture that the inside
// mirror shows (render/rearView.js). A car model's mirror glass faces wherever its maker left it, so each is
// taken to be set as a driver sets it.

// Where the middle of the glass looks, as slopes: outward past the car's flank, and a little down.
const LOOKS = Object.freeze({ out: 0.13, down: 0.035 });
// They are curved, and show more than a flat one would.
const CURVED = 1.35;
// Metres the picture lies in front of the glass of the model.
const LIFT = 0.0015;

const VERTEX_GLSL = /* glsl */ `
varying vec3 vCarPos;
void main() {
  vCarPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * ${LIFT}, 1.0);
}
`;

const FRAGMENT_GLSL = /* glsl */ `
${LIGHTING_GLSL}
uniform sampler2D uRear;
uniform vec3 uEye;
// Of the mirrors on the left and on the right: the way to its middle from the eyes, and the way it faces.
uniform vec3 uToward[2], uFacing[2];
varying vec3 vCarPos;
void main() {
  int side = vCarPos.x > 0.0 ? 0 : 1;
  vec3 look = uToward[side] + (normalize(vCarPos - uEye) - uToward[side]) * ${CURVED};
  vec3 back = reflect(look, uFacing[side]);
  // The camera of the picture looks along -z.
  vec2 slope = back.xy / max(-back.z, 0.1) + vec2(0.0, ${REAR_VIEW.down.toFixed(5)});
  vec2 uv = 0.5 + 0.5 * slope / vec2(${REAR_VIEW.slopeAcross.toFixed(5)}, ${REAR_VIEW.slopeUp.toFixed(5)});
  // The coating takes a fifth of the light.
  gl_FragColor = finalColor(texture(uRear, uv).rgb * 0.8, TAG_CAR);
}
`;

/** How a door mirror is set for eyes at `eye`: { toward, facing }, unit vectors in car space. */
export function mirrorSetting(middle, eye) {
  const toward = middle.clone().sub(eye).normalize();
  const back = new THREE.Vector3(Math.sign(middle.x) * LOOKS.out, -LOOKS.down, -1).normalize();
  return { toward, facing: back.sub(toward).normalize() };
}

export function createDoorMirrors() {
  const uniforms = {
    uRear: { value: null },
    uEye: { value: new THREE.Vector3() },
    uToward: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uFacing: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
  };
  const material = new THREE.ShaderMaterial({ name: 'doorMirrors', uniforms: withShared(uniforms), vertexShader: VERTEX_GLSL, fragmentShader: FRAGMENT_GLSL });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.name = 'doorMirrors';
  return {
    mesh,
    /** Shows the picture on the triangles of `geometry` whose part is `part`; eye: the driver's, [x, y, z]. */
    fit(geometry, part, eye) {
      const { position, aPart } = geometry.attributes;
      const index = Array.from(geometry.index.array).filter((_, i, all) => aPart.getX(all[i - (i % 3)]) === part);
      mesh.visible = index.length > 0;
      // The vertices belong to the car's own mesh: only the choice of triangles is new.
      mesh.geometry = new THREE.BufferGeometry().setIndex(index);
      for (const name of ['position', 'normal']) mesh.geometry.setAttribute(name, geometry.attributes[name]);
      uniforms.uEye.value.fromArray(eye);
      const corner = new THREE.Vector3();
      [1, -1].forEach((side, i) => {
        const box = new THREE.Box3();
        for (const at of index) if (position.getX(at) * side > 0) box.expandByPoint(corner.fromBufferAttribute(position, at));
        if (box.isEmpty()) return;
        const { toward, facing } = mirrorSetting(box.getCenter(new THREE.Vector3()), uniforms.uEye.value);
        uniforms.uToward.value[i].copy(toward);
        uniforms.uFacing.value[i].copy(facing);
      });
    },
    setRearView(texture) {
      uniforms.uRear.value = texture;
    },
  };
}

import * as T from 'three';
import { LIGHTING_GLSL, withShared } from './sharedLighting.js';

// Puffs trail each rear wheel, growing and thinning with distance (metres behind the axle).
const PUFFS = [
  { back: 0.5, up: 0.3, size: 0.9, opacity: 0.36 },
  { back: 1.5, up: 0.5, size: 1.5, opacity: 0.27 },
  { back: 2.9, up: 0.75, size: 2.3, opacity: 0.17 },
];
const REAR_AXLE_Z = -1.3;
const TRACK_HALF_WIDTH = 0.8;
// Spray starts as the tyres begin to throw water and is full by motorway speed (m/s).
const SPRAY_FROM = 8;
const SPRAY_FULL = 34;

/** Mist the rear tyres lift off a wet road: camera-facing puffs, shown only when it is wet. */
export function createSpray() {
  const group = new T.Group();
  group.visible = false;
  const quad = new T.PlaneGeometry(1, 1);
  const materials = [];
  for (const side of [-1, 1]) {
    PUFFS.forEach((puff, index) => {
      const material = new T.ShaderMaterial({
        uniforms: withShared({ level: { value: 0 }, age: { value: 0 }, seed: { value: index * 2.3 + side } }),
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying vec2 puffUv;
          void main(){
            puffUv=uv-.5;
            vec4 view=modelViewMatrix*vec4(0.,0.,0.,1.);
            gl_Position=projectionMatrix*(view+vec4(position.xy*length(modelMatrix[0].xyz),0.,0.));
          }
        `,
        fragmentShader: `
          ${LIGHTING_GLSL}
          varying vec2 puffUv;
          uniform float level,age,seed;
          void main(){
            float r=length(puffUv)*2.;
            float body=exp(-r*r*2.6)*(1.-smoothstep(.72,1.,r));
            // Two drifting waves break the disc into churning mist.
            float churn=.6+.4*sin(puffUv.x*11.+age*9.+seed)*sin(puffUv.y*9.-age*13.+seed*1.7);
            // Mist has no colour of its own: it shows the sky, and at night the street lighting.
            vec3 c=uSkyAmbient*1.5+uFogColor*.7+vec3(.085,.07,.05)*uNight;
            gl_FragColor=vec4(finalColor(c,1.).rgb,body*churn*level);
          }
        `,
      });
      const mesh = new T.Mesh(quad, material);
      mesh.position.set(side * TRACK_HALF_WIDTH, puff.up, REAR_AXLE_Z - puff.back);
      mesh.scale.setScalar(puff.size);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.userData.opacity = puff.opacity;
      materials.push(material);
      group.add(mesh);
    });
  }
  return {
    group,
    /** @param {number} wetness 0..1 road wetness  @param {number} speed m/s  @param {number} age seconds */
    update(wetness, speed, age) {
      const level = sprayLevel(wetness, speed);
      group.visible = level > 0.01;
      group.children.forEach((mesh, i) => {
        materials[i].uniforms.level.value = level * mesh.userData.opacity;
        materials[i].uniforms.age.value = age;
      });
    },
  };
}

/** How much spray the tyres raise, 0..1: none on a dry road or at a crawl. */
export function sprayLevel(wetness, speed) {
  const pace = Math.min(1, Math.max(0, (Math.abs(speed) - SPRAY_FROM) / (SPRAY_FULL - SPRAY_FROM)));
  return Math.min(1, Math.max(0, (wetness - 0.5) * 2)) * pace;
}

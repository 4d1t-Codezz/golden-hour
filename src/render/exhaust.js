import * as T from 'three';
import { withShared, LIGHTING_GLSL } from './sharedLighting.js';

export function createExhaust() {
  const group = new T.Group();
  const geometry = new T.PlaneGeometry(.28, .86).rotateX(Math.PI/2).translate(0,0,-.36);
  const light = new T.ShaderMaterial({
    uniforms: withShared({ burst:{value:0}, age:{value:0} }),
    transparent:true, depthWrite:false, side:T.DoubleSide, blending:T.CustomBlending,
    blendSrc:T.SrcAlphaFactor, blendDst:T.OneMinusSrcAlphaFactor,
    blendSrcAlpha:T.ZeroFactor, blendDstAlpha:T.OneFactor,
    vertexShader:`
      varying vec2 flameUv;
      void main(){flameUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,
    fragmentShader:`
      ${LIGHTING_GLSL}
      varying vec2 flameUv;
      uniform float burst,age;
      void main() {
        float t=1.-flameUv.y;
        float sx=flameUv.x-.5;
        sx+=t*(.10*sin(t*19.+age*42.)+.052*sin(t*30.-age*29.));
        float radius=(.16+.22*sin(3.14*t))*pow(1.-t,.65);
        float core=1.-smoothstep(radius*.2,radius,abs(sx));
        float tear=.76+.24*sin(age*61.+t*31.+sx*17.);
        float fade=core*tear*(1.-smoothstep(.46,1.,t))*burst;
        vec3 c=mix(vec3(.32,.09,2.65),vec3(3.3,.57,.032),smoothstep(.09,.57,t));
        c=mix(c,vec3(3.7,2.14,.35),core*.70*(1.-t));
        gl_FragColor=vec4(finalColor(c,1.).rgb,fade);
      }
    `,
  });
  for (let side of [-1,1]) {
    for (let angle of [0, Math.PI/2, Math.PI/4]) {
      const mesh = new T.Mesh(geometry, light);
      mesh.userData.side = side;
      mesh.rotation.z = angle;
      group.add(mesh);
    }
  }
  return {
    group,
    update(active, age, model) {
      group.visible = active;
      light.uniforms.age.value=age;
      light.uniforms.burst.value=active ? .9 : 0;
      for (const mesh of group.children) {
        const x = ({m4:.53,gt3:.125,svj:.21,'720s':.29})[model] ?? .34;
        mesh.position.set(mesh.userData.side*x, ({svj:.49,'720s':.64})[model] ?? .25, model==='m4' ? -2.2 : -2.26);
        mesh.scale.z = .8 + .22*Math.sin(age*23+mesh.userData.side);
      }
    },
  };
}

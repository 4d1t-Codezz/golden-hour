import * as T from 'three';
import { withShared, LIGHTING_GLSL } from './sharedLighting.js';
import { CAR_MODELS } from '../world/carModels.js';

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
  // The flame planes point straight back, so from the chase camera they are nearly edge-on. A
  // camera-facing fireball at each tip is what the player actually sees from behind.
  const ball = new T.PlaneGeometry(1, 1);
  const glow = new T.ShaderMaterial({
    uniforms: withShared({ burst:{value:0}, age:{value:0}, size:{value:.5} }),
    transparent:true, depthWrite:false, blending:T.CustomBlending,
    blendSrc:T.SrcAlphaFactor, blendDst:T.OneFactor,
    blendSrcAlpha:T.ZeroFactor, blendDstAlpha:T.OneFactor,
    vertexShader:`
      uniform float size;
      varying vec2 ballUv;
      void main(){
        ballUv=uv-.5;
        vec4 view=modelViewMatrix*vec4(0.,0.,0.,1.);
        // Pull toward the camera so the bumper does not clip the fireball.
        view.xyz+=normalize(-view.xyz)*.35;
        gl_Position=projectionMatrix*(view+vec4(position.xy*size,0.,0.));
      }
    `,
    fragmentShader:`
      ${LIGHTING_GLSL}
      varying vec2 ballUv;
      uniform float burst,age;
      void main(){
        float r=length(ballUv)*2.;
        float flicker=.8+.2*sin(age*71.+ballUv.x*9.)*sin(age*43.+ballUv.y*7.);
        float core=exp(-r*r*9.);
        float halo=exp(-r*r*2.6)*(1.-smoothstep(.7,1.,r));
        vec3 c=vec3(2.6,.75,.12)*halo+vec3(1.4,2.2,4.2)*core;
        gl_FragColor=vec4(finalColor(c*flicker,1.).rgb,clamp((halo*.85+core)*burst,0.,1.));
      }
    `,
  });
  for (const side of [-1,1]) {
    const fireball = new T.Mesh(ball, glow);
    fireball.userData.side = side;
    fireball.userData.fireball = true;
    fireball.frustumCulled = false;
    group.add(fireball);
  }
  for (let side of [-1,1]) {
    for (let angle of [0, Math.PI/2, Math.PI/4]) {
      const mesh = new T.Mesh(geometry, light);
      mesh.userData.side = side;
      mesh.rotation.z = angle;
      group.add(mesh);
    }
  }
  // Seconds since boost fired: the flames burst long for a moment, then settle into a roar.
  let firedAt = -1;
  return {
    group,
    update(active, age, model) {
      const { exhaust, onePipe = false } = CAR_MODELS[model];
      if (!exhaust) active = false;
      if (!active) firedAt = -1;
      else if (firedAt < 0) firedAt = age;
      const burst = active ? Math.exp(-(age - firedAt) * 6) : 0;
      group.visible = active;
      light.uniforms.age.value=age;
      light.uniforms.burst.value=active ? 1 : 0;
      glow.uniforms.age.value=age;
      glow.uniforms.burst.value=active ? 1 : 0;
      glow.uniforms.size.value=.42+.38*burst+.06*Math.sin(age*37.);
      if (!active) return;
      const [x, y, z] = exhaust;
      for (const mesh of group.children) {
        mesh.visible = !onePipe || mesh.userData.side > 0;
        mesh.position.set(mesh.userData.side * x, y, z);
        mesh.scale.z = 1.25 + .3*Math.sin(age*23+mesh.userData.side) + 1.1*burst;
        mesh.scale.x = 1.2 + .5*burst;
      }
    },
  };
}

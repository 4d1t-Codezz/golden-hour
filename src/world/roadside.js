import { surfaceTexture } from './surfaceTexture.js';
import { sculpture } from './sculpture.js';
import * as T from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';

// Batch static objects by material and neighbourhood for frustum culling.
export function scenery() {
  const group = new T.Group(),
    batches = new Map(),
    dummy = new T.Object3D();
  const materials = new Map();
  function material(style) {
    if (materials.has(style)) return materials.get(style);
    const normalTexture = style === 2 ? surfaceTexture('boulder-normal.jpg') : null;
    if (normalTexture) normalTexture.colorSpace=T.NoColorSpace;
    const mat = new T.ShaderMaterial({
      uniforms: withShared({
        rockNormal: { value: normalTexture },
        finishMap: { value: surfaceTexture(style === 2 ? 'boulder.jpg' : 'concrete.jpg') },
      }),
      defines: { STYLE: style },
      vertexShader: `
      varying vec3 p,n,tint,local;
      void main(){
        p=(instanceMatrix*vec4(position,1.)).xyz;
        n=normalize(mat3(instanceMatrix)*normal);tint=instanceColor;
        local=position;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
      fragmentShader: `
      ${LIGHTING_GLSL}
      ${GROUND_NOISE_GLSL}
      varying vec3 p,n,tint,local;
      uniform sampler2D finishMap, rockNormal;
      void main(){
        if(uPass==PASS_SHADOW){gl_FragColor=vec4(1.);return;}
        vec3 N=normalize(n), color=tint, emission=vec3(0.);
        vec2 coord=vec2(p.x+p.z,p.y);
        float grain=valueNoise(coord*19.);
        #if STYLE==1
          // Continuous ribbons of glazing, grouped into offices. Filter mullions
          // by pixel footprint to keep distant windows stable during motion.
          float seed=floor(abs(dot(p,N)));
          float variant=hash21(vec2(seed,1.));
          vec2 grid=vec2((abs(N.x)>.5?p.z:p.x)/(1.38+.68*variant),p.y/3.75);
          vec2 fw=max(fwidth(grid),vec2(.001));
          vec2 edge=.5-abs(fract(grid)-.5);
          vec2 mask=smoothstep(-fw*.5,fw*.5,edge-vec2(.034,.14+.13*variant));
          float glass=mask.x*mask.y*(1.-abs(N.y));
          vec2 office=vec2(floor(grid.x/4.)+seed,floor(grid.y));
          float floorLight=hash21(vec2(seed,office.y));
          float room=hash21(office);
          float blinds=hash21(floor(grid)+seed);
          float lit=smoothstep(.68,.81,.6*room+.4*floorLight+.19*uNight);
          vec3 lamps=mix(vec3(.97,.52,.24),vec3(.55,.71,.84),hash21(office+91.));
          vec3 refl=reflect(normalize(p-cameraPosition),N);
          vec3 sky=mix(hazeColor(refl),uSkyAmbient,smoothstep(.0,.55,refl.y));
          float spec=pow(max(0.,dot(refl,uSunDir)),110.);
          color*=mix(.54,.08,glass);
          emission+=glass*(sky*(.11+.18*variant+.06*blinds)+uSunColor*spec*.38);
          emission+=glass*lamps*lit*(.085+.47*uNight)*(.32+.68*blinds)*(.5+fract(grid.y));
        #elif STYLE==2
          vec2 st=vec2(p.x+p.z*.73,p.y+.17*sin(p.x*.4+p.z*.6));
          float vein=fbmFiltered(st*vec2(1.4,6.),length(fwidth(st))*4.,4);
          float moss=smoothstep(.42,.78,valueNoise(st*1.3)+vein*.28+.28*N.y);
          color=mix(color,vec3(.053,.071,.023),moss)*(.74+.4*grain+.6*vein);
        #elif STYLE==3
          emission=tint*(.12+uNight*4.);
        #elif STYLE==4
          // Lamps that burn day and night, inside tunnels.
          emission=tint*2.1;
        #else
          color*=.8+.25*grain+.13*valueNoise(coord*.6);
          // Vertical concrete faces show formwork seams and grime along the footing.
          float edge = 1.-smoothstep(.003,.011+fwidth(local.z),.5-abs(local.z));
          float streak = valueNoise(vec2(dot(p.xz, vec2(.81,1.13))*5.,p.y*.75));
          color *= mix(.53,1.,smoothstep(-.44,.17,local.y))*(1.-edge*.41);
          color *= .9+.18*streak;
          emission += color*vec3(.27,.17,.075)*uNight*pow(.5+.5*sin(dot(p.xz,vec2(.07,.092))),4.);
        #endif
        #if STYLE==2 || STYLE==0
          vec3 weights=pow(abs(N),vec3(5.));
          weights/=max(.001,weights.x+weights.y+weights.z);
          vec2 sideUv=vec2(p.z,p.y)*.58, endUv=vec2(p.x,p.y)*.58, topUv=p.xz*.58;
          vec2 uv=abs(N.y)>.6?topUv:abs(N.z)>.63?endUv:sideUv;
          vec3 photo=texture2D(finishMap,uv*.54).rgb;
          #if STYLE==2
            photo=texture2D(finishMap,sideUv).rgb*weights.x + texture2D(finishMap,topUv).rgb*weights.y
              +texture2D(finishMap,endUv).rgb*weights.z;
            vec3 remap=texture2D(rockNormal,uv).xyz*2.-1.;
            vec3 tangent=normalize(cross(N,abs(N.y)>.96?vec3(1.,0.,0.):vec3(0.,1.,0.)));
            N=normalize(N+(tangent*remap.x+cross(N,tangent)*remap.y)*.43);
          #endif
          color=mix(color,color*(.34+photo*2.4),.67*(1.-smoothstep(40.,230.,distance(cameraPosition,p))));
        #endif
        vec3 c=shadeDiffuse(color,N,p,.8)+emission;
        gl_FragColor=finalColor(applyFog(c,p),TAG_WORLD);
      }`,
    });
    materials.set(style, mat);
    return mat;
  }
  const cube = new T.BoxGeometry(),
    rocks = [0, 1, 2].map((i) => sculpture('stone' + i));
  function put(style, x, y, z, w, h, d, yaw, color, pitch = 0, roll = 0) {
    const key = [style, Math.floor(x / 310), Math.floor(z / 310)].join('/');
    if (!batches.has(key)) batches.set(key, { style, items: [] });
    dummy.position.set(x, y, z);
    dummy.scale.set(w, h, d);
    dummy.rotation.set(pitch, yaw, roll, 'YXZ');
    dummy.updateMatrix();
    batches.get(key).items.push([dummy.matrix.clone(), new T.Color(color)]);
  }
  function finish() {
    for (const { style, items } of batches.values()) {
      const mesh = new T.InstancedMesh(
        style === 2 ? rocks[Math.abs(Math.round(items[0][0].elements[12])) % 3] : cube,
        material(style),
        items.length,
      );
      items.forEach(([m, c], i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, c);
      });
      mesh.layers.enable(LAYER.MIRROR);
      mesh.layers.enable(LAYER.PROBE);
      if (style < 3) mesh.layers.enable(LAYER.SHADOW_CASTER);
      group.add(mesh);
    }
    return group;
  }
  return { put, finish, group };
}

export function cuttings(track) {
  const { put, finish } = scenery();
  for (let s = 0; s < track.length; s += 2.45) {
    const bounds = track.boundsAt(s);
    if (track.sectionAt(s).kind === 'tunnel') continue;
    for (const side of [-1, 1]) {
      if ((side < 0 ? bounds.leftKind : bounds.rightKind) !== 'wall') continue;
      const edge = side < 0 ? bounds.left : bounds.right;
      const height = 2.6 + 1.1 * Math.cos(s * 0.051) + 0.48 * Math.sin(s * 0.23);
      const base = track.lanePose(s, side * (edge + 2.15));
      put(0, base.x, base.y + height * 0.28, base.z, 1.65, height * 1.12, 2.3, base.heading, 0x46453a);
      for (let j = 0; j < 3; j++) {
        const p = track.lanePose(s + Math.sin(s * 11.17 + j * 2.3) * 1.05, side * (edge + 1.09 + j * 0.13));
        put(
          2,
          p.x,
          p.y + height * j * 0.36,
          p.z,
          2.31 + .42*Math.sin(s*6.1+j),
          1.78 + 0.43 * Math.cos(s * 3.7 + j),
          3.18 + .65*Math.cos(s*2.1+j),
          p.heading+.31*Math.sin(s*5.1+j),
          [0x726e63, 0x59554e, 0x888276, 0x686359][(Math.floor(s/2.45)+j) % 4],
          0.22 * Math.sin(s * 7 + j),
          side * 0.18,
        );
      }
    }
  }
  return finish();
}

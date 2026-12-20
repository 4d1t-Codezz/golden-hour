import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { sculpture } from './sculpture.js';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { loft } from './berlinetta.js';

// One merged mesh per silhouette. 0 paint, 1 glass, 2 trim, 3 alloy,
// 4 tail lights, 5 running lights, 6 registration, 7 contact patch.
function coachwork(type) {
  const parts = [];
  function add(g, id) {
    if (g.index) g = g.toNonIndexed();
    g.deleteAttribute('uv');
    g.setAttribute('part', new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(id), 1));
    parts.push(g);
  }
  function box(id, x, y, z, w, h, d, r = 0) {
    add((r ? new RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d)).translate(x, y, z), id);
  }
  const suv = type === 1,
    hatch = type === 2;
  const belt = suv ? 1.06 : 0.91,
    roof = suv ? 1.75 : hatch ? 1.49 : 1.38;
  box(0, 0, belt / 2 + 0.09, 0, 1.83, belt - 0.16, 4.44, 0.16);
  box(2, 0, 0.23, 0, 1.84, 0.17, 4.39, 0.06);
  const tail = suv || hatch ? -2.09 : -1.68;
  add(
    loft(
      [
        [tail, belt - 0.04, 0.83],
        [tail + 0.13, belt + 0.14, 0.82],
        [suv || hatch ? -1.66 : -0.94, roof - 0.04, 0.67],
        [-0.54, roof, 0.68],
        [0.22, roof - 0.04, 0.68],
        [1.22, belt + 0.01, 0.81],
        [1.24, belt - 0.08, 0.81],
      ].map(([z, h, w]) => {
        const half = [
          [0.88, belt - 0.13],
          [w + 0.04, h - 0.06],
          [w, h],
          [0.46, h + 0.02],
        ];
        return [
          ...half,
          ...half
            .slice()
            .reverse()
            .map(([x, y]) => [-x, y]),
        ].map(([x, y]) => [x, y, z]);
      }),
    ),
    1,
  );
  box(0, 0, roof, -(suv || hatch ? 0.71 : 0.34), 1.38, 0.08, suv || hatch ? 1.91 : 1.18, 0.04);
  for (const sign of [-1, 1]) {
    for (const z of [-1.4, 1.4]) {
      add(
        sculpture('spokes')
          .rotateY(sign > 0 ? 0 : Math.PI)
          .translate(sign * 0.966, 0.36, z),
        3,
      );
      for (const [r, id, x] of [
        [0.365, 2, 0.81],
        [0.235, 3, 0.945],
        [0.165, 2, 0.954],
        [0.077, 3, 0.963],
      ]) {
        add(new T.CylinderGeometry(r, r, id === 2 && r > 0.3 ? 0.28 : 0.02, 18).rotateZ(Math.PI / 2).translate(sign * x, 0.36, z), id);
      }
    }
    box(0, sign * 0.98, belt + 0.11, 0.71, 0.22, 0.12, 0.19, 0.045);
    box(4, sign * 0.57, belt - 0.17, -2.226, 0.59, 0.106, 0.04, 0.018);
    box(5, sign * 0.58, belt - 0.2, 2.222, 0.55, 0.11, 0.05, 0.02);
    box(2, sign * 0.92, belt - 0.12, -0.45, 0.022, 0.035, 0.22);
    box(3, sign * 0.61, 0.26, -2.214, 0.19, 0.09, 0.05);
    for (const z of [-0.44, suv || hatch ? -1.65 : -0.92]) {
      const bar = new T.BoxGeometry(0.09, roof - belt + 0.05, 0.105);
      add(bar.rotateZ(sign * 0.29).translate(sign * 0.77, (roof + belt) / 2, z), z < -0.5 ? 0 : 2);
    }
  }
  box(2, 0, 0.47, 2.218, 0.72, 0.29, 0.05);
  box(6, 0, 0.545, -2.229, 0.46, 0.125, 0.032);
  box(7, 0, 0.027, 0, 2.06, 0.01, 4.45, 0.005);
  return mergeGeometries(parts);
}

// Local CC0 models from Mint. Normalise their wheel contact plane and
// footprint to the traffic collider. Keep the cheaper bodies for distant cars.
async function loadModel(name, modelIndex) {
  const { scene } = await new GLTFLoader().loadAsync(new URL('../../assets/traffic/' + name + '.glb', import.meta.url).href);
  const { geometry: g, material } = scene.children[0];
  g.center();
  const size = g.boundingBox.getSize(new T.Vector3());
  g.scale(1.96 / size.x, 4.46 / size.z, 4.46 / size.z);
  g.translate(0, 0.01 - g.boundingBox.min.y, 0);
  const mat = new T.ShaderMaterial({
    uniforms: withShared({
      tailY: { value: [0.89, 1.06, 1.12, 0.9][modelIndex] },
      bodyMap: { value: material.map },
      surfaceMap: { value: material.metalnessMap || material.map },
    }),
    vertexShader: `
      attribute float stopLight;
      varying float brake;
      varying vec2 v;
      varying vec3 p,n,car;
      void main(){
        car=position;v=uv;brake=stopLight;
        p=(instanceMatrix*vec4(position,1.)).xyz;
        n=mat3(instanceMatrix)*normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      ${LIGHTING_GLSL}
      uniform float tailY;
      uniform sampler2D bodyMap,surfaceMap;
      varying float brake;
      varying vec2 v;
      varying vec3 p,n,car;
      void main(){
        if(uPass==PASS_SHADOW){gl_FragColor=vec4(1.);return;}
        vec3 N=normalize(n),V=normalize(cameraPosition-p);
        vec3 base=texture2D(bodyMap,v).rgb;
        float gloss=1.-texture2D(surfaceMap,v).g;
        vec3 R=reflect(-V,N);
        vec3 env=mix(uGroundAmbient*.16,mix(hazeColor(R),uSkyAmbient,smoothstep(.0,.5,R.y)),smoothstep(-.09,.08,R.y));
        float fresnel=pow(1.-clamp(dot(N,V),0.,1.),4.);
        vec3 c=shadeDiffuse(base,N,p,.88);
        c+=gloss*(.08+.7*fresnel)*env;
        c+=uSunColor*pow(max(0.,dot(R,uSunDir)),130.)*sunShadow(p)*gloss;
        // As mipmaps dilute the red lenses, retain the projected lamp area.
        float dist=length(cameraPosition-p);
        float lens=smoothstep(.012,.092,base.r-1.5*max(base.g,base.b));
        vec2 offset=(vec2(abs(car.x),car.y)-vec2(.68,tailY))/vec2(.27,.087);
        float tail=1.-smoothstep(.7,1.18,length(offset));
        float rear=step(car.z,-1.76)*max(lens,tail*smoothstep(9.,28.,dist));
        c+=uNight*base*.16*max(N.y,0.);
        c+=uNight*vec3(.38,.09,.03)*tail*step(car.z,-1.76);
        c+=rear*vec3(1.,.012,.003)*(.4+uNight+brake*4.);
        float head=step(1.83,car.z)*step(.45,abs(car.x))*step(.5,car.y)*step(car.y,.89);
        c+=head*smoothstep(.17,.48,base.b)*vec3(.93,.97,1.)*uNight;
        gl_FragColor=finalColor(applyFog(c,p),TAG_WORLD);
      }`,
  });
  g.setAttribute('stopLight', new T.InstancedBufferAttribute(new Float32Array(48), 1));
  const mesh = new T.InstancedMesh(g, mat, 48);
  mesh.frustumCulled = false;
  mesh.layers.enable(LAYER.MIRROR);
  mesh.layers.enable(LAYER.SHADOW_CASTER);
  return mesh;
}

export async function createFleet() {
  const group = new T.Group();
  const colors = ['#d3d6cc', '#38424c', '#99261e', '#bec2ca', '#163452', '#9c866c', '#171c24', '#858886'].map((c) => new T.Color(c));
  const material = new T.ShaderMaterial({
    uniforms: withShared(),
    vertexShader: `
    attribute float part;
    attribute float stopLight;
    varying float id, brake;
    varying vec3 paint, n, pos;
    void main(){
      vec4 p=instanceMatrix*vec4(position,1.);
      pos=p.xyz;n=mat3(instanceMatrix)*normal;
      paint=instanceColor;id=part;brake=stopLight;
      gl_Position=projectionMatrix*viewMatrix*p;
    }`,
    fragmentShader: `
    ${LIGHTING_GLSL}
    varying float id, brake;
    varying vec3 paint,n,pos;
    void main(){
      vec3 N=normalize(n), V=normalize(cameraPosition-pos);
      int k=int(id+.5);
      vec3 base=k==0?paint:k==1?vec3(.012,.023,.032):k==3?vec3(.23):k==6?vec3(.65):vec3(.008);
      vec3 c=shadeDiffuse(base,N,pos,.88);
      if(k<2){
        vec3 r=reflect(-V,N);
        c+=mix(vec3(.016),uSkyAmbient,smoothstep(-.06,.5,r.y))*(.19+.7*pow(1.-max(0.,dot(N,V)),4.));
        c+=uSunColor*pow(max(0.,dot(r,uSunDir)),100.)*sunShadow(pos);
      }
      if(k==4)c=vec3(.82,.009,.002)*(1.+brake*5.);
      if(k==5)c=vec3(2.6,2.35,1.95);
      if(k==7)c=vec3(.003);
      gl_FragColor=finalColor(applyFog(c,pos),TAG_WORLD);
    }`,
  });
  const meshes = [0, 1, 2].map((i) => {
    const g = coachwork(i);
    g.setAttribute('stopLight', new T.InstancedBufferAttribute(new Float32Array(96), 1));
    const mesh = new T.InstancedMesh(g, material, 96);
    mesh.frustumCulled = false;
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.SHADOW_CASTER);
    mesh.setColorAt(0, colors[0]);
    group.add(mesh);
    return mesh;
  });
  const models = await Promise.all(
    ['silver-sedan-car', 'black-crossover-suv', 'blue-hatchback-car', 'bronze-sedan-car'].map(async (name, index) => {
      try {
        const model = await loadModel(name, index);
        group.add(model);
        return model;
      } catch (error) {
        console.warn('Traffic model unavailable', name, error);
        return null;
      }
    }),
  );
  const all = meshes.concat(models.filter(Boolean));
  const dummy = new T.Object3D();
  function update(cars) {
    for (const mesh of all) mesh.count = 0;
    for (const car of cars) {
      const index = (car.id + car.lane) % models.length;
      const near = Math.abs(car.distance) < 78 && models[index];
      const mesh = near || meshes[[0, 1, 2, 0][index]];
      if (mesh.count === mesh.instanceMatrix.count) continue;
      const i = mesh.count++;
      dummy.position.set(car.x, car.y, car.z);
      dummy.rotation.set(car.pitch, car.heading, car.bank, 'YXZ');
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (!near) mesh.setColorAt(i, colors[[3, 6, 4, 5][index]]);
      mesh.geometry.attributes.stopLight.setX(i, Number(car.braking));
    }
    for (const mesh of all) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.geometry.attributes.stopLight.needsUpdate = true;
    }
  }
  return { group, update };
}

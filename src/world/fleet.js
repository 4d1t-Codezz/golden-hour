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
// footprint to the traffic collider.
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
      finishTint: { value: new T.Color(['#849aaa', '#3e4550', '#335b7b', '#794547'][modelIndex]) },
      surfaceMap: { value: material.roughnessMap || material.map },
      normalMap: { value: material.normalMap || material.map },
      hasNormal: { value: Number(Boolean(material.normalMap)) },
    }),
    vertexShader: `
      attribute float stopLight;
      attribute float distanceAlong;
      varying float brake, distanceToDriver;
      varying vec2 v;
      varying vec3 p,n,car;
      void main(){
        car=position;v=uv;brake=stopLight;distanceToDriver=distanceAlong;
        p=(instanceMatrix*vec4(position,1.)).xyz;
        n=mat3(instanceMatrix)*normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      ${LIGHTING_GLSL}
      uniform float tailY;
      uniform vec3 finishTint;
      uniform sampler2D bodyMap,surfaceMap,normalMap;
      uniform float hasNormal;
      vec3 detailNormal(vec3 N,vec3 viewPos,vec2 uv,vec3 mapN) {
        vec3 X=dFdx(viewPos), Y=dFdy(viewPos);
        vec2 U=dFdx(uv), V=dFdy(uv);
        vec3 T=cross(Y,N)*U.x+cross(N,X)*V.x;
        vec3 B=cross(Y,N)*U.y+cross(N,X)*V.y;
        float scale=inversesqrt(max(.00000001,max(dot(T,T),dot(B,B))));
        return normalize(N*mapN.z+scale*(T*mapN.x+B*mapN.y));
      }
      varying float brake, distanceToDriver;
      varying vec2 v;
      varying vec3 p,n,car;
      void main(){
        float coverage=1.-smoothstep(245.,320.,abs(distanceToDriver));
        if(coverage < fract(52.9829189 * fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))) discard;
        if(uPass==PASS_SHADOW){gl_FragColor=vec4(1.);return;}
        vec3 N=normalize(n),V=normalize(cameraPosition-p);
        vec3 mapN=texture2D(normalMap,v).xyz*2.-1.;
        N=normalize(mix(N,detailNormal(N,p,v,vec3(mapN.xy*.44,max(.5,mapN.z))),hasNormal));
        vec3 base=texture2D(bodyMap,v).rgb;
        vec3 raw=base;
        float rawLuma=dot(raw,vec3(.2126,.7152,.0722));
        float reflectivity=1.-texture2D(surfaceMap,v).g;
        float panel=smoothstep(.035,.19,rawLuma)*smoothstep(.18,.55,reflectivity);
        float lensMask=smoothstep(.013,.13,raw.r-1.5*max(raw.g,raw.b));
        panel*=1.-lensMask;
        base=mix(raw, finishTint*(.69+.38*rawLuma), .32*panel);
        float cavity = smoothstep(.009,.145,rawLuma);
        float gloss=max(reflectivity*.64,.27+.5*panel);
        vec3 R=reflect(-V,N);
        vec3 env=mix(uGroundAmbient*.16,mix(hazeColor(R),uSkyAmbient,smoothstep(.0,.5,R.y)),smoothstep(-.09,.08,R.y));
        float fresnel=pow(1.-clamp(dot(N,V),0.,1.),4.);
        vec3 diffuse=shadeDiffuse(base,N,p,.88);
        float neutral=dot(uSunColor,vec3(.2126,.7152,.0722));
        vec3 coatLight=mix(uSunColor,vec3(neutral),.47);
        vec3 c=mix(diffuse,diffuse*.83+base*vec3(.12,.15,.19),panel*.58);
        float horizon=1.-smoothstep(.015,.22,abs(R.y-.05));
        vec3 clearcoat=env+uSkyAmbient*horizon*.55;
        c+=gloss*(.13+.74*fresnel)*clearcoat*(.23+.77*cavity);
        c+=base*gloss*.16*smoothstep(.43,.93,N.y);
        c+=coatLight*pow(max(0.,dot(R,uSunDir)),90.)*sunShadow(p)*gloss*.65;
        // As mipmaps dilute the red lenses, retain the projected lamp area.
        float dist=length(cameraPosition-p);
        float lens=lensMask;
        vec2 offset=(vec2(abs(car.x),car.y)-vec2(.68,tailY))/vec2(.27,.087);
        float tail=1.-smoothstep(.7,1.18,length(offset));
        float rear=step(car.z,-1.76)*max(lens*.85,tail*.41*smoothstep(14.,61.,dist));
        float ledStrip=1.-smoothstep(.012,.028,abs(car.y-tailY-.015));
        rear*=.68+.32*ledStrip;
        c+=uNight*base*.16*max(N.y,0.);
        c+=uNight*vec3(.38,.09,.03)*tail*step(car.z,-1.76);
        c+=rear*vec3(1.,.012,.003)*(.22+uNight*.9+brake*2.7);
        float head=step(1.83,car.z)*step(.45,abs(car.x))*step(.5,car.y)*step(car.y,.89);
        c+=head*smoothstep(.17,.48,base.b)*vec3(.93,.97,1.)*uNight;
        float plateShape=step(abs(car.x),.20)*step(abs(car.y-.53),.061)*step(car.z,-1.92);
        float lettering=step(.46,fract(car.x*19.))*step(abs(car.y-.527),.027);
        c=mix(c,vec3(.51,.52,.48)*(.72-.46*lettering)*(.33+uNight*.16),plateShape*.93);
        gl_FragColor=finalColor(applyFog(c,p),0.5);
      }`,
  });
  g.setAttribute('stopLight', new T.InstancedBufferAttribute(new Float32Array(96), 1));
  g.setAttribute('distanceAlong', new T.InstancedBufferAttribute(new Float32Array(96), 1));
  const mesh = new T.InstancedMesh(g, mat, 96);
  mesh.frustumCulled = false;
  mesh.layers.enable(LAYER.MIRROR);
  mesh.layers.enable(LAYER.SHADOW_CASTER);
  return mesh;
}

async function loadTrafficCoupe() {
  const { scene } = await new GLTFLoader().loadAsync(new URL('../../assets/traffic/m4-coupe.glb', import.meta.url).href);
  scene.updateMatrixWorld(true);
  const bounds = new T.Box3().setFromObject(scene, true);
  const center = bounds.getCenter(new T.Vector3());
  const size = bounds.getSize(new T.Vector3());
  const scale = 4.54 / size.z;
  const transform = new T.Matrix4()
    .makeScale(scale, scale, scale)
    .multiply(new T.Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z));
  const parts = { paint: 0, glass: 1, rubber: 2, trim: 2, alloy: 3, tail: 4, lamps: 5 };
  const pieces = [];
  scene.traverse((object) => {
    if (!object.isMesh) return;
    const geometry = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone();
    geometry.applyMatrix4(transform.clone().multiply(object.matrixWorld));
    for (const key of Object.keys(geometry.attributes)) if (key !== 'position' && key !== 'normal') geometry.deleteAttribute(key);
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    geometry.setAttribute(
      'part',
      new T.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(parts[object.material.name] ?? 2), 1),
    );
    pieces.push(geometry);
  });
  return mergeGeometries(pieces);
}

export async function createFleet() {
  const group = new T.Group();
  const colors = ['#d3d6cc', '#38424c', '#99261e', '#bec2ca', '#163452', '#9c866c', '#171c24', '#858886'].map((c) => new T.Color(c));
  const material = new T.ShaderMaterial({
    uniforms: withShared(),
    vertexShader: `
    attribute float part;
    attribute float stopLight, distanceAlong;
    varying float id, brake, distanceToDriver;
    varying vec3 paint, n, pos;
    void main(){
      vec4 p=instanceMatrix*vec4(position,1.);
      pos=p.xyz;n=mat3(instanceMatrix)*normal;
      paint=instanceColor;id=part;brake=stopLight;distanceToDriver=distanceAlong;
      gl_Position=projectionMatrix*viewMatrix*p;
    }`,
    fragmentShader: `
    ${LIGHTING_GLSL}
    varying float id, brake, distanceToDriver;
    varying vec3 paint,n,pos;
    void main(){
      float coverage=1.-smoothstep(250.,320.,abs(distanceToDriver));
      if(coverage < fract(52.9829189 * fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))) discard;
      if(uPass==PASS_SHADOW){gl_FragColor=vec4(1.);return;}
      vec3 N=normalize(n), V=normalize(cameraPosition-pos);
      int k=int(id+.5);
      vec3 base=k==0?paint:k==1?vec3(.014,.022,.027):k==3?vec3(.23):k==6?vec3(.65):vec3(.008);
      vec3 c=shadeDiffuse(base,N,pos,.88);
      if(k<2){
        vec3 r=reflect(-V,N);
        c+=mix(vec3(.011),uSkyAmbient,smoothstep(-.06,.5,r.y))*(.31+.88*pow(1.-max(0.,dot(N,V)),4.));
        c+=uSunColor*pow(max(0.,dot(r,uSunDir)),100.)*sunShadow(pos);
      }
      if(k==4)c=vec3(.41,.009,.002)*(.63+uNight+brake*3.);
      if(k==5)c=vec3(.66,.71,.76)*(1.+uNight*1.8);
      if(k==7)c=vec3(.003);
      gl_FragColor=finalColor(applyFog(c,pos),0.5);
    }`,
  });
  let coupeGeometry;
  try {
    coupeGeometry = await loadTrafficCoupe();
  } catch (error) {
    console.warn('Traffic coupe unavailable', error);
  }
  function makeSolid(g) {
    g.setAttribute('stopLight', new T.InstancedBufferAttribute(new Float32Array(96), 1));
    g.setAttribute('distanceAlong', new T.InstancedBufferAttribute(new Float32Array(96), 1));
    const mesh = new T.InstancedMesh(g, material, 96);
    mesh.frustumCulled = false;
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.SHADOW_CASTER);
    mesh.setColorAt(0, colors[0]);
    group.add(mesh);
    return mesh;
  }
  const meshes = [0, 1, 2].map((i) => makeSolid(coachwork(i)));
  const coupe = coupeGeometry && makeSolid(coupeGeometry);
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
  const all = meshes.concat(models.filter(Boolean), coupe ? [coupe] : []);
  const shadowGeometry = new T.PlaneGeometry(2.8, 5.6).rotateX(-Math.PI / 2);
  const shadowMaterial = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.SrcAlphaFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    vertexShader: `
      varying vec2 point;
      void main() {
        point = uv * 2. - 1.;
        gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 point;
      void main() {
        float body = 1. - smoothstep(.24,.99,length(point));
        vec2 wheel = abs(point)-vec2(.6,.49);
        float contact = 1.-smoothstep(.04,.24,length(wheel*vec2(1.1,1.8)));
        gl_FragColor = vec4(.005,.006,.009,.58*body+.22*contact);
      }`,
  });
  const contacts = new T.InstancedMesh(shadowGeometry, shadowMaterial, 96);
  contacts.frustumCulled = false;
  group.add(contacts);
  const marker = document.createElement('canvas');
  marker.width = 192;
  marker.height = 36;
  const label = marker.getContext('2d');
  label.fillStyle = '#142333';
  label.fillRect(0, 0, 192, 36);
  label.fillStyle = '#cce8ff';
  label.font = 'bold 20px system-ui';
  label.textAlign = 'center';
  label.fillText('ROOM DRIVER', 96, 26);
  const markerMap = new T.CanvasTexture(marker);
  const markerMaterial = new T.SpriteMaterial({ map: markerMap, depthTest: true, depthWrite: false });
  const markers = Array.from({ length: 5 }, () => {
    const sprite = new T.Sprite(markerMaterial);
    sprite.scale.set(2.05, 0.38, 1);
    group.add(sprite);
    return sprite;
  });
  const dummy = new T.Object3D();
  function update(cars) {
    for (const mesh of all) mesh.count = 0;
    contacts.count = 0;
    let markerCount = 0;
    for (const sprite of markers) sprite.visible = false;
    for (const car of cars) {
      if (Math.abs(car.distance) > 320) continue;
      if (car.friend && car.distance < 110 && markerCount < markers.length) {
        const sprite = markers[markerCount++];
        sprite.visible = true;
        sprite.position.set(car.x, car.y + 2.22, car.z);
      }
      const index = car.friend ? car.id % models.length : (car.id + car.lane) % models.length;
      const useCoupe = coupe && (car.friend || car.id % 6 === 0);
      const textured = !useCoupe && models[index];
      const mesh = useCoupe ? coupe : textured || meshes[[0, 1, 2, 0][index]];
      if (mesh.count === mesh.instanceMatrix.count) continue;
      const i = mesh.count++;
      dummy.position.set(car.x, car.y, car.z);
      dummy.rotation.set(car.pitch, car.heading, car.bank, 'YXZ');
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (Math.abs(car.distance) < 90 && contacts.count < 96) {
        dummy.position.y += 0.025;
        dummy.updateMatrix();
        contacts.setMatrixAt(contacts.count++, dummy.matrix);
      }
      if (!textured) mesh.setColorAt(i, colors[car.friend ? 4 : (car.id * 5 + car.lane) % colors.length]);
      mesh.geometry.attributes.stopLight.setX(i, car.friend ? 0.16 : Number(car.braking));
      mesh.geometry.attributes.distanceAlong?.setX(i, car.distance);
    }
    contacts.instanceMatrix.needsUpdate = true;
    for (const mesh of all) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.geometry.attributes.stopLight.needsUpdate = true;
      if (mesh.geometry.attributes.distanceAlong) mesh.geometry.attributes.distanceAlong.needsUpdate = true;
    }
  }
  return { group, update };
}

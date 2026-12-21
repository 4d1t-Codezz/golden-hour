import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';

const MODELS = ['saloon', 'suv', 'pickup', 'electric', 'm4-coupe'];
const CAPACITY = 96;
const paintColors = ['#b0bcc4','#e4dbca','#384753','#496477','#833d31','#56604e','#c9bb97','#25282e']
  .map(hex => new T.Color(hex));
const partFor = material => {
  const name = material.replace(/\.\d+$/, '');
  if (name.startsWith('paint')) return 0;
  if (name === 'scan') return 9;
  if (name === 'plate') return 10;
  return ({glass:1,trim:2,rubber:3,alloy:4,lightRed:5,tail:5,lightWhite:6,lamps:6,lightAmber:7,interior:8})[name] ?? 2;
};

function wheelNode(object) {
  for (let node = object; node; node = node.parent) {
    if (/^wheel-(front|rear)-(left|right)$/.test(node.name)) return node;
  }
}

function floating(attr) {
  const result = new Float32Array(attr.count * attr.itemSize);
  for (let i=0; i<attr.count; i++) {
    for (let j=0; j<attr.itemSize; j++) result[i*attr.itemSize+j] = attr.getComponent(i,j);
  }
  return new T.BufferAttribute(result, attr.itemSize);
}

async function loadGeometry(name) {
  const url = new URL('../../assets/traffic/' + name + '.glb', import.meta.url);
  const {scene} = await new GLTFLoader().loadAsync(url.href);
  scene.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(scene,true);
  const center = box.getCenter(new T.Vector3());
  const size = box.getSize(new T.Vector3());
  const scale = name === 'm4-coupe' ? 4.57/size.z : 1;
  const basis = new T.Matrix4().makeScale(scale,scale,scale)
    .multiply(new T.Matrix4().makeTranslation(-center.x,-box.min.y,-center.z));
  const parts = [];
  let colorTexture;
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    const src = mesh.geometry;
    const g = new T.BufferGeometry();
    g.setAttribute('position', floating(src.attributes.position));
    g.setAttribute('uv', src.attributes.uv ? floating(src.attributes.uv)
      : new T.Float32BufferAttribute(new Float32Array(src.attributes.position.count*2),2));
    if (src.attributes.normal) g.setAttribute('normal', floating(src.attributes.normal));
    if (src.index) g.setIndex(src.index.clone());
    if (!src.attributes.normal) g.computeVertexNormals();
    let full = g.index ? g.toNonIndexed() : g;
    const transform = basis.clone().multiply(mesh.matrixWorld);
    full.applyMatrix4(transform);
    const count = full.attributes.position.count;
    const role = partFor(mesh.material.name);
    if (role === 9) colorTexture=mesh.material.map;
    if(colorTexture) colorTexture.anisotropy=4;
    const wheel = wheelNode(mesh);
    // The kit models name each wheel's hub pivot. Body vertices carry a zero wheel flag.
    const pivot = wheel ? wheel.getWorldPosition(new T.Vector3()).applyMatrix4(basis) : new T.Vector3();
    full.setAttribute('role', new T.Float32BufferAttribute(new Float32Array(count).fill(role === 2 && wheel ? 3 : role), 1));
    const axle = new Float32Array(count*3);
    if (wheel) for(let i=0;i<count;i++) axle.set([pivot.y,pivot.z,1],i*3);
    const rolling = role===3 || (role===4 && /rim/i.test(mesh.name));
    const sourceWheels = name==='suv' || name==='electric';
    if (!wheel && rolling && sourceWheels) {
      const pos=full.attributes.position;
      const front = name==='suv' ? 1.34 : 1.47;
      const rear = name==='suv' ? -1.37 : -1.45;
      for(let i=0;i<count;i+=3) {
        const along=(pos.getZ(i)+pos.getZ(i+1)+pos.getZ(i+2))/3;
        for(let j=0;j<3;j++) axle.set([.36,along>0?front:rear,1],(i+j)*3);
      }
    }
    full.setAttribute('axle',new T.Float32BufferAttribute(axle,3));
    parts.push(full);
  });
  return {geometry:mergeGeometries(parts), colorTexture};
}

const vertex = `
attribute float role, stopLight, distanceAlong, wheelAngle;
attribute vec3 axle;
varying float part, brake, distanceToDriver;
varying vec3 paint, world, normalWorld, local;
varying vec2 materialUv;
void main() {
  vec3 p=position, n=normal;
  if(axle.z>.5) {
    float c=cos(wheelAngle),s=sin(wheelAngle);
    mat2 rot=mat2(c,s,-s,c);
    p.yz=rot*(p.yz-axle.xy)+axle.xy;
    n.yz=rot*n.yz;
  }
  materialUv=uv; local=p; world=(instanceMatrix*vec4(p,1.)).xyz;
  normalWorld=mat3(instanceMatrix)*n;
  paint=instanceColor;part=role;brake=stopLight;distanceToDriver=distanceAlong;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

const fragment = `
${LIGHTING_GLSL}
uniform samplerCube fleetEnv;
uniform sampler2D scanMap;
uniform float envEnabled;
varying float part, brake, distanceToDriver;
varying vec3 paint, world, normalWorld, local;
varying vec2 materialUv;
void main() {
  float range=1.-smoothstep(245.,320.,abs(distanceToDriver));
  if(range < fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))) discard;
  if(uPass==PASS_SHADOW){gl_FragColor=vec4(1.);return;}
  vec3 N=normalize(normalWorld), V=normalize(cameraPosition-world);
  vec3 R=reflect(-V,N);
  float fresnel=pow(1.-max(0.,dot(N,V)),5.);
  float op=1.-smoothstep(.016,.15,abs(R.y-.035));
  vec3 sky=mix(uGroundAmbient*.35,uSkyAmbient*1.7,smoothstep(-.13,.25,R.y));
  sky+=uSkyAmbient*op*.38;
  int k=int(part+.5);
  float rough=k==1?.23:k==4?.36:k==0?.38:.88;
  if(envEnabled>.5 && k<=4) {
    vec3 rg=textureLod(fleetEnv,vec3(-R.x,R.y,R.z),rough*5.5).rgb;
    sky=mix(sky, min(rg,vec3(1.3)), .52);
  }
  vec3 base=paint;
  if(k==1) base=vec3(.009,.015,.019);
  if(k==2) base=vec3(.021,.023,.025);
  if(k==3) base=vec3(.014,.015,.016)*(1.+.19*sin(73.*local.x));
  if(k==4) base=vec3(.31,.34,.36);
  if(k==8) base=vec3(.039,.036,.031);
  float scanLens = 0.;
  if(k==9) {
    base=texture2D(scanMap,materialUv).rgb;
    scanLens=smoothstep(.024,.082,base.r-max(base.g,base.b)*1.48)
      *step(.25,abs(local.x))*step(local.z,-1.6);
    rough=mix(.72,.34,smoothstep(.07,.33,dot(base,vec3(.2126,.7152,.0722))));
  }
  if(k==10) base=vec3(.61,.65,.68);
  vec3 color=shadeDiffuse(base,N,world,.93);
  float coat=k==1?.21:k==4?.31:k==0?.16:.017;
  color+=sky*(coat+fresnel*(k<=1?.84:.28));
  if(k<=1 || k==4) color+=min(vec3(.46),uSunColor*pow(max(0.,dot(R,uSunDir)),mix(110.,14.,rough))*.3)*sunShadow(world);
  // Local warm street light reads on roof, hood, sides and glass as a vehicle crosses each pool.
  float pool=pow(.5+.5*sin(world.x*.078+world.z*.090),5.);
  if(k<5) color+=(base*.31+sky*.27)*vec3(1.,.74,.46)*uNight*max(0.,N.y+.27)*pool;
  if(k==5) {
    float lens=.73+.27*smoothstep(.35,.64,fract(local.y*21.));
    color=vec3(.53,.013,.007)*lens*(.42+.90*uNight+3.*brake)+sky*.07;
  }
  if(k==6) color=vec3(.72,.80,.9)*(.22+uNight*1.22)+sky*.15;
  if(k==7) color=vec3(.56,.19,.026)*(.25+.55*uNight);

  color+=scanLens*vec3(.69,.025,.015)*(.23+uNight+brake*2.8);
  color*=mix(.61,1.,smoothstep(.06,.67,local.y));
  gl_FragColor=finalColor(applyFog(color,world),.5);
}`;

export async function createFleet(probeTexture) {
  const group = new T.Group();
  const environment={value:probeTexture};
  const enabled={value:Number(Boolean(probeTexture))};
  const models = await Promise.all(MODELS.map(async name => {
    const {geometry,colorTexture} = await loadGeometry(name);
    const material=new T.ShaderMaterial({uniforms:withShared({
      fleetEnv:environment,envEnabled:enabled,scanMap:{value:colorTexture || null},
    }),vertexShader:vertex,fragmentShader:fragment});
    for (const attribute of ['stopLight','distanceAlong','wheelAngle']) {
      geometry.setAttribute(attribute,new T.InstancedBufferAttribute(new Float32Array(CAPACITY),1).setUsage(T.DynamicDrawUsage));
    }
    const mesh = new T.InstancedMesh(geometry,material,CAPACITY);
    mesh.name='Traffic '+name;
    mesh.count=0;
    mesh.frustumCulled=false;
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.SHADOW_CASTER);
    mesh.setColorAt(0,paintColors[0]);
    group.add(mesh);
    return mesh;
  }));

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
    for (const mesh of models) mesh.count = 0;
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
      const index = car.friend || car.id % 11 === 0 ? 4 : (car.id + car.lane) % 4;
      const mesh = models[index];
      if (mesh.count === CAPACITY) continue;
      const i = mesh.count++;
      dummy.position.set(car.x, car.y, car.z);
      dummy.rotation.set(car.pitch, car.heading, car.bank, 'YXZ');
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, paintColors[car.friend ? 3 : (car.id*5+car.lane)%paintColors.length]);
      const a = mesh.geometry.attributes;
      a.stopLight.setX(i, car.friend ? .12 : Number(Boolean(car.braking)));
      a.distanceAlong.setX(i,car.distance);
      a.wheelAngle.setX(i, -(car.s || 0)*(car.dir || 1)/.34 % (Math.PI*2));
      if (Math.abs(car.distance) < 90 && contacts.count < CAPACITY) {
        dummy.position.y += .025;
        dummy.updateMatrix();
        contacts.setMatrixAt(contacts.count++,dummy.matrix);
      }
    }
    contacts.instanceMatrix.needsUpdate=true;
    for (const mesh of models) {
      mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor.needsUpdate=true;
      for (const key of ['stopLight','distanceAlong','wheelAngle']) mesh.geometry.attributes[key].needsUpdate=true;
    }
  }
  return { group, update, setEnvMap(texture) { environment.value = texture; } };
}

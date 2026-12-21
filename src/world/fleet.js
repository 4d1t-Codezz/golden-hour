import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CAR_HALF_LENGTH, TRAFFIC_TYPES, trafficSeed } from '../game/trafficTypes.js';
import { COMMERCIAL_LAMPS, createTruckGeometry, createVanGeometry } from './commercialVehicles.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';

// The coupe shares the drivable M4's source model: a decimated copy lost panels and mixed paint
// with trim. Its materials are mapped to the same roles the player car uses.
const m4Role = (material) =>
  /body15|zx1|livery/.test(material) ? 0
  : /windows|headlight/.test(material) ? 1
  : /redlight/.test(material) ? 5
  : /led/.test(material) ? 6
  : /chrome|rim/.test(material) ? 4
  : 2;
// `lamps`: glow positions in model space, tail lamps [x, y, z] and then headlamps [x, y, z].
const MODELS = [
  { name: 'suv', lamps: [0.72, 1.12, -2.27, 0.71, 0.94, 2.29] },
  { name: 'electric', lamps: [0.66, 0.88, -2.31, 0.69, 0.72, 2.23] },
  {
    name: 'm4-coupe',
    url: '../../assets/car/bmw_m4.glb',
    length: 4.79,
    role: m4Role,
    skip: /engine|dash/,
    lamps: [0.69, 0.88, -2.22, 0.68, 0.66, 2.17],
  },
  { name: 'van', create: createVanGeometry, lamps: COMMERCIAL_LAMPS.van },
  { name: 'truck', create: createTruckGeometry, lamps: COMMERCIAL_LAMPS.truck },
];
const MODEL_INDEX = new Map(MODELS.map(({ name }, index) => [name, index]));
const CAPACITY = 96;
// Common factory finishes: white, silver, black and greys dominate real traffic.
const paintColors = ['#d8dbdc', '#8d949b', '#0c0e11', '#1d3559', '#7b1518', '#3b4046', '#21392e', '#a99b80'].map(
  (hex) => new T.Color(hex),
);
// Work vehicles are mostly plain white, with the odd company colour.
const workColors = ['#dadcdb', '#d3d6d6', '#dadcdb', '#1b3a63', '#c9ccca', '#8a1a1a', '#a5793c', '#2b3034'].map(
  (hex) => new T.Color(hex),
);
const partFor = (material) => {
  const name = material.replace(/\.\d+$/, '');
  if (name.startsWith('paint')) return 0;
  if (name === 'plate') return 10;
  return (
    { glass: 1, trim: 2, rubber: 3, alloy: 4, lightRed: 5, tail: 5, lightWhite: 6, lamps: 6, lightAmber: 7, interior: 8 }[name] ??
    2
  );
};

function wheelNode(object) {
  for (let node = object; node; node = node.parent) {
    if (/^wheel-(front|rear)-(left|right)$/.test(node.name)) return node;
  }
}

function floating(attr) {
  const result = new Float32Array(attr.count * attr.itemSize);
  for (let i = 0; i < attr.count; i++) {
    for (let j = 0; j < attr.itemSize; j++) result[i * attr.itemSize + j] = attr.getComponent(i, j);
  }
  return new T.BufferAttribute(result, attr.itemSize);
}

async function loadGeometry({ name, url = '../../assets/traffic/' + name + '.glb', length, role: roleOf = partFor, skip }) {
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(new URL(url, import.meta.url).href);
  scene.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(scene, true);
  const center = box.getCenter(new T.Vector3());
  const size = box.getSize(new T.Vector3());
  const scale = length ? length / size.z : 1;
  const basis = new T.Matrix4()
    .makeScale(scale, scale, scale)
    .multiply(new T.Matrix4().makeTranslation(-center.x, -box.min.y, -center.z));
  const parts = [];
  const rollingWithoutHub = [];
  scene.traverse((mesh) => {
    if (!mesh.isMesh || skip?.test(mesh.material.name)) return;
    const src = mesh.geometry;
    const g = new T.BufferGeometry();
    g.setAttribute('position', floating(src.attributes.position));
    if (src.attributes.normal) g.setAttribute('normal', floating(src.attributes.normal));
    if (src.index) g.setIndex(src.index.clone());
    if (!src.attributes.normal) g.computeVertexNormals();
    let full = g.index ? g.toNonIndexed() : g;
    const transform = basis.clone().multiply(mesh.matrixWorld);
    full.applyMatrix4(transform);
    const count = full.attributes.position.count;
    const role = roleOf(mesh.material.name);
    const wheel = wheelNode(mesh);
    // The kit models name each wheel's hub pivot. Body vertices carry a zero wheel flag.
    const pivot = wheel ? wheel.getWorldPosition(new T.Vector3()).applyMatrix4(basis) : new T.Vector3();
    full.setAttribute('role', new T.Float32BufferAttribute(new Float32Array(count).fill(role === 2 && wheel ? 3 : role), 1));
    const axle = new Float32Array(count * 3);
    if (wheel) for (let i = 0; i < count; i++) axle.set([pivot.y, pivot.z, 1], i * 3);
    const rolling = role === 3 || (role === 4 && /rim/i.test(mesh.name + ' ' + mesh.material.name));
    full.setAttribute('axle', new T.Float32BufferAttribute(axle, 3));
    if (!wheel && rolling) rollingWithoutHub.push(full);
    parts.push(full);
  });
  setAxlesFromRims(rollingWithoutHub);
  return mergeGeometries(parts);
}

/**
 * Models without named wheel pivots: each axle's hub is the centre of the rim and tyre triangles
 * on that half of the car, which spin about it.
 */
function setAxlesFromRims(geometries) {
  for (const front of [true, false]) {
    const bounds = new T.Box3();
    const point = new T.Vector3();
    const halfOf = (pos, i) => (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2) > 0) === front;
    for (const g of geometries) {
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i += 3) {
        if (halfOf(pos, i)) for (let j = 0; j < 3; j++) bounds.expandByPoint(point.fromBufferAttribute(pos, i + j));
      }
    }
    if (bounds.isEmpty()) continue;
    const hub = bounds.getCenter(point);
    for (const g of geometries) {
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i += 3) {
        if (halfOf(pos, i)) for (let j = 0; j < 3; j++) g.attributes.axle.setXYZ(i + j, hub.y, hub.z, 1);
      }
    }
  }
}

const vertex = `
attribute float role, stopLight, distanceAlong, wheelAngle, indicator;
attribute vec3 axle;
varying float part, brake, distanceToDriver, signalSide;
varying vec3 paint, world, normalWorld, local;
void main() {
  vec3 p=position, n=normal;
  if(axle.z>.5) {
    float c=cos(wheelAngle),s=sin(wheelAngle);
    mat2 rot=mat2(c,s,-s,c);
    p.yz=rot*(p.yz-axle.xy)+axle.xy;
    n.yz=rot*n.yz;
  }
  local=p; world=(instanceMatrix*vec4(p,1.)).xyz;
  normalWorld=mat3(instanceMatrix)*n;
  signalSide=indicator;
  paint=instanceColor;part=role;brake=stopLight;distanceToDriver=distanceAlong;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

const fragment = `
${LIGHTING_GLSL}
uniform samplerCube fleetEnv;
uniform float envEnabled;
varying float part, brake, distanceToDriver, signalSide;
varying vec3 paint, world, normalWorld, local;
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
  float rough=k==1?.12:k==4?.3:k==0?.17:.88;
  if(envEnabled>.5 && k<=4) {
    vec3 rg=textureLod(fleetEnv,vec3(-R.x,R.y,R.z),rough*5.5).rgb;
    sky=mix(sky, min(rg,vec3(1.6)), .7);
  }
  // Metallic-flake paint: a darker base lets the clear coat's reflection carry the colour.
  vec3 base=paint*.82;
  if(k==1) base=vec3(.009,.015,.019);
  if(k==2) base=vec3(.021,.023,.025);
  if(k==3) base=vec3(.014,.015,.016)*(1.+.19*sin(73.*local.x));
  if(k==4) base=vec3(.31,.34,.36);
  if(k==8) base=vec3(.039,.036,.031);
  if(k==9) {
    // Cargo box: white panels with a seam every 1.2 m, and the slats of the roll-up rear door.
    float door=step(.7,abs(normalize(normalWorld).y)<.5 && local.z<-3.86 ? 1. : 0.);
    float at=mix(local.z/1.2,local.y*3.6,door);
    float width=max(fwidth(at)*1.2,mix(.012,.05,door));
    float seam=1.-smoothstep(width*.5,width,abs(fract(at)-.5));
    base=vec3(.56,.57,.56)*(1.-.45*seam*clamp(.3/width,0.,1.));
    base*=.86+.14*smoothstep(1.,1.9,local.y);
  }
  if(k==10) base=vec3(.61,.65,.68);
  vec3 color=shadeDiffuse(base,N,world,.93);
  float coat=k==1?.21:k==4?.31:k==0?.11+.1*paint.g:.017;
  color+=sky*(coat+fresnel*(k<=1?.9:.28))*(k==0?mix(vec3(1.),paint*1.6+.25,.35):vec3(1.));
  if(k<=1 || k==4) color+=min(vec3(.46),uSunColor*pow(max(0.,dot(R,uSunDir)),mix(260.,14.,rough))*.55)*sunShadow(world);
  // Local warm street light reads on roof, hood, sides and glass as a vehicle crosses each pool.
  float pool=pow(.5+.5*sin(world.x*.078+world.z*.090),5.);
  if(k<5) color+=(base*.31+sky*.27)*vec3(1.,.74,.46)*uNight*max(0.,N.y+.27)*pool;
  if(k==5) {
    float lens=.73+.27*smoothstep(.35,.64,fract(local.y*21.));
    color=vec3(.53,.013,.007)*lens*(.42+2.1*uNight+4.*brake)+sky*.07;
  }
  if(k==6) color=vec3(.72,.80,.9)*(.22+uNight*1.22)+sky*.15;
  if(k==7) color=vec3(.56,.19,.026)*(.25+.55*uNight);

  if (signalSide*local.x>.46 && (k==5 || k==7)) color=vec3(2.6,.62,.02);
  color*=mix(.61,1.,smoothstep(.06,.67,local.y));
  gl_FragColor=finalColor(applyFog(color,world),.5);
}`;

export async function createFleet(probeTexture) {
  const group = new T.Group();
  const environment = { value: probeTexture };
  const enabled = { value: Number(Boolean(probeTexture)) };
  const models = await Promise.all(
    MODELS.map(async (model) => {
      const geometry = model.create ? model.create() : await loadGeometry(model);
      const material = new T.ShaderMaterial({
        uniforms: withShared({
          fleetEnv: environment,
          envEnabled: enabled,
        }),
        vertexShader: vertex,
        fragmentShader: fragment,
      });
      for (const attribute of ['stopLight', 'distanceAlong', 'wheelAngle', 'indicator']) {
        geometry.setAttribute(
          attribute,
          new T.InstancedBufferAttribute(new Float32Array(CAPACITY), 1).setUsage(T.DynamicDrawUsage),
        );
      }
      const mesh = new T.InstancedMesh(geometry, material, CAPACITY);
      mesh.name = 'Traffic ' + model.name;
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.layers.enable(LAYER.MIRROR);
      mesh.layers.enable(LAYER.SHADOW_CASTER);
      mesh.setColorAt(0, paintColors[0]);
      group.add(mesh);
      return mesh;
    }),
  );

  // One instanced draw for both headlight and tail-light glow.
  const glowGeometry = new T.PlaneGeometry(1, 1);
  const glowMaterial = new T.ShaderMaterial({
    uniforms: withShared(),
    transparent: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: `
      varying vec2 offset;
      varying vec3 intensity;
      void main() {
        offset = position.xy * 2.;
        vec4 p = viewMatrix * instanceMatrix[3];
        intensity = instanceColor * (1.-smoothstep(230.,315.,-p.z));
        // Distant lamps stay a visible point: the stream of red and white is what shows traffic ahead.
        p.xy += position.xy*vec2(2.1,1.3)*max(1.,-p.z/70.);
        gl_Position = projectionMatrix*p;
      }`,
    fragmentShader: `
      uniform float uNight;
      varying vec2 offset;
      varying vec3 intensity;
      void main() {
        float r=length(offset);
        float glow=max(0.,.3*exp(-5.*r)-.002)+1.05*exp(-70.*r*r);
        gl_FragColor=vec4(intensity*glow*uNight,0.);
      }`,
  });
  const glows = new T.InstancedMesh(glowGeometry, glowMaterial, CAPACITY * 2);
  glows.frustumCulled = false;
  glows.layers.enable(LAYER.MIRROR);
  const beam = new T.Color(0.94, 1, 1.18);
  const rear = new T.Color(1.35, 0.045, 0.014);
  const stop = new T.Color(3.2, 0.12, 0.035);
  const lightPosition = new T.Vector3();
  const transform = new T.Matrix4();
  glows.setColorAt(0, beam);
  group.add(glows);

  const shadowGeometry = new T.PlaneGeometry(4.8, 16).rotateX(-Math.PI / 2);
  const braking = new T.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
  shadowGeometry.setAttribute('braking', braking);
  const shadowMaterial = new T.ShaderMaterial({
    uniforms: withShared({}),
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
      attribute float braking;
      varying float brakeLevel;
      varying vec2 point;
      void main() {
        point = position.xz;
        brakeLevel = braking;
        gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying float brakeLevel;
      varying vec2 point;
      uniform float uNight, uWetness;
      void main() {
        vec2 footprint = point / vec2(1.4, 2.8);
        float body = 1. - smoothstep(.24,.99,length(footprint));
        vec2 wheel = abs(footprint)-vec2(.6,.49);
        float contact = 1.-smoothstep(.04,.24,length(wheel*vec2(1.1,1.8)));
        float shadow = .58*body + .22*contact;
        vec2 tail = vec2((abs(point.x)-.68)/.46, (point.y+2.65)/(1.1+uWetness));
        float red = exp(-dot(tail,tail))*(.26*uNight+.3*brakeLevel)*(.62+uWetness);
        vec2 beam = vec2(point.x/1.55, (point.y-4.6)/2.35);
        float head = exp(-dot(beam,beam))*.13*uNight;
        float alpha = shadow + red + head;
        vec3 color = vec3(.005,.006,.009)*shadow + vec3(.84,.014,.006)*red + vec3(.57,.67,.82)*head;
        gl_FragColor = vec4(color / max(.001, alpha), alpha);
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
  const toCar = new T.Vector3();
  const forward = new T.Vector3();
  // Traffic models are heavy and each is drawn again in the road reflection, so cars behind the
  // camera are skipped. Close ones stay: their shadows can still reach into view.
  function outOfView(car, camera) {
    toCar.set(car.x, car.y, car.z).sub(camera.position);
    return toCar.lengthSq() > 35 * 35 && toCar.dot(camera.getWorldDirection(forward)) < 0;
  }
  /** Without a camera every car is placed, for menus that orbit the scene. */
  function update(cars, camera = null) {
    for (const mesh of models) mesh.count = 0;
    contacts.count = 0;
    glows.count = 0;
    let markerCount = 0;
    for (const sprite of markers) sprite.visible = false;
    for (const car of cars) {
      if (Math.abs(car.distance) > 320 || (camera && outOfView(car, camera))) continue;
      if (car.friend && car.distance < 110 && markerCount < markers.length) {
        const sprite = markers[markerCount++];
        sprite.visible = true;
        sprite.position.set(car.x, car.y + 2.22, car.z);
      }
      const seed = trafficSeed(car.id);
      const name = car.friend ? 'm4-coupe' : car.model;
      const index = MODEL_INDEX.get(name);
      const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES[name];
      const mesh = models[index];
      if (mesh.count === CAPACITY) continue;
      const i = mesh.count++;
      dummy.position.set(car.x, car.y, car.z);
      dummy.rotation.set(car.pitch, car.heading, car.bank, 'YXZ');
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (car.distance > 0 && car.distance < 315 && glows.count < CAPACITY * 2) {
        const front = car.dir < 0;
        const k = front ? 3 : 0;
        const offsets = MODELS[index].lamps;
        for (const side of [-1, 1]) {
          lightPosition.set(side * offsets[k], offsets[k + 1], offsets[k + 2]).applyMatrix4(dummy.matrix);
          transform.setPosition(lightPosition);
          glows.setColorAt(glows.count, front ? beam : car.braking ? stop : rear);
          glows.setMatrixAt(glows.count++, transform);
        }
      }
      const palette = MODELS[index].create ? workColors : paintColors;
      mesh.setColorAt(i, palette[car.friend ? 3 : (seed >>> 16) % palette.length]);
      const a = mesh.geometry.attributes;
      a.stopLight.setX(i, car.friend ? 0.12 : Number(Boolean(car.braking)));
      const flash = car.merge && car.merge.time % 0.76 < 0.39;
      a.indicator.setX(i, flash ? Math.sign(car.lane - car.merge.lane) : 0);
      a.distanceAlong.setX(i, car.distance);
      a.wheelAngle.setX(i, ((-(car.s || 0) * (car.dir || 1)) / wheelRadius) % (Math.PI * 2));
      if (Math.abs(car.distance) < 90 && contacts.count < CAPACITY) {
        dummy.position.y += 0.025;
        // The contact shadow is drawn for a car and stretched to longer vehicles.
        dummy.scale.set(halfX / TRAFFIC_TYPES.suv.halfX, 1, halfZ / CAR_HALF_LENGTH);
        dummy.updateMatrix();
        dummy.scale.setScalar(1);
        braking.setX(contacts.count, Number(Boolean(car.braking)));
        contacts.setMatrixAt(contacts.count++, dummy.matrix);
      }
    }
    glows.instanceColor.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    braking.needsUpdate = true;
    contacts.instanceMatrix.needsUpdate = true;
    for (const mesh of models) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      for (const key of ['stopLight', 'distanceAlong', 'wheelAngle', 'indicator'])
        mesh.geometry.attributes[key].needsUpdate = true;
    }
  }
  return {
    group,
    update,
    setEnvMap(texture) {
      environment.value = texture;
    },
  };
}

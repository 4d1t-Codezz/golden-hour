import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CAR_HALF_LENGTH, TRAFFIC_TYPES, trafficSeed } from '../game/trafficTypes.js';
import { createBusGeometry, createSemiGeometry, createTruckGeometry, createVanGeometry } from './commercialVehicles.js';
import { createDippedBeams } from './dippedBeams.js';
import {
  createClassicGeometry, createHatchbackGeometry, createLargeSuvGeometry, createMinivanGeometry, createPickupGeometry,
  createSedanGeometry, createSuvGeometry, createTaxiGeometry,
} from './roadVehicles.js';
import { trafficLook } from './trafficLooks.js';
import { detailLevels, levelAt, withoutOptions } from './vehicleDetail.js';
import { LENS_GLARE, RADIANCE_PER_NIT } from '../render/glare.js';
import { STREET_LAMPS, streetLampFrame } from '../render/nightLights.js';
import { LAYER, LIGHTING_GLSL, MOONLIT, sharedUniforms, withShared } from '../render/sharedLighting.js';
import { VEHICLE_GLSL, createEnvironmentUniforms, setEnvironment } from '../render/vehicleGlsl.js';

// `lamps`: glow positions in model space, tail lamps [x, y, z] and then headlamps [x, y, z].
// `cabin`: how much narrower and shorter the body is above its waist, for the shadow it casts.
const CAR_CABIN = [0.76, 0.5];
// `file`: a whole vehicle in assets/traffic; `body`: one without wheels that already stands where it
// belongs (scripts/prepare-traffic.py). `create` builds the vehicle in code, on top of those if given.
const MODELS = [
  { name: 'suv', file: 'suv', create: createSuvGeometry, cabin: [0.84, 0.72], lamps: [0.72, 1.12, -2.27, 0.71, 0.94, 2.29] },
  { name: 'electric', file: 'electric', cabin: CAR_CABIN, lamps: [0.62, 0.88, -2.2, 0.68, 0.71, 2] },
  { name: 'm4-coupe', file: 'm4-coupe', cabin: CAR_CABIN, lamps: [0.66, 0.87, -2.22, 0.69, 0.66, 2.18] },
  { name: 'sedan', create: createSedanGeometry, cabin: CAR_CABIN, lamps: [0.64, 0.82, -2.36, 0.61, 0.65, 2.24] },
  { name: 'taxi', create: createTaxiGeometry, cabin: CAR_CABIN, lamps: [0.64, 0.82, -2.36, 0.61, 0.65, 2.24] },
  { name: 'hatchback', create: createHatchbackGeometry, cabin: [0.78, 0.7], lamps: [0.7, 0.85, -2.04, 0.61, 0.65, 1.94] },
  { name: 'pickup', create: createPickupGeometry, cabin: [0.84, 0.42], lamps: [0.87, 1.1, -2.88, 0.83, 1.03, 2.8] },
  { name: 'large-suv', create: createLargeSuvGeometry, cabin: [0.84, 0.72], lamps: [0.86, 1.0, -2.62, 0.83, 1.03, 2.55] },
  { name: 'minivan', create: createMinivanGeometry, cabin: [0.82, 0.74], lamps: [0.74, 0.95, -2.5, 0.65, 0.73, 2.42] },
  { name: 'classic', body: 'classic', create: createClassicGeometry, cabin: CAR_CABIN, lamps: [0.6, 0.69, -2.38, 0.66, 0.56, 2.25] },
  { name: 'van', create: createVanGeometry, cabin: [0.94, 0.84], lamps: [0.9, 1.06, -2.96, 0.74, 0.95, 2.86] },
  { name: 'truck', create: createTruckGeometry, cabin: [1, 0.86], lamps: [0.92, 0.79, -3.9, 0.76, 0.78, 3.95] },
  { name: 'bus', body: 'bus', create: createBusGeometry, cabin: [1, 1], lamps: [0.9, 0.75, -6.13, 0.94, 1.04, 6.02] },
  { name: 'semi', body: 'tractor', create: createSemiGeometry, cabin: [1, 0.78], lamps: [0.92, 1.01, -9.44, 0.92, 1.05, 9.47] },
];
const MODEL_INDEX = new Map(MODELS.map(({ name }, index) => [name, index]));
const CAPACITY = 96;
// Farther than this a car's shadow on the road is a few pixels.
const SUN_SHADOW_RANGE = 140;
// Another player's car.
const FRIEND_LOOK = { paint: '#1d3559', flake: 0.35, option: 0, wheel: 1 };
// What the shader draws each material as. The CR-V uses the first names; the Model 3 and the M4 come
// from scripts/prepare-car.py, which names materials after the roles of the garage cars.
const PART_BY_MATERIAL = {
  glass: 1, trim: 2, rubber: 3, alloy: 4, tail: 5, lamps: 6, amber: 7, plate: 10, chrome: 13,
  TYRE: 3, RIM: 4, RIM_CENTRE: 4, DARK_CHROME: 4, EXHAUST: 4, LAMP: 4,
  TAIL_LIGHT: 5, BRAKE_LIGHT: 5, REFLECTOR_RED: 5, DRL: 6, PLATE: 10, MIRROR_GLASS: 12,
};
const partFor = (material) => {
  const name = material.replace(/\.\d+$/, '');
  return name.startsWith('paint') ? 0 : (PART_BY_MATERIAL[name] ?? 2);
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

async function loadGeometry({ file, body }) {
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(new URL(`../../assets/traffic/${file ?? body}.glb`, import.meta.url).href);
  scene.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(scene, true);
  const center = box.getCenter(new T.Vector3());
  const basis = new T.Matrix4();
  if (file) basis.makeTranslation(-center.x, -box.min.y, -center.z);
  const parts = [];
  const rollingWithoutHub = [];
  scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const src = mesh.geometry;
    const g = new T.BufferGeometry();
    g.setAttribute('position', floating(src.attributes.position));
    if (src.attributes.normal) g.setAttribute('normal', floating(src.attributes.normal));
    if (src.index) g.setIndex(src.index.clone());
    if (!src.attributes.normal) g.computeVertexNormals();
    const full = g.index ? g.toNonIndexed() : g;
    const transform = basis.clone().multiply(mesh.matrixWorld);
    full.applyMatrix4(transform);
    const role = partFor(mesh.material.name);
    const count = full.attributes.position.count;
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
attribute float role;
attribute vec3 axle;
// Of each vehicle: brake light (0 to 1), metres from the player, wheel angle, indicator (-1, 0, 1).
attribute vec4 state;
// The street lamps around it: metres ahead to the next pair, metres to the right to its right-hand
// lantern and from there to the left-hand one; the stations of that pair and of the one behind, and
// the rows of its right-hand and of its left-hand lanterns.
attribute vec3 street;
attribute vec4 lanterns;
// Which optional parts it has, the metallic share of its paint and how bright its wheels are.
attribute vec3 look;
flat varying float flake, wheelTone;
varying float part, brake, distanceToDriver, signalSide;
varying vec3 paint, world, normalWorld, local, nextLamp;
varying vec2 travel;
// Metres between the lanterns of a pair, and the attribute lanterns.
flat varying float lampGap;
flat varying vec4 lampPairs;
void main() {
  vec3 p=position, n=normal;
  bool isWheel=axle.z>.5 && axle.z<1.5;
  // Parts of an option the vehicle does not have shrink to nothing.
  if(axle.z>1.5 && abs(axle.z-1.-look.x)>.5) p=vec3(0.);
  flake=look.y; wheelTone=isWheel ? look.z : 1.;
  if(isWheel) {
    float c=cos(state.z),s=sin(state.z);
    mat2 rot=mat2(c,s,-s,c);
    p.yz=rot*(p.yz-axle.xy)+axle.xy;
    n.yz=rot*n.yz;
  }
  local=p; world=(instanceMatrix*vec4(p,1.)).xyz;
  normalWorld=mat3(instanceMatrix)*n;
  signalSide=state.w;
  paint=instanceColor;part=role;brake=state.x;distanceToDriver=state.y;
  // The lamp ahead on the vehicle's right; the other three follow from it.
  travel=normalize(instanceMatrix[2].xz);
  vec2 right=vec2(-travel.y,travel.x);
  lampGap=street.z;
  lampPairs=lanterns;
  nextLamp=instanceMatrix[3].xyz+vec3(0.,LAMP_HEIGHT,0.);
  nextLamp.xz+=travel*street.x+right*street.y;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

const fragment = `
${LIGHTING_GLSL}
${VEHICLE_GLSL}
varying float part, brake, distanceToDriver, signalSide;
varying vec3 paint, world, normalWorld, local, nextLamp;
varying vec2 travel;
flat varying float lampGap, flake, wheelTone;
flat varying vec4 lampPairs;

// The two pairs of street lamps the vehicle is between. A pair fades out before the vehicle has
// passed the next one, so none ever switches on or off. Under a bridge its own lamps take over: the
// deck hides the row, and there is no post where it would stand in the way.
vec3 streetLamps(VehicleSurface s, vec3 N, vec3 V) {
  vec3 sum=vec3(0.);
  float open=1.;
  for(int i=0;i<uBridgeLamps.length();i++) {
    StreetLamp lamp=uBridgeLamps[i];
    if(lamp.at.w<=0.) continue;
    vec3 toLamp=lamp.at.xyz-world;
    sum+=lampLight(s,N,V,toLamp,lamp.color,lamp.at.w);
    // Along the road, unless the bridge is somewhere off to the side of it.
    float away=max(abs(dot(toLamp.xz,travel)),length(toLamp.xz)-16.);
    open=min(open,smoothstep(6.,14.,away));
  }
  if(open<=0.) return sum;
  vec2 left=vec2(travel.y,-travel.x)*lampGap;
  float ahead=dot(nextLamp.xz-(world.xz-travel*local.z),travel);
  for(int pair=0;pair<2;pair++) {
    float back=float(pair)*LAMP_SPACING;
    float weight=open*(1.-smoothstep(.6*LAMP_SPACING,LAMP_SPACING,abs(ahead-back)));
    if(weight<=0.) continue;
    vec3 toLamp=nextLamp-world;
    toLamp.xz-=travel*back;
    sum+=lampLight(s,N,V,toLamp,streetLamp(lampPairs[pair],int(lampPairs.z)),weight);
    toLamp.xz+=left;
    sum+=lampLight(s,N,V,toLamp,streetLamp(lampPairs[pair],int(lampPairs.w)),weight);
  }
  return sum;
}

void main() {
  float range=1.-smoothstep(245.,320.,abs(distanceToDriver));
  if(range < fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))) discard;
  vec3 N=normalize(normalWorld), V=normalize(cameraPosition-world);
  int k=int(part+.5);
  vec3 base=TRIM_ALBEDO, emission=vec3(0.);
  float metallic=0., rough=TRIM_ROUGHNESS;
  if(k==1) { base=vec3(.005,.006,.007); rough=.03; }
  if(k==3) { base=vec3(.034,.034,.035)*(1.+.19*sin(73.*local.x)); rough=.8; }
  if(k==4) { base=vec3(.42,.44,.46)*wheelTone; metallic=1.; rough=.36; }
  if(k==5) {
    base=vec3(.25,.01,.01); rough=.15;
    float ribs=.73+.27*smoothstep(.35,.64,fract(local.y*21.));
    emission=(TAIL_LAMP*mix(.4,1.,uNight)+BRAKE_LAMP*brake)*ribs;
  }
  if(k==6) { base=vec3(.5); rough=.1; emission=vec3(.72,.80,.9)*(.22+uNight*1.22); }
  if(k==7) { base=vec3(.4,.14,.02); rough=.2; emission=vec3(.56,.19,.026)*(.1+.55*uNight); }
  if(k==8) { base=vec3(.039,.036,.031); rough=.8; }
  if(k==9) {
    // Cargo box: white panels with a seam every 1.2 m, dirtier toward the road.
    float at=local.z/1.2;
    float width=max(fwidth(at)*1.2,.012);
    float seam=1.-smoothstep(width*.5,width,abs(fract(at)-.5));
    base=vec3(.5,.497,.48)*(1.-.45*seam*clamp(.3/width,0.,1.));
    base*=.7+.3*smoothstep(.9,2.3,local.y+.12*sin(local.x*11.)*sin(local.x*4.3+local.z));
    // Riveted sheet: any glossier and the whole side mirrors the setting sun.
    rough=.6;
  }
  if(k==10) base=vec3(.61,.65,.68);
  if(k==13) { base=vec3(.62,.63,.64); metallic=1.; rough=.14; }
  if(k==12) { base=vec3(.75,.78,.78); metallic=1.; rough=.04; }
  if(k==11) {
    // Reflective tape, red and white by turns round the box. It throws the headlights back.
    float at=(local.x+local.z)/.46, width=max(fwidth(at),1e-3);
    float red=mix(clamp((.3-abs(fract(at)-.3))/width+.5,0.,1.),.6,smoothstep(.3,.8,width));
    base=mix(vec3(.45),vec3(.4,.018,.014),red);
    rough=.3;
    emission=base*2.*uNight*headlightBeam((uCarMatrixInv*vec4(world,1.)).xyz);
  }
  if(signalSide*local.x>.46 && (k==5 || k==7)) emission=vec3(2.6,.62,.02);

  VehicleSurface painted=paintSurface(paint,flake,1.,.05,N);
  VehicleSurface surface=plainSurface(base,metallic,rough,N);
  if(k==1) surface.f0=TINTED_GLASS_F0;
  if(k==2) surface.layer=TRIM_SHEEN;
  if(k==0) surface=painted;

  float shadow=dot(N,uSunDir)>0. ? sunShadow(world)*carSunShadow(world) : 1.;
  vec3 color=environmentLight(surface,N,V,groundOcclusion(local.y),world,local.y)+sunLight(surface,N,V,shadow);
  if(uNight>0.) color+=streetLamps(surface,N,V)*uNight*tunnelSkyVisibility(world);
  color+=surface.diffuse*headlightDiffuse(N,world)+emission;
  gl_FragColor=finalColor(applyFog(color,world),.5);
}`;

/**
 * Sun shadows of the traffic on the road. The shadow atlas is only redrawn every 25 m the player
 * travels, so a moving car's shadow in it would trail behind the car and jump. Each vehicle draws
 * its own instead: a road-level quad whose points look for the body in the direction of the sun.
 */
const sunShadowVertex = `
uniform vec3 uSunDir;
attribute vec3 size;
attribute vec2 cabin;
varying vec3 toSun, extent;
varying vec2 point, waist;
varying vec3 world;
void main() {
  extent=size; waist=cabin;
  toSun=transpose(mat3(instanceMatrix))*uSunDir;
  toSun.y=max(toSun.y,.09);
  // Stretch the footprint to where the roof's shadow ends.
  vec2 reach=-toSun.xz/toSun.y*size.y;
  point=position.xz*(size.xz+.4)+reach*step(vec2(0.),position.xz*reach);
  world=(instanceMatrix*vec4(point.x,.03,point.y,1.)).xyz;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;
const sunShadowFragment = `
${LIGHTING_GLSL}
varying vec3 toSun, extent, world;
varying vec2 point, waist;
void main() {
  float shade=0.;
  for(int i=0;i<5;i++) {
    float level=.2+.2*float(i);
    float travelled=level*extent.y/toSun.y;
    vec2 halfSize=extent.xz*mix(vec2(1.),waist,step(.7,level));
    vec2 q=abs(point+toSun.xz*travelled)-halfSize;
    float outside=length(max(q,0.))+min(max(q.x,q.y),0.);
    float penumbra=.05+.03*travelled;
    shade=max(shade,smoothstep(penumbra,-penumbra,outside));
  }
  // The share of the road's light that comes straight from the sun is what the shadow takes away.
  // The blend multiplies gamma-encoded colour, hence the root.
  vec3 weights=vec3(.2126,.7152,.0722);
  float sun=dot(uSunColor,weights)*uSunDir.y*sunShadowTap(world,1.,cameraPosition);
  float left=1.-shade*sun/(sun+dot(uSkyAmbient,weights));
  gl_FragColor=vec4(0.,0.,0.,1.-pow(left,1./2.2));
}`;

/** Station, lateral position and direction of travel of any vehicle on the road. */
function roadPosition(car, track) {
  if (car.lateral !== undefined) return car;
  const { s, lateral } = track.project(car.x, car.z);
  return { s, lateral, dir: Math.cos(car.heading - track.lanePose(s, 0).heading) < 0 ? -1 : 1 };
}

/** Metres from the player within which other vehicles are drawn. */
export const TRAFFIC_RANGE = 320;

/**
 * Luminous intensity of one lamp toward a driver on the road, in candela, and its colour at a
 * luminance of 1 as the camera that LAMP_COLORS (nightLights.js) stands for records it. Half of the
 * cars have LED headlamps, the others halogen.
 */
const VEHICLE_LAMPS = {
  led: { candela: 800, color: [0.92, 1, 1.24] },
  halogen: { candela: 800, color: [1.3, 0.95, 0.62] },
  tail: { candela: 8, color: [4.4, 0.09, 0.03] },
  stop: { candela: 100, color: [4.4, 0.09, 0.03] },
};
/** `track` places cars that do not come from the traffic simulation (other players) on the road. */
export async function createFleet(probe, track) {
  const group = new T.Group();
  const environment = createEnvironmentUniforms();
  setEnvironment(environment, probe.texture, probe);
  const lampDefines = {
    LAMP_SPACING: STREET_LAMPS.spacing.toFixed(2),
    LAMP_HEIGHT: STREET_LAMPS.height.toFixed(2),
  };
  const material = new T.ShaderMaterial({
    uniforms: withShared(environment),
    defines: lampDefines,
    vertexShader: vertex,
    fragmentShader: fragment,
  });
  /** One instanced mesh of a shape; several may share its vertices. */
  function vehicleMesh(shape, name) {
    const geometry = new T.BufferGeometry().setIndex(shape.index);
    for (const [attribute, vertices] of Object.entries(shape.attributes)) geometry.setAttribute(attribute, vertices);
    for (const [attribute, size] of [['state', 4], ['street', 3], ['lanterns', 4], ['look', 3]]) {
      geometry.setAttribute(
        attribute,
        new T.InstancedBufferAttribute(new Float32Array(CAPACITY * size), size).setUsage(T.DynamicDrawUsage),
      );
    }
    const mesh = new T.InstancedMesh(geometry, material, CAPACITY);
    mesh.name = 'Traffic ' + name;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.setColorAt(0, new T.Color());
    group.add(mesh);
    return mesh;
  }
  const models = await Promise.all(
    MODELS.map(async (model) => {
      const base = model.file || model.body ? await loadGeometry(model) : undefined;
      const geometry = model.create ? model.create(base) : base;
      const plain = withoutOptions(geometry);
      const height = plain.index.array.reduce((highest, i) => Math.max(highest, plain.attributes.position.getY(i)), 0);
      const shapes = detailLevels(geometry);
      const levels = shapes.map((shape) => vehicleMesh(shape, model.name));
      // The road's reflection is small and blurred: close cars are drawn there with the second copy.
      const reflections = levels.slice();
      if (shapes.length > 1) {
        reflections[0] = vehicleMesh(shapes[1], model.name + ' reflection');
        reflections[0].layers.disable(LAYER.MAIN);
      }
      for (const mesh of reflections) mesh.layers.enable(LAYER.MIRROR);
      return { height, levels, reflections };
    }),
  );
  const vehicleMeshes = [...new Set(models.flatMap(({ levels, reflections }) => [...levels, ...reflections]))];
  // The level each vehicle was last drawn with, by id. Friends count from 0 like the traffic does.
  const lastLevel = new Map();

  // One instanced draw for the glare of headlights and tail lights.
  const glowGeometry = new T.PlaneGeometry(1, 1);
  const candela = new T.InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 1).setUsage(T.DynamicDrawUsage);
  glowGeometry.setAttribute('candela', candela);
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
      attribute float candela;
      uniform float uNight, uRain;
      varying vec2 offset;
      varying vec3 lampColor;
      // Glare 1 m from the lamp, metres to the sprite's edge, radius and brightness of the lamp itself.
      flat varying vec4 glare;
      void main() {
        vec4 p = viewMatrix * instanceMatrix[3];
        // Lamps shine along the road: beside a car little of their light is left.
        vec3 toEye = normalize(cameraPosition - instanceMatrix[3].xyz);
        float along = pow(abs(dot(toEye, normalize(instanceMatrix[2].xyz))), 12.);
        float strength = candela * mix(.06, 1., along) * (1. + .5 * uRain);
        glare.x = strength * ${(LENS_GLARE * RADIANCE_PER_NIT).toExponential(3)};
        // Distant lamps stay a visible point: the stream of red and white is what shows traffic ahead.
        glare.z = .12 * max(1., -p.z / 70.);
        glare.y = max(3. * glare.z, sqrt(glare.x / FAINT));
        // Every lamp outshines the scene by far: compressed, so that braking still shows.
        glare.w = .1 * sqrt(strength);
        lampColor = instanceColor * uNight * (1. - smoothstep(230., 315., -p.z));
        offset = position.xy * 2. * glare.y;
        p.xy += offset;
        // Glare arises in the lens, so the car's own nose must not cut into it: moved toward the eye
        // along the line of sight, which leaves the picture as it is.
        p.xyz *= 1. - 1.5 / max(-p.z, 3.);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      varying vec2 offset;
      varying vec3 lampColor;
      flat varying vec4 glare;
      void main() {
        float r2 = dot(offset, offset);
        float edge = max(0., 1. - r2 / (glare.y * glare.y));
        float lamp = glare.w * exp(-r2 / (glare.z * glare.z));
        gl_FragColor = vec4(lampColor * (glare.x / (r2 + glare.z * glare.z) * edge * edge + lamp), 0.);
      }`,
    // Radiance at which glare is lost against the road.
    defines: { FAINT: '.012' },
  });
  const glows = new T.InstancedMesh(glowGeometry, glowMaterial, CAPACITY * 2);
  glows.frustumCulled = false;
  glows.layers.enable(LAYER.MIRROR);
  const glowColors = Object.fromEntries(Object.entries(VEHICLE_LAMPS).map(([kind, { color }]) => [kind, new T.Color(...color)]));
  const lampPosition = new T.Vector3();
  const lampMatrix = new T.Matrix4();
  glows.setColorAt(0, glowColors.led);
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
        float red = exp(-dot(tail,tail))*(.12*uNight+.16*brakeLevel);
        float alpha = shadow + red;
        vec3 color = vec3(.005,.006,.009)*shadow + vec3(.84,.014,.006)*red;
        gl_FragColor = vec4(color / max(.001, alpha), alpha);
      }`,
  });
  const contacts = new T.InstancedMesh(shadowGeometry, shadowMaterial, 96);
  contacts.frustumCulled = false;
  group.add(contacts);

  const sunShadowGeometry = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const castSize = new T.InstancedBufferAttribute(new Float32Array(CAPACITY * 3), 3);
  const castCabin = new T.InstancedBufferAttribute(new Float32Array(CAPACITY * 2), 2);
  sunShadowGeometry.setAttribute('size', castSize);
  sunShadowGeometry.setAttribute('cabin', castCabin);
  const sunShadows = new T.InstancedMesh(
    sunShadowGeometry,
    new T.ShaderMaterial({
      uniforms: withShared(),
      vertexShader: sunShadowVertex,
      fragmentShader: sunShadowFragment,
      transparent: true,
      depthWrite: false,
      blending: T.CustomBlending,
      blendSrc: T.ZeroFactor,
      blendDst: T.OneMinusSrcAlphaFactor,
      blendSrcAlpha: T.ZeroFactor,
      blendDstAlpha: T.OneFactor,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
    CAPACITY,
  );
  sunShadows.frustumCulled = false;
  // Under the contact shadows, lamps and glows.
  sunShadows.renderOrder = -1;
  group.add(sunShadows);

  const dippedBeams = createDippedBeams(track);
  group.add(dippedBeams.mesh);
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
  const color = new T.Color();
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
    for (const mesh of vehicleMeshes) mesh.count = 0;
    contacts.count = 0;
    sunShadows.count = 0;
    glows.count = 0;
    dippedBeams.begin();
    const sunny = sharedUniforms.uNight.value < MOONLIT;
    let markerCount = 0;
    for (const sprite of markers) sprite.visible = false;
    for (const car of cars) {
      if (Math.abs(car.distance) > TRAFFIC_RANGE) continue;
      const seed = trafficSeed(car.id);
      const name = car.friend ? 'm4-coupe' : car.model;
      const index = MODEL_INDEX.get(name);
      const { halfX, halfZ, wheelRadius } = TRAFFIC_TYPES[name];
      const place = roadPosition(car, track);
      const headlamp = seed % 2 ? 'led' : 'halogen';
      // Even a car behind the camera lights road that is in view.
      dippedBeams.add(car, place, halfZ - CAR_HALF_LENGTH, glowColors[headlamp]);
      if (camera && outOfView(car, camera)) continue;
      if (car.friend && car.distance < 110 && markerCount < markers.length) {
        const sprite = markers[markerCount++];
        sprite.visible = true;
        sprite.position.set(car.x, car.y + 2.22, car.z);
      }
      const { levels, reflections, height } = models[index];
      const key = car.friend ? 'friend ' + car.id : car.id;
      const level = Math.min(levelAt(car.distance, lastLevel.get(key)), levels.length - 1);
      lastLevel.set(key, level);
      if (levels[level].count === CAPACITY) continue;
      dummy.position.set(car.x, car.y, car.z);
      dummy.rotation.set(car.pitch, car.heading, car.bank, 'YXZ');
      dummy.updateMatrix();
      const { paint, flake, option, wheel } = car.friend ? FRIEND_LOOK : trafficLook(car.id, name);
      const brakeLight = car.friend ? 0.12 : Number(Boolean(car.braking));
      const wheelAngle = ((-(car.s || 0) * (car.dir || 1)) / wheelRadius) % (Math.PI * 2);
      const flash = car.merge && car.merge.time % 0.76 < 0.39;
      const indicator = flash ? Math.sign(car.lane - car.merge.lane) : 0;
      const { ahead, right, gap, next, behind, rows } = streetLampFrame(place);
      for (const mesh of new Set([levels[level], reflections[level]])) {
        const i = mesh.count++;
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, color.set(paint));
        mesh.geometry.attributes.state.setXYZW(i, brakeLight, car.distance, wheelAngle, indicator);
        mesh.geometry.attributes.street.setXYZ(i, ahead, right, gap);
        mesh.geometry.attributes.lanterns.setXYZW(i, next, behind, ...rows);
        mesh.geometry.attributes.look.setXYZ(i, option, flake, wheel);
      }
      if (car.distance > 0 && car.distance < 315 && glows.count < CAPACITY * 2) {
        const front = car.dir < 0;
        const k = front ? 3 : 0;
        const kind = front ? headlamp : car.braking ? 'stop' : 'tail';
        const offsets = MODELS[index].lamps;
        for (const side of [-1, 1]) {
          lampPosition.set(side * offsets[k], offsets[k + 1], offsets[k + 2]).applyMatrix4(dummy.matrix);
          lampMatrix.copy(dummy.matrix).setPosition(lampPosition);
          glows.setColorAt(glows.count, glowColors[kind]);
          candela.setX(glows.count, VEHICLE_LAMPS[kind].candela);
          glows.setMatrixAt(glows.count++, lampMatrix);
        }
      }
      if (sunny && Math.abs(car.distance) < SUN_SHADOW_RANGE && sunShadows.count < CAPACITY) {
        const shadow = sunShadows.count++;
        castSize.setXYZ(shadow, halfX, height, halfZ);
        castCabin.setXY(shadow, ...MODELS[index].cabin);
        sunShadows.setMatrixAt(shadow, dummy.matrix);
      }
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
    dippedBeams.finish();
    glows.instanceColor.needsUpdate = true;
    glows.instanceMatrix.needsUpdate = true;
    candela.needsUpdate = true;
    braking.needsUpdate = true;
    contacts.instanceMatrix.needsUpdate = true;
    sunShadows.instanceMatrix.needsUpdate = true;
    castSize.needsUpdate = true;
    castCabin.needsUpdate = true;
    for (const mesh of vehicleMeshes) {
      // Empty meshes stay visible: a hidden one would only reach the graphics card, with a hitch, when
      // the first car needs it.
      if (mesh.count === 0) continue;
      const { state, street, lanterns, look } = mesh.geometry.attributes;
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor, state, street, lanterns, look]) attribute.needsUpdate = true;
    }
  }
  return {
    group,
    update,
    /** The simplest copy of each model by name, without options, for the cars in the car parks (parkedCars.js). */
    simplest: new Map(MODELS.map(({ name }, i) => [name, withoutOptions(models[i].levels.at(-1).geometry)])),
    setEnvMap(texture, next) {
      setEnvironment(environment, texture, next);
    },
  };
}

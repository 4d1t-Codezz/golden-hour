import { surfaceTexture } from './surfaceTexture.js';
import * as THREE from 'three';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';
import { GROUND_NOISE_GLSL } from './groundNoiseGlsl.js';
import { footprints } from './houstonFootprints.js';

const vertexShader = `
varying vec3 p, n;
varying vec4 facade;
attribute vec4 facadeData;
void main() {
  p = position;
  n = normal;
  facade = facadeData;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
}`;

const fragmentShader = `
${LIGHTING_GLSL}
${GROUND_NOISE_GLSL}
varying vec3 p, n;
varying vec4 facade;
uniform sampler2D masonry, concrete;
void main() {
  if (uPass==PASS_SHADOW) { gl_FragColor=vec4(1.); return; }
  vec3 N=normalize(n), V=normalize(cameraPosition-p);
  float type=facade.z;
  float seed=facade.w;
  float tower=step(3.5,type);
  float office=max(tower,1.-step(1.5,type));
  float glassBuilding=max(step(5.5,type)*(1.-step(6.5,type)), tower*step(.49,hash21(vec2(seed,57.))));
  float ribs=step(.71,hash21(vec2(seed,11.)))*office;
  float wall=1.-max(0.,N.y);
  vec3 stone=mix(vec3(.22,.17,.133),vec3(.36,.385,.398),hash21(vec2(seed,15.)));
  vec3 roof=mix(vec3(.085,.09,.091),vec3(.21,.19,.16),hash21(vec2(seed,9.)));
  float textureNoise=mix(1.,.75+.48*valueNoise(p.xz*.87 + p.y*.73),1.-smoothstep(60.,300.,length(p-cameraPosition)));
  float glazing=hash21(vec2(seed,4.));
  vec2 grid=facade.xy/vec2(mix(2.45,4.8,glazing)*mix(1.,.76,tower),mix(3.,4.5,hash21(vec2(seed,6.))));
  float brick=step(.53,hash21(vec2(seed,29.)))*(1.-glassBuilding);
  float detail=1.-smoothstep(115.,520.,distance(p,cameraPosition));
  if(detail>.001) {
    vec2 tile=facade.xy*mix(.55,.41,brick);
    vec3 photo=mix(texture2D(concrete,tile).rgb,texture2D(masonry,tile).rgb,brick);
    stone=mix(stone,photo*(.8+.35*glazing),detail*.89);
    roof*=.69+.62*valueNoise(p.xz*.18);
  }
  vec2 aa=min(vec2(.49),max(fwidth(grid),vec2(.004)));
  vec2 edge=.5-abs(fract(grid)-.5);
  vec2 border=mix(vec2(.14,.21),vec2(.067,.11),office);
  border=mix(border,vec2(.035,.045),glassBuilding);
  border.x += ribs*.098;
  border.y += .085*step(.63,glazing)*office;
  vec2 window=smoothstep(-aa*.5,aa*.5,edge-border);
  float coverage=window.x*window.y*wall;
  float lod=smoothstep(.24,.8,max(aa.x,aa.y));
  coverage=mix(coverage,(1.-2.*border.x)*(1.-2.*border.y)*wall,lod);
  float storefront=1.-smoothstep(2.8,4.4,facade.y);
  coverage*=max(office,.27 + .45*storefront*step(type,2.5));
  vec3 R=reflect(-V,N);
  vec3 env=mix(hazeColor(R),uSkyAmbient,smoothstep(.03,.55,R.y));
  vec3 glass=mix(vec3(.016,.025,.031),vec3(.029,.021,.017),glazing) + env*(.10+.24*pow(1.-max(dot(V,N),0.),3.));
  // Venetian blinds, cool curtain wall glazing and warm bronze office blocks.
  float heightFade = smoothstep(8.,145.,p.y);
  float pane = hash21(floor(grid)+seed);
  float reflectionBand = smoothstep(.04,.23,R.y+.035*valueNoise(R.xz*9.));
  vec3 tint = mix(vec3(.34,.6,.78),vec3(.85,.52,.32),smoothstep(.54,.85,glazing));
  vec3 reflected = env*tint*(.16+.58*reflectionBand)*(.78+.22*pane);
  glass = mix(glass,reflected,office*(.38+.55*glassBuilding));
  glass *= .73+.27*heightFade;
  // Offices are two panes wide and shift from floor to floor, so lit rooms do not line up in blocks.
  float suiteColumn=floor(grid.x*.5+hash21(vec2(floor(grid.y),seed+3.)));
  float room=hash21(vec2(suiteColumn+seed,floor(grid.y)));
  float suite=hash21(vec2(seed,floor(grid.y/2.)));
  float lit=smoothstep(.70,.81,room*.68+suite*.32+.09*uNight-.13*glazing);
  lit=mix(lit,.12,lod);
  vec3 lamp=mix(vec3(1.,.58,.28),vec3(.58,.75,1.),hash21(vec2(seed+7.+floor(grid.y),suiteColumn)));
  float sill=smoothstep(.0,.08,abs(fract(grid.y)-.19));
  float joints=smoothstep(.009,.026,abs(fract(grid.x*.5)-.5));
  float floorShift=hash21(vec2(seed,floor(grid.y * .5)));
  float spandrel=(.79+.21*sill)*(.8+.20*joints)*(.86+.14*floorShift);
  vec3 wallMaterial=stone*mix(1.,spandrel,detail*.65+office*.28);
  vec3 color=shadeDiffuse(mix(roof,wallMaterial,wall)*textureNoise,N,p,.91);
  color=mix(color,glass,coverage);
  float blinds = smoothstep(.22,.52,fract(grid.y))*mix(.26,1.,hash21(floor(grid)+seed));
  // A few rooms are much brighter than the rest, which reads as depth behind the glass.
  float brightness=hash21(vec2(suiteColumn-seed,floor(grid.y)+9.));
  brightness=mix(.35+1.75*brightness*brightness*brightness,.75,lod);
  color+=coverage*lamp*lit*uNight*(office*.55+.15)*brightness*(.40+.60*blinds);
  color+=coverage*uSunColor*.21*pow(max(0.,dot(R,uSunDir)),82.);
  color+=wall*.055*stone*uNight*(1.-smoothstep(2.,11.,facade.y));
  float fin = smoothstep(.018,.062,edge.x);
  color *= mix(1.,.56+.44*fin, ribs*(1.-lod));
  float ribbon = smoothstep(.89,.98,fract(grid.y))*step(.55,hash21(vec2(seed,1.)));
  color += (1.-lod)*wall*ribbon*lamp*.15*uNight*storefront;
  color *= .65+.35*smoothstep(.0,7.,facade.y);
  gl_FragColor=finalColor(applyFog(color,p),TAG_WORLD);
}`;

export function createHoustonBuildings() {
  const material = new THREE.ShaderMaterial({
    uniforms: withShared({
      masonry: { value: surfaceTexture('brick.jpg') },
      concrete: { value: surfaceTexture('concrete.jpg') },
    }),
    vertexShader,
    fragmentShader,
  });
  const group = new THREE.Group();
  const blocks = new Map();
  for (const [id, [height, type, ring]] of footprints.entries()) {
    const cx = ring.reduce((sum, point) => sum + point[0], 0) / ring.length;
    const cz = ring.reduce((sum, point) => sum + point[1], 0) / ring.length;
    const key = [Math.floor(cx / 340), Math.floor(cz / 340)].join('/');
    if (!blocks.has(key)) blocks.set(key, { points: [], faces: [] });
    const { points, faces } = blocks.get(key);
    const seed = id % 997;
    function face(vertices, uv) {
      for (let i = 0; i < 3; i++) {
        points.push(...vertices[i]);
        faces.push(...uv[i], type, seed);
      }
    }
    const plan = ring.map(([x, z]) => new THREE.Vector2(x, z));
    if (!THREE.ShapeUtils.isClockWise(plan)) plan.reverse();
    function volume(bottom, top, scale, topScale = scale) {
      const point = (v, y, s) => [cx + (v.x - cx) * s, y, cz + (v.y - cz) * s];
      for (const [i, a] of plan.entries()) {
        const b = plan[(i + 1) % plan.length];
        const w = a.distanceTo(b) * scale;
        const A = point(a, bottom, scale),
          B = point(b, bottom, scale);
        const C = point(a, top, topScale),
          D = point(b, top, topScale);
        face(
          [A, B, C],
          [
            [0, bottom],
            [w, bottom],
            [0, top],
          ],
        );
        face(
          [B, D, C],
          [
            [w, bottom],
            [w, top],
            [0, top],
          ],
        );
      }
      for (const tri of THREE.ShapeUtils.triangulateShape(plan, [])) {
        const roof = tri.map((i) => point(plan[i], top, topScale));
        face(roof.reverse(), [
          [0, top],
          [0, top],
          [0, top],
        ]);
      }
    }
    if (type === 4) {
      volume(-0.4, height * 0.72, 1);
      volume(height * 0.72, height * 0.94, 0.79);
      volume(height * 0.94, height, 0.79, 0.28);
    } else if (type >= 5 && id % 3 === 0) {
      volume(-.4, height*.13, 1);
      volume(height*.13, height*.78, .92);
      volume(height*.78, height*.914, .82);
      volume(height*.914, height*.98, .7);
      volume(height*.98, height, .52);
    } else if (type >= 5) {
      volume(-0.4, height * 0.08, 1);
      volume(height * 0.08, height * 0.97, 0.89);
      volume(height * 0.97, height, 0.7);
    } else {
      volume(-0.4, height, 1);
      if (type === 3) volume(height, height + 1.7, 1, 0.34);
      else if (height > 10) {
        volume(height, height + .45, 1.012);
        volume(height + .45, height + 1.5 + (id%4)*.57, .31 + (id%3)*.11);
      }
    }
  }
  for (const { points, faces } of blocks.values()) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.setAttribute('facadeData', new THREE.Float32BufferAttribute(faces, 4));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.layers.enable(LAYER.MIRROR);
    mesh.layers.enable(LAYER.PROBE);
    group.add(mesh);
  }
  return group;
}

import { freewayModels, loadFreewayModels } from './freewayModels.js';
import { freewayVerge } from './freewayVerge.js';
import { EXIT_LENGTH, HOUSTON_EXITS, exitWidthAt } from './houstonExits.js';
import { FREEWAY_TUNNELS, createFreewayTunnels, tunnelNear } from './freewayTunnels.js';
import { surfaceTexture } from './surfaceTexture.js';
import { planCity } from './cityPlan.js';
import { createHoustonBuildings } from './houstonBuildings.js';
import { footprints } from './houstonFootprints.js';
import * as T from 'three';
import { createRoad } from './road.js';
import { createSky } from './sky.js';
import { createHoustonTrack } from './houstonTrack.js';
import { scenery } from './roadside.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';

function guide(group, pose, route, city, direction, exit = false, height = exit ? 4.9 : 7.55) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#006748';
  g.fillRect(0, 0, 1024, 256);
  g.strokeStyle = '#ecf3e6';
  g.lineWidth = 6;
  g.strokeRect(6, 6, 1012, 244);
  g.fillStyle = exit ? '#d2a742' : '#19458b';
  g.beginPath();
  g.roundRect(44, 38, 178, 174, 50);
  g.fill();
  g.fillStyle = exit ? '#b38929' : '#b92a28';
  g.fillRect(44, 40, 178, 45);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.font = 'bold 22px Arial';
  g.fillText(exit ? 'FRONTAGE' : 'INTERSTATE', 133, 71);
  g.font = 'bold 77px Arial';
  g.fillText(route, 133, 166);
  g.textAlign = 'left';
  g.font = 'bold 48px Arial';
  g.fillText(direction, 265, 81);
  g.font = 'bold 84px Arial';
  g.fillText(city, 260, 178, 605);
  g.fillText(exit ? '↗' : '↑', 899, 155);
  const mesh = new T.Mesh(
    new T.PlaneGeometry(12, 3),
    new T.ShaderMaterial({
      uniforms: withShared({ signTex: { value: new T.CanvasTexture(c) } }),
      vertexShader: `varying vec2 v; varying vec3 p; void main(){v=uv;p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `${LIGHTING_GLSL}
    uniform sampler2D signTex;varying vec2 v;varying vec3 p;
    void main(){vec3 color=pow(texture2D(signTex,v).rgb,vec3(2.2));gl_FragColor=finalColor(applyFog(color*(.44+.47*uNight),p),TAG_WORLD);}`,
    }),
  );
  mesh.position.set(pose.x, pose.y + height, pose.z);
  mesh.rotation.y = pose.heading + Math.PI;
  mesh.layers.enable(LAYER.MIRROR);
  group.add(mesh);
}

// Billboard halos share a single draw call. Depth testing hides lamps behind bridges.
function lampHalos(positions) {
  const geometry = new T.InstancedBufferGeometry();
  const quad = new T.PlaneGeometry(1, 1);
  geometry.setIndex(quad.index);
  geometry.setAttribute('position', quad.attributes.position);
  geometry.setAttribute('lamp', new T.InstancedBufferAttribute(new Float32Array(positions), 3));
  geometry.instanceCount = positions.length / 3;
  const material = new T.ShaderMaterial({
    uniforms: withShared(),
    transparent: true,
    depthWrite: false,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: `
      attribute vec3 lamp;
      varying vec2 uvLamp;
      varying float fade;
      void main() {
        vec4 centre = viewMatrix * vec4(lamp, 1.);
        // Lamps keep a minimum size on screen, so the rows run on to the horizon.
        fade = 1. - smoothstep(500., 1100., -centre.z);
        uvLamp = position.xy * 2.;
        centre.xy += position.xy * vec2(11., 7.5) * max(1., -centre.z / 260.);
        gl_Position = projectionMatrix * centre;
      }`,
    fragmentShader: `
      uniform float uNight;
      varying vec2 uvLamp;
      varying float fade;
      void main() {
        float r = length(uvLamp);
        float glow = max(0., .34 * exp(-r*4.6) - .0035) + 1.5 * exp(-r*r*130.);
        gl_FragColor = vec4(vec3(1.,.67,.33)*glow*fade*uNight,0.);
      }`,
  });
  const halos = new T.Mesh(geometry, material);
  halos.frustumCulled = false;
  halos.layers.enable(LAYER.MIRROR);
  return halos;
}

export async function createHouston(renderer) {
  const assets = await loadFreewayModels(renderer);
  const sky = createSky(renderer),
    track = createHoustonTrack(),
    road = createRoad({ track });
  const { group, put, finish } = scenery();
  const lamps = [];
  const concrete = 0x918e84,
    steel = 0x54575b;
  function block(s, x, y, w, h, d, col, style = 0) {
    const p = track.lanePose(s, x);
    const pitch = -Math.atan((track.roadHeightAt(s + 2) - track.roadHeightAt(s - 2)) / 4);
    put(style, p.x, p.y + y, p.z, w, h, d, p.heading, col, pitch);
  }
  for (let s = 0; s < track.length; s += 8) {
    for (const side of [-1, 1]) {
      const shoulder = side > 0 ? exitWidthAt(s) : 0;
      block(s, side * 10.84 + shoulder, 0.39, 0.5, 1.04, 8.34, concrete);
      block(s, side * 10.73 + shoulder, 0.13, 0.91, 0.32, 8.34, 0x706e65);
      if (s % 24 === 0) block(s, side * 10.565 + shoulder, 0.66, 0.04, 0.13, 0.21, side < 0 ? 0xffa22d : 0xf9efcf, 3);
      if (s % 56 === 0 && !tunnelNear(s, 4)) {
        block(s, side * 10.88 + shoulder, 6, 0.17, 12, 0.17, steel);
        block(s, side * 9.38 + shoulder, 12, 3.2, 0.15, 0.18, steel);
        const lamp = track.lanePose(s, side * 8.26 + shoulder);
        lamps.push(lamp.x, lamp.y + 11.75, lamp.z);
        block(s, side * 8.26 + shoulder, 11.86, 1.35, 0.12, 0.53, 0xffd590, 3);
      }
    }
    // The main deck has a continuous underside on elevated stretches.
    if (track.roadHeightAt(s) > 1.1) block(s, 0, -1.0, 21.7, 0.7, 8.6, concrete);
    if (s % 40 === 0) {
      const p = track.lanePose(s, 0);
      if (p.y > 3.4) put(0, p.x, p.y / 2, p.z, 2.3, p.y, 4, p.heading, concrete);
    }
    // A concrete center divider, drainage median and parallel surface streets.
    block(s, -13.4, -0.31, 4.9, 0.32, 8.15, 0x484c35);
    block(s, -29.1, 0.04, 0.42, 0.72, 8.15, 0x898783);
  }
  for (const { start, name } of HOUSTON_EXITS) {
    const s = start + 107;
    block(s, 20.5, 2.3, 0.28, 5, 0.28, steel);
    guide(group, track.lanePose(s - 1, 16), 'EXIT', name, 'LOCAL ACCESS', true);
  }
  put(0, 0, -0.65, 0, 14500, 1, 14500, 0, 0x434337);
  // Crossings and rising curved flyovers, on piers outside the traffic lanes.
  const ramps = [];
  for (const station of [track.length - 920, ...track.sections.slice(1).map((section) => section.start - 760)]) {
    const p = track.lanePose(station, 0);
    for (const tier of [0, 1]) {
      const yaw = p.heading + (tier ? -0.91 : 1.29);
      for (let i = -23; i <= 23; i++) {
        const t = i * 10,
          angle = yaw + t / 420;
        const x = p.x + 420 * (Math.cos(yaw) - Math.cos(angle));
        const z = p.z + 420 * (Math.sin(angle) - Math.sin(yaw));
        const y = p.y + 9 + tier * 6 + t * 0.014;
        ramps.push([x, z]);
        put(0, x, y, z, 13, 1.35, 10.44, angle, concrete, -0.014);
        for (const side of [-1, 1])
          put(0, x + side * 6.3 * Math.cos(angle), y + 1, z - side * 6.3 * Math.sin(angle), 0.42, 0.9, 10.4, angle, concrete, -0.014);
        if (i % 4 === 0 && track.project(x, z).distance > 35) {
          put(0, x, y / 2, z, 2.7, y, 3, angle, concrete);
          put(0, x, y - 1.7, z, 10, 2, 3, angle, concrete);
        }
      }
    }
  }
  // Local cross streets use prestressed girders and separate deck parapets.
  // Keep supports beyond both the through lanes and ramp envelope.
  const crossings = [13200];
  for (let s = 440; s < track.length; s += 730) {
    if (Math.abs(s - 13200) > 360 && !tunnelNear(s, 25)) crossings.push(s);
  }
  for (const station of assets.has('concrete-overpass') ? [] : crossings) {
    const p = track.lanePose(station);
    const yaw = p.heading + Math.PI/2 + .16*Math.sin(station);
    function span(x,y,z,w,h,d,color,style=0) {
      put(style,p.x+x*Math.cos(yaw)+z*Math.sin(yaw),p.y+y,p.z-x*Math.sin(yaw)+z*Math.cos(yaw),w,h,d,yaw,color);
    }
    span(0,7.9,0,14,.65,132,0x999688);
    for (const x of [-6,-3,0,3,6]) {
      span(x,7,0,.48,1.24,130,0x635e54);
      span(x,6.48,0,1.16,.24,130,0x898579);
    }
    const rightPier = 14 + Math.max(exitWidthAt(station-12),exitWidthAt(station),exitWidthAt(station+12));
    for(const z of [-51,-rightPier,13.5,33,48]){
      span(0,5.8,z,14,1.06,2,concrete);
      for(const x of [-4,4]) span(x,1.9,z,1.6,7.4,1.6,concrete);
    }
    for(const x of [-6.9,6.9]) {
      span(x,8.61,0,.32,.94,132,0xb7b0a0);
      for(let z=-64;z<=64;z+=4) span(x,9.58,z,.075,1.16,.075,steel);
      for(const y of [9.43,10.11]) span(x,y,0,.09,.09,132,steel);
      for(const z of [-21,21]){
        span(x,12.35,z,.17,8.3,.17,steel);
        span(x,16.45,z,1.45,.17,.48,0xffdda4,3);
      }
    }
    for(const z of [-8,0,8]) span(0,6.33,z,1.3,.11,.38,0xffce87,3);
  }
  const tunnel = createFreewayTunnels(track, block);
  for (const { start } of FREEWAY_TUNNELS) {
    const route = track.sectionAt(start).kind.match(/\d+/)[0];
    guide(group, track.lanePose(start - 1.7, 0), route, 'Lights On', 'TUNNEL', false, 8.6);
  }
  const verge = assets.has('plane-tree') && assets.has('ginkgo-tree') ? null : freewayVerge(track, put);
  if (assets.has('concrete-overpass')) {
    for (const station of crossings) {
      for (const lateral of [-7.4, 0, 7.4]) {
        const position = track.lanePose(station, lateral);
        lamps.push(position.x, position.y + 6.38, position.z);
        block(station, lateral, 6.42, .86, .09, .32, 0xffd4a5, 3);
      }
    }
  }
  const city = planCity(track, { footprints, crossings, ramps });
  const models = freewayModels(track, assets, crossings, city.isBuilt);
  for (const [i, section] of track.sections.entries()) {
    const info = [
      ['610', 'West Loop', 'NORTH'],
      ['10', 'Downtown', 'EAST'],
      ['69', 'Southwest Fwy', 'SOUTH'],
    ][i];
    const stations = [section.start + 110, section.end - 540];
    for (let s=section.start+1220; s<section.end-940; s+=1350) stations.push(s);
    if (i===1) stations.push(13087);
    // Portals carry their own sign, so gantries keep a clear view of them.
    for (const s of stations.filter((station) => !tunnelNear(station, 140))) {
      const support = 11.35 + exitWidthAt(s);
      block(s, support, 4, .31, 9.3, .31, steel);
      block(s, -11.35, 4, .31, 9.3, .31, steel);
      const length = support+11.35;
      const bays = Math.ceil(length/2.5);
      const width = length/bays;
      for (let j=0;j<bays;j++) {
        const x = -11.35+(j+.5)*width;
        const p = track.lanePose(s,x);
        put(0,p.x,p.y+7.54,p.z,.115,Math.hypot(width,2.2),.125,p.heading,steel,0,(j%2?1:-1)*Math.atan(width/2.2));
      }
      for (const y of [6.44,8.64]) block(s, (support-11.35)/2, y, length+.3, .21, .29, steel);

      guide(
        group,
        track.lanePose(s - 0.2, 0),
        ...(s === section.end - 540
          ? [
              ['10', 'Downtown', 'EAST'],
              ['69', 'Southwest Fwy', 'SOUTH'],
              ['610', 'West Loop', 'NORTH'],
            ][i]
          : info),
      );
    }
  }
  const buildings = await createHoustonBuildings(track, city, sky.cloudTexture);
  const empty = {
    update() {},
    forceUpdate() {},
    instanceCounts: () => ({ trunks: 0, cards: 0, plants: 0, visible: 0, scattered: 0 }),
  };
  const terrain = { extent: 8200, heightAt: (x, z) => track.project(x, z).height, surfaceGripAt: () => 1 };
  return {
    sky,
    track,
    road,
    terrain,
    forest: empty,
    vegetation: empty,
    tunnel,
    objects: [sky.mesh, road.mesh, models, ...(verge ? [verge] : []), finish(), lampHalos(lamps), createSideRoads(track), buildings],
    colliders: [],
    lamps,
  };
}

// Short road strips keep the local streets and ramps cheap to cull. The ramps share
// the track's lateral projection with the main road, so their grade stays continuous.
function createSideRoads(track) {
  const group = new T.Group();
  const material = new T.ShaderMaterial({
    uniforms: withShared({ asphalt: { value: surfaceTexture('asphalt.jpg') } }),
    vertexShader: `
      varying vec3 p;
      varying vec2 road;
      attribute float width;
      varying float w;
      void main() {
        p=position; road=uv; w=width;
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      ${LIGHTING_GLSL}
      uniform sampler2D asphalt;
      varying vec3 p;
      varying vec2 road;
      varying float w;
      float line(float at,float width) {
        return 1.-smoothstep(width,width+max(.03,fwidth(road.x)),abs(road.x-at));
      }
      void main() {
        bool ramp=w>=0.;
        vec3 stone=texture2D(asphalt,p.xz*.28).rgb;
        vec3 base=(vec3(.036)+stone*.26)*vec3(1.,.97,.93);
        float mark;
        if(ramp) {
          float edge=line(w-.21,.058);
          float lanes=line(max(.0,w-3.25),.045)*step(2.,mod(road.y,10.))*step(mod(road.y,10.),5.);
          float gore=step(6.6,w)*step(.4,road.x)*step(road.x,w-3.8)
            *step(.83,fract((road.y-road.x*2.)/6.));
          mark=max(edge,max(lanes,gore*.75));
        } else {
          mark=max(line(0.25,.065),line(abs(w)-.25,.065));
          mark=max(mark,line(abs(w)*.5,.062)*step(.50,fract(road.y/11.)));
        }
        base=mix(base,vec3(.63,.60,.51),mark*.92);
        vec3 color=shadeDiffuse(base,vec3(0.,1.,0.),p,.93);
        color+=base * vec3(.42,.24,.1)*uNight * (1.-smoothstep(5.,23.,abs(mod(road.y+28.,56.)-28.)));
        gl_FragColor=finalColor(applyFog(color,p),TAG_WORLD);
      }`,
  });
  function strip(start, end, edges, ramp = false) {
    const positions = [],
      uvs = [],
      widths = [],
      indices = [];
    const rings = Math.ceil((end - start) / 4);
    for (let i = 0; i <= rings; i++) {
      const s = start + ((end - start) * i) / rings;
      const [left, right] = edges(s);
      const width = right - left;
      for (const [edge, across] of [
        [left, 0],
        [right, width],
      ]) {
        const p = track.lanePose(s, edge);
        const y = ramp ? p.y + 0.007 : Math.max(0.05, track.roadHeightAt(s) * 0.15);
        positions.push(p.x, y, p.z);
        uvs.push(across, s);
        widths.push(ramp ? width : -width);
      }
      if (i) {
        const k = i * 2;
        indices.push(k - 2, k - 1, k, k - 1, k + 1, k);
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('width', new T.Float32BufferAttribute(widths, 1));
    geometry.setIndex(indices);
    const mesh = new T.Mesh(geometry, material);
    mesh.layers.enable(LAYER.MIRROR);
    group.add(mesh);
  }
  for (let s = 0; s < track.length; s += 300) {
    const end = Math.min(track.length, s + 300);
    strip(s, end, () => [-30, -16]);
    strip(s, end, (t) => {
      const x = 26 + 4 * Math.sin(t / 260);
      return [x, x + 8.8];
    });
  }
  for (const { start } of HOUSTON_EXITS) strip(start, start + EXIT_LENGTH, (s) => [10.6, 10.6 + exitWidthAt(s)], true);
  return group;
}

import * as T from 'three';
import { createRoad } from './road.js';
import { createSky } from './sky.js';
import { createHoustonTrack } from './houstonTrack.js';
import { scenery } from './roadside.js';
import { LAYER, LIGHTING_GLSL, withShared } from '../render/sharedLighting.js';

function guide(group, pose, route, city, direction) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#006748';
  g.fillRect(0, 0, 1024, 256);
  g.strokeStyle = '#ecf3e6';
  g.lineWidth = 6;
  g.strokeRect(6, 6, 1012, 244);
  g.fillStyle = '#19458b';
  g.beginPath();
  g.roundRect(44, 38, 178, 174, 50);
  g.fill();
  g.fillStyle = '#b92a28';
  g.fillRect(44, 40, 178, 45);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.font = 'bold 22px Arial';
  g.fillText('INTERSTATE', 133, 71);
  g.font = 'bold 77px Arial';
  g.fillText(route, 133, 166);
  g.textAlign = 'left';
  g.font = 'bold 48px Arial';
  g.fillText(direction, 265, 81);
  g.font = 'bold 84px Arial';
  g.fillText(city, 260, 178, 605);
  g.fillText('↑', 899, 155);
  const mesh = new T.Mesh(
    new T.PlaneGeometry(12, 3),
    new T.ShaderMaterial({
      uniforms: withShared({ signTex: { value: new T.CanvasTexture(c) } }),
      vertexShader: `varying vec2 v; varying vec3 p; void main(){v=uv;p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `${LIGHTING_GLSL}
    uniform sampler2D signTex;varying vec2 v;varying vec3 p;
    void main(){vec3 color=pow(texture2D(signTex,v).rgb,vec3(2.2));gl_FragColor=finalColor(applyFog(color*.62,p),TAG_WORLD);}`,
    }),
  );
  mesh.position.set(pose.x, pose.y + 7.55, pose.z);
  mesh.rotation.y = pose.heading + Math.PI;
  mesh.layers.enable(LAYER.MIRROR);
  group.add(mesh);
}

export function createHouston(renderer) {
  const sky = createSky(renderer),
    track = createHoustonTrack(),
    road = createRoad({ track });
  const { group, put, finish } = scenery();
  const concrete = 0x918e84,
    steel = 0x54575b;
  const rand = (i) => {
    const n = Math.sin(i * 114.1) * 43261;
    return n - Math.floor(n);
  };
  function block(s, x, y, w, h, d, col, style = 0) {
    const p = track.lanePose(s, x);
    const pitch = -Math.atan((track.roadHeightAt(s + 2) - track.roadHeightAt(s - 2)) / 4);
    put(style, p.x, p.y + y, p.z, w, h, d, p.heading, col, pitch);
  }
  for (let s = 0; s < track.length; s += 8) {
    for (const side of [-1, 1]) {
      block(s, side * 10.84, 0.39, 0.5, 1.04, 8.34, concrete);
      block(s, side * 10.73, 0.13, 0.91, 0.32, 8.34, 0x706e65);
      if (s % 24 === 0) block(s, side * 10.565, 0.66, 0.04, 0.13, 0.21, side < 0 ? 0xffa22d : 0xf9efcf, 3);
      if (s % 56 === 0) {
        block(s, side * 10.88, 6, 0.17, 12, 0.17, steel);
        block(s, side * 9.38, 12, 3.2, 0.15, 0.18, steel);
        block(s, side * 8.26, 11.86, 1.35, 0.12, 0.53, 0xffd590, 3);
      }
    }
    // Neighbouring carriageway beyond the median.
    block(s, -21.8, -0.64, 21.6, 1.21, 8.85, 0x393a3c);
    block(s, -32, 0.41, 0.52, 1, 8.95, concrete);
    if (s % 48 === 0) {
      for (const side of [-1, 1]) {
        const setback = side * (58 + rand(s + side) * 120);
        const p = track.lanePose(s, setback);
        const height = 17 + 105 * rand(s + side + 12) ** 3;
        const w = 18 + rand(s + 32) * 21;
        const yaw = (Math.round((p.heading * 2) / Math.PI) * Math.PI) / 2;
        const palette = [0x425564, 0x97948a, 0x536f78, 0x796e68];
        const tint = palette[Math.floor(rand(s + side + 23) * 4)];
        const depth = 20 + rand(s + 1) * 21;
        const top = height - 10;
        function tier(y, width, h, d, style = 0, color = steel) {
          put(style, p.x, y, p.z, width, h, d, yaw, color);
        }
        tier(height / 2 - 10, w, height, depth, 1, tint);
        tier(top, w + 0.5, 0.76, depth + 0.5);
        tier(top + 1.9, w * 0.51, 3.4, depth * 0.52);
        if (height > 55) {
          const crown = rand(s + side + 11) > 0.46;
          if (crown) {
            tier(top + 6, w * 0.79, 12, depth * 0.8, 1, tint);
            tier(top + 12, w * 0.8, 0.37, depth * 0.81, 3, side > 0 ? 0x598db5 : 0xdba35f);
            tier(top + 14, w * 0.47, 4, depth * 0.52);
          } else {
            tier(top + 8, 0.32, 16, 0.32);
            tier(top + 16, 0.65, 0.68, 0.65, 3, 0xde2014);
          }
          for (const sign of [-1, 1]) {
            put(
              0,
              p.x + sign * w * 0.432 * Math.cos(yaw),
              height * 0.5 - 9,
              p.z - sign * w * 0.432 * Math.sin(yaw),
              1.15,
              height + 2,
              depth + 0.8,
              yaw,
              steel,
            );
          }
        }
      }
    }
  }
  put(0, 0, -11, 0, 6200, 1, 6200, 0, 0x4a5036);
  // Crossings and rising curved flyovers, on piers outside the traffic lanes.
  for (const station of [164, 830, 1830, 2340, 3070, 3890, 4660, 5190, 6130, 7260, 8500, 9120]) {
    const p = track.lanePose(station, 0);
    for (const tier of [0, 1]) {
      const yaw = p.heading + (tier ? -0.91 : 1.29);
      for (let i = -23; i <= 23; i++) {
        const t = i * 10,
          angle = yaw + t / 420;
        const x = p.x + 420 * (Math.cos(yaw) - Math.cos(angle));
        const z = p.z + 420 * (Math.sin(angle) - Math.sin(yaw));
        const y = p.y + 9 + tier * 6 + t * 0.014;
        put(0, x, y, z, 13, 1.35, 10.44, angle, concrete, -0.014);
        for (const side of [-1, 1])
          put(0, x + side * 6.3 * Math.cos(angle), y + 1, z - side * 6.3 * Math.sin(angle), 0.42, 0.9, 10.4, angle, concrete, -0.014);
        if (i % 4 === 0 && track.project(x, z).distance > 35) {
          put(0, x, (y - 11) / 2, z, 2.7, y + 10, 3, angle, concrete);
          put(0, x, y - 1.7, z, 10, 2, 3, angle, concrete);
        }
      }
    }
  }
  for (const [i, section] of track.sections.entries()) {
    const info = [
      ['610', 'West Loop', 'NORTH'],
      ['10', 'Downtown', 'EAST'],
      ['69', 'Southwest Fwy', 'SOUTH'],
    ][i];
    for (const s of [section.start + 110, section.start + 1220, section.end - 540]) {
      for (const side of [-1, 1]) block(s, side * 11.35, 4, 0.31, 9.3, 0.31, steel);
      for (const y of [6.44, 8.64]) block(s, 0, y, 23, 0.21, 0.29, steel);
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
  const empty = {
    update() {},
    forceUpdate() {},
    instanceCounts: () => ({ trunks: 0, cards: 0, plants: 0, visible: 0, scattered: 0 }),
  };
  const terrain = { extent: 3000, heightAt: (x, z) => track.project(x, z).height, surfaceGripAt: () => 1 };
  return {
    sky,
    track,
    road,
    terrain,
    forest: empty,
    vegetation: empty,
    tunnel: { update: () => 1, tunnelFactorAt: () => 0 },
    objects: [sky.mesh, road.mesh, finish()],
    colliders: [],
  };
}

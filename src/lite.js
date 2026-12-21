import { release } from './ui/release.js';
import { surfaceGripForDistance } from './world/terrainField.js';
// Canvas 2D fallback. Use the same world coordinates, tyre forces and road
// barriers as the WebGL game. Project metres onto a rotating overhead map.
import {HOUSTON_START, createHoustonTrack} from './world/houstonTrack.js';
import {createTraffic} from './game/traffic.js';
import {loadSession,saveSession} from './game/session.js';
import {freewayPanel} from './ui/freewayPanel.js';
import { createTrack } from './world/track.js';
import { createInput } from './game/input.js';
import { createVehicle, resetVehicle, stepVehicle, RECOVERY_SPEED } from './game/vehicle.js';
import { createCollision } from './game/collision.js';
import { createLapTimer } from './ui/lapTimer.js';
import { formatLapTime, sectionLabel } from './ui/format.js';
import { el, button } from './ui/widgets.js';

export function startLite(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable. Try another browser.');
  const freeway=new URLSearchParams(location.search).get('mode')==='houston';
  const session=loadSession();
  const track = freeway?createHoustonTrack():createTrack();
  const collision = createCollision({ track });
  const start = freeway?HOUSTON_START:track.sections.find((section) => section.kind === 'forest').start + 22;
  const pose = track.lanePose(start);
  const car = createVehicle(pose.x, pose.z, pose.heading);
  let traffic=createTraffic(track,start,freeway,freeway?session:undefined);
  let visible=traffic.update(0,car);
  const input = createInput(window);
  const timer = createLapTimer(track.length);
  let running = false,
    elapsed = 0,
    previous = 0;
  let heading = car.heading;
  const root = el('div', { class: 'ui lite', 'data-mode': 'paused' });
  root.append(el('div', {class:'ui-boost-lines', 'aria-hidden':'true'}));
  const status = el('div', { class: 'lite-status' });
  const play = button('Drive in 2D', () => pause(false), { variant: 'is-primary', hint: 'Enter' });
  const menu = el(
    'div',
    { class: 'ui-panel lite-menu' },
    el('div', { class: 'ui-brand', text: 'Golden Hour' }),
    el('h2', { text: 'Overhead drive' }),
    el('p', { text: 'WebGL 2 is unavailable. You can drive the circuit in 2D with the same steering and brakes.' }),
    el('p', { text: 'For 3D in Chrome, enable graphics acceleration under Settings → System, then relaunch Chrome.' }),
    play,
    button(freeway?'Alpine circuit':'Houston freeway',()=>{
      const url=new URL(location.href);
      if(freeway)url.searchParams.delete('mode');else url.searchParams.set('mode','houston');
      location.assign(url.href);
    }),
    button('Retry 3D', () => location.reload()),
    el('small', { text: 'WASD or arrows to drive · R to reset · Esc to pause' }),
  );
  const releaseNotes = el('details', {class:'lite-release'},
    el('summary',{text:'What’s new · ' + release.version}),
    el('ul',{}, release.notes.map(text=>el('li',{text}))));
  menu.insertBefore(releaseNotes,play);
  try {
    releaseNotes.open = localStorage.getItem('drive.release') !== release.version;
    if (releaseNotes.open) localStorage.setItem('drive.release', release.version);
  } catch { releaseNotes.open = true; }
  if(freeway){
    const panel=freewayPanel(session,next=>{
      if(session.density!==next.density||session.pace!==next.pace)traffic=createTraffic(track,track.project(car.x,car.z).s,true,next);
      Object.assign(session,next);
      saveSession(next);
      visible=traffic.update(0,car);
      resize();
      pause(false);
    });
    menu.append(panel.element);
  }
  const tools = el(
    'div',
    { class: 'ui-drive-tools' },
    button('Reset', () => reset()),
    button('Pause', () => pause(true)),
  );
  function pedal(code, text) {
    const b = el('button', { type: 'button', text });
    b.onpointerdown = (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      input.touch(code, true);
    };
    b.onlostpointercapture = () => input.touch(code, false);
    return b;
  }
  const pedals = el(
    'div',
    { class: 'ui-pedals' },
    el('div', {}, pedal('KeyA', '←'), pedal('KeyD', '→')),
    el('div', {}, pedal('KeyS', 'Brake'), pedal('KeyW', 'Gas')),
  );
  root.append(status, tools, pedals, menu);
  document.body.append(root);
  document.getElementById('loading').remove();
  function pause(value) {
    running = !value;
    root.dataset.mode = running ? 'driving' : 'paused';
    menu.hidden = running;
    status.hidden = !running;
    input.reset();
    previous = performance.now();
    if (value) {
      play.querySelector('.ui-button-label').textContent = 'Resume';
      play.focus();
    }
  }
  function reset(speed = RECOVERY_SPEED) {
    const p = track.lanePose(track.project(car.x, car.z).s);
    resetVehicle(car, p.x, p.z, p.heading, speed);
    heading = p.heading;
    collision.reset();
    traffic.crash();
    visible=traffic.update(0,car);
    input.reset();
  }
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'Escape') pause(running);
    if (e.code === 'Enter' && !running && e.target === document.body) pause(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running) pause(true);
  });
  function draw(s) {
    const w = canvas.width,
      h = canvas.height;
    const zoom = Math.min(w / (freeway?33:23), h / (freeway?67:42)) / (1 + Math.min(1, Math.abs(car.speed) / 50) * 0.5);
    const kind = track.sectionAt(s).kind;
    const night=freeway&&(session.hour<6.5||session.hour>=19);
    ctx.fillStyle = freeway?(night?'#101627':'#615f5a'):kind === 'tunnel' ? '#17191d' : kind === 'lakeside' ? '#355c63' : '#38432d';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h * 0.69);
    ctx.scale(zoom, zoom);
    ctx.rotate(heading);
    ctx.translate(-car.x, -car.z);
    const reach = Math.ceil(Math.hypot(w, h) / zoom);
    const path = new Path2D();
    const from = Math.floor((s - reach) / 2) * 2;
    for (let i = from; i <= s + reach; i += 2) {
      const p = track.pointAt(i);
      path.lineTo(p.x, p.z);
      if (!freeway && i % 4 === 0 && kind !== 'tunnel') {
        for (const sign of [-1, 1]) {
          const seed = Math.sin(i * 348.2 + sign);
          const tree = track.lanePose(i, sign * (track.halfWidth + 5 + seed * 1.8));
          for (const [dx, dz, r, color] of [
            [1.5, 2, 3.7, '#131a1980'],
            [0, 0, 3.5, '#1e3128'],
            [-0.4, -0.4, 2.9, '#344e32'],
            [-1, -1, 2, '#566337'],
          ]) {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(tree.x + dx, tree.z + dz, r + seed * 0.45, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
    if (freeway) {
      const ramp = new Path2D();
      for (let i=from;i<=s+reach;i+=2) {
        const p=track.lanePose(i, track.boundsAt(i).right);
        ramp.lineTo(p.x,p.z);
      }
      for(let i=Math.floor((s+reach-from)/2)*2+from;i>=from;i-=2) {
        const p=track.lanePose(i,track.halfWidth-.08);
        ramp.lineTo(p.x,p.z);
      }
      ramp.closePath();
      ctx.fillStyle=night?'#19202c':'#35383b';
      ctx.fill(ramp);
    }
    const width = track.halfWidth * 2;
    ctx.lineJoin = 'round';
    for (const [size, color] of [
      [width + 2.4, '#887f69'],
      [width + 2, '#524f43'],
      [width, '#282a2d'],
      [width - 0.55, '#c1bba7'],
      [width - 0.84, night?'#19202c':'#35383b'],
      [0.13, '#d9d3ba'],
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      if (size === 0.13) {
        ctx.setLineDash([3, 5]);
        ctx.lineDashOffset = from;
      }
      if(freeway && size===.13){
        for(const x of [-5.55,-1.85,1.85,5.55]){
          const lane=new Path2D();
          for(let i=from;i<=s+reach;i+=2){
            const p=track.lanePose(i,x);
            lane.lineTo(p.x,p.z);
          }
          ctx.stroke(lane);
        }
      }else ctx.stroke(path);
    }
    for(const other of visible){
      ctx.save();
      ctx.translate(other.x,other.z);
      ctx.rotate(-other.heading);
      rect(-.91,-2.2,1.82,4.4,.36,['#b54632','#aab8be','#437ea8','#bdaf99'][other.id%4]);
      rect(-.8,-1.26,1.6,2.56,.36,'#1b2835');
      rect(-.66,-.6,1.32,1.47,.18,'#74818f');
      rect(-.75,1.93,1.5,.15,.03,other.braking?'#ff3622':'#9c1616');
      ctx.restore();
    }
    ctx.translate(car.x, car.z);
    ctx.rotate(-car.heading);
    function rect(x, y, w, h, r, c) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fill();
    }
    rect(-0.78, -2, 2, 4.65, 0.5, '#12141588');
    rect(-0.99, -2.24, 1.98, 4.48, 0.53, '#d49c52');
    rect(-0.91, -2.21, 1.82, 4.26, 0.46, '#ffce79');
    rect(-0.82, -1.12, 1.64, 2.69, 0.44, '#182631');
    rect(-0.63, -0.42, 1.26, 1.24, 0.23, '#ffbd5d');
    rect(-0.95, 1.51, 1.9, 0.18, 0.06, '#16191c');
    rect(-0.8, 1.94, 1.6, 0.13, 0.06, car.brake ? '#ff4734' : '#992d23');
    for (const x of [-0.8, 0.43]) rect(x, -2, 0.37, 0.22, 0.1, '#fffbe8');
    ctx.restore();
    if(freeway&&session.sky!=='clear'){
      ctx.fillStyle=session.sky==='mist'?'#9ab3d42b':'#ffbd651a';
      ctx.fillRect(0,0,w,h);
    }
  }
  function resize() {
    const ratio = Math.min(devicePixelRatio, 1.5);
    canvas.width = innerWidth * ratio;
    canvas.height = innerHeight * ratio;
    draw(track.project(car.x, car.z).s);
  }
  window.addEventListener('resize', resize);
  resize();
  play.focus();
  let heldStart=false;
  function tick(now) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
    previous = now;
    const pressed = input.takePressed();
    const down=navigator.getGamepads?.().some(p=>p?.buttons[9]?.pressed);
    if(down&&!heldStart)pause(running);
    heldStart=down;
    if (!running) return;
    if (pressed.includes('KeyR')) reset();
    const near = track.project(car.x, car.z);
    const bound = track.boundsAt(near.s);
    const grip = freeway && near.lateral >= -bound.left && near.lateral <= bound.right
      ? 1 : surfaceGripForDistance(near.distance, track.halfWidth);
    stepVehicle(car, input.controls(dt, car.speed), dt, grip, {tarmacGrip:freeway ? 1 : 1.09});
    root.classList.toggle('is-boosting',car.boostActive);
    visible=traffic.update(dt,car);
    if(collision.step(car, dt,visible).length)traffic.crash();
    const point = track.project(car.x, car.z);
    const range = track.boundsAt(point.s);
    if (point.lateral > range.right + 3 || point.lateral < -range.left - 3) reset();
    const turn = car.heading - heading;
    heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-8 * dt));
    elapsed += dt;
    timer.update((point.s - start + track.length) % track.length, elapsed);
    const lap = timer.state(elapsed);
    status.textContent =
      sectionLabel(track.sectionAt(point.s).kind) +
      '  ·  ' +
      Math.round(Math.abs(car.speed) / .44704) +
      ' mph\nLap ' +
      lap.lap +
      '   ' +
      formatLapTime(lap.current)+'  ·  '+traffic.score().points+' pts';
    draw(point.s);
  }
  requestAnimationFrame(tick);
}

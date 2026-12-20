// Canvas 2D fallback. Use the same world coordinates, tyre forces and road
// barriers as the WebGL game. Project metres onto a rotating overhead map.
import { createTrack } from './world/track.js';
import { createInput } from './game/input.js';
import { createVehicle, resetVehicle, stepVehicle } from './game/vehicle.js';
import { createCollision } from './game/collision.js';
import { createLapTimer } from './ui/lapTimer.js';
import { formatLapTime, sectionLabel } from './ui/format.js';
import { el, button } from './ui/widgets.js';

export function startLite(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable. Try another browser.');
  const track = createTrack();
  const collision = createCollision({ track });
  const start = track.sections.find((section) => section.kind === 'forest').start + 22;
  const pose = track.lanePose(start);
  const car = createVehicle(pose.x, pose.z, pose.heading);
  const input = createInput(window);
  const timer = createLapTimer(track.length);
  let running = false,
    elapsed = 0,
    previous = 0;
  let heading = car.heading;
  const root = el('div', { class: 'ui lite', 'data-mode': 'paused' });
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
    button('Retry 3D', () => location.reload()),
    el('small', { text: 'WASD or arrows to drive · R to reset · Esc to pause' }),
  );
  const tools = el(
    'div',
    { class: 'ui-drive-tools' },
    button('Reset', reset),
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
  function reset() {
    const p = track.lanePose(track.project(car.x, car.z).s);
    resetVehicle(car, p.x, p.z, p.heading);
    heading = p.heading;
    collision.reset();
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
    const zoom = Math.min(w / 23, h / 42) / (1 + Math.min(1, Math.abs(car.speed) / 50) * 0.5);
    const kind = track.sectionAt(s).kind;
    ctx.fillStyle = kind === 'tunnel' ? '#17191d' : kind === 'lakeside' ? '#355c63' : '#38432d';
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
      if (i % 4 === 0 && kind !== 'tunnel') {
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
    const width = track.halfWidth * 2;
    ctx.lineJoin = 'round';
    for (const [size, color] of [
      [width + 2.4, '#887f69'],
      [width + 2, '#524f43'],
      [width, '#282a2d'],
      [width - 0.55, '#c1bba7'],
      [width - 0.84, '#35383b'],
      [0.13, '#d9d3ba'],
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      if (size === 0.13) {
        ctx.setLineDash([3, 5]);
        ctx.lineDashOffset = from;
      }
      ctx.stroke(path);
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
  function tick(now) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
    previous = now;
    const pressed = input.takePressed();
    if (!running) return;
    if (pressed.includes('KeyR')) reset();
    const near = track.project(car.x, car.z);
    stepVehicle(car, input.controls(dt, car.speed), dt, near.distance > track.halfWidth ? 0.55 : 1);
    collision.step(car, dt);
    const point = track.project(car.x, car.z);
    if (point.distance > track.halfWidth + 3) reset();
    const turn = car.heading - heading;
    heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-8 * dt));
    elapsed += dt;
    timer.update((point.s - start + track.length) % track.length, elapsed);
    const lap = timer.state(elapsed);
    status.textContent =
      sectionLabel(track.sectionAt(point.s).kind) +
      '  ·  ' +
      Math.round(Math.abs(car.speed) * 3.6) +
      ' km/h\nLap ' +
      lap.lap +
      '   ' +
      formatLapTime(lap.current);
    draw(point.s);
  }
  requestAnimationFrame(tick);
}

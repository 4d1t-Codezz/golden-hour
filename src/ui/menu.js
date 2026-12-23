import { createRoomPanel } from './roomPanel.js';
import { release } from './release.js';
// Game UI shell: loading screen, title and pause menus, settings, controls, credits, garage,
// damage report, toasts and the driving HUD. main.js owns the game; this module only reports
// what the player asked for through callbacks and shows what main.js pushes in.
import {freewayPanel} from './freewayPanel.js';
import { createHud } from './hud.js';
import { createMusicCard } from './musicCard.js';
import { createSettingsPanel } from './settings.js';
import { createGaragePanel } from './garage.js';
import { createDamageReport } from './damagePanel.js';
import { damageToastText, severityTone } from './format.js';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from './settingsStore.js';
import { button, el } from './widgets.js';
import { CAR_MODELS, LICENCE_URLS } from '../world/carModels.js';

export const GAME_TITLE = 'Golden Hour';

const TOAST_MS = 4000;
const MAX_TOASTS = 3;
// Gamepad auto-repeat: first repeat after the delay, then at the interval, like a keyboard.
const PAD_REPEAT_DELAY = 380;
const PAD_REPEAT_INTERVAL = 130;
const PAD_STICK_THRESHOLD = 0.55;
// Pixels: centres closer than this along the cross axis count as one row of controls.
const ROW_TOLERANCE = 14;
// Screens that leave the top right corner free for the music card.
const MUSIC_SCREENS = new Set(['title', 'pause']);
const MUSIC_KEYS = { KeyM: 'toggle', KeyN: 'next', KeyB: 'previous' };
const PAD = { a: 0, b: 1, select: 8, start: 9, up: 12, down: 13, left: 14, right: 15 };

const FOCUSABLE = 'button:not([disabled]), input:not([type="color"]):not([disabled]), select, [tabindex="0"]';

const DRIVING_KEYS = [
  ['Throttle', 'W', '↑'],
  ['Brake / reverse', 'S', '↓'],
  ['Steer', 'A D', '← →'],
  ['Handbrake', 'Space'],
  ['Boost', 'Shift'],
  ['Rejoin freeway and repair', 'R'],
  ['Change camera', 'C'],
  ['Pause', 'Esc'],
  ['Damage report', 'Tab'],
  ['Hide / show HUD', 'H'],
  ['Music: play / pause', 'M'],
  ['Music: next / previous song', 'N', 'B'],
  ['Performance stats', 'F3'],
  ['Quality tier', '1 – 4'],
];
// Driving rows mirror src/game/input.js; menu rows mirror PAD below.
const PAD_KEYS = [
  ['Steer', 'Left stick'],
  ['Throttle', 'RT'],
  ['Brake / reverse', 'LT'],
  ['Handbrake', 'A'],
  ['Boost', 'RB'],
  ['Rejoin freeway and repair', 'B'],
  ['Change camera', 'Y'],
  ['Pause', 'Start'],
  ['Damage report', 'View'],
  ['Music: play / pause', 'D-pad ↑'],
  ['Music: next / previous song', 'D-pad →', '←'],
  ['Menus: move / select / back', 'D-pad', 'A', 'B'],
];

const keyCaps = (keys) => keys.map((key) => el('kbd', { text: key }));

const externalLink = (href, text) => el('a', { href, target: '_blank', rel: 'noopener', text });

/** The sources of the garage's borrowed car models, as entries for the credits list. */
const carCredits = () =>
  Object.values(CAR_MODELS).filter(({ credit }) => credit).flatMap(({ label, credit }) => [
    el('dt', { text: label }),
    el('dd', {}, externalLink(credit.url, credit.title), ` by ${credit.author}. ${credit.changes} `, externalLink(LICENCE_URLS[credit.licence], credit.licence)),
  ]);

/** Names the source of the car on show, on the title screen and in the garage. */
function showModelCredit(model) {
  const { credit } = CAR_MODELS[model];
  const line = credit ? ['Adapted from ', externalLink(credit.url, credit.title), ` by ${credit.author}, `, externalLink(LICENCE_URLS[credit.licence], credit.licence)] : [];
  document.querySelector('.credit')?.replaceChildren(...line);
}

function keyTable(title, rows) {
  return el(
    'div',
    { class: 'ui-group' },
    el('h3', { class: 'ui-group-title', text: title }),
    el(
      'dl',
      { class: 'ui-keys' },
      rows.flatMap(([action, ...keys]) => [el('dt', { text: action }), el('dd', {}, keyCaps(keys))]),
    ),
  );
}

/**
 * @param {object} options
 * @param {HTMLElement} [options.root=document.body]
 * @param {Storage} [options.storage=localStorage]
 * @param {() => Array} [options.getDamageReport] fresh damage.report() whenever a report is shown
 * @param {(rolling:boolean) => void} [options.onDrive] title menu "Drive" (call audio.start() here: it is a user gesture)
 * @param {() => void} [options.onResume]
 * @param {() => void} [options.onResetCar]
 * @param {() => void} [options.onRepairCar]
 * @param {() => void} [options.onQuitToMenu]
 * @param {(settings: object, key: string) => void} [options.onSettingsChange]
 * @param {(livery: object) => void} [options.onLiveryChange]
 * @param {object} options.music the music player (music/musicPlayer.js)
 * @param {() => void} [options.onEnterGarage]
 * @param {() => void} [options.onExitGarage]
 * @param {(mode: string, screen: string|null) => void} [options.onModeChange]
 */
export function createUI(options = {}) {
  const {
    root: host = document.body,
    storage = globalThis.localStorage,
    getDamageReport = () => [],
    music,
  } = options;
  const call = (name, ...args) => options[name]?.(...args);

  let settings = loadSettings(storage);
  let mode = 'loading';
  const stack = [];
  const lastFocus = new Map();

  const root = el('div', { class: 'ui', 'data-mode': 'loading' });

  root.append(el('div',{class:'ui-boost-lines','aria-hidden':'true'}));

  // ---- Loading -------------------------------------------------------------------------------
  // index.html ships the same markup statically so it paints before any module has loaded.
  const loading =
    document.getElementById('loading') ??
    el(
      'div',
      { id: 'loading', class: 'ui-loading' },
      el(
        'div',
        { class: 'ui-loading-inner' },
        el('div', { class: 'ui-brand', text: GAME_TITLE }),
        el('div', { class: 'ui-progress' }, el('div', { class: 'ui-progress-fill' })),
        el('div', { class: 'ui-loading-label', text: 'Starting' }),
      ),
    );
  const progressFill = loading.querySelector('.ui-progress-fill');
  const progressLabel = loading.querySelector('.ui-loading-label');
  root.append(loading);

  // ---- HUD and toasts ------------------------------------------------------------------------
  const hud = createHud(root, { onTierChange: (key) => setSetting('quality', key) });
  hud.setUnits(settings.units);
  hud.setTier(settings.quality);
  hud.setStatsVisible(settings.showStats);
  let hudWanted = true;
  const toasts = el('div', { class: 'ui-toasts', role: 'status', 'aria-live': 'polite' });
  root.append(toasts);
  const toolbar = el('div', {class: 'ui-drive-tools'},
    button('Camera', event => { event.currentTarget.blur(); call('onCamera'); }, {hint: 'C'}),
    button('Pause', () => open('pause'), {hint: 'Esc'}));
  function pedal(label, code) {
    const control = el('button', {type:'button', text:label, 'data-code':code});
    control.addEventListener('pointerdown', event => {
      event.preventDefault();
      control.setPointerCapture(event.pointerId);
      call('onTouch', code, true);
    });
    control.addEventListener('lostpointercapture', () => call('onTouch', code, false));
    return control;
  }
  const pedals = el('div', {class:'ui-pedals'},
    el('div', {}, pedal('←','KeyA'), pedal('→','KeyD')),
    el('div', {}, pedal('Boost','ShiftLeft'), pedal('Brake','KeyS'), pedal('Gas','KeyW')));
  const musicCard = createMusicCard({
    player: music,
    onSource: (source) => setSetting('music', source),
    onToast: (message) => toast(message),
  });
  root.append(el('div', { class: 'ui-corner' }, musicCard.element, toolbar), pedals);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && mode === 'driving') open('pause');
  });

  function toast(message, { tone = 'info' } = {}) {
    const node = el('div', { class: 'ui-toast', 'data-tone': tone }, el('span', { text: message }));
    toasts.append(node);
    while (toasts.children.length > MAX_TOASTS) toasts.firstElementChild.remove();
    // Two frames so the entry transition starts from the initial style.
    requestAnimationFrame(() => requestAnimationFrame(() => node.classList.add('is-in')));
    setTimeout(() => {
      node.classList.remove('is-in');
      node.addEventListener('transitionend', () => node.remove(), { once: true });
      setTimeout(() => node.remove(), 400);
    }, TOAST_MS);
  }

  // ---- Screens -----------------------------------------------------------------------------
  const screens = {};
  function screen(name, className, ...children) {
    const node = el('section', { class: `ui-screen ${className}`, 'data-screen': name, 'aria-hidden': 'true' }, ...children);
    screens[name] = node;
    root.append(node);
    return node;
  }

  const header = (title, subtitle) =>
    el(
      'header',
      { class: 'ui-head' },
      el(
        'button',
        { type: 'button', class: 'ui-back', 'aria-label': 'Back', onclick: () => back() },
        el('span', { 'aria-hidden': 'true', text: '‹' }),
      ),
      el('div', {}, el('h2', { text: title }), subtitle ? el('p', { text: subtitle }) : null),
      el('span', { class: 'ui-head-hint' }, el('kbd', { text: 'Esc' }), ' Back'),
    );

  let freewayRuns;
  let bestRuns = [];
  {
    const panel=freewayPanel(options.session,next=>{
      call('onFreeway',next);
      back();
    });
    screen('freeway','is-center',el('div',{class:'ui-panel'},header('Houston freeway','West Loop · I-10 · I-69'),el('div',{class:'ui-scroll'},panel.element)));
    screens.freeway.resetPanel=panel.reset;
    freewayRuns=panel.setRuns;
  }
  let visited;
  try { visited = storage?.getItem('drive.release'); } catch {}
  const releaseButton = () => button('What’s new', () => open('release'), { hint: release.version });
  screen('release', 'is-center', el('div',{class:'ui-panel ui-release'},
    header(release.title, 'Update ' + release.version),
    el('ul', {}, release.notes.map(text => el('li', {text}))),
    button('Continue', back, {variant:'is-primary'})));
  const roomPanel = createRoomPanel({
    create: () => call('onRoomConnect', ''),
    join: code => call('onRoomConnect', code),
    leave: () => call('onRoomLeave'),
  });
  if (roomPanel) screen('room', 'is-center', el('div',{class:'ui-panel ui-room'},
    header('Multiplayer', 'Houston freeway · up to 6 drivers'), roomPanel.element));
  const roomButton = () => button('Multiplayer', () => open('room'), {hint:'Private rooms'});
  const setupButton=()=>button('Freeway setup',()=>{screens.freeway.resetPanel();open('freeway')},{hint:'Time & traffic'});
  // Title
  screen(
    'title',
    'is-title',
    el(
      'div',
      { class: 'ui-title' },
      el('div', { class: 'ui-brand', text: GAME_TITLE }),
      el('p', { class: 'ui-tagline', text: 'Houston   /   I-10 • I-610 • I-69' }),
      el(
        'nav',
        { class: 'ui-menu', 'aria-label': 'Main menu' },
        button('Drive', () => drive(), { variant: 'is-primary', hint: 'Enter' }),
        button('Rolling start', () => drive(true)),
        setupButton(),
        roomPanel ? roomButton() : null,
        button('Garage', () => open('garage')),
        button('Settings', () => open('settings')),
        button('Help & updates', () => open('help'), {hint:'Controls and credits'}),
      ),
    ),
  );

  screen('help', 'is-center', el('div',{class:'ui-panel'},header('Help & updates'),
    el('nav',{class:'ui-menu'},button('Controls',()=>open('controls')),releaseButton(),button('Credits',()=>open('credits')))));

  // Pause: menu on the left, the live damage report on the right.
  const pauseReport = createDamageReport({ onRepair: () => repair() });
  screen(
    'pause',
    'is-pause',
    el(
      'div',
      { class: 'ui-panel ui-pause-menu' },
      el('h2', { class: 'ui-pause-title', text: 'Paused' }),
      el(
        'nav',
        { class: 'ui-menu', 'aria-label': 'Pause menu' },
        button('Resume', () => resume(), { variant: 'is-primary', hint: 'Esc' }),
        setupButton(),
        button('Rejoin and repair', () => {
          call('onResetCar');
          resume();
        }, { hint: 'R' }),
        roomPanel ? roomButton() : null,
        button('Garage', () => open('garage')),
        button('Settings', () => open('settings')),
        button('Controls', () => open('controls')),
        button('Quit to menu', () => quitToMenu()),
      ),
    ),
    el('div', { class: 'ui-panel ui-pause-report' }, pauseReport.element),
  );

  // Damage report on its own (Tab while driving).
  const soloReport = createDamageReport({ onRepair: () => repair() });
  screen('damage', 'is-center', el('div', { class: 'ui-panel ui-panel-wide' }, header('Damage', 'Where the car is hurt and how to fix it'), el('div', { class: 'ui-scroll' }, soloReport.element)));

  // Settings
  const settingsPanel = createSettingsPanel({ settings, musicSources: music.available, onChange: (key, value) => setSetting(key, value) });
  screen(
    'settings',
    'is-center',
    el(
      'div',
      { class: 'ui-panel' },
      header('Settings'),
      el('div', { class: 'ui-scroll' }, settingsPanel.element),
      el(
        'footer',
        { class: 'ui-foot' },
        button('Restore defaults', () => {
          for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) setSetting(key, value);
          toast('Settings restored to defaults');
        }),
      ),
    ),
  );

  screen(
    'controls',
    'is-center',
    el('div', { class: 'ui-panel' }, header('Controls'), el('div', { class: 'ui-scroll ui-controls' }, keyTable('Keyboard', DRIVING_KEYS), keyTable('Gamepad', PAD_KEYS))),
  );

  screen(
    'credits',
    'is-center',
    el(
      'div',
      { class: 'ui-panel' },
      header('Credits'),
      el(
        'div',
        { class: 'ui-scroll ui-credits' },
        el('p', { class: 'ui-credits-lead', text: 'Golden Hour combines generated scenery with mapped Houston buildings and licensed 3D cars.' }),
        el(
          'dl',
          {},
          carCredits(),
          el('dt', { text: 'Traffic' }),
          el('dd', {},
            el('a', { href: 'https://sketchfab.com/3d-models/2025-honda-cr-v-15-vtec-turbo-cvt-91c6673859444597bf006a0ef8570005', target: '_blank', rel: 'noopener', text: 'Honda CR-V' }), ' by Palma123 JAAT, ',
            el('a', { href: 'https://sketchfab.com/3d-models/tesla-m3-model-3a602469d7874d1397efa67182198705', target: '_blank', rel: 'noopener', text: 'Tesla Model 3' }), ' by wintrez, ',
            el('a', { href: 'https://sketchfab.com/3d-models/bmw-m4-competition-m-package-5c0a2dafb1ad408d9fc9eeef9aee531b', target: '_blank', rel: 'noopener', text: 'BMW M4' }), ' by SRT Performance. Adapted for the game, CC BY 4.0.',
          ),
          el('dt', { text: 'Houston roads' }),
          el('dd', {}, el('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener', text: '© OpenStreetMap contributors' }), ' under ODbL.'),
          el('dt', { text: 'Houston buildings' }),
          el('dd', { text: 'City of Houston, Houston-Galveston Area Council and Harris County GIS.' }),
          el('dt', { text: 'Surfaces, sky and trees' }),
          el('dd', {}, 'Photos and tree models from ', el('a', { href: 'https://polyhaven.com', target: '_blank', rel: 'noopener', text: 'Poly Haven' }), ' (CC0).'),
          el('dt', { text: 'Rendering' }),
          el('dd', {}, el('a', { href: 'https://threejs.org', target: '_blank', rel: 'noopener', text: 'three.js' }), ' (MIT licence)'),
          el('dt', { text: 'Typeface' }),
          el('dd', { text: 'Your system’s interface font' }),
        ),
      ),
    ),
  );

  // Garage: the editor panel docks right so the car stays visible; drag the rest to orbit.
  const garageView = { yaw: 0, pitch: 0, zoom: 1 };
  const garagePanel = createGaragePanel({
    storage,
    onModel: (model) => {
      showModelCredit(model);
      call('onModel', model);
    },
    onChange: (livery) => call('onLiveryChange', livery),
    onToast: (message) => toast(message),
  });
  showModelCredit(garagePanel.model);
  const garageStage = el(
    'div',
    { class: 'ui-garage-stage', 'aria-hidden': 'true' },
    el('span', { class: 'ui-garage-hint', text: 'Drag to turn the car · Scroll to zoom' }),
  );
  screen(
    'garage',
    'is-garage',
    garageStage,
    el('div', { class: 'ui-panel ui-garage-panel' }, header('Garage', 'Car & livery'), garagePanel.element),
  );
  attachOrbit(garageStage, garageView);

  host.append(root);
  musicCard.element.hidden = true;
  music.select(settings.music);

  // ---- Navigation --------------------------------------------------------------------------
  const topScreen = () => stack[stack.length - 1] ?? null;

  function setMode(next) {
    mode = next;
    root.dataset.mode = next;
  }

  /** Everything that lies over the picture while driving, and that H hides. */
  function showOverlay() {
    const active = topScreen();
    toolbar.hidden = mode !== 'driving' || !hudWanted;
    hud.setVisible(mode === 'driving' && hudWanted);
    musicCard.element.hidden = mode === 'loading' || !hudWanted || (active !== null && !MUSIC_SCREENS.has(active));
  }

  function render(focus = true) {
    const active = topScreen();
    for (const [name, node] of Object.entries(screens)) {
      const on = name === active;
      node.classList.toggle('is-active', on);
      node.setAttribute('aria-hidden', on ? 'false' : 'true');
      node.inert = !on;
    }
    root.dataset.screen = active ?? '';
    pedals.hidden = mode !== 'driving';
    showOverlay();
    // The full report repeats what the crash toasts said, and the toasts sit on top of its header.
    if (active === 'pause' || active === 'damage') toasts.replaceChildren();
    if (active === 'pause') pauseReport.render(getDamageReport());
    if (active === 'damage') soloReport.render(getDamageReport());
    if (active && focus) focusScreen(active);
    if (!active && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    call('onModeChange', mode, active);
  }

  function focusScreen(name) {
    // The title advertises "Enter" on Drive, so it always starts there; returning to it with
    // focus left on Garage made Enter reopen the garage instead of driving.
    const remembered = name === 'title' ? null : lastFocus.get(name);
    // Start on the first real control rather than the header's back button (Esc already goes back).
    const first = [...screens[name].querySelectorAll(FOCUSABLE)].find((node) => !node.classList.contains('ui-back'));
    const target = remembered?.isConnected && !remembered.disabled ? remembered : first && preferSelected(first);
    target?.focus({ preventScroll: true });
  }

  function rememberFocus() {
    const name = topScreen();
    if (name && screens[name].contains(document.activeElement)) lastFocus.set(name, document.activeElement);
  }

  function transition(change) {
    const before = topScreen();
    musicCard.close();
    rememberFocus();
    change();
    const after = topScreen();
    if (before === 'garage' && after !== 'garage') call('onExitGarage');
    if (after === 'garage' && before !== 'garage') call('onEnterGarage');
    render();
  }

  function open(name) {
    transition(() => {
      if (mode === 'driving') setMode('paused');
      stack.push(name);
    });
  }

  function back() {
    if (mode === 'loading') return;
    const name = topScreen();
    if (!name || name === 'title') return;
    if (name === 'release') { try { storage?.setItem('drive.release', release.version); } catch {} }
    if (stack.length === 1 && mode === 'paused') return resume();
    transition(() => stack.pop());
  }

  function showMenu(name) {
    transition(() => {
      stack.length = 0;
      if (name === 'title') setMode('title');
      else if (mode === 'driving' || mode === 'loading') setMode('paused');
      stack.push(name);
    });
  }

  function hideMenus() {
    transition(() => {
      stack.length = 0;
      setMode('driving');
    });
  }

  function drive(rolling = false) {
    hideMenus();
    call('onDrive', rolling);
  }

  function resume() {
    hideMenus();
    call('onResume');
  }

  function repair() {
    call('onRepairCar');
    const report = getDamageReport();
    pauseReport.render(report);
    soloReport.render(report);
    hud.setDamage(report);
  }

  function quitToMenu() {
    showMenu('title');
    call('onQuitToMenu');
  }

  // ---- Settings ------------------------------------------------------------------------------
  function setSetting(key, value) {
    const next = sanitizeSettings({ ...settings, [key]: value });
    if (next[key] === settings[key]) return;
    settings = next;
    saveSettings(storage, settings);
    if (key === 'music') music.select(settings.music);
    settingsPanel.refresh(settings);
    hud.setUnits(settings.units);
    freewayRuns(bestRuns, settings.units);
    hud.setTier(settings.quality);
    hud.setStatsVisible(settings.showStats);
    call('onSettingsChange', settings, key);
  }

  function controlMusic(action) {
    if (music.state.status === 'off') toast('Choose your music first: Music, top right');
    else music[action]();
  }

  // ---- Keyboard ------------------------------------------------------------------------------
  // On document in the bubble phase: widgets inside the menus see keys first (and may claim
  // them with preventDefault), and stopping here keeps menu keys away from the game's window
  // listener, which would otherwise steer or reset the car while a menu is open.
  document.addEventListener('keydown', (event) => {
    if (mode === 'loading') return;
    if (mode === 'driving') {
      if (event.code === 'Escape') open('pause');
      else if (event.code === 'Tab') open('damage');
      else if (event.code === 'F3') setSetting('showStats', !settings.showStats);
      else if (MUSIC_KEYS[event.code] && !event.repeat && !event.metaKey && !event.ctrlKey) controlMusic(MUSIC_KEYS[event.code]);
      else return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    event.stopPropagation();
    if (event.defaultPrevented) return;
    const typing = event.target instanceof HTMLInputElement && event.target.type === 'text';
    if (event.code === 'KeyR' && topScreen() === 'pause') {
      call('onResetCar');
      resume();
      event.preventDefault();
    } else if (event.code === 'Escape' || (event.code === 'Backspace' && !typing)) {
      back();
      event.preventDefault();
    } else if (event.code === 'Tab' && topScreen() === 'damage') {
      back();
      event.preventDefault();
    } else if (event.code === 'F3') {
      setSetting('showStats', !settings.showStats);
      event.preventDefault();
    } else if (event.target instanceof HTMLSelectElement && event.key.startsWith('Arrow')) {
      return;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      move(event.key === 'ArrowUp' ? 'up' : 'down');
      event.preventDefault();
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !claimsHorizontalKeys(event.target)) {
      move(event.key === 'ArrowLeft' ? 'left' : 'right');
      event.preventDefault();
    }
  });

  function claimsHorizontalKeys(target) {
    return target instanceof HTMLInputElement && (target.type === 'range' || target.type === 'text');
  }

  function focusables() {
    const name = topScreen();
    if (!name) return [];
    return [...screens[name].querySelectorAll(FOCUSABLE)].filter((node) => node.getClientRects().length > 0);
  }

  /**
   * Row-based spatial focus. Up/Down go to the nearest row in that direction (then the item in
   * it closest horizontally), so a control on the far right of a settings row is never skipped
   * for a nearer-looking one further down. Left/Right stay within the current row.
   */
  function move(direction) {
    const items = focusables();
    if (!items.length) return;
    const current = document.activeElement;
    if (!items.includes(current)) {
      preferSelected(items[0]).focus();
      return;
    }
    const centre = (node) => {
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    };
    const from = centre(current);
    const vertical = direction === 'up' || direction === 'down';
    const sign = direction === 'up' || direction === 'left' ? -1 : 1;
    const candidates = [];
    for (const item of items) {
      if (item === current) continue;
      const to = centre(item);
      const along = sign * (vertical ? to.y - from.y : to.x - from.x);
      const across = Math.abs(vertical ? to.x - from.x : to.y - from.y);
      if (along > ROW_TOLERANCE && (vertical || across < ROW_TOLERANCE)) candidates.push({ item, along, across });
    }
    if (!candidates.length) return;
    const nearestRow = Math.min(...candidates.map((c) => c.along));
    const inRow = vertical ? candidates.filter((c) => c.along <= nearestRow + ROW_TOLERANCE) : candidates;
    const best = inRow.reduce((a, b) => (vertical ? (b.across < a.across ? b : a) : b.along < a.along ? b : a));
    const sameGroup = best.item.parentElement === current.parentElement;
    (sameGroup ? best.item : preferSelected(best.item)).focus();
  }

  /** Entering a segmented control or swatch row lands on its current choice. */
  function preferSelected(item) {
    const group = item.closest('.ui-segmented, .ui-swatches');
    return group?.querySelector('.is-on') ?? item;
  }

  // ---- Gamepad -------------------------------------------------------------------------------
  const padHeld = new Map();
  let padLoop = 0;

  function padPressed(name, isDown, now) {
    if (!isDown) {
      padHeld.delete(name);
      return false;
    }
    const since = padHeld.get(name);
    if (since === undefined) {
      padHeld.set(name, { start: now, last: now });
      return true;
    }
    const repeatable = name === 'up' || name === 'down' || name === 'left' || name === 'right';
    if (repeatable && now - since.start > PAD_REPEAT_DELAY && now - since.last > PAD_REPEAT_INTERVAL) {
      since.last = now;
      return true;
    }
    return false;
  }

  function padHorizontal(direction) {
    const target = document.activeElement;
    if (target instanceof HTMLSelectElement) {
      const next = (target.selectedIndex + (direction === 'left' ? -1 : 1) + target.length) % target.length;
      target.selectedIndex = next;
      target.dispatchEvent(new Event('change', {bubbles:true}));
      return;
    }
    if (target instanceof HTMLInputElement && target.type === 'range') {
      if (direction === 'left') target.stepDown();
      else target.stepUp();
      target.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (target?.closest?.('.ui-segmented')) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: direction === 'left' ? 'ArrowLeft' : 'ArrowRight', bubbles: true }));
      return;
    }
    move(direction);
  }

  function pollPads(now) {
    padLoop = 0;
    const pads = navigator.getGamepads?.() ?? [];
    let connected = false;
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      connected = true;
      const down = (index) => pad.buttons[index]?.pressed;
      const x = pad.axes[0] ?? 0;
      const y = pad.axes[1] ?? 0;
      const state = {
        up: down(PAD.up) || y < -PAD_STICK_THRESHOLD,
        down: down(PAD.down) || y > PAD_STICK_THRESHOLD,
        left: down(PAD.left) || x < -PAD_STICK_THRESHOLD,
        right: down(PAD.right) || x > PAD_STICK_THRESHOLD,
        a: down(PAD.a),
        b: down(PAD.b),
        start: down(PAD.start),
        select: down(PAD.select),
      };
      const pressed = Object.fromEntries(Object.entries(state).map(([name, isDown]) => [name, padPressed(name, isDown, now)]));
      if (mode === 'driving') {
        if (pressed.start) open('pause');
        else if (pressed.select) open('damage');
        // The D-pad alone: the stick steers the car.
        if (padPressed('song', down(PAD.up), now)) controlMusic('toggle');
        else if (padPressed('nextSong', down(PAD.right), now)) controlMusic('next');
        else if (padPressed('previousSong', down(PAD.left), now)) controlMusic('previous');
      } else if (mode !== 'loading') {
        if (pressed.start && mode === 'paused') resume();
        else if (pressed.start && topScreen() === 'title') drive();
        else if (pressed.b) back();
        else if (pressed.select && topScreen() === 'damage') back();
        else if (pressed.a) {
          if (!focusables().includes(document.activeElement)) move('down');
          else document.activeElement.click();
        } else if (pressed.up) move('up');
        else if (pressed.down) move('down');
        else if (pressed.left) padHorizontal('left');
        else if (pressed.right) padHorizontal('right');
      }
      // One pad drives the menus; a second would fight it.
      break;
    }
    if (connected) padLoop = requestAnimationFrame(pollPads);
  }

  if (navigator.getGamepads?.().some(pad=>pad?.connected)) padLoop=requestAnimationFrame(pollPads);
  window.addEventListener('gamepaddisconnected', () => {
    padHeld.clear();
    if(mode==='driving')open('pause');
  });
  window.addEventListener('gamepadconnected', () => {
    toast('Controller connected · Start pauses, B rejoins and repairs');
    if (!padLoop) padLoop = requestAnimationFrame(pollPads);
  });

  // ---- Public API ----------------------------------------------------------------------------
  return {
    /** fraction 0..1 (null keeps the bar where it is), label: short status text. */
    setLoadingProgress(fraction, label) {
      if (fraction != null && progressFill) progressFill.style.transform = `scaleX(${Math.min(1, Math.max(0, fraction))})`;
      loading.setAttribute('aria-valuenow',Math.round(100*fraction));
      const percent=loading.querySelector('.load-percent');
      if(percent)percent.textContent=Math.round(100*fraction)+'%';
      if (label && progressLabel) progressLabel.textContent = label;
    },
    /** Fades the loading screen out and shows `screen` (default: the title menu). */
    finishLoading(next = 'title') {
      loading.classList.add('is-done');
      setTimeout(() => loading.remove(), 600);
      if (next) {
        showMenu(next);
        if (roomPanel && new URLSearchParams(location.search).has('room')) open('room');
        if (visited !== release.version) open('release');
      } else hideMenus();
    },
    showError(message) {
      loading.classList.add('is-error');
      if (progressLabel) progressLabel.textContent = message;
    },
    showMenu,
    updateRoom: state => roomPanel && roomPanel.render(state),
    hideMenus,
    setBoost(active) { root.classList.toggle('is-boosting', active); },
    back,
    toast,
    setBestRuns(runs) {
      bestRuns = runs;
      hud.setBest(runs[0]?.points);
      freewayRuns(runs, settings.units);
    },
    showRun: (run, isBest) => hud.showRun(run, isBest),
    /** Per-frame driving state; see hud.js updateDriving. Ignored while a menu is open. */
    updateHud(state) {
      if (mode === 'driving') hud.updateDriving(state);
    },
    /** Diagnostics snapshot for the F3 panel (the object hud.update has always taken). */
    updateStats: (now, info) => hud.update(now, info),
    /** New damage: refreshes the silhouette and open reports, and toasts each damage event. */
    showDamage(report, events = []) {
      hud.setDamage(report);
      if (topScreen() === 'pause') pauseReport.render(report);
      if (topScreen() === 'damage') soloReport.render(report);
      // One crash damages several zones at once: a single toast names the worst and counts the rest.
      const damaged = events.filter((event) => event.type === 'damage');
      if (damaged.length) {
        const worst = damaged.reduce((a, b) => (b.severity > a.severity ? b : a));
        const more = damaged.length > 1 ? ` · +${damaged.length - 1} more (Tab)` : '';
        toast(damageToastText(worst) + more, { tone: severityTone(worst.severity) });
      }
      for (const event of events) {
        if (event.type !== 'damage' && damageToastText(event)) toast(damageToastText(event));
      }
    },
    toggleHud() {
      hudWanted = !hudWanted;
      showOverlay();
    },
    setSetting,
    /** Where to draw glass behind the music card (a new object after each change), or null. */
    get musicGlass() {
      return musicCard.glass;
    },
    /** True whenever the simulation should be frozen (loading, title, pause and its sub-screens). */
    isPaused: () => mode !== 'driving',
    get mode() {
      return mode;
    },
    get screen() {
      return topScreen();
    },
    get settings() {
      return settings;
    },
    get model() { return garagePanel.model; },
    /** The livery to apply at start-up and after leaving the garage. */
    get livery() {
      return garagePanel.livery;
    },
    /** Orbit offsets for the garage camera: yaw (radians), pitch (radians), zoom (1 = default). */
    garageView,
  };
}

/** Pointer drag and wheel on `surface` turn and zoom the garage camera. */
function attachOrbit(surface, view) {
  let drag = null;
  surface.addEventListener('pointerdown', (event) => {
    drag = { x: event.clientX, y: event.clientY, yaw: view.yaw, pitch: view.pitch };
    surface.setPointerCapture(event.pointerId);
    surface.classList.add('is-dragging');
  });
  surface.addEventListener('pointermove', (event) => {
    if (!drag) return;
    view.yaw = drag.yaw - (event.clientX - drag.x) * 0.008;
    view.pitch = Math.min(0.5, Math.max(-0.15, drag.pitch + (event.clientY - drag.y) * 0.004));
  });
  const end = () => {
    drag = null;
    surface.classList.remove('is-dragging');
  };
  surface.addEventListener('pointerup', end);
  surface.addEventListener('pointercancel', end);
  surface.addEventListener(
    'wheel',
    (event) => {
      view.zoom = Math.min(1.6, Math.max(0.6, view.zoom * Math.exp(event.deltaY * 0.001)));
      event.preventDefault();
    },
    { passive: false },
  );
}

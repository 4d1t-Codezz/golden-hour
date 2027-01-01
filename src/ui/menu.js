import { createRoomPanel } from './roomPanel.js';
import { release } from './release.js';
// Game UI shell: loading screen, title and pause menus, settings, controls, credits, garage,
// damage report, toasts and the driving HUD. main.js owns the game; this module only reports
// what the player asked for through callbacks and shows what main.js pushes in.
import { freewayPanel, freewaySummary } from './freewayPanel.js';
import { createGlass } from './glass.js';
import { createHud } from './hud.js';
import { createFriendTags } from './friendTags.js';
import { icon } from './icons.js';
import { createMusicCard } from './musicCard.js';
import { createSettingsPanel } from './settings.js';
import { createGaragePanel } from './garage.js';
import { createDamageReport, damageSummary } from './damagePanel.js';
import { damageToastText, severityTone } from './format.js';
import { DEFAULT_SETTINGS, loadSettings, sanitizeSettings, saveSettings } from './settingsStore.js';
import { button, el, group } from './widgets.js';
import { createScreenStack, menuHints, nextFocus, tabFocus } from './menuNavigation.js';
import { CAR_MODELS, LICENCE_URLS } from '../world/carModels.js';

// Its text has to come with the game.
const HAND_LICENCE_URL = new URL('../../assets/cockpit/hand.LICENSE.md', import.meta.url).href;

export const GAME_TITLE = 'Golden Hour';

const TOAST_MS = 4000;
const TOAST_LEAVES_MS = 500;
const MAX_TOASTS = 3;
const TOOLS_REST_MS = 4000;
// Gamepad auto-repeat: first repeat after the delay, then at the interval, like a keyboard.
const PAD_REPEAT_DELAY = 380;
const PAD_REPEAT_INTERVAL = 130;
const PAD_STICK_THRESHOLD = 0.55;
// The right stick turns the garage car by this many radians a second when pushed all the way.
const PAD_TURN_SPEED = 2.2;
const PAD_TURN_DEADZONE = 0.15;
// Pixels an arrow key moves a text that has no control to go to.
const SCROLL_STEP = 90;
/** The buttons that matter most are tinted glass, in the colour of the accent (ui.css). */
const ACCENT_TINT = [1, 0.7, 0.36, 0.86];
// On a narrow page the panels lie where the music card is, except on these screens.
const MUSIC_SCREENS = new Set(['title', 'pause']);
const WIDE_PAGE = '(min-width: 861px)';
/** Menus darken the picture a little, less so where the player looks at the car or the weather. */
const SCREEN_SHADE = { garage: 0.12, freeway: 0.3 };
const MUSIC_KEYS = { KeyM: 'toggle', KeyN: 'next', KeyB: 'previous' };
const PAD = { a: 0, b: 1, select: 8, start: 9, up: 12, down: 13, left: 14, right: 15 };
const PAD_TURN_AXIS = 2;

const FOCUSABLE = 'button:enabled, input:enabled:not([type="color"], [type="file"]), a[href], [tabindex="0"]';
/** Controls of which one is chosen; entering them lands on that one. */
const CHOICES = '.ui-segmented, .ui-swatches, .ui-cards';

const DRIVING_KEYS = [
  ['Throttle', 'W', '↑'],
  ['Brake / reverse', 'S', '↓'],
  ['Steer', 'A D', '← →'],
  ['Handbrake', 'Space'],
  ['Boost', 'Shift'],
  ['Rejoin freeway and repair', 'R'],
  ['Catch up with friends online', 'T'],
  ['Change camera', 'C'],
  ['Pause', 'Esc'],
  ['Damage report', 'Tab'],
  ['Hide / show HUD', 'H'],
  ['Music: play / pause', 'M'],
  ['Music: next / previous song', 'N', 'B'],
  ['Performance stats', 'F3'],
  ['Menus: move / select / back', '↑ ↓ ← →', 'Enter', 'Esc'],
  ['Graphics quality', '1 – 4'],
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
  ['Garage: turn the car', 'Right stick'],
];

const keyCaps = (keys) => keys.map((key) => el('kbd', { text: key }));

const externalLink = (href, text) => el('a', { href, target: '_blank', rel: 'noopener', text });

const creditLine = ({ title, author, url, licence, changes }) =>
  el('dd', {}, externalLink(url, title), ` by ${author}. ${changes} `, externalLink(LICENCE_URLS[licence], licence));

/** The sources of the garage's borrowed car models and steering wheels, as entries for the credits list. */
const carCredits = () =>
  Object.values(CAR_MODELS).filter(({ credit }) => credit).flatMap(({ label, credit, wheelCredit }) => [
    el('dt', { text: label }),
    creditLine(credit),
    ...(wheelCredit ? [el('dt', { text: `${label}, ${wheelCredit.parts ?? 'steering wheel'}` }), creditLine(wheelCredit)] : []),
  ]);

/** Names the source of the car on show, on the title screen and in the garage. */
function showModelCredit(model) {
  const { credit } = CAR_MODELS[model];
  const line = credit ? ['Adapted from ', externalLink(credit.url, credit.title), ` by ${credit.author}, `, externalLink(LICENCE_URLS[credit.licence], credit.licence)] : [];
  document.querySelector('.credit')?.replaceChildren(...line);
}

const keyTable = (device, title, rows) =>
  el(
    'div',
    { 'data-keys-of': device },
    group(title, el('dl', { class: 'ui-keys' }, rows.flatMap(([action, ...keys]) => [el('dt', { text: action }), el('dd', {}, keyCaps(keys))]))),
  );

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
 * @param {(mode: string, screen: string|null) => void} [options.onModeChange]
 * @param {(name: string) => void} [options.onSound] plays a menu sound (audio/menuSounds.js)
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
  const stack = createScreenStack();

  const root = el('div', { class: 'ui', 'data-mode': 'loading', 'data-device': 'keys' });

  const glass = createGlass();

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
  const friendTags = createFriendTags(root);
  const hud = createHud(root, { glass, onTierChange: (key) => setSetting('quality', key) });
  hud.setUnits(settings.units);
  hud.setTier(settings.quality);
  hud.setStatsVisible(settings.showStats);
  let hudWanted = true;
  let isSeated = false;
  const toasts = el('div', { class: 'ui-toasts', role: 'status', 'aria-live': 'polite' });
  root.append(toasts);
  const toolbar = el('div', {class: 'ui-drive-tools'},
    button('Camera', event => { event.currentTarget.blur(); call('onCamera'); }, {hint: 'C', icon: icon('camera')}),
    button('Pause', () => leaveRoadFor('pause'), {hint: 'Esc', icon: icon('pause')}));
  function pedal(face, label, code) {
    const control = el('button', {type:'button', 'aria-label':label, 'data-code':code}, face);
    control.addEventListener('pointerdown', event => {
      event.preventDefault();
      control.setPointerCapture(event.pointerId);
      call('onTouch', code, true);
    });
    control.addEventListener('lostpointercapture', () => call('onTouch', code, false));
    return control;
  }
  const pedals = el('div', {class:'ui-pedals'},
    el('div', {}, pedal(icon('left'),'Steer left','KeyA'), pedal(icon('right'),'Steer right','KeyD')),
    el('div', {}, pedal('Boost','Boost','ShiftLeft'), pedal('Brake','Brake','KeyS'), pedal('Gas','Gas','KeyW')));
  const musicCard = createMusicCard({
    player: music,
    onSource: (source) => setSetting('music', source),
    onToast: (message) => toast(message),
  });
  const hints = el('div', { class: 'ui-hints', 'aria-hidden': 'true' });
  root.append(el('div', { class: 'ui-corner' }, musicCard.element, toolbar), pedals, hints);
  glass.add(musicCard.element, { density: 0.6, from: [0, -30] });
  glass.add(hints, { density: 0.35, from: [0, 20], flows: true });
  for (const control of toolbar.children) glass.add(control, { group: 'tools', from: [0, -30], presses: true });
  for (const side of pedals.children) {
    for (const control of side.children) glass.add(control, { group: `pedals-${[...pedals.children].indexOf(side)}`, from: [0, 30], presses: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && mode === 'driving') open('pause');
  });

  // Camera and Pause have keys: on the road their buttons go once the pointer has rested a while.
  let toolsWanted = true;
  let toolsTimer;
  function wakeTools() {
    clearTimeout(toolsTimer);
    if (root.dataset.device !== 'touch') toolsTimer = setTimeout(() => showTools(false), TOOLS_REST_MS);
    showTools(true);
  }
  function showTools(wanted) {
    if (toolsWanted === wanted) return;
    toolsWanted = wanted;
    showOverlay();
  }
  document.addEventListener('pointermove', wakeTools);

  /** Of several with the same `about`, only the last is shown. */
  function toast(message, { tone = 'info', about } = {}) {
    for (const old of [...toasts.children]) if (about && old.dataset.about === about) dropToast(old);
    const node = el('div', { class: 'ui-toast', 'data-tone': tone, 'data-about': about }, el('span', { text: message }));
    toasts.append(node);
    while (toasts.children.length > MAX_TOASTS) dropToast(toasts.firstElementChild);
    glass.add(node, { group: 'toasts', density: 0.6, from: [0, -30] });
    glass.show(node, true);
    setTimeout(() => {
      if (!node.isConnected) return;
      glass.show(node, false);
      setTimeout(() => dropToast(node), TOAST_LEAVES_MS);
    }, TOAST_MS);
  }

  function dropToast(node) {
    glass.remove(node);
    node.remove();
  }

  // ---- Screens -----------------------------------------------------------------------------
  const screens = {};
  /** By screen, its pieces of glass. On the way to another screen the panel turns into the next panel. */
  const parts = {};
  function screen(name, className, ...children) {
    const node = el('section', { class: `ui-screen ${className}`, 'data-screen': name, 'aria-hidden': 'true' }, ...children);
    screens[name] = node;
    parts[name] = {
      panel: node.querySelector('.ui-panel'),
      primary: node.querySelector('.ui-actions-bar .is-primary'),
      secondary: node.querySelector('.ui-actions-bar .ui-button:not(.is-primary)'),
    };
    const { panel, primary, secondary } = parts[name];
    glass.add(panel, { density: 1, flows: true, hides: false });
    if (primary) glass.add(primary, { group: 'actions', tint: ACCENT_TINT, hides: false, presses: true });
    if (secondary) glass.add(secondary, { group: 'actions', density: 0.5, hides: false, presses: true });
    root.append(node);
    return node;
  }
  /** The buttons that float beside a panel, on glass of their own: at most one is primary. */
  const actionsBar = (...buttons) => el('div', { class: 'ui-actions-bar' }, buttons);

  /** A panel with Back and its title on top; what lies in `body` scrolls, `actions` float below. */
  function panelScreen(name, title, body, ...actions) {
    const backButton = el('button', { type: 'button', class: 'ui-back', 'aria-label': 'Back', 'data-sound': 'back', onclick: () => back() }, icon('back'));
    screen(
      name,
      'is-panel',
      el(
        'div',
        { class: 'ui-stack' },
        el(
          'div',
          { class: 'ui-panel' },
          el('header', { class: 'ui-head' }, backButton, el('h2', { text: title })),
          el('div', { class: 'ui-scroll' }, body),
        ),
        actions.length ? actionsBar(...actions) : null,
      ),
    );
  }

  /** Values shown in the menus, brought up to date whenever a screen opens. */
  const live = [];
  function liveText(className, read) {
    const node = el('span', { class: className });
    live.push(() => (node.textContent = read()));
    return node;
  }

  /** A menu entry that opens a screen and tells what is chosen there. */
  function destination(label, name, picture, value) {
    const entry = button(label, () => open(name), { variant: 'ui-destination', icon: icon(picture) });
    if (value) entry.append(liveText('ui-button-hint', value));
    entry.append(icon('forward'));
    return entry;
  }

  let room = null;
  let damageReport = [];
  const destinations = () => [
    destination('Garage', 'garage', 'car', () => CAR_MODELS[garagePanel.model].label),
    destination('Time, weather, traffic', 'freeway', 'weather', () => freewaySummary(options.session)),
    destination('Play with friends', 'room', 'people', () => (room?.active ? `${room.people.length} in the room` : '')),
    destination('Settings', 'settings', 'sliders'),
    destination('Help', 'help', 'help'),
  ];

  /** The way back to the road from inside a screen. */
  function driveButton() {
    const control = button('', () => (mode === 'title' ? drive() : resume()), { variant: 'is-primary', sound: 'drive' });
    control.querySelector('.ui-button-label').replaceWith(liveText('ui-button-label', () => (mode === 'title' ? 'Drive' : 'Resume')));
    return control;
  }

  let visited;
  try { visited = storage?.getItem('drive.release'); } catch {}
  function rememberRelease() {
    try { storage?.setItem('drive.release', release.version); } catch {}
  }

  const roomPanel = createRoomPanel({
    storage,
    rename: name => call('onRoomName', name),
    catchUp: () => {
      call('onCatchUp');
      if (mode === 'title') drive();
      else resume();
    },
    create: () => call('onRoomConnect', ''),
    join: code => call('onRoomConnect', code),
    leave: () => call('onRoomLeave'),
  });

  // Title and pause: the same list in the same place.
  screen(
    'title',
    'is-title',
    el(
      'div',
      { class: 'ui-stack' },
      el('div', { class: 'ui-brand', text: GAME_TITLE }),
      el('p', { class: 'ui-tagline', text: 'Houston · I-10 · I-610 · I-69' }),
      actionsBar(button('Drive', () => drive(), { variant: 'is-primary', sound: 'drive' }), button('Rolling start', () => drive(true), { sound: 'drive' })),
      el('nav', { class: 'ui-panel ui-menu', 'aria-label': 'Main menu' }, destinations()),
    ),
  );

  screen(
    'pause',
    'is-panel',
    el(
      'div',
      { class: 'ui-stack' },
      el('h2', { class: 'ui-pause-title', text: 'Paused' }),
      actionsBar(button('Resume', () => resume(), { variant: 'is-primary', sound: 'drive' }), button('Rejoin and repair', () => rejoin(), { hint: 'R', sound: 'drive' })),
      el(
        'nav',
        { class: 'ui-panel ui-menu', 'aria-label': 'Pause menu' },
        destination('Damage', 'damage', 'wrench', () => damageSummary(damageReport)),
        destinations(),
        destination('Quit to title', 'quit', 'exit'),
      ),
    ),
  );

  panelScreen('quit', 'Quit to title?', el('p', { class: 'ui-note', text: 'Your score is kept. The car goes back to the start, and the lap times are cleared.' }),
    button('Stay', () => back(), { variant: 'is-primary', sound: 'back' }),
    button('Quit', () => quitToMenu()));

  const damagePanel = createDamageReport({ onRepair: () => repair() });
  panelScreen('damage', 'Damage', damagePanel.element);

  const freeway = freewayPanel(options.session, (next) => call('onFreeway', next));
  panelScreen('freeway', 'Time, weather, traffic', freeway.element, driveButton());
  let bestRuns = [];

  panelScreen('room', 'Play with friends', [el('p', { class: 'ui-note', text: 'Up to 6 drivers in the same traffic. Passes count half as much again while a friend is beside you.' }), roomPanel.element], driveButton());

  const settingsPanel = createSettingsPanel({ settings, musicSources: music.available, onChange: (key, value) => setSetting(key, value) });
  panelScreen('settings', 'Settings', settingsPanel.element, button('Restore defaults', () => {
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) setSetting(key, value);
    toast('Settings restored to defaults');
  }));

  panelScreen('help', 'Help', [
    el('div', { class: 'ui-tray ui-menu' }, destination('What’s new', 'release', 'star', () => release.version), destination('Credits', 'credits', 'info')),
    el('div', { class: 'ui-controls' }, keyTable('keys', 'Keyboard', DRIVING_KEYS), keyTable('pad', 'Controller', PAD_KEYS)),
  ]);

  panelScreen('release', `What’s new in ${release.version}`, el('div', { class: 'ui-release' }, el('h3', { text: release.title }), el('ul', {}, release.notes.map((text) => el('li', { text })))), button('Continue', () => back(), { variant: 'is-primary' }));

  panelScreen(
    'credits',
    'Credits',
    el(
      'div',
      { class: 'ui-credits' },
      el('p', { class: 'ui-note', text: 'Golden Hour combines generated scenery with mapped Houston buildings and licensed 3D cars.' }),
      el(
        'dl',
        {},
        carCredits(),
        el('dt', { text: 'Traffic' }),
        el('dd', {},
          externalLink('https://sketchfab.com/3d-models/2025-honda-cr-v-15-vtec-turbo-cvt-91c6673859444597bf006a0ef8570005', 'Honda CR-V'), ' by Palma123 JAAT, ',
          externalLink('https://sketchfab.com/3d-models/tesla-m3-model-3a602469d7874d1397efa67182198705', 'Tesla Model 3'), ' by wintrez and ',
          externalLink('https://opengameart.org/content/truck-peterbilt-389', 'Truck Peterbilt 389'), ' by luke1985, CC BY 4.0. ',
          externalLink('https://opengameart.org/content/chevrolet-camaro-ss', 'Chevrolet Camaro SS'), ' by Lotnik, CC BY 3.0. ',
          externalLink('https://opengameart.org/content/3d-bus', '3D Bus'), ' by ajanhallinta, CC0. All adapted for the game. The M4 is a lighter copy of the one in the garage.',
        ),
        el('dt', { text: 'Houston roads' }),
        el('dd', {}, externalLink('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors'), ' under ODbL.'),
        el('dt', { text: 'Houston buildings' }),
        el('dd', { text: 'City of Houston, Houston-Galveston Area Council and Harris County GIS.' }),
        el('dt', { text: 'Surfaces, sky and trees' }),
        el('dd', {}, 'Photos and tree models from ', externalLink('https://polyhaven.com', 'Poly Haven'), ' (CC0).'),
        el('dt', { text: 'Rendering' }),
        el('dd', {}, externalLink('https://threejs.org', 'three.js'), ' (MIT licence)'),
        el('dt', { text: 'Driver’s hands' }),
        el('dd', {}, externalLink('https://github.com/immersive-web/webxr-input-profiles', 'WebXR Input Profiles'), ', generic hand, copyright 2019 Amazon (', externalLink(HAND_LICENCE_URL, 'MIT licence'), '). Bent around the wheel, with gloves and sleeves.'),
        el('dt', { text: 'Typeface' }),
        el('dd', { text: 'Your system’s interface font' }),
      ),
    ),
  );

  // Garage: drag the free part of the screen to turn the car.
  const garageView = { yaw: 0, pitch: 0, zoom: 1 };
  const garagePanel = createGaragePanel({
    storage,
    onModel: (model) => {
      showModelCredit(model);
      return call('onModel', model);
    },
    onChange: (livery) => call('onLiveryChange', livery),
    onToast: (message) => toast(message),
  });
  showModelCredit(garagePanel.model);
  panelScreen('garage', 'Garage', garagePanel.element, driveButton());
  const garageStage = el('div', { class: 'ui-garage-stage', 'aria-hidden': 'true' });
  // Before the panel, so that the keys start on the car.
  screens.garage.prepend(garageStage, el('div', { class: 'ui-showroom' }, garagePanel.title, garagePanel.shelf));
  glass.add(garagePanel.shelf, { density: 0.5, from: [0, 40] });
  attachOrbit(garageStage, garageView);

  host.append(root);
  music.select(settings.music);

  // ---- Navigation --------------------------------------------------------------------------
  function setMode(next) {
    mode = next;
    root.dataset.mode = next;
  }

  /** Everything that lies over the picture while driving, and that H hides. */
  function showOverlay() {
    const active = stack.top;
    const driving = mode === 'driving';
    for (const control of toolbar.children) glass.show(control, driving && hudWanted && toolsWanted);
    for (const control of pedals.querySelectorAll('button')) glass.show(control, driving);
    hud.setVisible(driving && hudWanted);
    // From the driver's seat the song shows on the dashboard.
    const onDashboard = isSeated && driving && active === null && music.state.status === 'ready';
    glass.show(musicCard.element, !onDashboard && mode !== 'loading' && hudWanted && (active === null || MUSIC_SCREENS.has(active) || matchMedia(WIDE_PAGE).matches));
  }

  function render() {
    const active = stack.top;
    for (const [name, node] of Object.entries(screens)) {
      const on = name === active;
      node.classList.toggle('is-active', on);
      node.setAttribute('aria-hidden', on ? 'false' : 'true');
      node.inert = !on;
    }
    root.dataset.screen = active ?? '';
    glass.dim(active === null ? 0 : (SCREEN_SHADE[active] ?? 1));
    showOverlay();
    showDamageReport(getDamageReport());
    if (active === 'freeway') freeway.refresh();
    if (active) focusScreen();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    showHints();
    call('onModeChange', mode, active);
  }

  function refreshValues() {
    for (const refresh of live) refresh();
  }

  function showDamageReport(report) {
    damageReport = report;
    damagePanel.render(report);
    hud.setDamage(report);
    refreshValues();
  }

  function focusScreen() {
    const items = focusables().filter((node) => !musicCard.element.contains(node));
    const remembered = items.includes(stack.focus) ? stack.focus : null;
    // Start on the first real control rather than on Back, which has a key of its own.
    const first = items.find((node) => !node.classList.contains('ui-back')) ?? items[0];
    (remembered ?? (first && chosenIn(first, items)))?.focus({ preventScroll: !remembered });
  }

  /** The control with the focus may have gone with the change it made: the room opened, the car is repaired. */
  function keepFocus() {
    const items = focusables();
    if (!items.includes(document.activeElement) && items.some((node) => screens[stack.top].contains(node) && !node.classList.contains('ui-back'))) focusScreen();
  }

  function transition(change) {
    const before = stack.top;
    musicCard.close();
    // What was said on the road stays there: the menus have the full damage report.
    if (mode === 'driving') for (const node of [...toasts.children]) dropToast(node);
    if (before && screens[before].contains(document.activeElement)) stack.remember(document.activeElement);
    const depth = stack.depth;
    change();
    // Deeper screens come from the right and leave to the right.
    root.dataset.way = stack.depth < depth ? 'back' : 'forward';
    glass.replace(parts[before]?.panel ?? null, parts[stack.top]?.panel ?? null);
    // The buttons stay where they are: gliding, they would cross the text of the panels.
    for (const role of ['primary', 'secondary']) {
      if (before && parts[before][role]) glass.show(parts[before][role], false);
      if (stack.top && parts[stack.top][role]) glass.show(parts[stack.top][role], true);
    }
    glass.show(garagePanel.shelf, stack.top === 'garage');
    render();
    if (stack.top === 'garage' && before !== 'garage') garagePanel.enter();
  }

  function open(name) {
    transition(() => {
      if (mode === 'driving') setMode('paused');
      stack.open(name);
    });
  }

  /** One level up; from the first screen of a pause that is the road. */
  function back() {
    if (mode === 'loading' || stack.top === 'title') return;
    if (stack.top === 'release') rememberRelease();
    if (stack.isRoot) return resume();
    transition(() => stack.back());
  }

  function showMenu(name) {
    transition(() => {
      if (name === 'title') setMode('title');
      else if (mode === 'driving' || mode === 'loading') setMode('paused');
      stack.reset(name);
    });
  }

  function hideMenus() {
    wakeTools();
    transition(() => {
      stack.reset(null);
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

  function rejoin() {
    call('onResetCar');
    resume();
  }

  function repair() {
    call('onRepairCar');
    showDamageReport(getDamageReport());
    keepFocus();
  }

  function quitToMenu() {
    showMenu('title');
    call('onQuitToMenu');
  }

  window.addEventListener('resize', showOverlay);
  music.subscribe(showOverlay);

  // ---- Sounds and hints ------------------------------------------------------------------------
  const sound = (name) => call('onSound', name);

  // Before the click does its work: the button may be gone afterwards.
  root.addEventListener('click', (event) => {
    const control = event.target.closest('button, a');
    if (!control || mode === 'driving') return;
    sound(control.getAttribute('aria-disabled') === 'true' ? 'blocked' : (control.dataset.sound ?? 'confirm'));
  }, true);
  root.addEventListener('input', (event) => {
    if (mode !== 'driving' && /^(range|checkbox|color)$/.test(event.target.type)) sound('detent');
    refreshValues();
  });

  function setDevice(device) {
    if (root.dataset.device === device) return;
    root.dataset.device = device;
    showHints();
  }
  document.addEventListener('pointerdown', (event) => setDevice(event.pointerType === 'mouse' ? 'mouse' : 'touch'), true);
  document.addEventListener('focusin', () => showHints());
  // The click may have opened or closed the music card.
  root.addEventListener('click', () => showHints());

  const isMusicOpen = () => musicCard.element.classList.contains('is-open');

  function showHints() {
    const focused = document.activeElement;
    const screenHints = {
      back: isMusicOpen() ? 'Close music' : stack.top === 'title' ? null : stack.isRoot ? 'Resume' : 'Back',
      start: mode === 'title' ? 'Drive' : 'Resume',
      adjusts: focused?.type === 'range' || Boolean(focused?.closest('.ui-segmented, .ui-shelf')),
      turnsCar: stack.top === 'garage',
    };
    const list = stack.top ? menuHints(root.dataset.device, screenHints) : [];
    glass.show(hints, list.length > 0);
    // On its way out it still says what it said.
    if (list.length) hints.replaceChildren(...list.map(({ keys, text }) => el('span', {}, keyCaps(keys), text)));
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
    freeway.setRuns(bestRuns, settings.units);
    hud.setTier(settings.quality);
    hud.setStatsVisible(settings.showStats);
    call('onSettingsChange', settings, key);
  }

  function controlMusic(action) {
    if (music.state.status === 'off') toast('Choose your music first: Music, top right');
    else music[action]();
  }

  // ---- Keyboard ------------------------------------------------------------------------------
  const toggleStats = () => setSetting('showStats', !settings.showStats);
  const ROAD_KEYS = { Escape: () => leaveRoadFor('pause'), Tab: () => leaveRoadFor('damage'), F3: toggleStats };
  // On document in the bubble phase: widgets inside the menus see keys first (and may claim
  // them with preventDefault), and stopping here keeps menu keys away from the game's window
  // listener, which would otherwise steer or reset the car while a menu is open.
  document.addEventListener('keydown', (event) => {
    if (mode === 'loading') return;
    // A controller's Left and Right arrive here as keys too, see padHorizontal.
    if (event.isTrusted) setDevice('keys');
    const plain = !event.repeat && !event.metaKey && !event.ctrlKey;
    const songKey = plain && MUSIC_KEYS[event.code];
    if (mode === 'driving') {
      const isMenuKey = Object.hasOwn(ROAD_KEYS, event.code);
      // Held a moment longer, the key that closed a menu must not open it again.
      if (isMenuKey) {
        if (!event.repeat) ROAD_KEYS[event.code]();
      } else if (songKey) controlMusic(songKey);
      else return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    event.stopPropagation();
    if (event.defaultPrevented || (event.target instanceof HTMLSelectElement && event.key.startsWith('Arrow'))) return;
    const typing = event.target instanceof HTMLInputElement && event.target.type === 'text';
    if (event.code === 'Escape' || (event.code === 'Backspace' && !typing)) goBack(event.repeat);
    else if (event.code === 'F3') event.repeat || toggleStats();
    // Tab opened the damage report from the road, and Tab closes it again.
    else if (event.code === 'Tab' && stack.top === 'damage' && stack.isRoot) event.repeat || goBack();
    else if (event.code === 'Tab') moveByTab(event.shiftKey ? -1 : 1);
    else if (event.code === 'KeyR' && plain && stack.top === 'pause') {
      sound('drive');
      rejoin();
    } else if (event.key === 'Enter' && document.activeElement === document.body) focusScreen();
    else if (songKey && !typing) controlMusic(songKey);
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') move(event.key === 'ArrowUp' ? 'up' : 'down');
    else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !typing) move(event.key === 'ArrowLeft' ? 'left' : 'right');
    // Held down, Enter would go on pressing whatever comes up next.
    else if (event.key !== 'Enter' || !event.repeat) return;
    event.preventDefault();
  });

  /** From the road into a menu, with the sound of it. */
  function leaveRoadFor(name) {
    sound('confirm');
    open(name);
  }

  /** Esc and B. */
  function goBack(isRepeat = false) {
    // A key held a moment too long must not run through all the screens.
    if (isRepeat) return;
    // The open music card is one level of its own.
    if (isMusicOpen()) {
      sound('back');
      // Back to the button that opened it, unless the focus is in the menu.
      if (musicCard.element.contains(document.activeElement)) musicCard.element.querySelector('[aria-expanded]').focus();
      musicCard.close();
      showHints();
      return;
    }
    if (stack.top === 'title') sound('blocked');
    else sound(stack.isRoot ? 'drive' : 'back');
    back();
  }

  function focusables() {
    if (!stack.top) return [];
    return [...screens[stack.top].querySelectorAll(FOCUSABLE), ...musicCard.element.querySelectorAll(FOCUSABLE)].filter(
      // A controller cannot work the system's colour picker.
      (node) => node.getClientRects().length > 0 && !node.closest('[inert]') && !(root.dataset.device === 'pad' && node.matches('.ui-swatch-custom')),
    );
  }

  function focusOn(node) {
    node.focus();
    sound('move');
  }

  function move(direction) {
    const items = focusables();
    const current = items.indexOf(document.activeElement);
    if (current < 0) return focusScreen();
    const boxes = items.map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height, region: musicCard.element.contains(node) ? 'music' : garagePanel.shelf.contains(node) ? 'shelf' : 'menu' };
    });
    const target = items[nextFocus(boxes, current, direction)];
    const inMenu = boxes[current].region === 'menu';
    if (inMenu && (direction === 'up' || direction === 'down') && scrollInstead(target, direction)) return;
    if (!target) return;
    // Back from the music card to where the menu was left.
    if (!inMenu && boxes[items.indexOf(target)].region === 'menu') return focusOn(items.includes(menuFocus) ? menuFocus : target);
    if (inMenu) menuFocus = items[current];
    focusOn(target.parentElement === items[current].parentElement ? target : chosenIn(target, items));
  }
  let menuFocus = null;

  /** Text without controls is read by scrolling: true while there is more of it before `target`. */
  function scrollInstead(target, direction) {
    const text = screens[stack.top].querySelector('.ui-scroll');
    if (!text || text.contains(target)) return false;
    const left = direction === 'up' ? text.scrollTop : text.scrollHeight - text.clientHeight - text.scrollTop;
    if (left < 2) return false;
    text.scrollBy({ top: direction === 'up' ? -SCROLL_STEP : SCROLL_STEP });
    return true;
  }

  function moveByTab(step) {
    const items = focusables();
    const stops = items.map((node) => ({ group: node.closest(CHOICES), chosen: node.matches('.is-on') }));
    const target = items[tabFocus(stops, items.indexOf(document.activeElement), step)];
    if (target) focusOn(target);
  }

  function chosenIn(item, items) {
    const chosen = item.closest(CHOICES)?.querySelector('.is-on');
    return items.includes(chosen) ? chosen : item;
  }

  // ---- Gamepad -------------------------------------------------------------------------------
  const padHeld = new Map();
  let padLoop = 0;
  let lastPoll = 0;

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
    const key = direction === 'left' ? 'ArrowLeft' : 'ArrowRight';
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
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
      if (Object.values(pressed).includes(true)) setDevice('pad');
      if (mode === 'driving') {
        if (pressed.start) leaveRoadFor('pause');
        else if (pressed.select) leaveRoadFor('damage');
        // The D-pad alone: the stick steers the car.
        if (padPressed('song', down(PAD.up), now)) controlMusic('toggle');
        else if (padPressed('nextSong', down(PAD.right), now)) controlMusic('next');
        else if (padPressed('previousSong', down(PAD.left), now)) controlMusic('previous');
      } else if (mode !== 'loading') {
        const turn = pad.axes[PAD_TURN_AXIS] ?? 0;
        if (stack.top === 'garage' && Math.abs(turn) > PAD_TURN_DEADZONE) garageView.yaw -= turn * PAD_TURN_SPEED * Math.min(0.1, (now - lastPoll) / 1000);
        if (pressed.start) {
          sound('drive');
          if (mode === 'title') drive();
          else resume();
        } else if (pressed.b) goBack();
        else if (pressed.select && stack.top === 'damage') goBack();
        else if (pressed.a) {
          if (focusables().includes(document.activeElement)) document.activeElement.click();
          else focusScreen();
        } else if (pressed.up) move('up');
        else if (pressed.down) move('down');
        else if (pressed.left) padHorizontal('left');
        else if (pressed.right) padHorizontal('right');
      }
      lastPoll = now;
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
        if (new URLSearchParams(location.search).has('room')) open('room');
        // News is for those who knew the game before.
        if (visited && visited !== release.version) open('release');
        else rememberRelease();
      } else hideMenus();
    },
    showError(message) {
      loading.classList.add('is-error');
      if (progressLabel) progressLabel.textContent = message;
    },
    showMenu,
    updateRoom(state) {
      room = state;
      roomPanel.render(state);
      freeway.setGuest(state.active && !state.hosting);
      freeway.refresh();
      refreshValues();
      if (stack.top === 'room') keepFocus();
    },
    hideMenus,
    back,
    toast,
    setBestRuns(runs) {
      bestRuns = runs;
      hud.setBest(runs[0]?.points);
      freeway.setRuns(runs, settings.units);
    },
    showRun: (run, isBest) => hud.showRun(run, isBest),
    /** Per-frame driving state; see hud.js updateDriving. Ignored while a menu is open. */
    updateHud(state) {
      if (mode === 'driving') hud.updateDriving(state);
    },
    /** The name to show to friends; empty until one was chosen. */
    get playerName() {
      return roomPanel.name;
    },
    /** Names over the cars of `friends`, as `camera` sees them. */
    placeFriendTags: (friends, camera) => friendTags.update(friends, camera, mode === 'driving' && hudWanted),
    /** The running scores of everyone in the room, or null outside one. */
    setRoomScores(drivers) {
      if (mode === 'driving') hud.setRoomScores(drivers);
    },
    /** Diagnostics snapshot for the F3 panel (the object hud.update has always taken). */
    updateStats: (now, info) => hud.update(now, info),
    /** New damage: refreshes the silhouette and open reports, and toasts each damage event. */
    showDamage(report, events = []) {
      showDamageReport(report);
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
    /** Moves the glass on by `dt` seconds; returns what to draw behind the page (see glass.js), a new array after each change. */
    updateGlass: (dt) => glass.update(dt),
    /** From the driver's seat the car's own instruments tell speed, gear and revs. */
    setSeated(seated) {
      isSeated = seated;
      if (seated) musicCard.close();
      root.classList.toggle('is-seated', seated);
      showOverlay();
    },
    /** How dark to draw the picture behind the glass, 0..1. */
    get shade() {
      return glass.shade;
    },
    /** True whenever the simulation should be frozen (loading, title, pause and its sub-screens). */
    isPaused: () => mode !== 'driving',
    get mode() {
      return mode;
    },
    get screen() {
      return stack.top;
    },
    get settings() {
      return settings;
    },
    get model() { return garagePanel.model; },
    get units() { return settings.units; },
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

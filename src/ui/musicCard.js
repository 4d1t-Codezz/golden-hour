import { MUSIC_SOURCES, songPosition } from '../music/musicPlayer.js';
import { formatMinutes } from './format.js';
import { button, el, segmented, slider } from './widgets.js';

const ICONS = {
  play: 'M7 4.6v14.8c0 .9 1 1.5 1.8 1l12-7.4c.7-.5.7-1.5 0-2l-12-7.4c-.8-.5-1.8.1-1.8 1z',
  pause: 'M7 4h3.2c.5 0 .8.3.8.8v14.4c0 .5-.3.8-.8.8H7c-.5 0-.8-.3-.8-.8V4.8c0-.5.3-.8.8-.8zm6.8 0H17c.5 0 .8.3.8.8v14.4c0 .5-.3.8-.8.8h-3.2c-.5 0-.8-.3-.8-.8V4.8c0-.5.3-.8.8-.8z',
  next: 'M3 6.3v11.4c0 .8.9 1.3 1.6.8l7.4-5v4.2c0 .8.9 1.3 1.6.8l8.3-5.7c.6-.4.6-1.2 0-1.6l-8.3-5.7c-.7-.5-1.6 0-1.6.8v4.2l-7.4-5C3.9 5 3 5.5 3 6.3z',
  previous: 'M21 6.3v11.4c0 .8-.9 1.3-1.6.8l-7.4-5v4.2c0 .8-.9 1.3-1.6.8l-8.3-5.7c-.6-.4-.6-1.2 0-1.6l8.3-5.7c.7-.5 1.6 0 1.6.8v4.2l7.4-5c.7-.5 1.6 0 1.6.8z',
  speaker: 'M3 9.6v4.8c0 .5.4.9.9.9h3.3l4.5 3.9c.6.5 1.5.1 1.5-.7V5.5c0-.8-.9-1.2-1.5-.7L7.2 8.7H3.9c-.5 0-.9.4-.9.9zm12.6-1.5a.9.9 0 0 1 1.3 0 5.5 5.5 0 0 1 0 7.8.9.9 0 0 1-1.3-1.3 3.7 3.7 0 0 0 0-5.2.9.9 0 0 1 0-1.3zm2.6-2.6a.9.9 0 0 1 1.3 0 9.2 9.2 0 0 1 0 13 .9.9 0 0 1-1.3-1.3 7.4 7.4 0 0 0 0-10.4.9.9 0 0 1 0-1.3z',
  note: 'M9 17.5V6.2c0-.5.3-.9.8-1l8-1.7c.6-.1 1.2.3 1.2 1v10.7a2.9 2.9 0 1 1-1.8-2.7V8.3l-6.4 1.4v7.8A2.9 2.9 0 1 1 9 17.5z',
};
const icon = (name) => el('span', { class: 'ui-music-icon', 'aria-hidden': 'true', html: `<svg viewBox="0 0 24 24"><path d="${ICONS[name]}"/></svg>` });

const SAFE_COVER = /^(https:|blob:|data:image\/)/;
const CORNER = 26;
const TINT_SIZE = 32;

/** What to say, and what the button does, while there is no song to show. */
function explain({ status, source }) {
  const { label: app, isApp } = MUSIC_SOURCES[source] ?? {};
  return {
    off: { title: 'Music' },
    connecting: { title: app, text: isApp ? 'If your Mac asks, allow control' : 'Loading' },
    silent: { title: app, text: 'Press play to start' },
    closed: { title: app, text: 'Not open yet', action: 'Open' },
    denied: { title: `${app} is blocked`, text: 'Allow it in System Settings › Privacy & Security › Automation', action: 'Try again' },
    missing: { title: app, text: 'Not installed on this Mac' },
    failed: { title: app, text: 'Did not answer', action: 'Try again' },
    empty: { title: 'My songs', text: 'Play music from this computer', action: 'Choose' },
  }[status];
}

/**
 * The cover's colours as a soft round glow. Drawn this small, the browser blurs it by enlarging
 * it: a CSS blur would be computed again for every frame of the game.
 */
function paintTint(canvas, cover) {
  const context = canvas.getContext('2d');
  const middle = TINT_SIZE / 2;
  const glow = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
  // Eased, or the end of the glow shows as an edge.
  for (const [at, alpha] of [[0, 1], [0.35, 0.72], [0.65, 0.24], [0.85, 0.05], [1, 0]]) glow.addColorStop(at, `rgba(0, 0, 0, ${alpha})`);
  context.globalCompositeOperation = 'copy';
  context.filter = 'saturate(1.7) blur(2px)';
  context.drawImage(cover, 0, 0, TINT_SIZE, TINT_SIZE);
  context.filter = 'none';
  context.globalCompositeOperation = 'destination-in';
  context.fillStyle = glow;
  context.fillRect(0, 0, TINT_SIZE, TINT_SIZE);
}

/**
 * The now-playing card in the corner of the screen. The renderer draws the glass behind it
 * (render/glassPanel.js), at the place `glass` tells.
 */
export function createMusicCard({ player, onSource, onToast }) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let state = player.state;
  let open = false;
  let songKey = null;
  let rect = null;

  const tint = el('canvas', { class: 'ui-music-tint', width: TINT_SIZE, height: TINT_SIZE, 'aria-hidden': 'true' });
  const cover = el('img', { alt: '' });
  const coverButton = el('button', { type: 'button', class: 'ui-music-cover', 'aria-label': 'Music options', onclick: () => setOpen(!open) }, icon('note'), cover);
  const titleText = el('span');
  const title = el('div', { class: 'ui-music-title' }, titleText);
  const subtitle = el('div', { class: 'ui-music-artist' });
  const progress = el('i');
  const song = el('div', { class: 'ui-music-song', onclick: () => setOpen(!open) }, title, subtitle, el('div', { class: 'ui-music-progress', 'aria-hidden': 'true' }, progress));
  const control = (name, label, action) => el('button', { type: 'button', class: `ui-music-key is-${name}`, 'aria-label': label, title: label, onclick: action }, icon(name));
  const playButton = control('play', 'Play', () => player.toggle());
  playButton.append(icon('pause'));
  const keys = el('div', { class: 'ui-music-keys' },
    control('previous', 'Previous song', () => player.previous()), playButton, control('next', 'Next song', () => player.next()));
  const actionButton = button('', act, { variant: 'ui-music-action' });

  // Only the open card shows the times, so only then does anything run once a second.
  const elapsed = el('output', { class: 'ui-slider-value' });
  let clock = null;
  let draggedSong = null;
  const place = slider({ min: 0, max: 1, step: 0.001, stride: 0.05, value: 0, label: 'Place in the song',
    format(fraction) {
      const duration = state.duration ?? 0;
      elapsed.textContent = formatMinutes(fraction * duration);
      return `−${formatMinutes((1 - fraction) * duration)}`;
    },
    // A drag moves the song when it is let go; the keyboard moves it at once.
    onInput(fraction) {
      if (place.element.querySelector(':active')) draggedSong = songKey;
      else player.seek(fraction * state.duration);
    },
  });
  place.element.prepend(elapsed);
  place.element.classList.add('ui-music-place');
  place.element.addEventListener('change', (event) => {
    // The song may have ended during the drag; the next one starts from its beginning.
    if (draggedSong === songKey) player.seek(Number(event.target.value) * state.duration);
    draggedSong = null;
  });
  const volume = slider({ min: 0, max: 1, step: 0.01, stride: 0.05, value: 0.8, format: (value) => `${Math.round(value * 100)}%`, onInput: (value) => player.setVolume(value), label: 'Music volume' });
  volume.element.prepend(icon('speaker'));
  const sourceChoice = segmented(
    [...player.available.map((key) => ({ value: key, label: MUSIC_SOURCES[key].label })), { value: 'off', label: 'Off' }],
    'off', (value) => onSource(value), 'Play music from');
  const picker = el('input', { type: 'file', accept: 'audio/*', multiple: true, hidden: true, 'aria-label': 'Choose songs' });
  picker.addEventListener('change', async () => {
    const files = [...picker.files];
    picker.value = '';
    onSource('files');
    if (!(await player.chooseFiles(files))) onToast('These songs did not fit in storage. They play until you close the game.');
  });
  const chooseButton = button('Choose songs', () => picker.click());
  const hint = el('p', { class: 'ui-music-hint', text: player.available.includes('spotify') ? '' : 'Spotify works in the Mac app.' });
  const more = el('div', { class: 'ui-music-more' }, el('div', {}, place.element, volume.element, sourceChoice.element, chooseButton, hint));

  const element = el('section', { class: 'ui-music', 'aria-label': 'Music' }, tint,
    el('div', { class: 'ui-music-main' }, coverButton, song, keys, actionButton), more, picker);

  // Keys pressed after a click belong to the car again, not to the button. (Activated with a key,
  // detail is 0 and the focus stays.)
  element.addEventListener('click', (event) => event.detail > 0 && document.activeElement.blur());

  function act() {
    if (state.status === 'closed') player.openApp();
    else if (state.status === 'empty') picker.click();
    else player.retry();
  }

  function setOpen(next) {
    open = next;
    element.classList.toggle('is-open', open);
    coverButton.setAttribute('aria-expanded', String(open));
    more.inert = !open;
    runClock();
  }

  function setCover(url) {
    const safe = SAFE_COVER.test(url ?? '') ? url : '';
    if (cover.getAttribute('src') === safe) return;
    cover.hidden = tint.hidden = !safe;
    if (safe) cover.src = safe;
    else cover.removeAttribute('src');
  }
  cover.addEventListener('load', () => paintTint(tint, cover));
  cover.addEventListener('error', () => setCover(null));

  function announceSong() {
    if (reducedMotion.matches) return;
    const easing = 'cubic-bezier(.2,.8,.2,1)';
    coverButton.animate([{ transform: 'scale(.82)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 420, easing });
    for (const [i, line] of [title, subtitle].entries()) {
      line.animate([{ transform: 'translateX(18px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380, delay: 50 * i, easing, fill: 'backwards' });
    }
  }

  /** A name that does not fit glides to its end and back. */
  function showTitle(text) {
    if (titleText.textContent === text) return;
    titleText.textContent = title.title = text;
    for (const animation of titleText.getAnimations()) animation.cancel();
    const hiddenWidth = titleText.offsetWidth - title.clientWidth;
    title.classList.toggle('is-long', hiddenWidth > 0);
    if (hiddenWidth <= 0 || reducedMotion.matches) return;
    const end = `translateX(${-hiddenWidth - 14}px)`;
    titleText.animate(
      [{ transform: 'none' }, { transform: 'none', offset: 0.25 }, { transform: end, offset: 0.8 }, { transform: end }],
      { duration: 5000 + 45 * hiddenWidth, iterations: Infinity, direction: 'alternate' },
    );
  }

  /** The bar runs by itself to the end of the song: no work per frame. */
  function runProgress() {
    for (const animation of progress.getAnimations()) animation.cancel();
    const { duration, playing } = state;
    const position = songPosition(state, performance.now());
    progress.style.transform = `scaleX(${duration ? position / duration : 0})`;
    if (!playing || !duration) return;
    progress.animate([{ transform: `scaleX(${position / duration})` }, { transform: 'scaleX(1)' }], { duration: (duration - position) * 1000, fill: 'forwards' });
  }

  function showPlace() {
    if (state.duration && !place.element.querySelector(':active')) place.set(songPosition(state, performance.now()) / state.duration);
  }

  function runClock() {
    clearInterval(clock);
    place.element.hidden = !state.duration;
    showPlace();
    clock = open && state.playing && state.duration ? setInterval(showPlace, 1000) : null;
  }

  function render(next) {
    state = next;
    const ready = state.status === 'ready';
    const message = ready ? { title: state.title, text: state.artist } : explain(state);
    element.dataset.status = state.status;
    element.classList.toggle('is-playing', Boolean(state.playing));
    showTitle(message.title);
    subtitle.textContent = subtitle.title = message.text ?? '';
    keys.hidden = !ready && state.status !== 'silent';
    actionButton.hidden = !message.action;
    actionButton.querySelector('.ui-button-label').textContent = message.action ?? '';
    playButton.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
    playButton.title = state.playing ? 'Pause' : 'Play';
    setCover(ready ? state.artwork : null);
    volume.element.hidden = keys.hidden;
    if (state.volume !== undefined && !volume.element.matches(':active')) volume.set(state.volume);
    chooseButton.hidden = state.source !== 'files';
    sourceChoice.set(state.source ?? 'off');
    runProgress();
    runClock();
    const key = ready ? `${state.title}\n${state.artist}` : null;
    if (key && key !== songKey) announceSong();
    songKey = key;
  }

  function measure() {
    const { x, y, width, height } = element.getBoundingClientRect();
    rect = width ? { x, y, width, height, radius: CORNER } : null;
  }
  new ResizeObserver(measure).observe(element);
  addEventListener('resize', measure);
  setOpen(false);
  player.subscribe(render);

  return {
    element,
    /** The card's place on the page in CSS pixels, a new object after each change; null while hidden. */
    get glass() {
      return rect;
    },
    close: () => setOpen(false),
  };
}

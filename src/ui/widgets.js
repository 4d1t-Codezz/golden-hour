// Small DOM building blocks shared by the menu screens. Every interactive widget is a native
// element (button, input) so keyboard, gamepad focus and screen readers work without extra code.
// data-sound names the menu sound of a click (audio/menuSounds.js); without one it is 'confirm'.

/** el('div', { class: 'x', onclick }, child, 'text') */
export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** A row in a settings-style list: label (with optional hint) on the left, control on the right. */
export function row(label, control, hint) {
  return el(
    'div',
    { class: 'ui-row' },
    el('div', { class: 'ui-row-label' }, el('span', { text: label }), hint ? el('small', { text: hint }) : null),
    el('div', { class: 'ui-row-control' }, control),
  );
}

/** The same for a control as wide as the panel, which goes below its label. */
export function stackedRow(label, control, hint) {
  const node = row(label, control, hint);
  node.classList.add('is-stacked');
  return node;
}

/** Rows that belong together, on a tray of their own below their title. */
export function group(title, ...rows) {
  return el('div', { class: 'ui-group' }, el('h3', { class: 'ui-group-title', text: title }), el('div', { class: 'ui-tray' }, ...rows));
}

/**
 * Segmented control. Left/Right move the choice when it has focus, so a gamepad d-pad can
 * change it without entering a sub-menu.
 */
export function segmented(options, value, onChange, label) {
  const root = el('div', { class: 'ui-segmented', role: 'radiogroup', 'aria-label': label, style: `--count:${options.length}` });
  const thumb = el('i', { class: 'ui-segment-thumb', 'aria-hidden': 'true' });
  const buttons = options.map(({ value: optionValue, label: optionLabel }) =>
    el('button', {
      type: 'button',
      class: 'ui-segment',
      role: 'radio',
      'data-value': optionValue,
      'data-sound': 'detent',
      text: optionLabel,
      onclick: () => set(optionValue, true),
    }),
  );
  root.append(thumb, ...buttons);

  function set(next, notify) {
    value = next;
    const chosen = options.findIndex((option) => String(option.value) === String(next));
    // Where no choice fits, the thumb goes out where it lies.
    root.classList.toggle('is-unset', chosen < 0);
    if (chosen >= 0) root.style.setProperty('--at', chosen);
    for (const button of buttons) {
      const on = button.dataset.value === String(next);
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    if (notify) onChange(next);
  }
  set(value, false);

  root.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const index = options.findIndex((option) => String(option.value) === String(value));
    const nextIndex = Math.min(options.length - 1, Math.max(0, index + (event.key === 'ArrowRight' ? 1 : -1)));
    event.preventDefault();
    if (nextIndex === index) return;
    buttons[nextIndex].focus();
    buttons[nextIndex].click();
  });

  return { element: root, set: (next) => set(next, false) };
}

export function toggle(checked, onChange, label) {
  const input = el('input', { type: 'checkbox', class: 'ui-switch', role: 'switch', 'aria-label': label });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  // Enter toggles as well as Space, matching how every other menu item activates.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) input.click();
  });
  return { element: input, set: (next) => (input.checked = next) };
}

/**
 * Range slider with a live value read-out; `format` turns the value into the read-out text. An
 * arrow key goes to the next multiple of `stride`: by single steps the way would be too long.
 */
export function slider({ min, max, step, stride = step, value, format, onInput, label }) {
  const input = el('input', { type: 'range', class: 'ui-slider', min, max, step, 'aria-label': label });
  const output = el('output', { class: 'ui-slider-value' });
  function paint() {
    const fraction = (Number(input.value) - min) / (max - min);
    input.style.setProperty('--at', fraction.toFixed(4));
    output.textContent = format(Number(input.value));
  }
  input.value = value;
  paint();
  input.addEventListener('input', () => {
    paint();
    onInput(Number(input.value));
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const before = input.value;
    // The small share keeps a multiple that rounding left just short of itself from counting as one step.
    const strides = Number(before) / stride;
    input.value = stride * (event.key === 'ArrowRight' ? Math.floor(strides + 0.001) + 1 : Math.ceil(strides - 0.001) - 1);
    if (input.value !== before) input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return {
    element: el('div', { class: 'ui-slider-wrap' }, input, output),
    set(next) {
      input.value = next;
      paint();
    },
  };
}

/**
 * Swatch row with a custom colour at the end. The custom swatch wraps a native colour input, so
 * any colour is one click away without a bespoke picker.
 */
export function colorField(swatches, value, onChange, label) {
  const root = el('div', { class: 'ui-swatches', role: 'radiogroup', 'aria-label': label });
  const buttons = swatches.map((hex) =>
    el('button', {
      type: 'button',
      class: 'ui-swatch',
      role: 'radio',
      'data-sound': 'detent',
      'data-color': hex,
      title: hex,
      'aria-label': hex,
      style: `--swatch:${hex}`,
      onclick: () => set(hex, true),
    }),
  );
  const picker = el('input', { type: 'color', 'aria-label': `${label}: custom colour`, tabindex: '-1' });
  const custom = el(
    'label',
    { class: 'ui-swatch ui-swatch-custom', title: 'Custom colour', tabindex: '0' },
    picker,
  );
  custom.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      picker.click();
      event.preventDefault();
    }
  });
  picker.addEventListener('input', () => set(picker.value, true));
  root.append(...buttons, custom);

  function set(hex, notify) {
    value = hex.toLowerCase();
    let matched = false;
    for (const button of buttons) {
      const on = button.dataset.color === value;
      matched ||= on;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-checked', on ? 'true' : 'false');
    }
    custom.classList.toggle('is-on', !matched);
    custom.style.setProperty('--swatch', value);
    picker.value = value;
    if (notify) onChange(value);
  }
  set(value, false);
  return { element: root, set: (hex) => set(hex, false) };
}

/** A grid of cards of which one is chosen. options: [{ value, content }] */
export function cards(options, onPick, label) {
  const root = el('div', { class: 'ui-cards', role: 'radiogroup', 'aria-label': label });
  const buttons = options.map(({ value, content }) =>
    el('button', { type: 'button', class: 'ui-card', role: 'radio', 'data-value': value, 'data-sound': 'detent', onclick: () => onPick(value) }, content),
  );
  root.append(...buttons);
  return {
    element: root,
    set(value) {
      for (const card of buttons) {
        const on = card.dataset.value === value;
        card.classList.toggle('is-on', on);
        card.setAttribute('aria-checked', String(on));
      }
    },
    /** Marks one card as loading; null when it is done. */
    setBusy(value) {
      for (const card of buttons) card.setAttribute('aria-busy', String(card.dataset.value === value));
    },
  };
}

/** `icon` is a node from icons.js. */
export function button(label, onClick, { variant = '', hint, icon, sound } = {}) {
  return el(
    'button',
    { type: 'button', class: `ui-button ${variant}`.trim(), 'data-sound': sound, onclick: onClick },
    icon,
    el('span', { class: 'ui-button-label', text: label }),
    hint ? el('span', { class: 'ui-button-hint', text: hint }) : null,
  );
}

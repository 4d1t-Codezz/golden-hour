// Small DOM building blocks shared by the menu screens. Every interactive widget is a native
// element (button, input) so keyboard, gamepad focus and screen readers work without extra code.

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

/**
 * Segmented control. Left/Right move the choice when it has focus, so a gamepad d-pad can
 * change it without entering a sub-menu.
 */
export function segmented(options, value, onChange, label) {
  const root = el('div', { class: 'ui-segmented', role: 'radiogroup', 'aria-label': label });
  const buttons = options.map(({ value: optionValue, label: optionLabel }) =>
    el('button', {
      type: 'button',
      class: 'ui-segment',
      role: 'radio',
      'data-value': optionValue,
      'data-nav': 'row',
      text: optionLabel,
      onclick: () => set(optionValue, true),
    }),
  );
  root.append(...buttons);

  function set(next, notify) {
    value = next;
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
    if (nextIndex === index) return;
    set(options[nextIndex].value, true);
    buttons[nextIndex].focus();
    event.preventDefault();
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
    input.checked = !input.checked;
    onChange(input.checked);
    event.preventDefault();
  });
  return { element: input, set: (next) => (input.checked = next) };
}

/** Range slider with a live value read-out; `format` turns the value into the read-out text. */
export function slider({ min, max, step, value, format, onInput, label }) {
  const input = el('input', { type: 'range', class: 'ui-slider', min, max, step, 'aria-label': label });
  const output = el('output', { class: 'ui-slider-value' });
  function paint() {
    const fraction = (Number(input.value) - min) / (max - min);
    input.style.setProperty('--fill', `${(fraction * 100).toFixed(1)}%`);
    output.textContent = format(Number(input.value));
  }
  input.value = value;
  paint();
  input.addEventListener('input', () => {
    paint();
    onInput(Number(input.value));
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
      'data-nav': 'row',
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
    { class: 'ui-swatch ui-swatch-custom', title: 'Custom colour', tabindex: '0', 'data-nav': 'row' },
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

export function button(label, onClick, { variant = '', hint, icon } = {}) {
  return el(
    'button',
    { type: 'button', class: `ui-button ${variant}`.trim(), onclick: onClick },
    icon ? el('span', { class: 'ui-button-icon', 'aria-hidden': 'true', text: icon }) : null,
    el('span', { class: 'ui-button-label', text: label }),
    hint ? el('span', { class: 'ui-button-hint', text: hint }) : null,
  );
}

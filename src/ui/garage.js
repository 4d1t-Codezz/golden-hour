// Livery editor panel. Every edit is applied live through onChange (the car repaints at once);
// Save persists to localStorage, Revert returns to the last saved livery.
import { FINISHES, LIVERY_PRESETS, MAX_NUMBER_LENGTH, STRIPE_STYLES, factoryLivery, sanitizeLivery, sanitizeNumber } from '../game/livery.js';
import { CAR_SPECS } from '../game/carSpecs.js';
import { carFigures } from './format.js';
import { CAR_MODELS, DEFAULT_CAR, carModelOrDefault } from '../world/carModels.js';
import { loadLivery, randomLivery, saveLivery } from './liveryStore.js';
import { button, colorField, el, row, segmented, slider } from './widgets.js';

const PAINT_SWATCHES = [
  '#f1f0ea',
  '#bdb9ae',
  '#7d868b',
  '#2b2d31',
  '#0c0d10',
  '#b8121c',
  '#f08a00',
  '#e8c400',
  '#4f9e2f',
  '#1e57c2',
  '#10233f',
  '#6b2d8f',
];
const DETAIL_SWATCHES = ['#111214', '#65666a', '#c9cacc', '#f1f0ea', '#a3823f', '#b3141c', '#e8b100', '#1e57c2', '#f08a00'];

const capitalise = (word) => word[0].toUpperCase() + word.slice(1);
const percent = (value) => `${Math.round(value * 100)}%`;

function presetCard(preset, onPick) {
  const { paint, accent, stripes, stripeColor } = preset.livery;
  return el(
    'button',
    { type: 'button', class: 'ui-preset', 'data-preset': preset.id, onclick: () => onPick(preset) },
    el(
      'span',
      {
        class: 'ui-preset-chip',
        style: `--paint:${paint};--accent:${accent};--stripe:${stripes === 'none' ? 'transparent' : stripeColor}`,
      },
      el('i'),
    ),
    el('span', { class: 'ui-preset-name', text: preset.name }),
  );
}

export function createGaragePanel({ storage, onChange, onModel, onToast }) {
  let model = DEFAULT_CAR;
  try {
    model = carModelOrDefault(storage?.getItem('drive.model'));
  } catch {}
  const selector = el('select', {class:'ui-select ui-model-select', 'aria-label':'Car'});
  for (const [value, { label }] of Object.entries(CAR_MODELS)) selector.append(el('option', { value, text: label }));
  selector.value = model;
  const figures = el('p', { class: 'ui-car-figures', text: carFigures(CAR_SPECS[model]) });
  // Paint not saved yet, so that looking at another car does not wash it off.
  const unsaved = {};
  selector.addEventListener('change', () => {
    unsaved[model] = livery;
    model = selector.value;
    figures.textContent = carFigures(CAR_SPECS[model]);
    onModel(model);
    saved = loadLivery(storage, model);
    replace(unsaved[model] ?? saved);
    try { storage?.setItem('drive.model',model); }
    catch { onToast?.('Car selected for this session'); }
  });
  let saved = loadLivery(storage, model);
  let livery = { ...saved };

  const status = el('span', { class: 'ui-garage-status' });
  const presets = el(
    'div',
    { class: 'ui-presets' },
    LIVERY_PRESETS.map((preset) => presetCard(preset, (picked) => replace(picked.livery))),
  );

  const edit = (key) => (value) => {
    livery = sanitizeLivery({ ...livery, [key]: value });
    changed();
  };

  const number = el('input', {
    type: 'text',
    class: 'ui-text',
    maxlength: String(MAX_NUMBER_LENGTH),
    placeholder: '—',
    'aria-label': 'Race number',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  number.addEventListener('input', () => {
    const clean = sanitizeNumber(number.value);
    if (clean !== number.value) number.value = clean;
    edit('number')(clean);
  });

  const controls = {
    paint: colorField(PAINT_SWATCHES, livery.paint, edit('paint'), 'Paint'),
    finish: segmented(
      FINISHES.map((value) => ({ value, label: capitalise(value) })),
      livery.finish,
      edit('finish'),
      'Finish',
    ),
    flake: slider({ min: 0, max: 1, step: 0.01, value: livery.flake, format: percent, onInput: edit('flake'), label: 'Metallic flake' }),
    accent: colorField(PAINT_SWATCHES, livery.accent, edit('accent'), 'Accent'),
    stripes: segmented(
      STRIPE_STYLES.map((value) => ({ value, label: capitalise(value) })),
      livery.stripes,
      edit('stripes'),
      'Stripes',
    ),
    stripeColor: colorField(PAINT_SWATCHES, livery.stripeColor, edit('stripeColor'), 'Stripe colour'),
    number: { element: number, set: (value) => (number.value = value) },
    numberColor: colorField(DETAIL_SWATCHES, livery.numberColor, edit('numberColor'), 'Number colour'),
    wheelColor: colorField(DETAIL_SWATCHES, livery.wheelColor, edit('wheelColor'), 'Wheels'),
    caliperColor: colorField(DETAIL_SWATCHES, livery.caliperColor, edit('caliperColor'), 'Brake calipers'),
    windowTint: slider({
      min: 0,
      max: 1,
      step: 0.01,
      value: livery.windowTint,
      format: percent,
      onInput: edit('windowTint'),
      label: 'Window tint',
    }),
  };

  const group = (title, ...rows) => el('div', { class: 'ui-group' }, el('h3', { class: 'ui-group-title', text: title }), ...rows);
  const stacked = (label, control) =>
    el('div', { class: 'ui-row is-stacked' }, el('div', { class: 'ui-row-label' }, el('span', { text: label })), control);

  const body = el(
    'div',
    { class: 'ui-garage-body' },
    group('Car', selector, figures),
    group('Presets', presets),
    group(
      'Paint',
      stacked('Body colour', controls.paint.element),
      stacked('Finish', controls.finish.element),
      row('Metallic flake', controls.flake.element),
      stacked('Accent', controls.accent.element),
    ),
    group(
      'Graphics',
      stacked('Stripes', controls.stripes.element),
      stacked('Stripe colour', controls.stripeColor.element),
      row('Race number', number, 'Up to 3 letters or digits'),
      stacked('Number colour', controls.numberColor.element),
    ),
    group(
      'Details',
      stacked('Wheels', controls.wheelColor.element),
      stacked('Brake calipers', controls.caliperColor.element),
      row('Window tint', controls.windowTint.element),
    ),
  );

  const actions = el(
    'div',
    { class: 'ui-garage-actions' },
    button('Randomize', () => replace(randomLivery())),
    button('Factory', () => replace(factoryLivery(model))),
    button('Revert', () => {
      replace(saved);
      onToast?.('Livery reverted');
    }),
    button('Save', save, { variant: 'is-primary' }),
  );

  const element = el('div', { class: 'ui-garage' }, body, el('div', { class: 'ui-garage-foot' }, status, actions));

  function isDirty() {
    return JSON.stringify(livery) !== JSON.stringify(saved);
  }

  function paintStatus() {
    const dirty = isDirty();
    status.textContent = dirty ? 'Unsaved changes' : 'Saved';
    status.classList.toggle('is-dirty', dirty);
    for (const card of presets.children) {
      const preset = LIVERY_PRESETS.find((candidate) => candidate.id === card.dataset.preset);
      card.classList.toggle('is-on', JSON.stringify(sanitizeLivery(preset.livery)) === JSON.stringify(livery));
    }
  }

  function changed() {
    paintStatus();
    onChange(livery);
  }

  function replace(next) {
    livery = sanitizeLivery(next);
    for (const [key, control] of Object.entries(controls)) control.set(livery[key]);
    changed();
  }

  function save() {
    if (saveLivery(storage, livery, model)) {
      saved = { ...livery };
      onToast?.('Livery saved');
    } else {
      onToast?.('Could not save: browser storage is unavailable');
    }
    paintStatus();
  }

  paintStatus();
  return {
    element,
    get model() {
      return model;
    },
    get livery() {
      return livery;
    },
    /** The livery to apply at start-up (the saved one). */
    get saved() {
      return saved;
    },
    isDirty,
  };
}

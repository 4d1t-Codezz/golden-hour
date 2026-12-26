// Car and livery editor panel. Every edit is applied through onChange (the car repaints at once) and
// saved; Undo returns to the livery the car had when the garage was opened.
import { FINISHES, LIVERY_PRESETS, MAX_NUMBER_LENGTH, PATTERNS, STRIPE_STYLES, factoryLivery, sanitizeLivery, sanitizeNumber } from '../game/livery.js';
import { CAR_SPECS } from '../game/carSpecs.js';
import { carFigures } from './format.js';
import { CAR_MODELS, DEFAULT_CAR, carModelOrDefault } from '../world/carModels.js';
import { loadLivery, randomLivery, saveLivery } from './liveryStore.js';
import { button, cards, colorField, el, group, row, segmented, slider, stackedRow, toggle } from './widgets.js';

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

function presetCard({ id, name, livery: { paint, accent, stripes, stripeColor } }) {
  const chip = `--paint:${paint};--accent:${accent};--stripe:${stripes === 'none' ? 'transparent' : stripeColor}`;
  return { value: id, content: [el('span', { class: 'ui-preset-chip', style: chip }, el('i')), el('span', { text: name })] };
}

const carContent = (model, label) => [
  el('img', { src: `assets/thumbnails/${model}.webp`, alt: '', width: 560, height: 250, loading: 'lazy', draggable: 'false' }),
  el('span', { text: label }),
];

export function createGaragePanel({ storage, onChange, onModel, onToast }) {
  let model = DEFAULT_CAR;
  try {
    model = carModelOrDefault(storage?.getItem('drive.model'));
  } catch {}
  let livery = loadLivery(storage, model);
  /** By car, the livery it had when the garage was opened. */
  let before = { [model]: livery };
  /** By car, what was changed since the game started: it lasts even where nothing can be saved. */
  const edited = {};
  let storageFailed = false;

  const name = el('h3', { class: 'ui-car-name', role: 'status' });
  const figures = el('dl', { class: 'ui-car-figures' });
  const cars = cards(Object.entries(CAR_MODELS).map(([value, { label }]) => ({ value, content: carContent(value, label) })), chooseCar, 'Car');
  cars.element.classList.add('ui-cars');
  // A plain wheel goes up and down; the shelf goes left and right.
  cars.element.addEventListener('wheel', (event) => {
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    cars.element.scrollLeft += event.deltaY;
    event.preventDefault();
  }, { passive: false });
  const presets = cards(LIVERY_PRESETS.map(presetCard), (id) => replace(LIVERY_PRESETS.find((preset) => preset.id === id).livery), 'Ready-made liveries');

  function showCar() {
    cars.set(model);
    name.textContent = CAR_MODELS[model].label;
    figures.replaceChildren(...carFigures(CAR_SPECS[model]).map((figure) =>
      el('div', {}, el('dt', { text: figure.name }), el('dd', {}, figure.value, el('small', { text: figure.unit })))));
    editor.hidden = Boolean(CAR_MODELS[model].printed);
    teamNote.hidden = !editor.hidden;
    wingNameRow.hidden = !CAR_MODELS[model].wingLettering;
    carbonRow.hidden = !CAR_MODELS[model].carbonPanels;
    bringIntoView('smooth');
  }

  /** The car on show stands in the middle of the shelf. */
  function bringIntoView(behavior) {
    cars.element.querySelector('.is-on')?.scrollIntoView({ behavior, block: 'nearest', inline: 'center' });
  }

  async function chooseCar(next) {
    if (next === model) return;
    model = next;
    showCar();
    cars.setBusy(model);
    const shown = onModel(model);
    livery = edited[model] ?? loadLivery(storage, model);
    before[model] ??= livery;
    show(livery);
    try {
      storage?.setItem('drive.model', model);
    } catch {
      warnNotSaved();
    }
    await shown;
    // Another car may have been picked while this one loaded.
    if (model !== next) return;
    cars.setBusy(null);
  }

  const edit = (key) => (value) => {
    livery = sanitizeLivery({ ...livery, [key]: value });
    showState();
    onChange(livery);
    save();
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
    flake: slider({ min: 0, max: 1, step: 0.01, stride: 0.05, value: livery.flake, format: percent, onInput: edit('flake'), label: 'Metallic flake' }),
    accent: colorField(PAINT_SWATCHES, livery.accent, edit('accent'), 'Accent'),
    stripes: segmented(
      STRIPE_STYLES.map((value) => ({ value, label: capitalise(value) })),
      livery.stripes,
      edit('stripes'),
      'Stripes',
    ),
    stripeColor: colorField(PAINT_SWATCHES, livery.stripeColor, edit('stripeColor'), 'Stripe colour'),
    number: { element: number, set: (value) => (number.value = value) },
    pattern: segmented(
      PATTERNS.map((value) => ({ value, label: capitalise(value) })),
      livery.pattern,
      edit('pattern'),
      'Pattern',
    ),
    bareCarbon: toggle(livery.bareCarbon, edit('bareCarbon'), 'Bare carbon'),
    wingName: toggle(livery.wingName, edit('wingName'), 'Name on the wing'),
    numberColor: colorField(DETAIL_SWATCHES, livery.numberColor, edit('numberColor'), 'Number colour'),
    wheelColor: colorField(DETAIL_SWATCHES, livery.wheelColor, edit('wheelColor'), 'Wheels'),
    caliperColor: colorField(DETAIL_SWATCHES, livery.caliperColor, edit('caliperColor'), 'Brake calipers'),
    trimColor: colorField(DETAIL_SWATCHES, livery.trimColor, edit('trimColor'), 'Bumpers and sills'),
    tyreColor: colorField(DETAIL_SWATCHES, livery.tyreColor, edit('tyreColor'), 'Tyres'),
    windowTint: slider({
      min: 0,
      max: 1,
      step: 0.01,
      stride: 0.05,
      value: livery.windowTint,
      format: percent,
      onInput: edit('windowTint'),
      label: 'Window tint',
    }),
  };

  const carbonRow = row('Bare carbon', controls.bareCarbon.element, 'Bonnet, roof and wing');
  const wingNameRow = row('Name on the wing', controls.wingName.element);
  const undoButton = button('Undo', () => {
    if (isChanged()) replace(before[model]);
  });
  // A racing car wears its team's colours: there is nothing to paint.
  const teamNote = group('Livery', el('p', { class: 'ui-note', text: 'This car keeps its team livery.' }));
  const editor = el(
    'div',
    { class: 'ui-garage' },
    group(
      'Livery',
      presets.element,
      el('div', { class: 'ui-actions' }, button('Surprise me', () => replace(randomLivery())), button('Factory', () => replace(factoryLivery(model))), undoButton),
    ),
    group(
      'Paint',
      stackedRow('Body', controls.paint.element),
      stackedRow('Finish', controls.finish.element),
      row('Metallic flake', controls.flake.element),
      stackedRow('Accent', controls.accent.element),
    ),
    group(
      'Stripes and number',
      stackedRow('Stripes', controls.stripes.element),
      stackedRow('Stripe colour', controls.stripeColor.element),
      wingNameRow,
      carbonRow,
      stackedRow('Pattern', controls.pattern.element),
      row('Race number', number, 'Up to 3 letters or digits'),
      stackedRow('Number colour', controls.numberColor.element),
    ),
    group(
      'Details',
      stackedRow('Wheels', controls.wheelColor.element),
      stackedRow('Brake calipers', controls.caliperColor.element),
      stackedRow('Tyres', controls.tyreColor.element),
      stackedRow('Bumpers and sills', controls.trimColor.element),
      row('Window tint', controls.windowTint.element),
    ),
  );
  const element = el('div', {}, teamNote, editor);

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isChanged = () => !same(livery, before[model]);

  function warnNotSaved() {
    if (!storageFailed) onToast?.('Your browser does not let the game save. Changes last until you close it.');
    storageFailed = true;
  }

  function showState() {
    // Not disabled: the control with the focus must not vanish from under it.
    undoButton.setAttribute('aria-disabled', String(!isChanged()));
    presets.set(LIVERY_PRESETS.find((preset) => same(sanitizeLivery(preset.livery), livery))?.id);
  }

  function save() {
    edited[model] = livery;
    if (!saveLivery(storage, livery, model)) warnNotSaved();
  }

  function show(next) {
    livery = next;
    for (const [key, control] of Object.entries(controls)) control.set(livery[key]);
    showState();
    onChange(livery);
  }

  function replace(next) {
    show(sanitizeLivery(next));
    save();
  }

  showCar();
  showState();
  return {
    element,
    /** What stands beside the panel: the car's name and figures, and the shelf with all cars. */
    title: el('div', { class: 'ui-car-title' }, name, figures),
    shelf: el('div', { class: 'ui-shelf' }, cars.element),
    get model() {
      return model;
    },
    get livery() {
      return livery;
    },
    /** The garage opens: from here on Undo leads back to how the cars look now. */
    enter() {
      before = { [model]: livery };
      showState();
      bringIntoView('instant');
    },
  };
}

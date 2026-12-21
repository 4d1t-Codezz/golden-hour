import { el, slider, segmented, button, row } from './widgets.js';
import { runSummary } from './format.js';
import { clockLabel } from '../game/session.js';

export function freewayPanel(settings, apply) {
  let next = { ...settings };
  const time = slider({
    min: 0,
    max: 23.5,
    step: 0.5,
    value: next.hour,
    label: 'Time of day',
    format: clockLabel,
    onInput: (v) => {
      next.hour = v;
      presets.set(v);
    },
  });
  const presets = segmented(
    [
      { value: 18.5, label: 'Sunset' },
      { value: 19, label: 'Dusk' },
      { value: 22, label: 'Night' },
    ],
    next.hour,
    (v) => {
      next.hour = v;
      time.set(v);
    },
    'Lighting',
  );
  const density = slider({
    min: 0,
    max: 100,
    step: 5,
    value: next.density,
    label: 'Traffic density',
    format: (v) => (v ? v + '%' : 'Off'),
    onInput: (v) => (next.density = v),
  });
  const pace = slider({
    min: 60,
    max: 140,
    step: 5,
    value: next.pace,
    label: 'Traffic speed',
    format: (v) => v + '%',
    onInput: (v) => (next.pace = v),
  });
  const sky = segmented(
    [
      { value: 'clear', label: 'Clear' },
      { value: 'haze', label: 'Haze' },
      { value: 'mist', label: 'After rain' },
      { value: 'rain', label: 'Rain' },
    ],
    next.sky,
    (v) => (next.sky = v),
    'Weather',
  );
  const runs = el('ol', { class: 'ui-runs' });
  const element = el(
    'div',
    { class: 'ui-settings ui-freeway' },
    row('Lighting', presets.element),
    row('Time of day', time.element),
    row('Weather', sky.element),
    row('Traffic density', density.element, '0% clears the freeway'),
    row('Traffic speed', pace.element, 'Relative to normal lane speeds'),
    el('p', { text: 'Pass within six seconds to build a streak. Switch sides within 2.5 seconds for a weave bonus. Any contact ends the run.' }),
    button('Apply changes', () => apply({ ...next }), { variant: 'is-primary' }),
    el('h3', { text: 'Best runs' }),
    runs,
  );
  function reset() {
    next = { ...settings };
    time.set(next.hour);
    presets.set(next.hour);
    density.set(next.density);
    pace.set(next.pace);
    sky.set(next.sky);
  }
  function setRuns(list, units) {
    runs.replaceChildren(
      ...(list.length
        ? list.map((run) => el('li', { text: runSummary(run, units) }))
        : [el('li', { class: 'is-empty', text: 'Pass a car to start your first run.' })]),
    );
  }
  return { element, reset, setRuns };
}

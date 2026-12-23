import { el, group, row, segmented, slider, stackedRow } from './widgets.js';
import { runSummary } from './format.js';
import { clockLabel } from '../game/session.js';

const SKIES = [
  { value: 'clear', label: 'Clear' },
  { value: 'haze', label: 'Haze' },
  { value: 'mist', label: 'After rain' },
  { value: 'rain', label: 'Rain' },
];

/** "19:00 · Clear" */
export function freewaySummary({ hour, sky }) {
  return `${clockLabel(hour)} · ${SKIES.find(({ value }) => value === sky).label}`;
}

/** Time, weather and traffic. `onChange` gets the whole settings after each change, at once. */
export function freewayPanel(settings, onChange) {
  const change = (part) => onChange({ ...settings, ...part });
  const time = slider({
    min: 0,
    max: 23.5,
    step: 0.5,
    value: settings.hour,
    label: 'Time of day',
    format: clockLabel,
    onInput: (hour) => {
      lighting.set(hour);
      change({ hour });
    },
  });
  const lighting = segmented(
    [
      { value: 13, label: 'Day' },
      { value: 18.5, label: 'Sunset' },
      { value: 19, label: 'Dusk' },
      { value: 22, label: 'Night' },
    ],
    settings.hour,
    (hour) => {
      time.set(hour);
      change({ hour });
    },
    'Light',
  );
  const sky = segmented(SKIES, settings.sky, (value) => change({ sky: value }), 'Weather');
  const density = slider({
    min: 0,
    max: 100,
    step: 5,
    value: settings.density,
    label: 'Amount of traffic',
    format: (v) => (v ? v + '%' : 'Off'),
    onInput: (value) => change({ density: value }),
  });
  const pace = slider({
    min: 60,
    max: 140,
    step: 5,
    value: settings.pace,
    label: 'Speed of traffic',
    format: (v) => v + '%',
    onInput: (value) => change({ pace: value }),
  });
  const guestNote = el('p', { class: 'ui-note', text: 'The host of the room sets the time, weather and traffic.' });
  const choices = el(
    'fieldset',
    { class: 'ui-fieldset' },
    group('Time and weather', stackedRow('Light', lighting.element), row('Time', time.element), stackedRow('Weather', sky.element)),
    group('Traffic', row('Amount', density.element), row('Speed', pace.element), el('p', { class: 'ui-note', text: 'Changing the traffic ends the current run.' })),
  );
  const runs = el('ol', { class: 'ui-runs' });
  const element = el(
    'div',
    { class: 'ui-settings ui-freeway' },
    guestNote,
    choices,
    group(
      'Best runs',
      runs,
      el('p', { class: 'ui-note', text: 'Pass within six seconds to build a streak. Switch sides within 2.5 seconds for a weave bonus. Any contact ends the run.' }),
    ),
  );
  guestNote.hidden = true;

  /** Shows what `settings` holds now: a room host may have changed it. */
  function refresh() {
    time.set(settings.hour);
    lighting.set(settings.hour);
    density.set(settings.density);
    pace.set(settings.pace);
    sky.set(settings.sky);
  }
  function setGuest(isGuest) {
    choices.disabled = isGuest;
    guestNote.hidden = !isGuest;
  }
  function setRuns(list, units) {
    runs.replaceChildren(
      ...(list.length
        ? list.map((run) => el('li', { text: runSummary(run, units) }))
        : [el('li', { class: 'is-empty', text: 'Pass a car to start your first run.' })]),
    );
  }
  return { element, refresh, setGuest, setRuns };
}

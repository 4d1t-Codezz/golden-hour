// Settings screen body. It edits a settings object (see settingsStore.js) and reports each
// change; persistence and applying the change to the game are the caller's job.
import { QUALITY_TIERS } from '../core/quality.js';
import { DEFAULT_SETTINGS, FOV_RANGE } from './settingsStore.js';
import { el, row, segmented, slider, toggle } from './widgets.js';

const percent = (value) => `${Math.round(value * 100)}%`;

export function createSettingsPanel({ settings, onChange }) {
  const controls = {
    quality: segmented(
      Object.entries(QUALITY_TIERS).map(([value, tier]) => ({ value, label: tier.label })),
      settings.quality,
      (value) => onChange('quality', value),
      'Graphics quality',
    ),
    motionBlur: toggle(settings.motionBlur, (value) => onChange('motionBlur', value), 'Motion blur'),
    fov: slider({
      ...FOV_RANGE,
      value: settings.fov,
      format: (value) => `${value}°`,
      onInput: (value) => onChange('fov', value),
      label: 'Camera field of view',
    }),
    units: segmented(
      [
        { value: 'kmh', label: 'km/h' },
        { value: 'mph', label: 'mph' },
      ],
      settings.units,
      (value) => onChange('units', value),
      'Speed units',
    ),
    masterVolume: slider({
      min: 0,
      max: 1,
      step: 0.01,
      value: settings.masterVolume,
      format: percent,
      onInput: (value) => onChange('masterVolume', value),
      label: 'Master volume',
    }),
    engineVolume: slider({
      min: 0,
      max: 1,
      step: 0.01,
      value: settings.engineVolume,
      format: percent,
      onInput: (value) => onChange('engineVolume', value),
      label: 'Engine volume',
    }),
    effectsVolume: slider({
      min: 0,
      max: 1,
      step: 0.01,
      value: settings.effectsVolume,
      format: percent,
      onInput: (value) => onChange('effectsVolume', value),
      label: 'Effects volume',
    }),
    showStats: toggle(settings.showStats, (value) => onChange('showStats', value), 'Performance stats'),
  };

  const group = (title, ...rows) => el('div', { class: 'ui-group' }, el('h3', { class: 'ui-group-title', text: title }), ...rows);

  const element = el(
    'div',
    { class: 'ui-settings' },
    group(
      'Graphics',
      row('Quality', controls.quality.element, 'Auto adapts resolution to hold the frame rate'),
      row('Motion blur', controls.motionBlur.element),
      row('Field of view', controls.fov.element),
    ),
    group('Display', row('Speed units', controls.units.element), row('Performance stats', controls.showStats.element, 'F3')),
    group(
      'Audio',
      row('Master', controls.masterVolume.element),
      row('Engine', controls.engineVolume.element),
      row('Effects', controls.effectsVolume.element),
    ),
  );

  /** Pulls values in after changes made elsewhere (number keys, F3, reset to defaults). */
  function refresh(next) {
    for (const [key, control] of Object.entries(controls)) control.set(next[key]);
  }

  return { element, refresh, defaults: DEFAULT_SETTINGS };
}

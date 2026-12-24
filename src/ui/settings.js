// Settings screen body. It edits a settings object (see settingsStore.js) and reports each
// change; persistence and applying the change to the game are the caller's job.
import { QUALITY_TIERS } from '../core/quality.js';
import { FOV_RANGE } from './settingsStore.js';
import { MUSIC_SOURCES } from '../music/musicPlayer.js';
import { el, group, row, segmented, slider, stackedRow, toggle } from './widgets.js';

const percent = (value) => (value ? `${Math.round(value * 100)}%` : 'Off');

export function createSettingsPanel({ settings, musicSources, onChange }) {
  const volume = (key, label) =>
    slider({ min: 0, max: 1, step: 0.01, stride: 0.05, value: settings[key], format: percent, onInput: (value) => onChange(key, value), label });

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
    steerLean: toggle(settings.steerLean, (value) => onChange('steerLean', value), 'Lean into corners'),
    masterVolume: volume('masterVolume', 'Master volume'),
    engineVolume: volume('engineVolume', 'Engine volume'),
    effectsVolume: volume('effectsVolume', 'Effects volume'),
    menuVolume: volume('menuVolume', 'Menu sounds volume'),
    music: segmented(
      [...musicSources.map((value) => ({ value, label: MUSIC_SOURCES[value].label })), { value: 'off', label: 'Off' }],
      settings.music,
      (value) => onChange('music', value),
      'Play music from',
    ),
    showStats: toggle(settings.showStats, (value) => onChange('showStats', value), 'Performance stats'),
  };

  const element = el(
    'div',
    { class: 'ui-settings' },
    group(
      'Graphics',
      stackedRow('Quality', controls.quality.element, 'Auto keeps the picture smooth'),
      row('Motion blur', controls.motionBlur.element),
      row('Field of view', controls.fov.element),
      row('Performance stats', controls.showStats.element, 'F3'),
    ),
    group('Driving', row('Lean into corners', controls.steerLean.element, 'The view tilts as you steer')),
    group(
      'Sound',
      row('Master', controls.masterVolume.element),
      row('Engine', controls.engineVolume.element),
      row('Effects', controls.effectsVolume.element, 'Tyres, wind, rain and crashes'),
      row('Menu sounds', controls.menuVolume.element),
      stackedRow('Music', controls.music.element),
    ),
  );

  /** Pulls values in after changes made elsewhere (number keys, F3, reset to defaults). */
  function refresh(next) {
    for (const [key, control] of Object.entries(controls)) control.set(next[key]);
  }

  return { element, refresh };
}

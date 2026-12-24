// Pure presentation helpers shared by the HUD, the damage panel and the menus.

const KMH_PER_MS = 3.6;
const MPH_PER_MS = 2.236936;

export function speedInUnits(metresPerSecond, units) {
  return Math.abs(metresPerSecond) * (units === 'mph' ? MPH_PER_MS : KMH_PER_MS);
}

export const unitLabel = (units) => (units === 'mph' ? 'mph' : 'km/h');

export function formatLapTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '-:--.---';
  const millis = Math.round(seconds * 1000);
  const minutes = Math.floor(millis / 60000);
  const rest = millis - minutes * 60000;
  const whole = Math.floor(rest / 1000);
  return `${minutes}:${String(whole).padStart(2, '0')}.${String(rest - whole * 1000).padStart(3, '0')}`;
}

/** "1:42" */
export function formatMinutes(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** A distance ahead as road signs give it: "1.2 mi", "900 ft", "1.2 km", "850 m". */
export function formatDistance(metres, units) {
  if (units === 'mph') {
    // Below that the feet round to a thousand.
    const miles = metres / 1609.344;
    return miles >= 0.195 ? `${miles.toFixed(1)} mi` : `${Math.floor((metres * 3.28084) / 100 + 0.5) * 100} ft`;
  }
  const rounded = Math.floor(metres / 50 + 0.5) * 50;
  return rounded >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${rounded} m`;
}

const SECTION_LABELS = {
  forest: 'Forest',
  mountain: 'Mountain pass',
  bridge: 'Bridge',
  tunnel: 'Tunnel',
  town: 'Town',
  lakeside: 'Lakeside',
  valley: 'Valley',
};

/** "12,340 pts · ×8 · 112 mph avg · 3.2 mi · 1:42" */
export function runSummary(run, units) {
  const metric = unitLabel(units) !== 'mph';
  const distance = metric ? `${(run.distance / 1000).toFixed(1)} km` : `${(run.distance / 1609.344).toFixed(1)} mi`;
  return [
    `${run.points.toLocaleString('en-US')} pts`,
    `×${run.combo}`,
    `${Math.round(speedInUnits(run.averageSpeed, units))} ${unitLabel(units)} avg`,
    distance,
    formatMinutes(run.time),
  ].join(' · ');
}

/**
 * A garage car's published figures: "759 hp · 0–60 mph in 2.5 s · 217 mph"; empty without any. A maker that
 * keeps the power to itself may have given the torque at the wheels.
 */
export function carFigures(spec) {
  if (!spec) return [];
  const { hp, wheelTorque, zeroToSixty, zeroTo100, topMph } = spec.published;
  // Some makers only state the metric sprint, to 100 km/h.
  const sprint = zeroToSixty ? { name: '0–60 mph', value: zeroToSixty } : { name: '0–62 mph', value: zeroTo100 };
  return [
    // Tesla gives no power, only the torque at the wheels.
    hp ? { name: 'Power', value: hp.toLocaleString('en-US'), unit: 'hp' } : { name: 'Wheel torque', value: wheelTorque.toLocaleString('en-US'), unit: 'Nm' },
    { name: sprint.name, value: sprint.value.toFixed(1), unit: 's' },
    { name: 'Top speed', value: String(topMph), unit: 'mph' },
  ];
}

export function sectionLabel(kind) {
  if (!kind) return '';
  return SECTION_LABELS[kind] ?? kind[0].toUpperCase() + kind.slice(1);
}

export function revFraction(rpm, idleRpm, maxRpm) {
  return Math.min(1, Math.max(0, (rpm - idleRpm) / (maxRpm - idleRpm)));
}

// Fractions of the redline where each of the three shift-light stages comes on.
const SHIFT_STAGES = [0.86, 0.92, 0.975];

/** 0 = off, 1..3 = progressively more urgent; 3 is the flashing "shift now" stage. */
export function shiftLightLevel(rpm, redline) {
  const fraction = rpm / redline;
  let level = 0;
  for (const stage of SHIFT_STAGES) if (fraction >= stage) level++;
  return level;
}

/** Toast text for a damage.takeEvents() entry, or null when the event deserves none. */
export function damageToastText(event) {
  if (event?.type === 'damage') return `${event.title} — ${event.label}`;
  if (event?.type === 'repaired') return 'Car repaired';
  return null;
}

export const SILHOUETTE_ZONES = Object.freeze([
  'front',
  'rear',
  'bodyLeft',
  'bodyRight',
  'engine',
  'wheelFL',
  'wheelFR',
  'wheelRL',
  'wheelRR',
]);

/** Folds damage.report() entries onto the top-view silhouette: wheels take suspension or tyre. */
export function zoneSeverities(report) {
  const zones = Object.fromEntries(SILHOUETTE_ZONES.map((zone) => [zone, 0]));
  for (const entry of report ?? []) {
    const corner = /^(?:suspension|tyre)(FL|FR|RL|RR)$/.exec(entry.zone);
    const key = corner ? `wheel${corner[1]}` : entry.zone;
    if (key in zones) zones[key] = Math.max(zones[key], entry.severity);
  }
  return zones;
}

/** Severity bands share damage.js thresholds so colours and labels always agree. */
export function severityTone(severity) {
  if (severity < 0.01) return 'ok';
  if (severity < 0.25) return 'minor';
  if (severity < 0.5) return 'moderate';
  if (severity < 0.75) return 'severe';
  return 'critical';
}

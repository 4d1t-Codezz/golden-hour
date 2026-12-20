// Damage presentation: the top-view car silhouette (HUD and report) and the detailed report list
// built from damage.report() entries ({ zone, severity, label, title, detail, fix }).
import { el } from './widgets.js';
import { SILHOUETTE_ZONES, severityTone, zoneSeverities } from './format.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Top view, nose up. Coordinates in a 60 x 112 box; the body is drawn under the zone shapes.
const ZONE_SHAPES = {
  front: 'M14 10 Q30 2 46 10 L47 24 L13 24 Z',
  rear: 'M13 90 L47 90 L46 102 Q30 110 14 102 Z',
  engine: 'M17 72 L43 72 L43 88 L17 88 Z',
  bodyLeft: 'M11 27 L16 27 L16 87 L11 87 Z',
  bodyRight: 'M44 27 L49 27 L49 87 L44 87 Z',
  wheelFL: 'M3 18 h7 v17 h-7 Z',
  wheelFR: 'M50 18 h7 v17 h-7 Z',
  wheelRL: 'M3 76 h7 v18 h-7 Z',
  wheelRR: 'M50 76 h7 v18 h-7 Z',
};

const ZONE_NAMES = {
  front: 'Front',
  rear: 'Rear',
  engine: 'Engine',
  bodyLeft: 'Left side',
  bodyRight: 'Right side',
  wheelFL: 'Front-left wheel',
  wheelFR: 'Front-right wheel',
  wheelRL: 'Rear-left wheel',
  wheelRR: 'Rear-right wheel',
};

function svg(tag, attributes) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

/** Returns { element, set(report) }; zones get a data-tone the stylesheet colours. */
export function createSilhouette(className = '') {
  const root = svg('svg', { viewBox: '0 0 60 112', class: `ui-silhouette ${className}`.trim(), role: 'img' });
  root.append(
    svg('path', {
      class: 'ui-silhouette-body',
      d: 'M13 12 Q30 0 47 12 L50 40 L49 98 Q30 114 11 98 L10 40 Z',
    }),
    // Cabin glass, for recognisability only.
    svg('path', { class: 'ui-silhouette-glass', d: 'M18 34 Q30 29 42 34 L41 62 Q30 66 19 62 Z' }),
  );
  const shapes = {};
  for (const zone of SILHOUETTE_ZONES) {
    const path = svg('path', { d: ZONE_SHAPES[zone], class: zone.startsWith('wheel') ? 'ui-zone is-wheel' : 'ui-zone', 'data-tone': 'ok' });
    const title = svg('title', {});
    title.textContent = ZONE_NAMES[zone];
    path.append(title);
    shapes[zone] = path;
    root.append(path);
  }
  let lastKey = '';
  function set(report) {
    const severities = zoneSeverities(report);
    const tones = SILHOUETTE_ZONES.map((zone) => severityTone(severities[zone]));
    const key = tones.join();
    if (key === lastKey) return;
    lastKey = key;
    SILHOUETTE_ZONES.forEach((zone, i) => shapes[zone].setAttribute('data-tone', tones[i]));
    const damaged = tones.filter((tone) => tone !== 'ok').length;
    root.setAttribute('aria-label', damaged ? `Car damage: ${damaged} area${damaged > 1 ? 's' : ''} damaged` : 'Car undamaged');
    root.classList.toggle('is-damaged', damaged > 0);
  }
  set([]);
  return { element: root, set };
}

/** The detailed report: silhouette beside a list of items, plus a repair action. */
export function createDamageReport({ onRepair }) {
  const silhouette = createSilhouette('is-large');
  const list = el('ol', { class: 'ui-damage-list' });
  const summary = el('p', { class: 'ui-damage-summary' });
  // In the header so it stays in view however long the list gets.
  const repair = el(
    'button',
    { type: 'button', class: 'ui-button is-primary ui-damage-repair', title: 'Full repair, small lap-time penalty', onclick: () => onRepair() },
    el('span', { class: 'ui-button-label', text: 'Repair +5 s' }),
  );

  const element = el(
    'section',
    { class: 'ui-damage', 'aria-label': 'Damage report' },
    el('div', { class: 'ui-damage-head' }, silhouette.element, el('div', { class: 'ui-damage-heading' }, el('h3', { text: 'Damage report' }), summary), repair),
    list,
  );

  function render(report) {
    silhouette.set(report);
    list.replaceChildren(
      ...report.map((item) =>
        el(
          'li',
          { class: 'ui-damage-item', 'data-tone': severityTone(item.severity) },
          el(
            'div',
            { class: 'ui-damage-item-head' },
            el('strong', { text: item.title }),
            el('span', { class: 'ui-damage-label', text: item.label }),
          ),
          el(
            'div',
            { class: 'ui-damage-bar', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(item.severity * 100)) },
            el('span', { style: `width:${Math.max(4, Math.round(item.severity * 100))}%` }),
          ),
          el('p', { class: 'ui-damage-detail', text: item.detail }),
          el('p', { class: 'ui-damage-fix' }, el('span', { text: 'Fix' }), item.fix),
        ),
      ),
    );
    summary.textContent = report.length
      ? `${report.length} issue${report.length > 1 ? 's' : ''} · worst: ${report[0].label.toLowerCase()}`
      : 'No damage. The car is in perfect condition.';
    repair.disabled = report.length === 0;
    element.classList.toggle('is-clean', report.length === 0);
  }
  render([]);
  return { element, render };
}

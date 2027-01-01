import { QUALITY_TIERS } from '../core/quality.js';
import { el } from './widgets.js';
import { createRoomBoard } from './roomBoard.js';
import { createSilhouette } from './damagePanel.js';
import { icon } from './icons.js';
import { gearLabel } from '../game/driverView.js';
import { formatLapTime, runSummary, revFraction, sectionLabel, shiftLightLevel, speedInUnits, unitLabel } from './format.js';

// Lap clock text refresh interval: hundredths flicker unreadably at 60 Hz anyway.
const LAP_TEXT_INTERVAL_MS = 50;
const STATS_INTERVAL_MS = 250;
const RESULT_MS = 6000;
const BRAKE_TINT = [0.82, 0.16, 0.1, 0.72];

function formatCount(value) {
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}k`;
  return String(value);
}

/** Writes text only when it changed, so an unchanged frame costs no style or layout work. */
function textSetter(node) {
  let last = null;
  return (text) => {
    if (text === last) return;
    last = text;
    node.textContent = text;
  };
}

/**
 * Driving HUD: the instruments (bottom right), the score (top centre) and the diagnostics panel
 * (top left, F3), each a piece of `glass` (glass.js). Values are pushed every frame but the DOM is
 * only touched where something visibly changed.
 */
export function createHud(container, { glass, onTierChange }) {
  // ---- Driving cluster --------------------------------------------------------------------
  const advisory = el('div', {class: 'ui-bend'});
  const setAdvisory = textSetter(advisory);
  const section = el('span', { class: 'ui-hud-section' });
  const lapCount = el('span', { class: 'ui-hud-lapcount' });
  const lapTime = el('span', { class: 'ui-hud-laptime' });
  const bestTime = el('span', { class: 'ui-hud-best' });
  const speed = el('span', { class: 'ui-hud-speed-value', text: '0' });
  const units = el('span', { class: 'ui-hud-speed-unit', text: 'mph' });
  const gear = el('span', { class: 'ui-hud-gear-value', text: 'N' });
  const revFill = el('span', { class: 'ui-hud-rev-fill' });
  const revRed = el('span', { class: 'ui-hud-rev-red' });
  const lights = el('span', { class: 'ui-hud-lights', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
  const silhouette = createSilhouette('is-hud');

  const boostBar = el('progress', {class:'ui-boost-bar', max:1, value:1, 'aria-label':'Boost charge'});
  const points=el('div',{class:'ui-points'});
  const setPoints = textSetter(points);
  const chainLabel = el('span', { class: 'ui-chain' });
  const streak = el('div', { class: 'ui-streak' });
  const pass = el('div', { class: 'ui-pass' });
  const best = el('span', { class: 'ui-run-best' });
  const setRunBest = textSetter(best);
  const result = el('div', { class: 'ui-run-result' });
  let resultTimer;
  // Score sits top centre, where the eyes already are when threading traffic.
  const runPanel = el(
    'div',
    { class: 'ui-run', 'aria-hidden': 'true' },
    el('div', { class: 'ui-score-row' }, points, chainLabel),
    best, pass, streak,
  );
  const score = el('div', { class: 'ui-score' }, runPanel, result);
  const setChain = textSetter(chainLabel);
  const setPass = textSetter(pass);
  let previousPass;
  const cluster = el(
    'div',
    { class: 'ui-hud', 'aria-hidden': 'true' },
    el('div', { class: 'ui-hud-top' }, section, lapCount),
    el(
      'div',
      { class: 'ui-hud-main' },
      silhouette.element,
      el('div', { class: 'ui-hud-speed' }, speed, units),
      el('div', { class: 'ui-hud-gear' }, gear, lights),
    ),
    el('div', { class: 'ui-hud-rev' }, revFill, revRed),
    el('div', { class: 'ui-hud-boost' }, icon('bolt'), boostBar),
    el('div', { class: 'ui-hud-times' }, lapTime, bestTime),
  );
  const instruments = el('div', { class: 'ui-instruments' }, advisory, cluster);

  const setSection = textSetter(section);
  const setLapCount = textSetter(lapCount);
  const setLapTime = textSetter(lapTime);
  const setBest = textSetter(bestTime);
  const setSpeed = textSetter(speed);
  const setUnitsText = textSetter(units);
  const setGear = textSetter(gear);
  let unitSetting = 'mph';
  let lastShiftEvent = null;
  let lastLightLevel = -1;
  let lastLapRefresh = 0;
  let redlineFraction = null;

  function updateDriving(state, now = performance.now()) {
    if (!glass.isShown(cluster)) return;
    if (state.boost !== undefined) boostBar.value = state.boost;
    setSpeed(String(Math.round(speedInUnits(state.speed, unitSetting))));
    setUnitsText(unitLabel(unitSetting));

    setGear(gearLabel(state.gear, state.gears));
    if (state.shiftEvent !== lastShiftEvent) {
      // The first value is the baseline, not a shift.
      if (lastShiftEvent !== null && gear.animate) {
        gear.animate(
          [
            { transform: 'translateY(-35%)', opacity: 0.2 },
            { transform: 'translateY(0)', opacity: 1 },
          ],
          { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' },
        );
      }
      lastShiftEvent = state.shiftEvent;
    }

    // An electric car shows its power here, which has no red end and never asks for a shift.
    const isElectric = state.power !== null;
    lights.hidden = isElectric;
    const fraction = isElectric ? state.power : revFraction(state.rpm, state.idleRpm, state.maxRpm);
    revFill.style.transform = `scaleX(${fraction.toFixed(4)})`;
    const red = isElectric ? 1 : revFraction(state.redline, state.idleRpm, state.maxRpm);
    if (red !== redlineFraction) {
      redlineFraction = red;
      revRed.style.left = `${(red * 100).toFixed(2)}%`;
    }
    const level = isElectric ? 0 : shiftLightLevel(state.rpm, state.redline);
    if (level !== lastLightLevel) {
      lastLightLevel = level;
      cluster.dataset.shift = String(level);
    }

    setSection(sectionLabel(state.section));
    if (state.score) {
      const {points: total, chain, remaining, lastPass} = state.score;
      setPoints(total.toLocaleString());
      setChain(chain ? '×' + chain : '');
      streak.hidden = remaining <= 0;
      streak.style.transform = 'scaleX(' + remaining / 6 + ')';
      if (previousPass !== lastPass) {
        previousPass = lastPass;
        setPass(lastPass ? (lastPass.together ? `${lastPass.kind} together` : lastPass.kind) + '  +' + lastPass.earned.toLocaleString() : '');
        if (lastPass && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          pass.animate([{transform:'translateY(5px)'}, {transform:'translateY(0)'}], {duration:170, easing:'ease-out'});
        }
      }
      pass.hidden = remaining < 4.35;
    }
    showBend(state.bend);
    if (now - lastLapRefresh >= LAP_TEXT_INTERVAL_MS && state.lap) {
      lastLapRefresh = now;
      const lap = state.lap;
      setLapCount(lap.outLap ? 'Out lap' : `Lap ${lap.lap}`);
      setLapTime(lap.outLap ? '-:--.---' : formatLapTime(lap.current));
      setBest(lap.bestLap != null ? `Best ${formatLapTime(lap.bestLap)}` : lap.lastLap != null ? `Last ${formatLapTime(lap.lastLap)}` : '');
    }
  }

  function showBend(bend) {
    glass.show(advisory, Boolean(bend));
    if (!bend) return;
    const entry = bend && Math.round(speedInUnits(bend.target, unitSetting) / 5) * 5;
    setAdvisory(`${bend.left ? '↰' : '↱'}  ${bend.brake ? 'Brake  ·  ' : ''}${entry} ${unitLabel(unitSetting)}`);
    glass.setTint(advisory, bend.brake ? BRAKE_TINT : null);
  }

  // ---- Diagnostics panel --------------------------------------------------------------------
  const stats = el('pre', { class: 'ui-stats-text' });
  const tierSelect = el('select', { 'aria-label': 'Quality tier' });
  for (const [key, tier] of Object.entries(QUALITY_TIERS)) tierSelect.append(el('option', { value: key, text: tier.label }));
  tierSelect.addEventListener('change', () => {
    onTierChange(tierSelect.value);
    // Give the keyboard back to the game so driving keys do not change the selection.
    tierSelect.blur();
  });
  const passes = el('table', { class: 'ui-stats-passes' });
  const statsPanel = el(
    'div',
    { class: 'ui-stats' },
    stats,
    el('label', { class: 'ui-stats-tier' }, 'quality ', tierSelect),
    passes,
  );
  let lastStatsRefresh = 0;

  /** `info` is the diagnostics snapshot main.js assembles (fps, gpuMs, passes, ...). */
  function update(now, info) {
    if (!glass.isShown(statsPanel) || now - lastStatsRefresh < STATS_INTERVAL_MS) return;
    lastStatsRefresh = now;
    const gpu = info.gpuMs == null ? 'n/a' : `${info.gpuMs.toFixed(2)} ms`;
    const state = info.parked
      ? info.accumulated >= info.accumulationTarget
        ? `parked · converged ${info.accumulationTarget}/${info.accumulationTarget} (idle)`
        : `parked · accumulating ${info.accumulated}/${info.accumulationTarget}`
      : `driving · ${(Math.abs(info.speed) / .44704).toFixed(0)} mph`;
    const lines = [
      `fps     ${info.fps.toFixed(0)}  (${info.cpuMs.toFixed(1)} ms frame)`,
      `gpu     ${gpu}`,
      `render  ${info.renderWidth}x${info.renderHeight} @ ${info.scale.toFixed(2)} -> ${info.displayWidth}x${info.displayHeight}`,
      `camera  ${info.cameraMode}`,
    ];
    if (info.treesVisible != null) lines.push(`trees   ${formatCount(info.treesVisible)} / ${formatCount(info.treesTotal)}`);
    if (info.forest) {
      lines.push(
        `forest  ${formatCount(info.forest.trunks)} trunks · ${formatCount(info.forest.cards)} cards · ${formatCount(info.forest.plants)} plants`,
      );
    }
    lines.push(`state   ${state}`);
    stats.textContent = lines.join('\n');
    const rows = (info.passes ?? [])
      .map((pass) => `<tr><td>${pass.name}</td><td>${pass.size}</td><td>${pass.calls}</td><td>${formatCount(pass.triangles)}</td></tr>`)
      .join('');
    passes.innerHTML = `<tr><th>pass</th><th>target</th><th>draws</th><th>tris</th></tr>${rows}`;
  }

  function setVisible(visible) {
    glass.show(cluster, visible);
    glass.show(runPanel, visible);
    if (visible) return;
    board.update(null);
    glass.show(advisory, false);
    glass.show(result, false);
  }

  container.append(score, instruments, statsPanel);
  const board = createRoomBoard(container, glass);
  glass.add(cluster, { density: 0.35, from: [0, 30], flows: true });
  glass.add(advisory, { density: 0.35, from: [0, 20] });
  // Grows and shrinks with what it has to say.
  glass.add(runPanel, { density: 0.35, from: [0, -30], flows: true });
  glass.add(result, { density: 0.5, from: [0, -30] });
  glass.add(statsPanel, { density: 1 });

  return {
    element: cluster,
    update,
    updateDriving,
    setDamage: silhouette.set,
    /** Everyone in the room with their running score, or null; see roomBoard.js. */
    setRoomScores(drivers) {
      board.update(glass.isShown(cluster) ? drivers : null);
    },
    setUnits(next) {
      unitSetting = next;
    },
    setTier(key) {
      tierSelect.value = key;
    },
    setVisible,
    setBest(points) {
      setRunBest(points ? `Best ${points.toLocaleString()}` : '');
    },
    showRun(run, isBest) {
      result.replaceChildren(
        el('strong', { text: isBest ? 'New best' : 'Run over' }),
        el('span', { text: runSummary(run, unitSetting) }),
      );
      glass.show(result, glass.isShown(runPanel));
      clearTimeout(resultTimer);
      resultTimer = setTimeout(() => glass.show(result, false), RESULT_MS);
    },
    setStatsVisible(visible) {
      glass.show(statsPanel, visible);
      lastStatsRefresh = 0;
    },
    get statsVisible() {
      return glass.isShown(statsPanel);
    },
  };
}

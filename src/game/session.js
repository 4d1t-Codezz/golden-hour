const key = 'drive.houston.v1';
export function sessionSettings(input = {}) {
  const value = (name, defaultValue, min, max, step) => {
    const n = input?.[name];
    return typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n / step) * step)) : defaultValue;
  };
  return {
    hour: value('hour', 19, 0, 23.5, 0.5),
    density: value('density', 70, 0, 100, 5),
    pace: value('pace', 100, 60, 140, 5),
    sky: ['clear', 'haze', 'mist', 'rain'].includes(input?.sky) ? input.sky : 'clear',
  };
}
export function loadSession() {
  try {
    return sessionSettings(JSON.parse(localStorage.getItem(key)));
  } catch {
    return sessionSettings();
  }
}
export function saveSession(next) {
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {}
}
export function clockLabel(hour) {
  return String(Math.floor(hour)).padStart(2, '0') + (hour % 1 ? ':30' : ':00');
}

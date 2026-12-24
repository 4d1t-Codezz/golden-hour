// How the menus are walked through, apart from the page itself: where an arrow key or Tab goes
// next, the way back from screen to screen, and which keys to name for the device in use.

// Pixels: centres closer than this along the cross axis count as one row of controls.
const ROW_TOLERANCE = 14;

const centre = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
const smallest = (list, size) => list.reduce((best, item) => (size(item) < size(best) ? item : best));

/**
 * Index of the control an arrow key goes to, or -1 at the end of the way. Up and Down go to the
 * nearest row in that direction and then to the control in it closest sideways, so a control on
 * the far right of a settings row is never skipped for a nearer-looking one further down. Left and
 * Right stay in the row; past its end they cross over to the other region of the screen.
 *
 * @param {Array<{x:number,y:number,width:number,height:number,region:string}>} items
 */
export function nextFocus(items, current, direction) {
  const from = centre(items[current]);
  const { region } = items[current];
  const vertical = direction === 'up' || direction === 'down';
  const sign = direction === 'up' || direction === 'left' ? -1 : 1;
  const ahead = [];
  for (const [index, item] of items.entries()) {
    const to = centre(item);
    const along = sign * (vertical ? to.y - from.y : to.x - from.x);
    if (along > ROW_TOLERANCE) ahead.push({ index, along, across: Math.abs(vertical ? to.x - from.x : to.y - from.y), here: item.region === region });
  }
  const here = ahead.filter((item) => item.here);
  if (vertical) {
    if (!here.length) return -1;
    const row = smallest(here, (item) => item.along).along + ROW_TOLERANCE;
    return smallest(here.filter((item) => item.along <= row), (item) => item.across).index;
  }
  const row = here.filter((item) => item.across < ROW_TOLERANCE);
  if (row.length) return smallest(row, (item) => item.along).index;
  return ahead.find((item) => !item.here)?.index ?? -1;
}

/**
 * Index of the next Tab stop, going round. The choices of one group are a single stop, on the
 * chosen one: arrow keys move inside a group.
 *
 * @param {Array<{group?:unknown, chosen?:boolean}>} items in reading order
 */
export function tabFocus(items, current, step) {
  const stops = [];
  for (const [index, { group, chosen }] of items.entries()) {
    const last = stops.at(-1);
    if (!group || last?.group !== group) stops.push({ index, group, from: index });
    else if (chosen) last.index = index;
  }
  if (!stops.length) return -1;
  if (current < 0) return stops[0].index;
  const at = stops.findLastIndex((stop) => stop.from <= current);
  return stops[(at + step + stops.length) % stops.length].index;
}

/** The open screens, innermost last, each with the control that had the focus when it was left. */
export function createScreenStack() {
  const open = [];
  return {
    get top() {
      return open.at(-1)?.name ?? null;
    },
    get depth() {
      return open.length;
    },
    /** True on the title and the pause menu: the way back ends here. */
    get isRoot() {
      return open.length === 1;
    },
    get focus() {
      return open.at(-1)?.focus;
    },
    remember(control) {
      if (open.length) open.at(-1).focus = control;
    },
    open(name) {
      if (open.at(-1)?.name !== name) open.push({ name });
    },
    back() {
      if (open.length > 1) open.pop();
      return this.top;
    },
    /** Leaves everything; null closes the menus. */
    reset(name) {
      open.length = 0;
      if (name) open.push({ name });
    },
  };
}

/**
 * The line of key hints: what the player's own device does here.
 * @param {'keys'|'pad'|'mouse'|'touch'} device
 * @param {{back:string|null, start:string, adjusts?:boolean, turnsCar?:boolean}} screen
 * @returns {Array<{keys:string[], text:string}>}
 */
export function menuHints(device, { back, start, adjusts, turnsCar }) {
  const hint = (text, ...keys) => ({ keys, text });
  if (device === 'touch') return [];
  if (device === 'mouse') {
    return [back && hint(back, 'Esc'), turnsCar && hint('Turn the car', 'Drag'), turnsCar && hint('Zoom', 'Scroll')].filter(Boolean);
  }
  const pad = device === 'pad';
  return [
    pad ? hint('Move', 'D-pad') : hint('Move', '↑', '↓'),
    adjusts && hint('Change', '←', '→'),
    hint('Select', pad ? 'A' : 'Enter'),
    back && hint(back, pad ? 'B' : 'Esc'),
    pad && hint(start, 'Start'),
    pad && turnsCar && hint('Turn the car', 'Right stick'),
  ].filter(Boolean);
}

// Every pane of glass of the interface: where it lies, how far it has appeared and how it moves.
// The elements stay ordinary HTML; render/glassLayer.js draws the glass behind them from the list
// that update() returns. All motion runs on springs, so it can turn round at any moment.

/** The two feels of the interface: things that come with a little bounce, and things that go. */
const ARRIVE = { response: 0.38, damping: 0.76 };
const LEAVE = { response: 0.24, damping: 1 };
const FLOW = { response: 0.42, damping: 0.86 };
const PRESS = { response: 0.28, damping: 0.7 };
const DIM = { response: 0.5, damping: 1 };
/** Size of a piece at the very beginning of its appearance. */
const FIRST_SCALE = 0.86;
/** CSS pixels by which a pressed piece grows. */
const PRESS_GROWTH = 7;
const SIDES = ['x', 'y', 'width', 'height'];

/**
 * Advances `spring` ({ value, velocity }) by `dt` seconds, exactly, so that no frame rate can make
 * it unstable. `response` is about the seconds to the target, `damping` 1 comes without a bounce.
 */
export function springStep(spring, target, dt, response, damping) {
  const frequency = (2 * Math.PI) / response;
  const offset = spring.value - target;
  const decay = Math.exp(-damping * frequency * dt);
  if (damping >= 1) {
    const drift = spring.velocity + frequency * offset;
    spring.value = target + (offset + drift * dt) * decay;
    spring.velocity = (spring.velocity - frequency * drift * dt) * decay;
    return spring;
  }
  const swing = frequency * Math.sqrt(1 - damping * damping);
  const sine = (spring.velocity + damping * frequency * offset) / swing;
  const cos = Math.cos(swing * dt);
  const sin = Math.sin(swing * dt);
  spring.value = target + decay * (offset * cos + sine * sin);
  spring.velocity = decay * ((sine * cos - offset * sin) * swing - damping * frequency * (offset * cos + sine * sin));
  return spring;
}

const atRest = (value = 0) => ({ value, velocity: 0 });

/** Moves `spring` and tells whether it still moves; within `near` of the target it snaps to it. */
function advance(spring, target, dt, { response, damping }, near, still) {
  if (spring.value === target && spring.velocity === 0) return false;
  if (!still) springStep(spring, target, dt, response, damping);
  if (still || (Math.abs(spring.value - target) < near && Math.abs(spring.velocity) < near * 20)) {
    spring.value = target;
    spring.velocity = 0;
  }
  return true;
}

/**
 * @param {object} [options]
 * @param {() => boolean} [options.isStill] true while the player wants no motion
 * @param {(element: HTMLElement) => number} [options.radiusOf] corner radius in CSS pixels
 */
export function createGlass({
  isStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  radiusOf = (element) => parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0,
} = {}) {
  const pieces = new Map();
  let list = [];
  let signature = '';
  const shade = atRest();
  let shadeTarget = 0;

  /**
   * Makes `element` a piece of glass, hidden until show().
   * @param {object} [options]
   * @param {string} [options.group] pieces of one group melt together where they come close
   * @param {number[]} [options.tint] [r, g, b, strength], 0..1
   * @param {number} [options.density] 0 for a small control, 1 for a panel full of text
   * @param {number[]} [options.from] CSS pixels away from its place where the piece comes out
   * @param {boolean} [options.presses] grows and lights up under the finger
   * @param {boolean} [options.flows] its outline glides to every new size and place
   * @param {boolean} [options.hides] false for a part of a screen, which shows and hides it
   */
  function add(element, { group = null, tint = null, density = 0, from = null, presses = false, flows = false, hides = true } = {}) {
    const piece = { element, group, tint, density, from, flows, hides, shown: false, presence: atRest(), press: atRest(), pressed: false, touch: { x: 0, y: 0 }, outline: null, radius: 0, scale: 1, size: '' };
    pieces.set(element, piece);
    element.classList.add('ui-glass');
    if (hides) element.hidden = true;
    if (presses) followPresses(piece);
    return element;
  }

  function followPresses(piece) {
    const at = ({ clientX, clientY }) => (piece.touch = { x: clientX, y: clientY });
    piece.element.addEventListener('pointerdown', (event) => {
      piece.pressed = true;
      at(event);
    });
    piece.element.addEventListener('pointermove', (event) => piece.pressed && at(event));
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture']) piece.element.addEventListener(type, () => (piece.pressed = false));
  }

  /** Lets a piece appear or vanish. */
  function show(element, shown) {
    const piece = pieces.get(element);
    if (piece.shown === shown) return;
    piece.shown = shown;
    if (!piece.hides) return;
    if (shown) element.hidden = false;
    element.inert = !shown;
  }

  /** The glass of `previous` becomes that of `next`; without one of the two, it comes or goes. */
  function replace(previous, next) {
    if (previous === next) return;
    if (previous) show(previous, false);
    if (next) show(next, true);
    if (!previous || !next) return;
    const [old, piece] = [pieces.get(previous), pieces.get(next)];
    piece.outline = old.outline;
    piece.presence = atRest(1);
    old.outline = null;
    old.presence = atRest();
    for (const changed of [old, piece]) place(changed, false);
  }

  function place(piece, still) {
    const { element, presence, press, from } = piece;
    const p = presence.value;
    const { style } = element;
    const settled = p === 1 && presence.velocity === 0;
    style.opacity = settled ? '' : String(Math.min(1, Math.max(0, p)));
    const grown = press.value === 0 ? 1 : 1 + (press.value * PRESS_GROWTH) / (parseFloat(piece.size) || 200);
    const scale = still ? 1 : (FIRST_SCALE + (1 - FIRST_SCALE) * p) * grown;
    style.scale = scale === 1 ? '' : scale.toFixed(4);
    if (from) style.translate = settled || still ? '' : `${(from[0] * (1 - p)).toFixed(2)}px ${(from[1] * (1 - p)).toFixed(2)}px`;
  }

  /** Glides the outline towards `rect` and cuts the panel's content to it on the way. */
  function flow(piece, rect, dt, still) {
    piece.outline ??= Object.fromEntries(SIDES.map((side) => [side, atRest(rect[side])]));
    const { outline } = piece;
    let moving = false;
    for (const side of SIDES) moving = advance(outline[side], rect[side], dt, FLOW, 0.25, still) || moving;
    const now = Object.fromEntries(SIDES.map((side) => [side, outline[side].value]));
    const top = now.y - rect.y;
    const left = now.x - rect.x;
    const px = (value) => `${value.toFixed(1)}px`;
    piece.element.style.clipPath = moving
      ? `inset(${px(top)} ${px(rect.width - left - now.width)} ${px(rect.height - top - now.height)} ${px(left)} round ${piece.radius}px)`
      : '';
    return now;
  }

  function measure(piece, dt, still) {
    const box = piece.element.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    // Corners shrink with an element that is scaled.
    piece.scale = box.width / (piece.element.offsetWidth || box.width);
    const size = `${Math.round(box.width)}x${Math.round(box.height)}`;
    if (size !== piece.size) {
      piece.size = size;
      piece.radius = radiusOf(piece.element);
    }
    if (piece.flows && piece.presence.value === 1) return flow(piece, box, dt, still);
    piece.outline = null;
    return box;
  }

  /**
   * Moves everything on by `dt` seconds. Returns the glass to draw, a new array only when it
   * differs from the last: [{ shapes: [{ x, y, width, height, radius, opacity, tint, density }], touch }]
   */
  function update(dt) {
    const still = isStill();
    const groups = new Map();
    advance(shade, shadeTarget, dt, DIM, 0.002, still);
    for (const piece of pieces.values()) {
      const { element, presence, press } = piece;
      const target = piece.shown ? 1 : 0;
      const moved = advance(presence, target, dt, piece.shown ? ARRIVE : LEAVE, 0.002, still);
      const pressing = advance(press, piece.pressed ? 1 : 0, dt, PRESS, 0.002, still);
      if (moved || pressing) place(piece, still);
      if (!piece.shown && presence.value === 0 && piece.hides && !element.hidden) {
        element.hidden = true;
        element.inert = false;
      }
    }
    // Read only after everything is written: one layout per frame.
    for (const piece of pieces.values()) {
      const opacity = Math.min(1, piece.presence.value);
      if (opacity <= 0.004) continue;
      const box = measure(piece, dt, still);
      if (!box) continue;
      const key = piece.group ?? piece;
      if (!groups.has(key)) groups.set(key, { shapes: [], touch: { x: 0, y: 0, strength: 0 } });
      const group = groups.get(key);
      group.shapes.push({ x: box.x, y: box.y, width: box.width, height: box.height, radius: piece.radius * piece.scale, opacity, tint: piece.tint, density: piece.density });
      if (piece.press.value > group.touch.strength) group.touch = { ...piece.touch, strength: piece.press.value };
    }
    const next = [...groups.values()];
    const nextSignature = JSON.stringify([shade.value, next]);
    if (nextSignature !== signature) {
      signature = nextSignature;
      list = next;
    }
    return list;
  }

  return {
    /** How dark the picture is behind the glass, 0..1; it eases towards what dim() asked for. */
    get shade() {
      return shade.value;
    },
    dim: (strength) => (shadeTarget = strength),
    add,
    show,
    replace,
    update,
    setTint(element, tint) {
      pieces.get(element).tint = tint;
    },
    remove: (element) => pieces.delete(element),
    isShown: (element) => pieces.get(element).shown,
  };
}

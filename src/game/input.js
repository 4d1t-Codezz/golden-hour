// Driving input from the keyboard and any connected gamepad. Held keys map to analogue-style
// controls; one-shot keys (camera, HUD, reset, quality) are queued so a quick tap between two
// frames is never lost. Gamepad buttons that mirror those keys are queued under the same codes.

const THROTTLE_KEYS = ['KeyW', 'ArrowUp'];
const BRAKE_KEYS = ['KeyS', 'ArrowDown'];
const LEFT_KEYS = ['KeyA', 'ArrowLeft'];
const RIGHT_KEYS = ['KeyD', 'ArrowRight'];
const HANDBRAKE_KEYS = ['Space'];
const BOOST_KEYS = ['ShiftLeft', 'ShiftRight'];
const DRIVING_KEYS = new Set([...THROTTLE_KEYS, ...BRAKE_KEYS, ...LEFT_KEYS, ...RIGHT_KEYS, ...HANDBRAKE_KEYS, ...BOOST_KEYS]);
const ACTION_KEYS = new Set(['KeyR', 'KeyT', 'KeyC', 'KeyH', 'Digit1', 'Digit2', 'Digit3', 'Digit4']);

// Standard Gamepad API layout (https://w3c.github.io/gamepad/#remapping).
const PAD_STEER_AXIS = 0;
const PAD_A = 0;
const PAD_B = 1;
const PAD_Y = 3;
const PAD_LT = 6;
const PAD_RT = 7;
const STICK_DEADZONE = 0.08;
const TRIGGER_DEADZONE = 0.04;
// >1 gives finer control around the centre of the stick, where most driving happens.
const STICK_EXPONENT = 1.68;
// Gamepad buttons that act like one-shot keys.
const PAD_ACTIONS = [
  [PAD_B, 'KeyR'],
  [PAD_Y, 'KeyC'],
];

// Keyboard steering is digital: it ramps toward full lock, slower at speed, and recentres faster.
const KEY_STEER_RATE = 7.8;
const KEY_STEER_SPEED_REFERENCE = 32;
const KEY_STEER_RETURN_RATE = 6;
// The last of the way back to the centre goes slower (1/s of what is left), never slower than so much
// per second: arriving at full speed felt like a jerk.
const KEY_STEER_SETTLE = 14;
const KEY_STEER_SETTLE_MIN = 0.6;
// A key press still takes a moment of pedal travel, which keeps a 520 hp car from snapping.
const KEY_THROTTLE_RISE = 6;
const KEY_THROTTLE_FALL = 10;
// The brake answers faster than that: a stab at the key is an emergency until proven otherwise.
const KEY_BRAKE_RISE = 16;
const KEY_BRAKE_FALL = 12;
const STICK_SMOOTHING = 18;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Pure mapping from the set of held key codes to vehicle controls. Positive steer turns right. */
export function controlsFromKeys(held) {
  const any = (codes) => codes.some((code) => held.has(code));
  return {
    throttle: any(THROTTLE_KEYS) ? 1 : 0,
    brake: any(BRAKE_KEYS) ? 1 : 0,
    steer: (any(RIGHT_KEYS) ? 1 : 0) - (any(LEFT_KEYS) ? 1 : 0),
    handbrake: any(HANDBRAKE_KEYS),
  };
}

/** Rescales so the output starts from 0 at the edge of the deadzone and still reaches +-1. */
export function applyDeadzone(value, deadzone) {
  const magnitude = Math.abs(value);
  if (!(magnitude > deadzone)) return 0;
  return Math.sign(value) * Math.min(1, (magnitude - deadzone) / (1 - deadzone));
}

const buttonValue = (pad, index) => {
  const button = pad.buttons?.[index];
  if (!button) return 0;
  return typeof button === 'number' ? button : button.value || (button.pressed ? 1 : 0);
};

/** Controls from one Gamepad object, or null when it is absent or untouched. */
export function controlsFromGamepad(pad) {
  if (!pad || !pad.connected) return null;
  const stick = applyDeadzone(pad.axes?.[PAD_STEER_AXIS] ?? 0, STICK_DEADZONE);
  const controls = {
    throttle: applyDeadzone(buttonValue(pad, PAD_RT), TRIGGER_DEADZONE),
    brake: applyDeadzone(buttonValue(pad, PAD_LT), TRIGGER_DEADZONE),
    steer: Math.sign(stick) * Math.abs(stick) ** STICK_EXPONENT,
    handbrake: buttonValue(pad, PAD_A) > 0.5,
  };
  const active = controls.throttle > 0 || controls.brake > 0 || controls.steer !== 0 || controls.handbrake;
  return active ? controls : null;
}

/** Keyboard and pad together: the larger pedal wins and the pad's stick overrides digital steering. */
export function mergeControls(keys, pad) {
  if (!pad) return { ...keys, analogSteer: false };
  const padSteers = Math.abs(pad.steer) > 0 && keys.steer === 0;
  return {
    throttle: Math.max(keys.throttle, pad.throttle),
    brake: Math.max(keys.brake, pad.brake),
    steer: padSteers ? pad.steer : keys.steer,
    handbrake: keys.handbrake || pad.handbrake,
    analogSteer: padSteers,
  };
}

function approach(current, target, riseRate, fallRate, dt) {
  const rate = Math.abs(target) > Math.abs(current) ? riseRate : fallRate;
  const step = rate * dt;
  return current + clamp(target - current, -step, step);
}

/**
 * One step of the input filter. `previous` and the result are { throttle, brake, steer }; `raw`
 * comes from mergeControls. Digital (keyboard) controls ramp; analogue ones are lightly smoothed.
 */
export function filterControls(previous, raw, dt, speed = 0) {
  const step = clamp(dt, 0, 0.1);
  let steer;
  if (raw.analogSteer) {
    steer = previous.steer + (raw.steer - previous.steer) * (1 - Math.exp(-STICK_SMOOTHING * step));
  } else {
    // Heading back toward the centre (including swinging to the other side) uses the faster
    // rate, like letting the wheel unwind; winding on lock is slower at speed.
    const switchingSide = previous.steer !== 0 && Math.sign(raw.steer) !== Math.sign(previous.steer);
    const towardCentre = switchingSide || Math.abs(raw.steer) < Math.abs(previous.steer);
    const unwinding = raw.steer === 0
      ? Math.min(KEY_STEER_RETURN_RATE, Math.max(KEY_STEER_SETTLE_MIN, KEY_STEER_SETTLE * Math.abs(previous.steer)))
      : KEY_STEER_RETURN_RATE;
    const rate = towardCentre ? unwinding : KEY_STEER_RATE / (1 + Math.abs(speed) / KEY_STEER_SPEED_REFERENCE);
    steer = previous.steer + clamp(raw.steer - previous.steer, -rate * step, rate * step);
  }
  return {
    throttle: approach(previous.throttle, raw.throttle, KEY_THROTTLE_RISE, KEY_THROTTLE_FALL, step),
    brake: approach(previous.brake, raw.brake, KEY_BRAKE_RISE, KEY_BRAKE_FALL, step),
    steer: clamp(steer, -1, 1),
  };
}

// Below these speeds (m/s) a contact is resting or brushing, not worth a buzz.
const RUMBLE_IMPACT_MIN = 1;
const RUMBLE_IMPACT_FULL = 14;
const RUMBLE_SCRAPE_MIN = 1.5;
const RUMBLE_SCRAPE_FULL = 20;
// vehicle.js reports about 0.3 for a tyre at its grip limit and 0.35 for one held by the ABS.
const RUMBLE_SLIP_MIN = 0.3;
const RUMBLE_SLIP_MAX = 0.45;

/**
 * Pad vibration for one step's worst impact and scrape speeds (m/s) and worst tyre slip (0..1),
 * or null for none. Sliding tyres buzz faintly: the limit is felt before it is overrun.
 */
export function rumbleFor(impactSpeed, scrapeSpeed, tyreSlip = 0) {
  if (impactSpeed > RUMBLE_IMPACT_MIN) {
    const strength = clamp(impactSpeed / RUMBLE_IMPACT_FULL, 0.2, 1);
    return { strong: strength, weak: strength, duration: 160 + 220 * strength };
  }
  if (scrapeSpeed > RUMBLE_SCRAPE_MIN) {
    return { strong: 0, weak: clamp(scrapeSpeed / RUMBLE_SCRAPE_FULL, 0.15, 0.7), duration: 90 };
  }
  if (tyreSlip > RUMBLE_SLIP_MIN) {
    const slide = (tyreSlip - RUMBLE_SLIP_MIN) / (1 - RUMBLE_SLIP_MIN);
    return { strong: 0, weak: Math.min(RUMBLE_SLIP_MAX, 0.08 + 0.6 * slide), duration: 90 };
  }
  return null;
}

function firstGamepad() {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
  for (const pad of pads || []) if (pad && pad.connected) return pad;
  return null;
}

export function createInput(target = window) {
  const held = new Set();
  // Preserve direction taps that begin and end between rendered frames.
  const taps = new Set();
  const touch = new Set();
  const pressed = [];
  const padButtonsDown = new Set();
  let padControls = null;
  let padBoost = false;
  let filtered = { throttle: 0, brake: 0, steer: 0 };

  target.addEventListener('keydown', (event) => {
    // Form controls (the HUD quality select) keep their own keyboard behaviour.
    if (event.target instanceof HTMLElement && event.target.closest('select, input, textarea')) return;
    if (DRIVING_KEYS.has(event.code)) {
      if (!event.repeat && (LEFT_KEYS.includes(event.code) || RIGHT_KEYS.includes(event.code))) taps.add(event.code);
      held.add(event.code);
      event.preventDefault();
    }
    if (ACTION_KEYS.has(event.code) && !event.repeat) pressed.push(event.code);
  });
  target.addEventListener('keyup', (event) => held.delete(event.code));
  // Keys released while the page is in the background would otherwise stay held forever.
  target.addEventListener('blur', () => {
    held.clear();
    taps.clear();
    touch.clear();
  });

  // Gamepads have no events for buttons or axes, so they are sampled whenever input is read.
  function pollGamepad() {
    const pad = firstGamepad();
    padControls = controlsFromGamepad(pad);
    padBoost = pad && buttonValue(pad, 5) > 0.5;
    for (const [button, code] of PAD_ACTIONS) {
      const down = pad ? buttonValue(pad, button) > 0.5 : false;
      if (down && !padButtonsDown.has(button)) pressed.push(code);
      if (down) padButtonsDown.add(button);
      else padButtonsDown.delete(button);
    }
  }

  return {
    touch(code, down) {
      if (down) {
        touch.add(code);
        if (code === 'KeyA' || code === 'KeyD') taps.add(code);
      } else touch.delete(code);
    },
    /**
     * Filtered controls for this frame. `dt` (seconds) drives the keyboard ramps and `speed`
     * (m/s) slows keyboard steering at speed.
     */
    controls(dt = 1 / 60, speed = 0) {
      pollGamepad();
      const active = touch.size ? new Set([...held, ...touch]) : held;
      const keys = controlsFromKeys(active);
      if (taps.size && !LEFT_KEYS.some((code) => active.has(code)) && !RIGHT_KEYS.some((code) => active.has(code)))
        keys.steer = controlsFromKeys(taps).steer;
      taps.clear();
      const raw = mergeControls(keys, padControls);
      filtered = filterControls(filtered, raw, dt, speed);
      return { ...filtered, handbrake: raw.handbrake, boost: Boolean(padBoost || BOOST_KEYS.some(code => active.has(code))) };
    },
    /** True while any driving key or gamepad control is held: parked accumulation must wait for hands off. */
    isDriving: () => touch.size > 0 || held.size > 0 || padControls !== null,
    /** Returns and clears the one-shot key presses (and mirrored pad buttons) since the last call, in order. */
    takePressed() {
      pollGamepad();
      return pressed.splice(0, pressed.length);
    },
    /** Vibrates the active pad for an impact, a scrape or sliding tyres; pads without rumble ignore it. */
    rumble(impactSpeed, scrapeSpeed, tyreSlip) {
      const effect = rumbleFor(impactSpeed, scrapeSpeed, tyreSlip);
      const actuator = effect && firstGamepad()?.vibrationActuator;
      actuator?.playEffect?.('dual-rumble', {
        duration: effect.duration,
        strongMagnitude: effect.strong,
        weakMagnitude: effect.weak,
      }).catch(() => {});
    },
    /** A short light buzz of the pad, for feedback that is not a contact (a near miss). */
    pulse(strength, milliseconds) {
      firstGamepad()?.vibrationActuator?.playEffect?.('dual-rumble', {
        duration: milliseconds,
        strongMagnitude: 0,
        weakMagnitude: clamp(strength, 0, 1),
      }).catch(() => {});
    },
    /** Zeroes the filtered controls, e.g. after a reset, so a held ramp does not carry over. */
    reset() {
      touch.clear();
      taps.clear();
      filtered = { throttle: 0, brake: 0, steer: 0 };
    },
  };
}

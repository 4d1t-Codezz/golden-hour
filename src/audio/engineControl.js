// Per-frame engine sound control: turns the drivetrain state (audioState.js) into the synth's
// parameters. Everything follows the simulation: rpm is the tachometer's rpm, the ignition cut
// spans the start of a real upshift, and the downshift blip lasts as long as the gearbox's
// downshift. Pure, so node tests can drive it with the real vehicle model.

import { rpmFraction, overrunIntensity, limiterEngaged } from './engineModel.js';
import { DEFAULT_LAYOUT, engineLayout } from './engineLayouts.js';

// Ignition cut at the start of an upshift; the clutch swap completes within the gearbox's own
// shift time, so the cut is capped here.
export const UPSHIFT_CUT_SECONDS = 0.075;
// Throttle blip on a downshift: the ECU opens the plate to match the lower gear's revs.
const BLIP_LOAD = 0.8;
const BLIP_THROTTLE = 0.65;
// An upshift on power above the layout's crack revs cracks: the cut leaves unburnt mixture in the
// hot pipes. These are the flat-six's.
export const CRACK_MIN_RPM = DEFAULT_LAYOUT.crack.from;
const CRACK_MIN_THROTTLE = 0.6;

const clamp01 = (x) => Math.min(1, Math.max(0, x));

export function createEngineControl() {
  let wasShifting = false;
  let shiftUp = false;
  let shiftAge = 0;
  let secondsSinceLift = 10;
  let wasOnThrottle = false;

  return {
    /**
     * state: { rpm, maxRpm, throttle, load, shifting, shiftUp?, limiter?, engine? (layout name) }.
     * Returns the synth parameters plus `crack` (0 or an afterfire strength to queue).
     */
    update(state, dt) {
      const rpm = Math.max(0, state.rpm);
      const maxRpm = state.maxRpm;
      const layout = engineLayout(state.engine);
      const { crack: crackRpm } = layout;
      const rpmFrac = rpmFraction(rpm, maxRpm, layout);
      let throttle = clamp01(state.throttle);
      let load = clamp01(state.load);
      let crack = 0;

      if (state.shifting && !wasShifting) {
        shiftAge = 0;
        // Without the gearbox's own flag, a shift on power is an upshift and one off it a downshift.
        shiftUp = typeof state.shiftUp === 'boolean' ? state.shiftUp : throttle > 0.3;
        if (shiftUp && throttle > CRACK_MIN_THROTTLE && rpm > crackRpm.from) {
          crack = 0.6 + 0.4 * clamp01((rpm - crackRpm.from) / (crackRpm.full - crackRpm.from));
        }
      } else if (state.shifting) shiftAge += dt;
      wasShifting = Boolean(state.shifting);

      const cut = state.shifting && shiftUp && shiftAge < UPSHIFT_CUT_SECONDS ? 1 : 0;
      const blip = state.shifting && !shiftUp;
      if (blip) {
        load = Math.max(load, BLIP_LOAD);
        throttle = Math.max(throttle, BLIP_THROTTLE);
      }

      const limiter = (state.limiter ?? limiterEngaged(rpm, maxRpm, throttle)) && state.throttle > 0.5;
      // The vehicle reports negative torque while it cuts the sparks; the driver's foot is still down.
      if (limiter) load = Math.max(load, throttle);

      const onThrottle = state.throttle > 0.15;
      if (wasOnThrottle && !onThrottle) secondsSinceLift = 0;
      else secondsSinceLift += dt;
      wasOnThrottle = onThrottle;
      const overrun = blip ? 0 : overrunIntensity({ rpmFrac, throttle: state.throttle, secondsSinceLift });

      return { rpm, maxRpm, load, throttle, cut, limiter: limiter ? 1 : 0, overrun, crack };
    },
  };
}

// Maps the vehicle simulation (src/game/vehicle.js) and the world around the car onto the state
// carAudio.update() expects. The drivetrain itself lives in the simulation; nothing is estimated here.

import { IDLE_RPM } from './engineModel.js';
import { surfaceFromGrip } from './mixModel.js';

const DEFAULT_MAX_RPM = 9500;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

export function createAudioStateTracker() {
  return {
    /**
     * car: vehicle.js state; controls: { throttle, ... };
     * env: { grip, tunnel? (0..1), impact? (0..1, this frame's collision) }.
     */
    update(car, controls, env) {
      const throttle = clamp01(controls.throttle || 0);
      // Slip is reported per tyre; the loudest squeal comes from the tyre sliding most.
      const wheelSlip = Array.isArray(car.wheelSlip) ? Math.max(0, ...car.wheelSlip) : finite(car.wheelSlip) ? car.wheelSlip : 0;
      return {
        rpm: finite(car.rpm) ? car.rpm : IDLE_RPM,
        maxRpm: finite(car.maxRpm) ? car.maxRpm : DEFAULT_MAX_RPM,
        throttle,
        // engineLoad goes negative under engine braking; the overrun sound keys off the throttle.
        load: finite(car.engineLoad) ? clamp01(car.engineLoad) : throttle,
        gear: car.gear ?? 1,
        shifting: Boolean(car.shifting),
        shiftEvent: car.shiftEvent ?? 0,
        speed: car.speed || 0,
        wheelSlip,
        surface: env.surface ?? surfaceFromGrip(env.grip ?? 1),
        tunnel: finite(env.tunnel) ? env.tunnel : 0,
        impact: finite(env.impact) ? env.impact : 0,
      };
    },
  };
}

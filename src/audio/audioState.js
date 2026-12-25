// Maps the vehicle simulation (src/game/vehicle.js) and the world around the car onto the state
// carAudio.update() expects. The drivetrain itself lives in the simulation; nothing is estimated here.

import { IDLE_RPM } from './engineModel.js';
import { surfaceFromGrip } from './mixModel.js';

const DEFAULT_MAX_RPM = 9500;
// Traction control works by letting the driven tyres slip a little, short of a slide.
const TRACTION_SLIP = 0.2;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

export function createAudioStateTracker() {
  return {
    /**
     * car: vehicle.js state; controls: { throttle, ... };
     * env: { grip, tunnel? (0..1, how far a roof keeps the rain off), impact? (0..1, this frame's collision),
     *        scrape? (m/s the body slides along whatever it touches this frame),
     *        view? (camera mode name from chaseCamera.js),
     *        wipers? (0..1, how fast they sweep over the glass in front of the driver),
     *        along? (metres along the freeway, for its joints, tunnels and bridges) }.
     */
    update(car, controls, env) {
      const throttle = clamp01(controls.throttle || 0);
      // Slip is reported per tyre; the loudest squeal comes from the tyre sliding most.
      const clutchClosed = car.gear !== 0 && !car.handbrake;
      const slide = Array.isArray(car.wheelSlip) ? Math.max(0, ...car.wheelSlip) : finite(car.wheelSlip) ? car.wheelSlip : 0;
      return {
        rpm: finite(car.rpm) ? car.rpm : IDLE_RPM,
        maxRpm: finite(car.maxRpm) ? car.maxRpm : DEFAULT_MAX_RPM,
        throttle,
        // engineLoad goes negative under engine braking; the overrun sound keys off the throttle.
        // With the clutch open (neutral, handbrake) the engine free-revs on the throttle alone.
        load: finite(car.engineLoad) && clutchClosed ? clamp01(car.engineLoad) : throttle,
        gear: car.gear ?? 1,
        shifting: Boolean(car.shifting),
        shiftUp: typeof car.shiftUp === 'boolean' ? car.shiftUp : undefined,
        limiter: typeof car.limiterCut === 'boolean' ? car.limiterCut : undefined,
        shiftEvent: car.shiftEvent ?? 0,
        speed: car.speed || 0,
        engine: car.spec?.engine,
        spool: car.turboSpool ?? 0,
        wheelSlip: car.tractionActive ? Math.max(slide, TRACTION_SLIP) : slide,
        wheelbase: car.spec?.wheelbase,
        along: env.along,
        surface: env.surface ?? surfaceFromGrip(env.grip ?? 1),
        bump: finite(car.verticalLoad) ? Math.abs(car.verticalLoad - 1) : 0,
        tunnel: finite(env.tunnel) ? env.tunnel : 0,
        rain: finite(env.rain) ? env.rain : 0,
        wipers: finite(env.wipers) ? env.wipers : 0,
        impact: finite(env.impact) ? env.impact : 0,
        scrape: finite(env.scrape) ? Math.max(0, env.scrape) : 0,
        view: typeof env.view === 'string' ? env.view : 'chase',
      };
    },
  };
}

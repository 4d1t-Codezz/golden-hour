// Zone-based damage model. Impacts come from collision.js in car space (+z front, +x right) with
// the normal pointing from the obstacle into the car; severity per zone runs 0..1.

const SEVERITY_BANDS = [
  [0.25, 'Minor'],
  [0.5, 'Moderate'],
  [0.75, 'Severe'],
  [Infinity, 'Critical'],
];

export function severityLabel(severity) {
  return SEVERITY_BANDS.find(([limit]) => severity < limit)[1];
}

// Wheel order matches gripScale: front-left, front-right, rear-left, rear-right.
const CORNERS = [
  { key: 'FL', name: 'Front-left', side: 'left', x: -0.77, z: 1.228, front: true },
  { key: 'FR', name: 'Front-right', side: 'right', x: 0.77, z: 1.228, front: true },
  { key: 'RL', name: 'Rear-left', side: 'left', x: -0.77, z: -1.228, front: false },
  { key: 'RR', name: 'Rear-right', side: 'right', x: 0.77, z: -1.228, front: false },
];

// Energy reference: an impact at this normal speed (m/s, ~36 mph) above a zone's threshold adds
// one "unit" of damage, which the exponential accumulation turns into ~63% severity.
const REFERENCE_SPEED = 16;
// Contacts influence a wheel corner within roughly a wheel's diameter.
const WHEEL_REACH = 0.75;
// Below this a zone is not worth listing.
const REPORT_MIN_SEVERITY = 0.01;
const IMPACT_EVENT_MIN_SPEED = 0.5;
const MISFIRE_SEVERITY = 0.35;
// A car whose bodywork is crushed this far on any side, or whose engine took this much, is a wreck: it
// limps, until it is repaired. Beyond the second engine figure it does not run at all.
const WRECKED_BODY = 0.75;
const WRECKED_ENGINE = 0.6;
const DEAD_ENGINE = 0.85;
// What a wreck has left of its power, top speed and brakes, and how much harder it pulls to a side.
const WRECK = { power: 0.3, maxSpeed: 0.4, brake: 0.7, pull: 1.6 };

const COOLANT_NORMAL = 90;
const COOLANT_LEAK_RISE = 70;
const COOLANT_OVERHEAT = 110;
const COOLANT_TIME_CONSTANT = 25;

// Threshold is the normal speed (m/s) a hit needs before it hurts the zone: panels dent at any
// speed, but suspension, tyres and the engine survive scrapes.
const ZONES = [
  { zone: 'front', threshold: 0, weight: 0.7 },
  { zone: 'rear', threshold: 0, weight: 0.4 },
  { zone: 'bodyLeft', threshold: 0, weight: 0.25 },
  { zone: 'bodyRight', threshold: 0, weight: 0.25 },
  ...CORNERS.map((corner) => ({ zone: `suspension${corner.key}`, threshold: 4, weight: 0.6 })),
  ...CORNERS.map((corner) => ({ zone: `tyre${corner.key}`, threshold: 6, weight: 0.5 })),
  { zone: 'engine', threshold: 11, weight: 1 },
];

const KIND_PHRASES = {
  guardrail: 'the guardrail',
  wall: 'a wall',
  parapet: 'the bridge parapet',
  building: 'a building',
  tree: 'a tree',
  lamp: 'a lamp post',
  car: 'a parked car',
  traffic: 'another car',
};

// Shown right below the repair button of the damage report. R repairs too, but it gives up the
// run, so it is offered only as the way out of a ditch.
const FIX_COSMETIC = 'Cosmetic only: safe to keep driving. A repair restores the paint.';
const FIX_BODYWORK = 'Safe to keep driving; you only lose a little top speed. A repair straightens the panels.';
const FIX_MECHANICAL = 'A repair fixes it. Stuck off the road? R puts you back and repairs the car, but ends the run.';
const FIX_TYRE = 'A repair fits a new tyre. Until then, brake earlier.';
const FIX_OVERHEAT = 'Ease off the throttle to limit the heat, then repair the radiator.';

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const ramp = (value, start, end) => clamp01((value - start) / (end - start));
const percent = (fraction) => Math.round(fraction * 100);
// A real but tiny loss would round to "-0%", which reads as a bug rather than as "barely".
const loss = (fraction) => (percent(fraction) >= 1 ? `-${percent(fraction)}%` : 'down <1%');

/** Share of an impact each zone takes, from where on the car it landed and which way it pushed. */
function zoneWeights(localX, localZ, normalX, normalZ) {
  const weights = {
    front: localZ > 0.3 ? Math.max(0, -normalZ) : 0,
    rear: localZ < -0.3 ? Math.max(0, normalZ) : 0,
    bodyLeft: localX < 0 ? Math.max(0, normalX) : 0,
    bodyRight: localX > 0 ? Math.max(0, -normalX) : 0,
  };
  // Side blows load the wheel laterally, which is what bends links and splits tyres.
  const lateralShare = 0.35 + 0.65 * Math.abs(normalX);
  for (const corner of CORNERS) {
    const distanceSq = (localX - corner.x) ** 2 + (localZ - corner.z) ** 2;
    const proximity = Math.exp(-distanceSq / (2 * WHEEL_REACH * WHEEL_REACH));
    weights[`suspension${corner.key}`] = 1.3 * proximity * lateralShare;
    weights[`tyre${corner.key}`] = 1.1 * proximity * lateralShare;
  }
  // The car is rear-engined: a rear hit reaches the engine more directly than a frontal one.
  weights.engine = Math.max(0.6 * weights.front, 0.8 * weights.rear);
  return weights;
}

/** Car-space normal from an impact, deriving it from the world normal and heading if needed. */
function localNormal(impact) {
  if (impact.localNormalX !== undefined) return [impact.localNormalX, impact.localNormalZ];
  const heading = impact.heading ?? 0;
  // Car right is (-cos h, sin h) and forward (sin h, cos h) in world x/z.
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  return [-impact.normalX * cos + impact.normalZ * sin, impact.normalX * sin + impact.normalZ * cos];
}

// What the "engine" zone and the coolant are called in the report, and what goes wrong with them.
const ENGINE_WORDS = {
  run: 'the engine runs',
  overheating: 'the engine is overheating',
  willOverheat: 'the engine will overheat',
  jolted: 'the engine',
  dead: 'Engine dead',
  titles: { mounts: 'Engine mounts shaken', parts: 'Engine ancillaries damaged', faulty: 'Engine misfiring', bad: 'Engine badly damaged' },
  fault: 'ignition damage makes it misfire',
};
const MOTOR_WORDS = {
  run: 'the motors run',
  overheating: 'the motors are overheating',
  willOverheat: 'the motors will overheat',
  jolted: 'the motors',
  dead: 'Motors dead',
  titles: { mounts: 'Motor mounts shaken', parts: 'Power electronics damaged', faulty: 'Motors cutting out', bad: 'Motors badly damaged' },
  fault: 'a damaged inverter makes them cut out',
};

/** isElectric(): whether the car being driven has motors in place of an engine and its exhaust. */
export function createDamage({ isElectric = () => false } = {}) {
  const words = () => (isElectric() ? MOTOR_WORDS : ENGINE_WORDS);
  const zones = new Map();
  let coolantTemp = COOLANT_NORMAL;
  let wrecked = false;
  const events = [];

  function reset() {
    zones.clear();
    for (const spec of ZONES) zones.set(spec.zone, { severity: 0, worstGain: 0, worstMph: 0, worstKind: null, label: null });
    coolantTemp = COOLANT_NORMAL;
    wrecked = false;
  }
  reset();

  const severity = (zone) => zones.get(zone).severity;

  // ---- Derived effects, shared by modifiers() and the report text -------------------------
  function radiatorDerate() {
    return 0.2 * ramp(severity('front'), 0.25, 1);
  }
  function coolantLeak() {
    return ramp(severity('front'), 0.5, 1);
  }
  function overheatDerate() {
    return 0.35 * ramp(coolantTemp, COOLANT_OVERHEAT, COOLANT_OVERHEAT + 30);
  }
  function rearGripLoss() {
    return 0.08 * ramp(severity('rear'), 0.25, 1);
  }
  function exhaustLoss() {
    return isElectric() ? 0 : 0.08 * ramp(severity('rear'), 0.5, 1);
  }
  function engineLoss() {
    return 0.35 * severity('engine');
  }
  function panelDrag(zone) {
    return 0.04 * ramp(severity(zone), 0.25, 1);
  }
  function suspensionGripLoss(key) {
    return 0.2 * severity(`suspension${key}`);
  }
  function tyreGripLoss(key) {
    return 0.55 * severity(`tyre${key}`);
  }
  function cornerGrip(corner) {
    const rear = corner.front ? 0 : rearGripLoss();
    return Math.max(0.3, (1 - suspensionGripLoss(corner.key)) * (1 - tyreGripLoss(corner.key)) * (1 - rear));
  }

  function steerPull() {
    // Positive pulls right, like positive steering input. A bent or flat corner drags the car
    // towards its own side; front corners dominate because they steer.
    const s = (zone) => severity(zone);
    const pull =
      0.14 * (s('suspensionFR') - s('suspensionFL')) +
      0.06 * (s('suspensionRR') - s('suspensionRL')) +
      0.08 * (s('tyreFR') - s('tyreFL')) +
      0.03 * (s('tyreRR') - s('tyreRL'));
    const strength = wrecked ? WRECK.pull : 1;
    return Math.max(-0.25, Math.min(0.25, pull * strength));
  }

  function modifiers() {
    const misfire = severity('engine') >= MISFIRE_SEVERITY || wrecked;
    const power = (1 - radiatorDerate() - overheatDerate()) * (1 - engineLoss()) * (1 - exhaustLoss());
    const worstTyre = Math.max(...CORNERS.map((corner) => severity(`tyre${corner.key}`)));
    const maxSpeed =
      1 -
      0.05 * ramp(severity('front'), 0.25, 1) -
      0.04 * ramp(severity('rear'), 0.25, 1) -
      panelDrag('bodyLeft') -
      panelDrag('bodyRight') -
      0.12 * worstTyre;
    const brake =
      1 -
      0.18 * Math.max(severity('suspensionFL'), severity('suspensionFR')) -
      0.08 * Math.max(severity('suspensionRL'), severity('suspensionRR')) -
      0.1 * worstTyre;
    const left = wrecked ? WRECK : { power: 1, maxSpeed: 1, brake: 1 };
    const engineDead = isEngineDead();
    return {
      powerScale: engineDead ? 0 : Math.max(0.3, Math.min(1, power)) * left.power,
      gripScale: CORNERS.map(cornerGrip),
      steerPull: steerPull(),
      maxSpeedScale: Math.max(0.6, maxSpeed) * left.maxSpeed,
      brakeScale: Math.max(0.6, brake) * left.brake,
      misfire,
      engineDead,
    };
  }

  const isEngineDead = () => severity('engine') >= DEAD_ENGINE;

  function isWreck() {
    return severity('engine') >= WRECKED_ENGINE || ['front', 'rear', 'bodyLeft', 'bodyRight'].some((zone) => severity(zone) >= WRECKED_BODY);
  }

  // ---- Impacts --------------------------------------------------------------------------------
  function applyImpact(impact) {
    const speed = Math.max(0, impact.speed || 0);
    if (speed === 0) return;
    const [normalX, normalZ] = localNormal(impact);
    const weights = zoneWeights(impact.localX ?? 0, impact.localZ ?? 0, normalX, normalZ);
    const mph = speed / .44704;
    const hit = [];
    for (const spec of ZONES) {
      const weight = weights[spec.zone];
      if (!(weight > 0)) continue;
      const energy = Math.max(0, speed * speed - spec.threshold * spec.threshold);
      const gain = (weight * energy) / (REFERENCE_SPEED * REFERENCE_SPEED);
      if (gain < 1e-4) continue;
      const state = zones.get(spec.zone);
      // Exponential accumulation: repeated hits keep adding but each adds less, approaching 1.
      state.severity = 1 - (1 - state.severity) * Math.exp(-gain);
      // The text names the hit that did the most harm to this zone, not merely the fastest one.
      if (gain >= state.worstGain) {
        state.worstGain = gain;
        state.worstMph = mph;
        state.worstKind = impact.kind ?? null;
      }
      hit.push(spec.zone);
    }
    if (speed >= IMPACT_EVENT_MIN_SPEED) {
      events.push({ type: 'impact', speedKmh: Math.round(speed * 3.6), speedMph: Math.round(mph), kind: impact.kind ?? null, zones: hit });
    }
    for (const zone of hit) {
      const state = zones.get(zone);
      if (state.severity < REPORT_MIN_SEVERITY) continue;
      const label = severityLabel(state.severity);
      if (label === state.label) continue;
      state.label = label;
      const entry = describe(zone);
      events.push({ type: 'damage', id: zone, zone, severity: state.severity, label, title: entry.title });
    }
    if (!wrecked && isWreck()) {
      wrecked = true;
      events.push({ type: 'wrecked' });
    }
  }

  function update(dt) {
    // The coolant temperature eases toward a level set by how fast the radiator is leaking.
    const target = COOLANT_NORMAL + COOLANT_LEAK_RISE * coolantLeak();
    coolantTemp += (target - coolantTemp) * (1 - Math.exp(-dt / COOLANT_TIME_CONSTANT));
  }

  // ---- Report text ----------------------------------------------------------------------------
  function cause(zone) {
    const state = zones.get(zone);
    const what = KIND_PHRASES[state.worstKind] ?? 'an obstacle';
    return { mph: Math.round(state.worstMph), what };
  }

  function describe(zone) {
    const sev = severity(zone);
    const band = severityLabel(sev);
    const { mph, what } = cause(zone);
    if (zone === 'front') return describeFront(sev, band, mph, what);
    if (zone === 'rear') return describeRear(sev, band, mph, what);
    if (zone === 'bodyLeft' || zone === 'bodyRight') return describePanels(zone, sev, band, mph, what);
    if (zone === 'engine') return describeEngine(sev, band, mph, what);
    const corner = CORNERS.find((candidate) => zone.endsWith(candidate.key));
    if (zone.startsWith('suspension')) return describeSuspension(corner, band, mph, what);
    return describeTyre(corner, band, mph, what);
  }

  function describeFront(sev, band, mph, what) {
    if (band === 'Minor') {
      return {
        title: 'Front bumper scuffed',
        detail: `Scraped ${what} at ${mph} mph: paint and splitter marks only, no effect on performance.`,
        fix: FIX_COSMETIC,
      };
    }
    const power = percent(radiatorDerate() + overheatDerate());
    if (coolantLeak() === 0) {
      return {
        title: 'Front bumper cracked, radiators dented',
        detail: `Hit ${what} at ${mph} mph: less air reaches the front radiators, so ${words().run} hot; power -${power}%.`,
        fix: FIX_MECHANICAL,
      };
    }
    const temp = Math.round(coolantTemp);
    const heat =
      coolantTemp >= COOLANT_OVERHEAT
        ? `${words().overheating} (${temp} °C) and losing more power the longer you drive`
        : `coolant at ${temp} °C and rising: ${words().willOverheat} if you keep pushing`;
    return {
      title: band === 'Critical' ? 'Radiators destroyed' : 'Radiator punctured',
      detail: `Coolant leaking after a ${mph} mph impact with ${what}; power -${power}%, ${heat}.`,
      fix: coolantTemp >= COOLANT_OVERHEAT ? FIX_OVERHEAT : FIX_MECHANICAL,
    };
  }

  function describeRear(sev, band, mph, what) {
    if (band === 'Minor') {
      return {
        title: 'Rear bumper scuffed',
        detail: `Touched ${what} at ${mph} mph: cosmetic marks only, no effect on performance.`,
        fix: FIX_COSMETIC,
      };
    }
    const exhaust = exhaustLoss();
    const parts = [`lost rear downforce, rear grip ${loss(rearGripLoss())}`];
    if (exhaust > 0) parts.push(`crushed exhaust, power ${loss(exhaust)}`);
    return {
      title: exhaust > 0 ? 'Rear diffuser and exhaust damaged' : 'Rear diffuser damaged',
      detail: `${mph} mph impact with ${what}: ${parts.join('; ')}. The rear will step out sooner in fast corners.`,
      fix: FIX_MECHANICAL,
    };
  }

  function describePanels(zone, sev, band, mph, what) {
    const side = zone === 'bodyLeft' ? 'Left' : 'Right';
    const drag = percent(panelDrag(zone));
    if (band === 'Minor' || drag === 0) {
      return {
        title: `${side}-side panels scratched`,
        detail: `Scraped ${what} at ${mph} mph: cosmetic only, no effect on handling.`,
        fix: FIX_COSMETIC,
      };
    }
    return {
      title: band === 'Moderate' ? `${side}-side panels dented` : `${side} doors and sill crushed`,
      detail: `${mph} mph impact with ${what}: bent bodywork adds drag, top speed -${drag}%. Handling is unaffected.`,
      fix: FIX_BODYWORK,
    };
  }

  function describeSuspension(corner, band, mph, what) {
    const grip = loss(suspensionGripLoss(corner.key));
    const toe = corner.front ? 'Toe-out' : 'Rear toe-in lost';
    const behaviour =
      band === 'Minor'
        ? `slight pull to the ${corner.side} under braking`
        : corner.front
          ? `car pulls ${corner.side} under braking`
          : `the rear steps out under braking, car drifts ${corner.side}`;
    const titles = {
      Minor: `${corner.name} suspension knocked`,
      Moderate: `${corner.name} suspension bent`,
      Severe: `${corner.name} suspension bent`,
      Critical: `${corner.name} wishbone broken`,
    };
    const opening = band === 'Minor' ? 'Slight alignment change' : toe;
    return {
      title: titles[band],
      detail: `${opening} after a ${mph} mph impact with ${what}: ${behaviour}; grip ${grip} on that corner.`,
      fix: FIX_MECHANICAL,
    };
  }

  function describeTyre(corner, band, mph, what) {
    const grip = loss(tyreGripLoss(corner.key));
    const lower = corner.name.toLowerCase();
    if (band === 'Minor') {
      return {
        title: `${corner.name} rim scraped`,
        detail: `Scraped the ${lower} rim on ${what} at ${mph} mph: the tyre bead is leaking air slowly; grip ${grip} on that corner.`,
        fix: FIX_TYRE,
      };
    }
    const flat = band === 'Severe' || band === 'Critical';
    return {
      title: flat ? `${corner.name} tyre flat` : `${corner.name} tyre punctured`,
      detail: `${mph} mph impact with ${what} ${flat ? 'burst' : 'cut'} the ${lower} tyre: grip ${grip} on that corner, the car pulls ${corner.side} and brakes longer.`,
      fix: FIX_TYRE,
    };
  }

  function describeEngine(sev, band, mph, what) {
    const power = percent(engineLoss());
    const misfire = sev >= MISFIRE_SEVERITY;
    const { titles: names, fault, run, jolted, dead } = words();
    const titles = {
      Minor: names.mounts,
      Moderate: misfire ? names.faulty : names.parts,
      Severe: names.faulty,
      Critical: names.bad,
    };
    const symptom = misfire ? fault : `${run} rough`;
    if (isEngineDead()) {
      return { title: dead, detail: `The ${mph} mph impact with ${what} finished ${jolted}: the car will not start again.`, fix: FIX_MECHANICAL };
    }
    return {
      title: titles[band],
      detail: `The ${mph} mph impact with ${what} jolted ${jolted}: ${symptom}; power -${power}%.`,
      fix: FIX_MECHANICAL,
    };
  }

  function report() {
    const entries = [];
    for (const spec of ZONES) {
      const sev = severity(spec.zone);
      if (sev < REPORT_MIN_SEVERITY) continue;
      entries.push({ id: spec.zone, zone: spec.zone, severity: sev, label: severityLabel(sev), ...describe(spec.zone) });
    }
    return entries.sort((a, b) => b.severity - a.severity);
  }

  function totalSeverity() {
    // Weighted so a wrecked engine reads as worse than a scratched door.
    let intact = 1;
    for (const spec of ZONES) intact *= 1 - spec.weight * severity(spec.zone);
    return 1 - intact;
  }

  return {
    applyImpact,
    update,
    modifiers,
    report,
    repair() {
      reset();
      events.push({ type: 'repaired' });
    },
    takeEvents: () => events.splice(0, events.length),
    events,
    get totalSeverity() {
      return totalSeverity();
    },
    get misfire() {
      return modifiers().misfire;
    },
    severity,
    /** True from a crash that finished the car until it is repaired. */
    get wrecked() {
      return wrecked;
    },
    get engineDead() {
      return isEngineDead();
    },
    /** How fast the radiators leak, 0..1. */
    get coolantLeak() {
      return coolantLeak();
    },
    get coolantTemp() {
      return coolantTemp;
    },
  };
}

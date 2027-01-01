import { createRoomTraffic } from './roomTraffic.js';
import { CAR_HALF_LENGTH, FIRST_HEAVY_LANE, TRAFFIC_TYPES, trafficModel } from './trafficTypes.js';

// A car hit harder than this (m/s) pulls up and stays there; one hit more softly drives on.
const DISABLING_HIT = 7;
// Share of the closing speed a struck car takes on; a truck barely notices.
const SHOVE = 0.55;
const TRUCK_SHOVE = 0.15;
const MAX_KNOCK_SPIN = 2.2;
// How fast the tyres stop a sideways slide (m/s2) and a spin (per second), and how fast a car that
// drives on steers back into its lane (per second).
const SLIDE_GRIP = 6;
const SPIN_GRIP = 2.2;
const RECOVERY_RATE = 0.9;
// What a pass is worth more with a friend alongside.
const TOGETHER_BONUS = 1.5;

/** Height of the oncoming carriageway, which stays near the ground where ours is raised. */
export const oncomingHeightAt = (track, s) => Math.max(0.05, track.roadHeightAt(s) * 0.15);

// Distances along a closed carriageway. Negative direction is opposing traffic.
export function createTraffic(track, start, freeway, { density = 55, pace = 100 } = {}) {
  const lanes = freeway ? [-7.4, -3.7, 0, 3.7, 7.4] : [2, -2];
  const wrap = (s) => ((s % track.length) + track.length) % track.length;
  const gap = (s) => wrap(s + track.length / 2) - track.length / 2;
  const cars = [];
  const groups = [];
  let points = 0,
    chain = 0,
    remaining = 0;
  let decisionTimer = 0;
  let lastPass = null;
  const count = Math.floor(track.length * (freeway ? density / 6200 : 1 / 168));
  for (const [lane, lateral] of lanes.entries()) {
    const dir = !freeway && lane === 1 ? -1 : 1;
    const group = [];
    for (let i = 0; i < count; i++) {
      const id = cars.length;
      const cruise = (((freeway ? 28 - lane * 2.7 : 14) + Math.sin(id * 8.41) * 2.4) * pace) / 100;
      const offset =
        (freeway ? [94, 50, 36, 78, 23][lane] : [43, 98][lane]) +
        dir * ((i * track.length) / count + 22 * Math.sin(i * 7.1 + lane) * Number(i > 0));
      const initial = wrap(start + offset);
      const model = trafficModel(id, lane);
      const { halfX, halfZ } = TRAFFIC_TYPES[model];
      if (freeway && Math.abs(gap(initial - start)) < 16 + halfZ - CAR_HALF_LENGTH) continue;
      const other = {
        id,
        model,
        lane,
        homeLane: lane,
        lateral,
        dir,
        initial,
        s: initial,
        speed: cruise,
        cruise,
        halfX,
        halfZ,
        kind: 'traffic',
      };
      group.push(other);
      cars.push(other);
    }
    groups.push(group);
  }
  // Two opposite-direction streams on the depressed roadway beyond the median.
  // Compute only the slots in view, using the same clock on all room clients.
  let elapsed = 0;
  function opposingTraffic(s, visible) {
    const slots = Math.floor((track.length * density) / 8200);
    if (!slots) return;
    const spacing = track.length / slots;
    for (const [lane, lateral] of [-19.5, -26.5].entries()) {
      const speed = ((28 - 4 * lane) * pace) / 100;
      const origin = start + lane * 44 - ((elapsed * speed) % track.length);
      const first = Math.ceil((s - 340 - origin) / spacing);
      for (let i = first; origin + i * spacing < s + 340; i++) {
        const slot = ((i % slots) + slots) % slots;
        const station = wrap(origin + i * spacing + 14 * Math.sin(slot * 7.9));
        const distance = gap(station - s);
        if (Math.abs(distance) > 320) continue;
        const pose = track.lanePose(station, lateral);
        visible.push({
          ...pose,
          heading: pose.heading + Math.PI,
          y: oncomingHeightAt(track, station),
          s: station,
          id: 50000 + 2 * slot + lane,
          // Only two opposing lanes are drawn, so both carry the full mix, trucks included.
          model: trafficModel(50000 + 2 * slot + lane, FIRST_HEAVY_LANE),
          dir: -1,
          lane,
          distance,
          pitch: 0,
          bank: 0,
          kind: 'opposing',
        });
      }
    }
  }

  function reset() {
    elapsed = 0;
    points = chain = remaining = decisionTimer = 0;
    lastPass = null;
    for (const group of groups) group.length = 0;
    for (const c of cars) {
      Object.assign(c, {
        s: c.initial,
        speed: c.cruise,
        previous: null,
        lane: c.homeLane,
        lateral: lanes[c.homeLane],
        merge: null,
        cooldown: 0,
        knocked: null,
      });
      groups[c.lane].push(c);
    }
  }

  // Distances are between centres of ordinary cars; longer vehicles need this much more.
  const extraLength = (a, b) => a.halfZ + b.halfZ - 2 * CAR_HALF_LENGTH;

  // Reserve a gap through the whole crossing, including space for a fast car coming up behind.
  const duration = 3.2;
  const roomTraffic = createRoomTraffic({
    cars,
    lanes,
    speedOf: (lane) => ((28 - lane * 2.7) * pace) / 100,
    gap,
    mayCross: ({ model }) => !TRAFFIC_TYPES[model].heavy,
    extraLength,
  });
  function planMerge(c, ahead, near, player) {
    const distance = gap(c.s - near.s);
    if (TRAFFIC_TYPES[c.model].heavy || c.knocked || c.merge || c.cooldown > 0 || distance < 22 || distance > 255) return;
    if (wrap(ahead.s - c.s) > 65 || c.cruise - ahead.speed < 1.2) return;
    for (const lane of [c.lane - 1, c.lane + 1]) {
      if (!groups[lane]) continue;
      const closing = Math.max(0, player.speed - c.speed);
      if (Math.abs(near.lateral - lanes[lane]) < 3 && distance < 17 + closing * duration) continue;
      const blocked = groups[lane].some((other) => {
        const d = gap(other.s - c.s);
        const end = d + (other.speed - c.speed) * duration;
        return d < 0 ? Math.max(d, end) > -25 - extraLength(c, other) : Math.min(d, end) < 31 + extraLength(c, other);
      });
      if (blocked || cars.some((other) => other.merge?.lane === lane && Math.abs(gap(other.s - c.s)) < 60)) continue;
      c.merge = { lane, time: 0 };
      return;
    }
  }

  function advanceMerges(dt, near, player) {
    decisionTimer -= dt;
    for (const group of groups) {
      for (let i = group.length - 1; i >= 0; i--) {
        const c = group[i];
        c.cooldown = Math.max(0, (c.cooldown || 0) - dt);
        if (decisionTimer <= 0) planMerge(c, group[(i + 1) % group.length], near, player);
        if (!c.merge) continue;
        const target = c.merge.lane;
        c.merge.time += dt;
        const t = Math.min(1, c.merge.time / duration);
        const shift = lanes[target] - lanes[c.lane];
        c.lateral = lanes[c.lane] + shift * t * t * (3 - 2 * t);
        c.crossSpeed = (shift * 6 * t * (1 - t)) / duration;
        if (t < 1) continue;
        group.splice(i, 1);
        c.lane = target;
        c.cooldown = 10;
        c.merge = null;
        groups[target].push(c);
        groups[target].sort((a, b) => a.s - b.s);
      }
    }
    if (decisionTimer <= 0) decisionTimer = 0.45;
  }

  /** Moves a struck car on across the road and around its own axis, on top of its place in its lane. */
  function slide(c, dt, recovers) {
    const { knocked } = c;
    knocked.aside += knocked.velocity * dt;
    knocked.yaw += knocked.spin * dt;
    knocked.velocity = Math.sign(knocked.velocity) * Math.max(0, Math.abs(knocked.velocity) - SLIDE_GRIP * dt);
    knocked.spin *= Math.exp(-SPIN_GRIP * dt);
    if (recovers) {
      const back = Math.exp(-RECOVERY_RATE * dt);
      knocked.aside *= back;
      knocked.yaw *= back * back;
      if (Math.abs(knocked.aside) + Math.abs(knocked.yaw) + Math.abs(knocked.velocity) < 0.02) {
        c.knocked = null;
        return;
      }
    }
    const bounds = track.boundsAt(c.s);
    knocked.aside = Math.min(bounds.right - c.halfX - c.lateral, Math.max(c.halfX - bounds.left - c.lateral, knocked.aside));
  }

  /** The player's car struck traffic: collision.step()'s impact on its `other`. */
  function knock(other, impact) {
    const share = impact.speed * (TRAFFIC_TYPES[other.model].heavy ? TRUCK_SHOVE : SHOVE);
    const forwardX = Math.sin(other.heading);
    const forwardZ = Math.cos(other.heading);
    // The normal points into the player's car, so the shove goes against it.
    const along = -(impact.normalX * forwardX + impact.normalZ * forwardZ) * share;
    const across = (impact.normalX * forwardZ - impact.normalZ * forwardX) * share;
    other.speed = Math.max(0, other.speed + along);
    // Struck off its centre it turns: a blow to the tail pushes the tail out.
    const armAlong = (impact.pointX - other.x) * forwardX + (impact.pointZ - other.z) * forwardZ;
    const armAcross = (impact.pointZ - other.z) * forwardX - (impact.pointX - other.x) * forwardZ;
    const spin = (armAcross * along - armAlong * across) / (other.halfZ * other.halfZ);
    other.knocked ??= { aside: 0, velocity: 0, yaw: 0, spin: 0, disabled: false };
    other.knocked.velocity += across * other.dir;
    other.knocked.spin = Math.min(MAX_KNOCK_SPIN, Math.max(-MAX_KNOCK_SPIN, other.knocked.spin + spin));
    other.knocked.disabled ||= impact.speed > DISABLING_HIT;
  }

  /** A friend's game saw its car strike one of the shared traffic; `id` may be out of sight here. */
  function receiveKnock({ id, ...motion }) {
    const struck = cars.find((car) => car.id === id);
    if (struck) struck.knocked = { ...motion, disabled: false };
  }

  function recoveryPose(s) {
    let best = -Infinity;
    let lane = 0;
    for (const lateral of lanes) {
      let space = 60;
      for (const c of cars) {
        if (Math.abs(c.lateral - lateral) > 2.3 && lanes[c.merge?.lane] !== lateral) continue;
        const d = gap(c.s - s);
        space = Math.min(space, (Math.abs(d) - (c.halfZ - CAR_HALF_LENGTH)) * (d < 0 ? 0.6 : 1));
      }
      const value = space - Math.abs(lateral) * 0.35;
      if (value > best) {
        best = value;
        lane = lateral;
      }
    }
    return lane;
  }
  /** roomSeconds: the shared clock in a room, where isTogether says whether a friend drives alongside. */
  function update(dt, player, roomSeconds = null, isTogether = false) {
    const near = track.project(player.x, player.z);
    const visible = [];
    if (freeway && dt > 0 && roomSeconds === null) advanceMerges(dt, near, player);
    remaining = Math.max(0, remaining - dt);
    if (!remaining) chain = 0;
    for (const group of groups) {
      for (let i = 0; i < group.length; i++) {
        const c = group[i];
        const ahead = group[(i + 1) % group.length];
        if (roomSeconds !== null) {
          roomTraffic.place(c, roomSeconds);
          c.s = wrap(c.s);
        }
        let clearance = ahead === c ? track.length : wrap((ahead.s - c.s) * c.dir);
        if (ahead !== c) clearance -= extraLength(c, ahead);
        if (c.merge && roomSeconds === null) {
          for (const other of groups[c.merge.lane]) clearance = Math.min(clearance, wrap(other.s - c.s) - extraLength(c, other));
        }
        const delta = gap(c.s - near.s);
        const lateral = Math.abs(near.lateral - c.lateral);
        c.braking = false;
        if (roomSeconds === null) {
          let target = Math.min(c.cruise, Math.max(0, (clearance - 6) / 1.35));
          if (!freeway) {
            const k = Math.abs(track.curvature[Math.floor(wrap(c.s + 18 * c.dir) / track.spacing)]);
            target = Math.min(target, Math.sqrt(4.7 / Math.max(k, 0.001)));
          }
          if (delta * c.dir < 0 && lateral < 1.97)
            target = Math.min(target, Math.max(0, (-delta * c.dir - 5 - (c.halfZ - CAR_HALF_LENGTH)) / Math.max(1.35, c.speed / 15)));
          if (c.knocked?.disabled) target = 0;
          c.braking = target < c.speed - 1;
          c.speed += Math.max(-9 * dt, Math.min(dt * 2.6, target - c.speed));
          c.s = wrap(c.s + c.dir * Math.min(c.speed * dt, Math.max(0, clearance - 5)));
        }
        if (Math.abs(delta) > 320) {
          c.previous = null;
          // Out of sight the tow truck has been.
          c.knocked = null;
          continue;
        }
        // Friends in a room all see the same stream, so there every car returns to its place in it.
        if (c.knocked) slide(c, dt, !c.knocked.disabled || roomSeconds !== null);
        const p = track.lanePose(c.s, c.lateral + (c.knocked?.aside ?? 0));
        Object.assign(c, p);
        if (c.knocked) c.heading += c.knocked.yaw;
        if (c.merge) c.heading -= Math.atan2(c.crossSpeed, Math.max(5, c.speed));
        if (c.dir < 0) c.heading += Math.PI;
        c.vx = Math.sin(c.heading) * c.speed;
        c.vz = Math.cos(c.heading) * c.speed;
        c.pitch = -Math.atan((track.roadHeightAt(c.s + 2) - track.roadHeightAt(c.s - 2)) * 0.25 * c.dir);
        c.bank = track.bankAt(c.s) * c.dir;
        c.distance = delta;
        visible.push(c);
        if (
          dt &&
          c.previous > 0 &&
          c.previous < 9 &&
          delta <= 0 &&
          delta > -9 &&
          lateral > 1.9 &&
          lateral < 4.45 &&
          player.speed > c.speed + 2 &&
          c.dir > 0 &&
          Math.cos(player.heading - c.heading) > 0.75
        ) {
          chain = Math.min(10, chain + 1);
          const side = Math.sign(c.lateral - near.lateral);
          const weave = lastPass && lastPass.side !== side && remaining > 3.5 && Math.abs(lastPass.lateral - near.lateral) > 1.8;
          const tight = lateral < 2.7;
          const bonus = weave ? 100 : tight ? 60 : 0;
          const earned = Math.round(chain * Math.round((4.6 - lateral) * 50 + player.speed + bonus) * (isTogether ? TOGETHER_BONUS : 1));
          points += earned;
          remaining = 6;
          lastPass = { side, lateral: near.lateral, earned, model: c.model, kind: weave ? 'Weave' : tight ? 'Near miss' : 'Pass', together: isTogether };
        }
        c.previous = delta;
      }
    }
    elapsed = roomSeconds ?? elapsed + dt;
    if (freeway) opposingTraffic(near.s, visible);
    return visible;
  }
  return {
    cars,
    update,
    reset,
    recoveryPose,
    knock,
    receiveKnock,
    /** Contact ends the run: the score starts again from zero. */
    crash() {
      points = chain = remaining = 0;
      lastPass = null;
    },
    get lastPass() {
      return lastPass;
    },
    score: () => ({ points, chain, remaining, lastPass }),
  };
}

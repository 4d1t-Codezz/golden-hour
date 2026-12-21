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
      if (freeway && Math.abs(gap(initial - start)) < 16) continue;
      const other = { id, lane, lateral, dir, initial, s: initial, speed: cruise, cruise, halfX: 0.91, halfZ: 2.23, kind: 'traffic' };
      group.push(other);
      cars.push(other);
    }
    groups.push(group);
  }
  function reset() {
    points = chain = remaining = 0;
    for (const c of cars) Object.assign(c, { s: c.initial, speed: c.cruise, previous: null });
  }
  function update(dt, player, roomSeconds = null) {
    const near = track.project(player.x, player.z);
    const visible = [];
    remaining = Math.max(0, remaining - dt);
    if (!remaining) chain = 0;
    for (const group of groups) {
      for (let i = 0; i < group.length; i++) {
        const c = group[i];
        const ahead = group[(i + 1) % group.length];
        if (roomSeconds !== null) {
          // Equal speed within each lane keeps the shared stream deterministic and collision-free.
          c.speed = (28 - c.lane * 2.7) * pace / 100;
          c.s = wrap(c.initial + c.speed * roomSeconds);
        }
        const clearance = wrap((ahead.s - c.s) * c.dir);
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
            target = Math.min(target, Math.max(0, (-delta * c.dir - 5) / Math.max(1.35, c.speed / 15)));
          c.braking = target < c.speed - 1;
          c.speed += Math.max(-9 * dt, Math.min(dt * 2.6, target - c.speed));
          c.s = wrap(c.s + c.dir * Math.min(c.speed * dt, Math.max(0, clearance - 5)));
        }
        if (Math.abs(delta) > 320) {
          c.previous = null;
          continue;
        }
        const p = track.lanePose(c.s, c.lateral);
        Object.assign(c, p);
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
          remaining = 6;
          points += chain * Math.round((4.6 - lateral) * 50 + player.speed);
        }
        c.previous = delta;
      }
    }
    return visible;
  }
  return {
    cars,
    update,
    reset,
    crash() {
      chain = remaining = 0;
    },
    score: () => ({ points, chain, remaining }),
  };
}

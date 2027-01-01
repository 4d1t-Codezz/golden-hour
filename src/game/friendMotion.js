// Where a friend's car is now, from poses that are already old when they arrive. It is carried on along
// its course to the present, so that it stands right among the traffic, which runs by the same clock.

// A car that has not been heard of for this long (s) stops being carried on.
const MAX_CARRY = 0.6;
// How quickly (per second) a wrong guess is made good, and the error (m) that is not worth hiding.
const CORRECTION = 9;
const JUMP = 25;
const SMOOTHED = ['x', 'y', 'z', 'heading', 'pitch', 'bank', 'steer'];

const turnBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function carryOn(pose, time) {
  const age = pose.away ? 0 : Math.min(MAX_CARRY, Math.max(0, time - pose.time));
  const along = pose.speed * age;
  const course = pose.heading + (pose.turn * age) / 2;
  return {
    ...pose,
    x: pose.x + Math.sin(course) * along,
    z: pose.z + Math.cos(course) * along,
    // A positive pitch points the nose down.
    y: pose.y - Math.tan(pose.pitch) * along,
    heading: pose.heading + pose.turn * age,
  };
}

export function createFriendMotion() {
  let latest = null;
  const error = Object.fromEntries(SMOOTHED.map((name) => [name, 0]));

  return {
    receive(pose, time) {
      // Packets may overtake each other.
      if (latest && pose.time < latest.time && latest.time - pose.time < 2) return;
      const before = latest && carryOn(latest, time);
      latest = pose;
      if (!before) return;
      const next = carryOn(pose, time);
      const jumped = Math.hypot(before.x - next.x, before.z - next.z) > JUMP;
      for (const name of SMOOTHED) {
        const off = name === 'heading' ? turnBetween(next.heading, before.heading) : before[name] - next[name];
        error[name] = jumped ? 0 : error[name] + off;
      }
    },
    /** The car at `time` (s on the room's clock), or null before the first pose. */
    step(time, dt) {
      if (!latest) return null;
      const shown = carryOn(latest, time);
      const left = Math.exp(-CORRECTION * dt);
      for (const name of SMOOTHED) {
        error[name] *= left;
        shown[name] += error[name];
      }
      return shown;
    },
  };
}

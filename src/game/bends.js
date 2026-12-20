// Estimate corner entry speed at 0.82 g. Leave a reaction margin before
// braking at 0.8 g. This is a HUD cue only, never an input override.
export function upcomingBend(track, s, speed) {
  if (speed < 4) return null;
  let nearest = null;
  for (const piece of track.pieces) {
    if (!piece.radius || piece.radius > 300) continue;
    const distance = (piece.start - s + track.length) % track.length;
    const target = Math.sqrt(8 * piece.radius);
    const braking = Math.max(0, (speed ** 2 - target ** 2) / 16);
    if (distance > Math.max(speed * 3, braking + speed * 1.5)) continue;
    if (nearest && nearest.distance < distance) continue;
    nearest = { distance, target, left: piece.angle > 0, brake: speed > target && distance < braking + speed * 0.55 };
  }
  return nearest;
}

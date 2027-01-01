// The clock all players of a room share. The host's is the true one; a guest works out how far its own
// is from it, allowing for the time the answer spent on the way.

// Answers that took this much longer than the quickest say little about the time.
const SLOW_ANSWER = 1.3;
const FORGET_QUICKEST = 1.02;
const CORRECTION = 0.1;
// Further off than this (ms) the clock is set, not eased: the computer was asleep.
const LOST = 1500;

export function createRoomClock(now = () => performance.now()) {
  let offset = null;
  let quickest = Infinity;
  return {
    /** The host starts the clock. */
    start() {
      offset = -now();
    },
    /** A guest's question `sentAt` (its own time) was answered with the host's time, after `held` ms there. */
    answer(hostTime, sentAt, held) {
      const roundTrip = now() - sentAt - held;
      if (![hostTime, roundTrip].every(Number.isFinite) || roundTrip < 0) return;
      const measured = hostTime + roundTrip / 2 - now();
      if (offset === null || Math.abs(measured - offset) > LOST) {
        offset = measured;
        quickest = roundTrip;
        return;
      }
      quickest = Math.min(quickest * FORGET_QUICKEST + 0.1, roundTrip);
      if (roundTrip <= quickest * SLOW_ANSWER) offset += (measured - offset) * CORRECTION;
    },
    reset() {
      offset = null;
      quickest = Infinity;
    },
    get isSet() {
      return offset !== null;
    },
    /** Milliseconds since the room opened. */
    time: () => (offset === null ? 0 : Math.max(0, now() + offset)),
  };
}

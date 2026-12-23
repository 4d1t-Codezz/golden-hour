// Loudness as people hear it (ITU-R BS.1770, the "LUFS" of broadcasting), for the audio tests.

/** Direct-form biquad over a whole signal, coefficients [b0, b1, b2, a1, a2]. */
function filtered(signal, [b0, b1, b2, a1, a2]) {
  const out = new Float32Array(signal.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const x = signal[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    out[i] = y;
  }
  return out;
}

// The K-weighting of BS.1770 at 48 kHz: the head's treble lift, then the ear's deafness to bass.
const HEAD_SHELF = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const BASS_CUT = [1, -2, 1, -1.99004745483398, 0.99007225036621];

/** LUFS of a mono 48 kHz signal played from both loudspeakers, over samples [from, to). */
export function loudness(signal, from = 0, to = signal.length) {
  const weighted = filtered(filtered(signal.subarray(0, to), HEAD_SHELF), BASS_CUT);
  let sum = 0;
  for (let i = from; i < to; i++) sum += weighted[i] * weighted[i];
  return -0.691 + 10 * Math.log10((2 * sum) / (to - from) + 1e-20);
}

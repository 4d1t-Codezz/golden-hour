/** Radical inverse of `index` in `base`: a low-discrepancy sequence in [0, 1). */
export function halton(index, base) {
  let result = 0;
  let fraction = 1 / base;
  let i = index;
  while (i > 0) {
    result += (i % base) * fraction;
    i = Math.floor(i / base);
    fraction /= base;
  }
  return result;
}

/** Sub-pixel jitter offsets in pixels, centred on zero, from Halton(2,3). Index 0 is skipped because it is (0,0). */
export function jitterSequence(count) {
  return Array.from({ length: count }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5]);
}

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** How clearly two linear colours stand apart, from 1 (not at all) to 21, as accessibility guides measure it. */
export function contrast(first, second) {
  const [dark, bright] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (bright + 0.05) / (dark + 0.05);
}

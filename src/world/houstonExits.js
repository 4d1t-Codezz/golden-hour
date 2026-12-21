// Each auxiliary road diverges over a painted gore, runs alongside the mainline
// and rejoins. Distances are stations on the mapped Houston loop.
export const HOUSTON_EXITS = [
  { start: 900, name: 'San Felipe St' },
  { start: 5500, name: 'Washington Ave' },
  { start: 10000, name: 'Taylor St' },
  { start: 12860, name: 'Downtown' },
  { start: 17680, name: 'Gray Ave' },
  { start: 23560, name: 'Greenway Plaza' },
];
export const EXIT_LENGTH = 530;
const smooth = (t) => t * t * (3 - 2 * t);
export function exitWidthAt(s) {
  for (const { start } of HOUSTON_EXITS) {
    const along = s - start;
    if (along > 0 && along < EXIT_LENGTH) {
      return 12 * smooth(Math.min(1, along / 220, (EXIT_LENGTH - along) / 185));
    }
  }
  return 0;
}

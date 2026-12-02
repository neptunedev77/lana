/** Accuracy curve (spec §6.3). Shared by client and server. */

export const ROUND_SECONDS = 60;
export const ROUNDS = 5;
export const MAX_POINTS = 1000;
export const PERFECT_ST = 0.1;

export const ratioToSemitones = (ratio: number) => 12 * Math.log2(ratio);
export const semitonesToRatio = (st: number) => 2 ** (st / 12);

/** Error in semitones (absolute). */
export const errorSemitones = (finalRatio: number) => Math.abs(ratioToSemitones(finalRatio));

/** Accuracy percentage in [0, 100]. */
export function accuracy(finalRatio: number): number {
  if (!(finalRatio > 0) || !Number.isFinite(finalRatio)) return 0;
  const e = errorSemitones(finalRatio);
  return 100 / (1 + (e / 2.61) ** 1.35);
}

export const points = (finalRatio: number) => Math.round(accuracy(finalRatio) * 10);

export const isPerfect = (finalRatio: number) => errorSemitones(finalRatio) < PERFECT_ST;

/** "3.2% fast" / "4.0% slow" — relative to the true speed. */
export function speedDetail(finalRatio: number): string {
  if (isPerfect(finalRatio)) return 'Perfect';
  const d = (finalRatio - 1) * 100;
  return `${Math.abs(d).toFixed(1)}% ${d > 0 ? 'fast' : 'slow'}`;
}

const RANKS: [number, string][] = [
  [4800, 'Born to Die'],
  [4500, 'Young and Beautiful'],
  [4100, 'West Coast'],
  [3600, 'Brooklyn Baby'],
  [3000, 'Cinnamon Girl'],
  [2000, 'Pretty When You Cry'],
  [0, 'Sad Girl'],
];

export function rankTitle(total: number): string {
  return RANKS.find(([min]) => total >= min)![1];
}

/** Accuracy curve (spec §6.3). Shared by client and server. */

export const ROUND_SECONDS = 60;
export const ROUNDS = 5;
export const MAX_POINTS = 1000;
export const PERFECT_ST = 0.1;

export const ratioToSemitones = (ratio: number) => 12 * Math.log2(ratio);
export const semitonesToRatio = (st: number) => 2 ** (st / 12);

/** Error in semitones (absolute). */
export const errorSemitones = (finalRatio: number) => Math.abs(ratioToSemitones(finalRatio));

/**
 * Accuracy percentage in [0, 100]. Anything inside the Perfect zone counts as a full 100%:
 * a fader dragged by hand can't land on the exact speed, and "Perfect · 99.7%" read like a near miss.
 */
export function accuracy(finalRatio: number): number {
  if (!(finalRatio > 0) || !Number.isFinite(finalRatio)) return 0;
  const e = errorSemitones(finalRatio);
  if (e < PERFECT_ST) return 100;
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

export const RANKS: [number, string][] = [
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

/**
 * Where a score sits on the ladder of eras, 0 (Sad Girl) to 1 (Born to Die): whole steps for each
 * era reached, plus how far it is through the current one toward the next.
 */
export function eraPosition(total: number): { index: number; at: number } {
  const steps = RANKS.length - 1;
  const i = RANKS.findIndex(([min]) => total >= min);
  const index = steps - i; // 0 = the lowest era
  if (i <= 0) return { index, at: 1 };
  const [min] = RANKS[i];
  const [top] = RANKS[i - 1];
  return { index, at: (index + Math.min(1, Math.max(0, (total - min) / (top - min)))) / steps };
}

/** The era above this score and how many points it takes to reach it (null at the top). */
export function nextRank(total: number): { title: string; points: number } | null {
  const i = RANKS.findIndex(([min]) => total >= min);
  if (i <= 0) return null;
  const [min, title] = RANKS[i - 1];
  return { title, points: min - total };
}

/** Letter grade for one round: S (perfect), A+, A, B, C, D, F. */
export function roundGrade(finalRatio: number): string {
  if (isPerfect(finalRatio)) return 'S';
  const pct = accuracy(finalRatio);
  return pct >= 95 ? 'A+' : pct >= 90 ? 'A' : pct >= 80 ? 'B' : pct >= 65 ? 'C' : pct >= 45 ? 'D' : 'F';
}

/** One short line about the guess, e.g. "So close, a touch slow". */
export function roundVerdict(finalRatio: number): string {
  if (isPerfect(finalRatio)) return 'Right on the groove';
  const off = (finalRatio - 1) * 100;
  const dir = off > 0 ? 'fast' : 'slow';
  const a = Math.abs(off);
  if (a < 1.5) return `Nearly there, a hair ${dir}`;
  if (a < 4) return `So close, a touch ${dir}`;
  if (a < 9) return `A little too ${dir}`;
  return `Way too ${dir}`;
}

/** Letter grade for a whole game, from its average accuracy (total / 50). */
export function gameGrade(total: number): string {
  const pct = total / (ROUNDS * 10);
  return pct >= 99 ? 'S' : pct >= 95 ? 'A+' : pct >= 90 ? 'A' : pct >= 80 ? 'B' : pct >= 65 ? 'C' : pct >= 45 ? 'D' : 'F';
}

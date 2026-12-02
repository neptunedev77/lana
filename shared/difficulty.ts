/** Difficulty table and round generator (spec §6.2). All tuning lives here. */
import type { Mode, RoundSpec } from './types.ts';
import { type Rng, shuffle, uniform } from './rng.ts';
import { ratioToSemitones } from './scoring.ts';

export interface RoundDifficulty {
  /** Probability of tempo mode. */
  tempoChance: number;
  minOffset: number;
  maxOffset: number;
}

export const DIFFICULTY: RoundDifficulty[] = [
  { tempoChance: 0, minOffset: 2, maxOffset: 4 },
  { tempoChance: 0, minOffset: 3, maxOffset: 5 },
  { tempoChance: 0.4, minOffset: 3.5, maxOffset: 6 },
  { tempoChance: 1, minOffset: 4, maxOffset: 6.5 },
  { tempoChance: 1, minOffset: 5, maxOffset: 7 },
];

/** Fader range, relative to the round's starting speed. */
export const FADER_RANGE_ST = 10;
/** Tempo mode clamps the playback ratio, since extreme time-stretching sounds broken. */
export const TEMPO_MIN_RATIO = 0.7;
export const TEMPO_MAX_RATIO = 1.4;
export const HIDDEN_FACTOR_MIN = 0.85;
export const HIDDEN_FACTOR_MAX = 1.15;

/** Max |offset| allowed for a mode and direction. */
export function offsetCap(mode: Mode, sign: 1 | -1): number {
  if (mode === 'vinyl') return Infinity;
  return Math.abs(ratioToSemitones(sign > 0 ? TEMPO_MAX_RATIO : TEMPO_MIN_RATIO));
}

/** Directions for 5 rounds: random, never the same 3 in a row. */
export function pickDirections(rng: Rng, n: number): (1 | -1)[] {
  const dirs: (1 | -1)[] = [];
  for (let i = 0; i < n; i++) {
    let d: 1 | -1 = rng() < 0.5 ? 1 : -1;
    if (i >= 2 && dirs[i - 1] === d && dirs[i - 2] === d) d = d === 1 ? -1 : 1;
    dirs.push(d);
  }
  return dirs;
}

export function generateRounds(rng: Rng, songIds: string[]): RoundSpec[] {
  const dirs = pickDirections(rng, songIds.length);
  return songIds.map((songId, i) => {
    const d = DIFFICULTY[Math.min(i, DIFFICULTY.length - 1)];
    const mode: Mode = rng() < d.tempoChance ? 'tempo' : 'vinyl';
    const cap = offsetCap(mode, dirs[i]);
    const max = Math.min(d.maxOffset, cap);
    const min = Math.min(d.minOffset, max);
    const mag = uniform(rng, min, max);
    return {
      songId,
      mode,
      startOffset: Math.round(dirs[i] * mag * 1000) / 1000,
      hiddenFactor: Math.round(uniform(rng, HIDDEN_FACTOR_MIN, HIDDEN_FACTOR_MAX) * 1000) / 1000,
    };
  });
}

/**
 * Picks `count` unique songs + `spares`, avoiding recently played ones when the pool allows.
 */
export function pickSongs(rng: Rng, pool: string[], recent: string[], count: number, spares: number) {
  const recentSet = new Set(recent);
  const fresh = shuffle(rng, pool.filter((id) => !recentSet.has(id)));
  const stale = shuffle(rng, pool.filter((id) => recentSet.has(id)));
  const ordered = [...fresh, ...stale];
  return { songs: ordered.slice(0, count), spares: ordered.slice(count, count + spares) };
}

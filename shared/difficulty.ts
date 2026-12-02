/**
 * Difficulty table and round generator. All tuning lives here.
 * Vinyl only: speed and pitch move together, like a real record.
 */
import type { RoundSpec } from './types.js';
import { type Rng, shuffle, uniform } from './rng.js';

export interface RoundDifficulty {
  minOffset: number;
  maxOffset: number;
}

/** |start offset| in semitones per round: bigger offsets are harder (more to travel and judge). */
export const DIFFICULTY: RoundDifficulty[] = [
  { minOffset: 2, maxOffset: 4 },
  { minOffset: 3, maxOffset: 5 },
  { minOffset: 3.5, maxOffset: 6 },
  { minOffset: 4, maxOffset: 6.5 },
  { minOffset: 5, maxOffset: 7 },
];

/**
 * The fader moves ±FADER_RANGE_ST semitones from the round's starting speed. Symmetric and
 * never clamped further, so where it stops can never hint at the direction of the answer.
 */
export const FADER_RANGE_ST = 10;
export const HIDDEN_FACTOR_MIN = 0.85;
export const HIDDEN_FACTOR_MAX = 1.15;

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
    const mag = uniform(rng, d.minOffset, d.maxOffset);
    return {
      songId,
      startOffset: Math.round(dirs[i] * mag * 10) / 10,
      hiddenFactor: Math.round(uniform(rng, HIDDEN_FACTOR_MIN, HIDDEN_FACTOR_MAX) * 1000) / 1000,
    };
  });
}

/** Picks `count` unique songs + `spares`, avoiding recently played ones when the pool allows. */
export function pickSongs(rng: Rng, pool: string[], recent: string[], count: number, spares: number) {
  const recentSet = new Set(recent);
  const fresh = shuffle(rng, pool.filter((id) => !recentSet.has(id)));
  const stale = shuffle(rng, pool.filter((id) => recentSet.has(id)));
  const ordered = [...fresh, ...stale];
  return { songs: ordered.slice(0, count), spares: ordered.slice(count, count + spares) };
}

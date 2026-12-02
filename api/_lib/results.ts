/**
 * Checks a finished game against its signed token, before it is saved anywhere
 * (the leaderboard, or the game log). The server recomputes every point itself (spec §11.5).
 */
import { FADER_RANGE_ST } from '../../shared/difficulty.js';
import { accuracy, ratioToSemitones, ROUND_SECONDS, ROUNDS } from '../../shared/scoring.js';
import { type GamePayload, verifyGame } from './token.js';

const TOKEN_MAX_AGE = 24 * 3600 * 1000;
const MIN_GAME_MS = ROUNDS * 3000;

export interface PlayedRound {
  finalRatio: number;
  durationMs: number;
}

export type Checked =
  | { ok: true; game: GamePayload; results: PlayedRound[] }
  | { ok: false; status: number; code: string; message: string };

export function checkGame(token: unknown, results: unknown, now = Date.now()): Checked {
  const bad = (status: number, code: string, message: string): Checked => ({ ok: false, status, code, message });
  const game = verifyGame(token);
  if (!game) return bad(400, 'token', 'This game can’t be saved');
  if (now - game.issuedAt > TOKEN_MAX_AGE) return bad(400, 'expired', 'This game is too old to save');
  if (now - game.issuedAt < MIN_GAME_MS) return bad(400, 'fast', 'That was too quick');
  if (!Array.isArray(results) || results.length !== ROUNDS || game.rounds.length !== ROUNDS) return bad(400, 'results', 'Bad results');
  for (let i = 0; i < ROUNDS; i++) {
    const r = results[i] as Partial<PlayedRound> | null;
    if (!r || typeof r.finalRatio !== 'number' || typeof r.durationMs !== 'number' || !(r.finalRatio > 0)) return bad(400, 'results', 'Bad results');
    if (r.durationMs < 2000 || r.durationMs > (ROUND_SECONDS + 5) * 1000) return bad(400, 'results', 'Bad results');
    // The fader reaches startOffset ± FADER_RANGE_ST (plus a little slack).
    const moved = Math.abs(ratioToSemitones(r.finalRatio) - game.rounds[i].startOffset);
    if (moved > FADER_RANGE_ST + 0.6) return bad(400, 'results', 'Bad results');
  }
  return { ok: true, game, results: results as PlayedRound[] };
}

/** What's kept per round: the song, accuracy % (1 decimal) and how far off in semitones (+ fast, − slow). */
export const roundSummary = (game: GamePayload, results: PlayedRound[]) =>
  results.map((x, i) => ({
    songId: game.rounds[i].songId,
    pct: Math.round(accuracy(x.finalRatio) * 10) / 10,
    st: Math.round(ratioToSemitones(x.finalRatio) * 100) / 100,
  }));

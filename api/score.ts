/**
 * POST /api/score {gameToken, results:[{finalRatio, durationMs}×5]} → {total, best, isBest, rankAll, rankWeek}.
 * Needs a session. The server recomputes every point from finalRatio (spec §11.5).
 */
import { FADER_RANGE_ST } from '../shared/difficulty.js';
import { accuracy, isPerfect, points, ratioToSemitones, ROUND_SECONDS, ROUNDS } from '../shared/scoring.js';
import { body, clientIp, fail, json } from './_lib/http.js';
import { BOARD_ALL, boardWeek, getPlayer, recordGame } from './_lib/players.js';
import { hit } from './_lib/ratelimit.js';
import { redis } from './_lib/redis.js';
import { currentPlayerId } from './_lib/session.js';
import { verifyGame } from './_lib/token.js';

const TOKEN_MAX_AGE = 24 * 3600 * 1000;
const MIN_GAME_MS = ROUNDS * 3000;
const WEEK_TTL = 21 * 24 * 3600;
const USED_TTL = 90000;

export async function POST(req: Request): Promise<Response> {
  const s = await currentPlayerId(req);
  const player = s && (await getPlayer(s.playerId));
  if (!s || !player) return fail(401, 'signin', 'Sign in to save this score');

  const b = await body<{ gameToken: string; results: { finalRatio: number; durationMs: number }[] }>(req);
  const game = verifyGame(b.gameToken);
  if (!game) return fail(400, 'token', 'This game can’t be saved');
  const now = Date.now();
  if (now - game.issuedAt > TOKEN_MAX_AGE) return fail(400, 'expired', 'This game is too old to save');
  if (game.playerId && game.playerId !== player.id) return fail(403, 'player', 'This game belongs to another player');
  if (now - game.issuedAt < MIN_GAME_MS) return fail(400, 'fast', 'That was too quick');

  const results = b.results;
  if (!Array.isArray(results) || results.length !== ROUNDS || game.rounds.length !== ROUNDS) return fail(400, 'results', 'Bad results');
  for (let i = 0; i < ROUNDS; i++) {
    const r = results[i];
    if (!r || typeof r.finalRatio !== 'number' || typeof r.durationMs !== 'number' || !(r.finalRatio > 0)) return fail(400, 'results', 'Bad results');
    if (r.durationMs < 2000 || r.durationMs > (ROUND_SECONDS + 5) * 1000) return fail(400, 'results', 'Bad results');
    // The fader reaches startOffset ± FADER_RANGE_ST (plus a little slack).
    const moved = Math.abs(ratioToSemitones(r.finalRatio) - game.rounds[i].startOffset);
    if (moved > FADER_RANGE_ST + 0.6) return fail(400, 'results', 'Bad results');
  }

  const ip = clientIp(req);
  if ((await hit('scorePlayer', player.id)) || (await hit('scoreIp', ip))) return fail(429, 'rate', 'Too many scores, try again later');
  const r = redis();
  if (!(await r.set(`lana:game:${game.gameId}`, player.id, { ex: USED_TTL, nx: true }))) return fail(409, 'used', 'This game was already saved');

  const total = results.reduce((sum, x) => sum + points(x.finalRatio), 0);
  const week = boardWeek();
  const isBest = total > player.best;
  const rounds = results.map((x, i) => ({
    songId: game.rounds[i].songId,
    pct: Math.round(accuracy(x.finalRatio) * 10) / 10,
    st: Math.round(ratioToSemitones(x.finalRatio) * 100) / 100,
  }));
  try {
    await r.zaddGt(BOARD_ALL, total, player.id);
    await r.zaddGt(week, total, player.id);
    await r.expire(week, WEEK_TTL);
    await recordGame(player, { at: now, total, rounds }, results.filter((x) => isPerfect(x.finalRatio)).length);
  } catch (e) {
    // Not fully saved: let the player's retry through instead of answering "already saved".
    await r.del(`lana:game:${game.gameId}`).catch(() => {});
    throw e;
  }
  const [rankAll, rankWeek] = await Promise.all([r.zrevrank(BOARD_ALL, player.id), r.zrevrank(week, player.id)]);
  return json(
    {
      total,
      best: Math.max(total, player.best),
      isBest,
      rankAll: rankAll === null ? null : rankAll + 1,
      rankWeek: rankWeek === null ? null : rankWeek + 1,
    },
    200,
    s.setCookie ? { 'set-cookie': s.setCookie } : {},
  );
}

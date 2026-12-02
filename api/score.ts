/**
 * POST /api/score {gameToken, results:[{finalRatio, durationMs}×5]} → {total, best, isBest, rankAll, rankWeek}.
 * Needs a session. The server recomputes every point from finalRatio (spec §11.5).
 */
import { isPerfect, points } from '../shared/scoring.js';
import { body, clientIp, fail, json } from './_lib/http.js';
import { BOARD_ALL, boardWeek, getPlayer, recordGame } from './_lib/players.js';
import { hit } from './_lib/ratelimit.js';
import { redis } from './_lib/redis.js';
import { checkGame, roundSummary } from './_lib/results.js';
import { currentPlayerId } from './_lib/session.js';

const WEEK_TTL = 21 * 24 * 3600;
const USED_TTL = 90000;

export async function POST(req: Request): Promise<Response> {
  const s = await currentPlayerId(req);
  const player = s && (await getPlayer(s.playerId));
  if (!s || !player) return fail(401, 'signin', 'Sign in to save this score');

  const b = await body<{ gameToken: string; results: { finalRatio: number; durationMs: number }[] }>(req);
  const now = Date.now();
  const c = checkGame(b.gameToken, b.results, now);
  if (!c.ok) return fail(c.status, c.code, c.message);
  const { game, results } = c;
  if (game.playerId && game.playerId !== player.id) return fail(403, 'player', 'This game belongs to another player');

  const ip = clientIp(req);
  if ((await hit('scorePlayer', player.id)) || (await hit('scoreIp', ip))) return fail(429, 'rate', 'Too many scores, try again later');
  const r = redis();
  if (!(await r.set(`lana:game:${game.gameId}`, player.id, { ex: USED_TTL, nx: true }))) return fail(409, 'used', 'This game was already saved');

  const total = results.reduce((sum, x) => sum + points(x.finalRatio), 0);
  const week = boardWeek();
  const isBest = total > player.best;
  const rounds = roundSummary(game, results);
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

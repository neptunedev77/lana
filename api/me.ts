/**
 * GET /api/me → {handle, best, rankAll, rankWeek, weekScore} or 401.
 * Also gives the leaderboard screen the caller's own row, so the board itself can be cached.
 */
import { fail, json } from './_lib/http.js';
import { BOARD_ALL, boardWeek, getPlayer, publicPlayer } from './_lib/players.js';
import { redis } from './_lib/redis.js';
import { currentPlayerId } from './_lib/session.js';

export async function GET(req: Request): Promise<Response> {
  const s = await currentPlayerId(req);
  const player = s && (await getPlayer(s.playerId));
  if (!s || !player) return fail(401, 'signin', 'Not signed in');
  const r = redis();
  const week = boardWeek();
  const [rankAll, rankWeek, weekScore] = await Promise.all([
    r.zrevrank(BOARD_ALL, player.id),
    r.zrevrank(week, player.id),
    r.zscore(week, player.id),
  ]);
  return json(
    {
      ...publicPlayer(player),
      rankAll: rankAll === null ? null : rankAll + 1,
      rankWeek: rankWeek === null ? null : rankWeek + 1,
      weekScore,
    },
    200,
    s.setCookie ? { 'set-cookie': s.setCookie } : {},
  );
}

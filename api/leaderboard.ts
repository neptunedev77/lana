/**
 * GET /api/leaderboard?board=week|all → top 100 rows {rank, handle, score}.
 * The same for everyone, so it's cached at the edge for 15s; the caller's own row comes from /api/me.
 */
import { fail, json } from './_lib/http.js';
import { BOARD_ALL, boardWeek, getPlayer } from './_lib/players.js';
import { redis } from './_lib/redis.js';

const TOP = 100;

export async function GET(req: Request): Promise<Response> {
  const board = new URL(req.url).searchParams.get('board') ?? 'week';
  if (board !== 'week' && board !== 'all') return fail(400, 'board', 'Unknown board');
  const top = await redis().zrevrange(board === 'all' ? BOARD_ALL : boardWeek(), 0, TOP - 1);
  const players = await Promise.all(top.map((t) => getPlayer(t.member)));
  let rank = 0;
  let prev = Number.NaN;
  const rows = top.flatMap((t, i) => {
    // Ties share a rank (1, 2, 2, 4).
    if (t.score !== prev) rank = i + 1;
    prev = t.score;
    const p = players[i];
    return p ? [{ rank, handle: p.handle, score: t.score }] : [];
  });
  return json({ board, rows }, 200, { 'cache-control': 'public, max-age=0, s-maxage=15, stale-while-revalidate=30' });
}

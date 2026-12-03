/**
 * GET /api/leaderboard?board=week|all → top 100 rows {rank, handle, score}.
 * The same for everyone, so it's cached at the edge for 15s; the caller's own row comes from /api/me.
 *
 * GET /api/leaderboard?board=week&place=4610 → {rank, beats, players}: where a score would land
 * (for a guest's save invite). rank counts ties as one place; beats is the % of players it's above.
 */
import { fail, json } from './_lib/http.js';
import { BOARD_ALL, boardWeek, getPlayer } from './_lib/players.js';
import { redis } from './_lib/redis.js';

const TOP = 100;

export async function GET(req: Request): Promise<Response> {
  const board = new URL(req.url).searchParams.get('board') ?? 'week';
  if (board !== 'week' && board !== 'all') return fail(400, 'board', 'Unknown board');
  const key = board === 'all' ? BOARD_ALL : boardWeek();
  const placeParam = new URL(req.url).searchParams.get('place');
  if (placeParam !== null) {
    const score = Number(placeParam);
    if (!Number.isInteger(score) || score < 0 || score > 5000) return fail(400, 'place', 'Bad score');
    const { above, total } = await redis().zabove(key, score);
    const ties = (await redis().zabove(key, score - 1)).above - above;
    const beats = total ? Math.round(((total - above - ties) / total) * 100) : 0;
    return json({ rank: above + 1, beats, players: total }, 200, { 'cache-control': 'public, max-age=0, s-maxage=15, stale-while-revalidate=30' });
  }
  const top = await redis().zrevrange(key, 0, TOP - 1);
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

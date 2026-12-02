/**
 * GET /api/profile?h=ana → a player's public profile: stats, best/worst guess, last 20 games.
 * Profiles are public (lana.bleedcode.space/@ana), so this needs no session.
 */
import { fail, json } from './_lib/http.js';
import { BOARD_ALL, boardWeek, history, playerByHandle } from './_lib/players.js';
import { redis } from './_lib/redis.js';

export async function GET(req: Request): Promise<Response> {
  const handle = (new URL(req.url).searchParams.get('h') ?? '').trim().replace(/^@+/, '').toLowerCase();
  const p = handle && (await playerByHandle(handle));
  if (!p) return fail(404, 'unknown', 'No player with that @');
  const r = redis();
  const [rankAll, rankWeek, games] = await Promise.all([r.zrevrank(BOARD_ALL, p.id), r.zrevrank(boardWeek(), p.id), history(p.id, 20)]);
  return json(
    {
      handle: p.handle,
      since: p.createdAt,
      best: p.best,
      games: p.games,
      average: p.games ? Math.round(p.pointsSum / p.games) : 0,
      perfects: p.perfects,
      rounds: p.rounds,
      bestGuess: p.bestGuess,
      worstGuess: p.worstGuess,
      rankAll: rankAll === null ? null : rankAll + 1,
      rankWeek: rankWeek === null ? null : rankWeek + 1,
      history: games,
    },
    200,
    { 'cache-control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=60' },
  );
}

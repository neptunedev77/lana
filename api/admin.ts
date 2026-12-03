/**
 * GET /api/admin?days=1..30 → the daily counters, unique visitors and finished games for the
 * last `days` days (UTC dates, newest first). For the owner's /admin page only.
 * Needs `Authorization: Bearer <LANA_ADMIN_KEY>`; without that env var set the endpoint doesn't exist.
 */
import { timingSafeEqual } from 'node:crypto';
import { clientIp, fail, json } from './_lib/http.js';
import { hit, isLimited } from './_lib/ratelimit.js';
import { redis } from './_lib/redis.js';
import { day, gamesKey, type GameLog, visitorsKey } from './_lib/stats.js';

function adminKey(): string | null {
  const k = process.env.LANA_ADMIN_KEY;
  if (k && k.length >= 12) return k;
  // The local dev server only: a fixed key so the page can be tried without setup.
  if (process.env.LANA_DEV === '1' && !process.env.VERCEL) return 'dev-admin';
  return null;
}

function allowed(req: Request, key: string): boolean {
  const got = Buffer.from((req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(key);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: Request): Promise<Response> {
  const key = adminKey();
  if (!key) return fail(404, 'missing', 'Not found');
  const ip = clientIp(req);
  if (await isLimited('ipFail', ip)) return fail(429, 'rate', 'Too many tries. Try again later');
  if (!allowed(req, key)) {
    // Wrong keys are counted like wrong PINs, so the key can't be guessed.
    await hit('ipFail', ip);
    return fail(401, 'key', 'Wrong key');
  }
  const days = Math.min(30, Math.max(1, Number(new URL(req.url).searchParams.get('days')) || 7));
  const r = redis();
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = day(Date.now() - i * 86_400_000);
    const [stats, visitors, games] = await Promise.all([r.hgetall(`lana:stats:${d}`), r.smembers(visitorsKey(d)), r.lrange(gamesKey(d), 0, -1)]);
    out.push({
      day: d,
      stats: Object.fromEntries(Object.entries(stats ?? {}).map(([k, v]) => [k, Number(v)])),
      visitors: visitors.length,
      games: games.flatMap((g) => {
        try {
          return [JSON.parse(g) as GameLog];
        } catch {
          return [];
        }
      }),
    });
  }
  return json({ days: out });
}

/**
 * The owner's stats, for the /admin page.
 *  POST   /api/admin {password} → signs in: an HttpOnly cookie that lasts 90 days on this browser.
 *  GET    /api/admin?days=1..60 → daily counters, unique visitors and finished games (UTC dates, newest first),
 *                                 plus every account (newest first, emails masked).
 *  GET    /api/admin?emails=1     → every account's full email, by @ (the "Show emails" button).
 *  DELETE /api/admin            → signs out.
 * The password is the LANA_ADMIN_PASSWORD env var (LANA_ADMIN_KEY also works). Without one set,
 * every call answers 404, as if there were nothing here. Changing the password signs every browser out.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { body, clientIp, cookies, fail, isSecure, json, secret } from './_lib/http.js';
import { hit, isLimited } from './_lib/ratelimit.js';
import { redis } from './_lib/redis.js';
import { accountEmails, listAccounts } from './_lib/players.js';
import { day, gamesKey, type GameLog, visitorsKey } from './_lib/stats.js';

const COOKIE = 'lana_admin';
const MAX_AGE = 90 * 24 * 3600;

function password(): string | null {
  const p = process.env.LANA_ADMIN_PASSWORD ?? process.env.LANA_ADMIN_KEY;
  if (p && p.length >= 10) return p;
  // The local dev server only, so the page can be tried without setup.
  if (process.env.LANA_DEV === '1' && !process.env.VERCEL) return 'dev-admin';
  return null;
}

const same = (a: string, b: string) => {
  // Compare digests, so the length of the password isn't given away either.
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
};

/** The cookie: expiry + an HMAC over it and the password, so a new password voids old cookies. */
const sign = (exp: number, pw: string) => createHmac('sha256', secret()).update(`admin:${exp}:${pw}`).digest('base64url');

function cookie(req: Request, value: string, maxAge: number) {
  return [`${COOKIE}=${value}`, 'Path=/api/admin', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`, isSecure(req) ? 'Secure' : '']
    .filter(Boolean)
    .join('; ');
}

function signedIn(req: Request, pw: string): boolean {
  const [exp, sig] = (cookies(req)[COOKIE] ?? '').split('.');
  const t = Number(exp);
  if (!t || !sig || t < Date.now()) return false;
  return same(sig, sign(t, pw));
}

export async function POST(req: Request): Promise<Response> {
  const pw = password();
  if (!pw) return fail(404, 'missing', 'Not found');
  const ip = clientIp(req);
  if (await isLimited('ipFail', ip)) return fail(429, 'rate', 'Too many tries. Try again in an hour');
  const b = await body<{ password: string }>(req);
  if (typeof b.password !== 'string' || !same(b.password, pw)) {
    // Wrong passwords count like wrong PINs: 30 an hour per IP, then an hour's block.
    await hit('ipFail', ip);
    return fail(401, 'password', 'That’s not it');
  }
  const exp = Date.now() + MAX_AGE * 1000;
  return json({ ok: true }, 200, { 'set-cookie': cookie(req, `${exp}.${sign(exp, pw)}`, MAX_AGE) });
}

export async function DELETE(req: Request): Promise<Response> {
  return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });
}

export async function GET(req: Request): Promise<Response> {
  const pw = password();
  if (!pw) return fail(404, 'missing', 'Not found');
  if (!signedIn(req, pw)) return fail(401, 'signin', 'Sign in');
  const params = new URL(req.url).searchParams;
  if (params.get('emails') === '1') return json({ emails: await accountEmails() }, 200, { 'cache-control': 'no-store' });
  // Up to 60: the page asks for twice the range it shows, to compare with the period before.
  const days = Math.min(60, Math.max(1, Number(params.get('days')) || 7));
  const r = redis();
  const accountsP = listAccounts();
  const out = await Promise.all(
    Array.from({ length: days }, async (_, i) => {
      const d = day(Date.now() - i * 86_400_000);
      const [stats, visitors, games] = await Promise.all([r.hgetall(`lana:stats:${d}`), r.smembers(visitorsKey(d)), r.lrange(gamesKey(d), 0, -1)]);
      return {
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
      };
    }),
  );
  return json({ days: out, accounts: await accountsP });
}

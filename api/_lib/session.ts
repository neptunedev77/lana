/**
 * Sessions (spec §11.1): a random id in Redis → playerId, 180 days, refreshed on use.
 * The cookie carries `id.signature` (HMAC), httpOnly, SameSite=Lax, Secure on https.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies, isSecure, secret } from './http.js';
import { redis } from './redis.js';

export const COOKIE = 'lana_session';
const MAX_AGE = 180 * 24 * 3600;
const REFRESH_AFTER = 24 * 3600; // re-extend at most once a day

const sign = (id: string) => createHmac('sha256', secret()).update(`session:${id}`).digest('base64url');
const skey = (id: string) => `lana:session:${id}`;

function cookie(req: Request, value: string, maxAge: number) {
  return [`${COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`, isSecure(req) ? 'Secure' : '']
    .filter(Boolean)
    .join('; ');
}

/** Creates a session for the player and returns the Set-Cookie header value. */
export async function startSession(req: Request, playerId: string): Promise<string> {
  const id = randomBytes(24).toString('base64url');
  await redis().set(skey(id), playerId, { ex: MAX_AGE });
  return cookie(req, `${id}.${sign(id)}`, MAX_AGE);
}

function readId(req: Request): string | null {
  const raw = cookies(req)[COOKIE];
  if (!raw) return null;
  const [id, sig] = raw.split('.');
  if (!id || !sig) return null;
  const want = Buffer.from(sign(id));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

/** The signed-in playerId, or null. Refreshes the session's lifetime on use. */
export async function currentPlayerId(req: Request): Promise<{ playerId: string; setCookie?: string } | null> {
  const id = readId(req);
  if (!id) return null;
  const r = redis();
  const playerId = await r.get(skey(id));
  if (!playerId) return null;
  const ttl = await r.ttl(skey(id));
  if (ttl > 0 && ttl < MAX_AGE - REFRESH_AFTER) {
    await r.expire(skey(id), MAX_AGE);
    return { playerId, setCookie: cookie(req, `${id}.${sign(id)}`, MAX_AGE) };
  }
  return { playerId };
}

/** Deletes the server-side session and returns a Set-Cookie that clears it. */
export async function endSession(req: Request): Promise<string> {
  const id = readId(req);
  if (id) await redis().del(skey(id));
  return cookie(req, '', 0);
}

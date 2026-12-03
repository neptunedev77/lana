/**
 * POST /api/auth: signing in and signing up, one step per call.
 *  {step:'send',   email}                    → emails a 6-digit code               → {sent:true}
 *  {step:'verify', email, code, deviceId}    → checks it                           → signed in, or a ticket to pick an @
 *  {step:'google', accessToken, deviceId}    → "Continue with Google"              → the same (or {credential}: an ID token)
 *  {step:'claim',  ticket, handle, deviceId} → creates the account with that @     → signed in
 * Signed in: {status:'in', player, claimed} plus the session cookie. New: {status:'new', ticket, email}.
 * Signing in moves the games this device played as a guest to the account (`claimed` says how many).
 */
import { cleanEmail, validateEmail, validateHandle } from '../shared/names.js';
import { checkLoginCode, devMail, newLoginCode, readTicket, sendLoginCode, signTicket, verifyGoogle } from './_lib/auth.js';
import { body, clientIp, fail, json } from './_lib/http.js';
import { claimGuestGames, createPlayer, type Player, playerByEmail, publicPlayer } from './_lib/players.js';
import { hit, isLimited, minutesLeft, registerBlocked } from './_lib/ratelimit.js';
import { startSession } from './_lib/session.js';
import { cleanDeviceId } from './_lib/stats.js';

type Body = { step: string; email: string; code: string; credential: string; accessToken: string; ticket: string; handle: string; deviceId: string };

/** Signs the player in here, bringing this device's guest games along. */
async function signIn(req: Request, made: Player, rawDeviceId: unknown): Promise<Response> {
  const deviceId = cleanDeviceId(rawDeviceId);
  const { player, count } = deviceId === 'none' ? { player: made, count: 0 } : await claimGuestGames(made, deviceId);
  const cookie = await startSession(req, player.id);
  return json({ status: 'in', player: publicPlayer(player), claimed: count }, 200, { 'set-cookie': cookie });
}

/** A verified email: sign in if it has an account, otherwise hand back a ticket to pick an @. */
async function signedInOrNew(req: Request, email: string, deviceId: unknown): Promise<Response> {
  const player = await playerByEmail(email);
  if (!player) return json({ status: 'new', ticket: signTicket(email), email });
  return signIn(req, player, deviceId);
}

export async function POST(req: Request): Promise<Response> {
  const b = await body<Body>(req);
  const ip = clientIp(req);
  const later = (m: number) => fail(429, 'locked', `Too many tries. Try again in ${m} minute${m === 1 ? '' : 's'}`);

  if (b.step === 'send') {
    const v = validateEmail(String(b.email ?? ''));
    if (!v.ok) return fail(400, 'email', v.message);
    if (await isLimited('ipFail', ip)) return later(await minutesLeft('ipFail', ip));
    if ((await hit('codeIp', ip)) || (await hit('codeEmail', v.value))) return fail(429, 'rate', 'Too many codes asked for. Try again in a bit');
    const code = await newLoginCode(v.value);
    try {
      await sendLoginCode(v.value, code);
    } catch (e) {
      console.error('[auth] email not sent:', (e as Error).message);
      return fail(503, 'mail', 'Couldn’t send the email. Try again in a moment');
    }
    // Local dev without an email service: the code is in the terminal, and in the reply for convenience.
    return json({ sent: true, ...(devMail() ? { devCode: code } : {}) });
  }

  if (b.step === 'verify') {
    const email = cleanEmail(String(b.email ?? ''));
    const code = String(b.code ?? '').replace(/\D/g, '');
    if (!email || code.length !== 6) return fail(400, 'code', 'The code is 6 digits');
    if (await isLimited('ipFail', ip)) return later(await minutesLeft('ipFail', ip));
    const r = await checkLoginCode(email, code);
    if (r !== 'ok') {
      await hit('ipFail', ip);
      if (r === 'wrong') return fail(401, 'wrong', 'That code isn’t right');
      if (r === 'locked') return fail(401, 'locked', 'Too many wrong tries. Ask for a new code');
      return fail(401, 'expired', 'That code expired. Ask for a new one');
    }
    return signedInOrNew(req, email, b.deviceId);
  }

  if (b.step === 'google') {
    const token = typeof b.accessToken === 'string' && b.accessToken ? { kind: 'access' as const, token: b.accessToken } : typeof b.credential === 'string' && b.credential ? { kind: 'id' as const, token: b.credential } : null;
    if (!token || token.token.length > 4096) return fail(400, 'google', 'Google sign-in didn’t finish');
    if (await isLimited('ipFail', ip)) return later(await minutesLeft('ipFail', ip));
    const email = await verifyGoogle(token).catch(() => null);
    if (!email) {
      await hit('ipFail', ip);
      return fail(401, 'google', 'Google sign-in didn’t work. Try again, or use your email');
    }
    return signedInOrNew(req, email, b.deviceId);
  }

  if (b.step === 'claim') {
    const email = readTicket(b.ticket);
    if (!email) return fail(401, 'ticket', 'That took a while. Sign in again');
    const v = validateHandle(String(b.handle ?? ''));
    if (!v.ok) return fail(400, 'handle', v.message);
    const blocked = await registerBlocked(ip);
    if (blocked) return fail(429, 'rate', blocked);
    const made = await createPlayer(v.value, email);
    if (made === 'taken') return fail(409, 'taken', `@${v.value} was just taken. Try another`);
    if (made === 'email') return signedInOrNew(req, email, b.deviceId); // made in another tab meanwhile
    await Promise.all([hit('register', ip), hit('registerDay', ip)]);
    return signIn(req, made, b.deviceId);
  }

  return fail(400, 'step', 'Unknown step');
}

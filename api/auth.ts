/**
 * POST /api/auth: signing in and signing up, one step per call.
 *  {step:'send',   email}                    → emails a 6-digit code               → {sent:true}
 *  {step:'verify', email, code, deviceId}    → checks it                           → signed in, or a ticket to pick an @
 *  {step:'google', accessToken, deviceId}    → "Continue with Google"              → the same (or {credential}: an ID token)
 *  {step:'claim',  ticket, handle, deviceId} → creates the account with that @     → signed in
 * Signed in: {status:'in', player, claimed} plus the session cookie. New: {status:'new', ticket, email}.
 * A new account takes the games this device played as a guest (`claimed` says how many). An account that
 * already existed takes none: they're dropped, so a guest name played on a shared phone never lands on it.
 * Each step may say `from`: where the sign-in sheet was opened (invite, chip, home, guest), for the admin.
 * Counted per day (see _lib/stats.ts): codes sent and checked, new accounts and sign-ins by method.
 */
import { cleanEmail, validateEmail, validateHandle } from '../shared/names.js';
import { checkLoginCode, devMail, newLoginCode, readTicket, sendLoginCode, signTicket, verifyGoogle } from './_lib/auth.js';
import { body, clientIp, fail, json } from './_lib/http.js';
import { claimGuestGames, createPlayer, dropGuestGames, noteLogin, ORIGINS, type Player, playerByEmail, publicPlayer, type SignInVia } from './_lib/players.js';
import { hit, isLimited, minutesLeft, registerBlocked } from './_lib/ratelimit.js';
import { startSession } from './_lib/session.js';
import { cleanDeviceId, countStats, oneOf } from './_lib/stats.js';

type Body = { step: string; email: string; code: string; credential: string; accessToken: string; ticket: string; handle: string; deviceId: string; from: string };

/** Signs the player in here. `isNew`: the account was just made, so it takes this device's guest games. */
async function signIn(req: Request, made: Player, rawDeviceId: unknown, via: SignInVia, isNew: boolean): Promise<Response> {
  const deviceId = cleanDeviceId(rawDeviceId);
  let player = made;
  let count = 0;
  if (deviceId !== 'none') {
    if (isNew) ({ player, count } = await claimGuestGames(made, deviceId));
    else await dropGuestGames(deviceId);
  }
  if (!isNew) await noteLogin(player);
  await countStats({ [isNew ? `acct_new:${via}` : `login:${via}`]: 1, ...(isNew ? { [`acct_from:${made.from || 'other'}`]: 1 } : {}), claimed_games: count });
  const cookie = await startSession(req, player.id);
  return json({ status: 'in', player: publicPlayer(player), claimed: count }, 200, { 'set-cookie': cookie });
}

/** A verified email: sign in if it has an account, otherwise hand back a ticket to pick an @. */
async function signedInOrNew(req: Request, email: string, deviceId: unknown, via: SignInVia): Promise<Response> {
  const player = await playerByEmail(email);
  if (!player) return json({ status: 'new', ticket: signTicket(email, via), email });
  return signIn(req, player, deviceId, via, false);
}

export async function POST(req: Request): Promise<Response> {
  const b = await body<Body>(req);
  const ip = clientIp(req);
  const from = oneOf(ORIGINS, b.from, 'other');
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
      await countStats({ mail_fail: 1 });
      return fail(503, 'mail', 'Couldn’t send the email. Try again in a moment');
    }
    await countStats({ code_sent: 1 });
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
      await Promise.all([hit('ipFail', ip), countStats({ code_bad: 1 })]);
      if (r === 'wrong') return fail(401, 'wrong', 'That code isn’t right');
      if (r === 'locked') return fail(401, 'locked', 'Too many wrong tries. Ask for a new code');
      return fail(401, 'expired', 'That code expired. Ask for a new one');
    }
    await countStats({ code_ok: 1 });
    return signedInOrNew(req, email, b.deviceId, 'email');
  }

  if (b.step === 'google') {
    const token = typeof b.accessToken === 'string' && b.accessToken ? { kind: 'access' as const, token: b.accessToken } : typeof b.credential === 'string' && b.credential ? { kind: 'id' as const, token: b.credential } : null;
    if (!token || token.token.length > 4096) return fail(400, 'google', 'Google sign-in didn’t finish');
    if (await isLimited('ipFail', ip)) return later(await minutesLeft('ipFail', ip));
    const email = await verifyGoogle(token).catch(() => null);
    if (!email) {
      await Promise.all([hit('ipFail', ip), countStats({ google_fail: 1 })]);
      return fail(401, 'google', 'Google sign-in didn’t work. Try again, or use your email');
    }
    return signedInOrNew(req, email, b.deviceId, 'google');
  }

  if (b.step === 'claim') {
    const t = readTicket(b.ticket);
    if (!t) return fail(401, 'ticket', 'That took a while. Sign in again');
    const v = validateHandle(String(b.handle ?? ''));
    if (!v.ok) return fail(400, 'handle', v.message);
    const blocked = await registerBlocked(ip);
    if (blocked) return fail(429, 'rate', blocked);
    const made = await createPlayer(v.value, t.email, t.via, from);
    if (made === 'taken') return fail(409, 'taken', `@${v.value} was just taken. Try another`);
    if (made === 'email') return signedInOrNew(req, t.email, b.deviceId, t.via); // made in another tab meanwhile
    await Promise.all([hit('register', ip), hit('registerDay', ip)]);
    return signIn(req, made, b.deviceId, t.via, true);
  }

  return fail(400, 'step', 'Unknown step');
}

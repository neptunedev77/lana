/**
 * Signing in without passwords:
 *  - Email: a 6-digit code sent to the address, good for 10 minutes and 5 tries.
 *  - Google: a token from Google's sign-in popup, checked with Google itself, for its verified email.
 * Either way the result is a verified email. A new email gets a short-lived signed ticket that
 * lets it pick an @ (see api/auth.ts); nothing is stored until it does.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { secret } from './http.js';
import { redis } from './redis.js';

const CODE_TTL = 600;
const CODE_TRIES = 5;
const TICKET_TTL_MS = 30 * 60 * 1000;

const mac = (purpose: string, data: string) => createHmac('sha256', secret()).update(`${purpose}:${data}`).digest('base64url');
function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
const otpKey = (email: string) => `lana:otp:${email}`;

// ───────────────────────── email codes

/** A new code for this email (the previous one stops working). Only its hash is stored. */
export async function newLoginCode(email: string): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await redis().set(otpKey(email), JSON.stringify({ h: mac('otp', `${email}:${code}`), n: 0 }), { ex: CODE_TTL });
  return code;
}

export type CodeCheck = 'ok' | 'wrong' | 'expired' | 'locked';

/** Checks a code. Each wrong try counts; after 5 the code is gone and a new one is needed. */
export async function checkLoginCode(email: string, code: string): Promise<CodeCheck> {
  const r = redis();
  const raw = await r.get(otpKey(email));
  if (!raw) return 'expired';
  let rec: { h: string; n: number };
  try {
    rec = JSON.parse(raw) as { h: string; n: number };
  } catch {
    return 'expired';
  }
  if (same(rec.h, mac('otp', `${email}:${code}`))) {
    await r.del(otpKey(email));
    return 'ok';
  }
  rec.n++;
  if (rec.n >= CODE_TRIES) {
    await r.del(otpKey(email));
    return 'locked';
  }
  const ttl = await r.ttl(otpKey(email));
  await r.set(otpKey(email), JSON.stringify(rec), { ex: ttl > 0 ? ttl : CODE_TTL });
  return 'wrong';
}

// ───────────────────────── tickets: "this email is verified, let it pick an @"

export function signTicket(email: string, via: 'email' | 'google' = 'email', now = Date.now()): string {
  const data = Buffer.from(JSON.stringify({ e: email, v: via, x: now + TICKET_TTL_MS })).toString('base64url');
  return `${data}.${mac('ticket', data)}`;
}

/** The verified email in a ticket (and how it was verified), or null if it's forged or expired. */
export function readTicket(ticket: unknown, now = Date.now()): { email: string; via: 'email' | 'google' } | null {
  if (typeof ticket !== 'string') return null;
  const [data, sig] = ticket.split('.');
  if (!data || !sig || !same(sig, mac('ticket', data))) return null;
  try {
    const t = JSON.parse(Buffer.from(data, 'base64url').toString()) as { e: string; v?: string; x: number };
    return typeof t.e === 'string' && t.x > now ? { email: t.e, via: t.v === 'google' ? 'google' : 'email' } : null;
  } catch {
    return null;
  }
}

// ───────────────────────── sending the email

type Mailer = (to: string, code: string) => Promise<void>;

/** Where codes go when no email service is set up: the dev server's terminal. */
export const devMail = () => process.env.LANA_DEV === '1' && !process.env.VERCEL && !process.env.RESEND_API_KEY;

const resend: Mailer = async (to, code) => {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (devMail()) {
      console.info(`\n  lana · sign-in code for ${to}: ${code}\n`);
      return;
    }
    throw new Error('RESEND_API_KEY is not set');
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: process.env.LANA_EMAIL_FROM || 'lana <lana@bleedcode.space>',
      to: [to],
      subject: `${code} is your lana code`,
      text: `Your code: ${code}\n\nType it in the game to sign in. It works for 10 minutes.\n\nIf you didn't ask for it, you can ignore this email.\n\nlana.bleedcode.space`,
      html: emailHtml(code),
    }),
  });
  if (!res.ok) throw new Error(`resend ${res.status}: ${await res.text().catch(() => '')}`);
};

let mailer: Mailer = resend;
/** Tests swap the mailer to read the code. */
export function setMailer(m: Mailer | null) {
  mailer = m ?? resend;
}
export const sendLoginCode = (to: string, code: string) => mailer(to, code);

function emailHtml(code: string) {
  return `<!doctype html><html><body style="margin:0;background:#1b1216;font-family:Georgia,serif;color:#f1e4d2">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1b1216;padding:40px 16px"><tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" style="max-width:420px;width:100%;background:#251a1f;border:1px solid #4a353d;border-radius:20px;padding:32px 28px">
<tr><td style="font-size:30px;font-weight:700;letter-spacing:-0.5px">lana</td></tr>
<tr><td style="padding-top:18px;font-size:16px;color:#ab988d">Your sign-in code</td></tr>
<tr><td style="padding-top:8px;font-family:Menlo,Consolas,monospace;font-size:36px;letter-spacing:8px;color:#e8b062;font-weight:700">${code}</td></tr>
<tr><td style="padding-top:18px;font-size:15px;line-height:1.5;color:#f1e4d2">Type it in the game to sign in. It works for 10 minutes.</td></tr>
<tr><td style="padding-top:22px;font-size:13px;line-height:1.5;color:#ab988d">If you didn’t ask for it, you can ignore this email.</td></tr>
</table>
<p style="font-size:12px;color:#ab988d;margin-top:18px">lana.bleedcode.space · an unofficial fan game</p>
</td></tr></table></body></html>`;
}

// ───────────────────────── Google

/** 'access': an OAuth access token from our own "Continue with Google" button; 'id': an ID token. */
export type GoogleToken = { kind: 'access' | 'id'; token: string };
type GoogleVerifier = (t: GoogleToken) => Promise<string | null>;

/** Asks Google about the token. Returns its email only if verified and the token was issued to this app. */
const google: GoogleVerifier = async ({ kind, token }) => {
  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID;
  if (!clientId) return null;
  const param = kind === 'access' ? 'access_token' : 'id_token';
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?${param}=${encodeURIComponent(token)}`);
  if (!res.ok) return null;
  const t = (await res.json()) as { aud?: string; azp?: string; iss?: string; email?: string; email_verified?: string | boolean; exp?: string; expires_in?: string };
  const verified = t.email_verified === true || t.email_verified === 'true';
  const ours = t.aud === clientId || t.azp === clientId;
  if (!ours || !verified || !t.email) return null;
  if (kind === 'id') {
    const issuer = t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com';
    if (!issuer || Number(t.exp) * 1000 < Date.now()) return null;
  } else if (!(Number(t.expires_in) > 0)) return null;
  return t.email.toLowerCase();
};

let googleVerifier: GoogleVerifier = google;
export function setGoogleVerifier(v: GoogleVerifier | null) {
  googleVerifier = v ?? google;
}
export const verifyGoogle = (t: GoogleToken) => googleVerifier(t);

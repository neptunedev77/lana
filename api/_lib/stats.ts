/**
 * Play stats, read in the Upstash Data Browser:
 *  - lana:stats:<YYYY-MM-DD>     hash of daily counters (visits, plays, finished games, saves, shares…),
 *                                 plus where visits came from (src:*), device:* and country:*.
 *  - lana:visitors:<YYYY-MM-DD>  set of anonymous device ids seen that day (SCARD = unique visitors).
 *  - lana:log:games:<YYYY-MM-DD> list of finished games, newest first: name, score, the five rounds,
 *                                 device id, IP, country, device and source.
 * Logs and visitor sets are deleted after 90 days; the counters (no personal data) after 400.
 */
import { redis } from './redis.js';

export const LOG_TTL = 90 * 24 * 3600;
const COUNTER_TTL = 400 * 24 * 3600;
const GAMES_PER_DAY = 20000;

/** Events the client may count. */
export const EVENTS = ['visit', 'play', 'again', 'quit', 'leave', 'save', 'share', 'audio_error'] as const;
export type EventType = (typeof EVENTS)[number];
/** Where a visit came from: a referrer or utm_source, bucketed so the counters stay small. */
export const SOURCES = ['direct', 'instagram', 'tiktok', 'x', 'facebook', 'whatsapp', 'google', 'youtube', 'reddit', 'bleedcode', 'other'] as const;
export const DEVICES = ['mobile', 'desktop'] as const;

export const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const statsKey = (d: string) => `lana:stats:${d}`;
export const visitorsKey = (d: string) => `lana:visitors:${d}`;
export const gamesKey = (d: string) => `lana:log:games:${d}`;

export const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;

export const cleanDeviceId = (v: unknown) => (typeof v === 'string' && /^[a-z0-9-]{8,40}$/i.test(v) ? v.toLowerCase() : 'none');

/** Two-letter country from Vercel's edge header, or '??'. */
export const countryOf = (req: Request) => {
  const c = req.headers.get('x-vercel-ip-country') ?? '';
  return /^[A-Z]{2}$/.test(c) ? c : '??';
};

async function bump(fields: string[], t: number) {
  const r = redis();
  const key = statsKey(day(t));
  for (const f of fields) await r.hincrby(key, f, 1);
  await r.expire(key, COUNTER_TTL);
}

export interface EventInput {
  type: EventType;
  deviceId: string;
  /** 1–5, for quit/leave. */
  round?: number;
  source: (typeof SOURCES)[number];
  device: (typeof DEVICES)[number];
  country: string;
}

export async function countEvent(e: EventInput, t = Date.now()) {
  const fields: string[] = [e.type];
  if ((e.type === 'quit' || e.type === 'leave') && e.round) fields.push(`${e.type}_r${e.round}`);
  if (e.type === 'visit') {
    fields.push(`src:${e.source}`, `device:${e.device}`, `country:${e.country}`);
    if (e.deviceId !== 'none') {
      const r = redis();
      const key = visitorsKey(day(t));
      await r.sadd(key, e.deviceId);
      await r.expire(key, LOG_TTL);
    }
  }
  await bump(fields, t);
}

export interface GameLog {
  at: number;
  gameId: string;
  /** "Ana" for a guest, "@ana" for an account. */
  name: string | null;
  deviceId: string;
  ip: string;
  country: string;
  device: string;
  source: string;
  total: number;
  rounds: { songId: string; pct: number; st: number; ms: number }[];
}

export async function logGame(g: GameLog) {
  const r = redis();
  const key = gamesKey(day(g.at));
  await r.lpushTrim(key, JSON.stringify(g), GAMES_PER_DAY);
  await r.expire(key, LOG_TTL);
  await bump(['finish'], g.at);
}

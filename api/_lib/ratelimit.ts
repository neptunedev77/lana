/** Fixed-window counters for lockouts and rate limits (spec §11.2, §11.5). */
import { redis } from './redis.js';

export const LIMITS = {
  /** Sign-in codes emailed: per IP, and per address so no one's inbox gets flooded. */
  codeIp: { max: 10, window: 3600 },
  codeEmail: { max: 5, window: 3600 },
  /** Failed sign-ins per IP (wrong codes, bad Google tokens): 30 per hour → blocked 1 hour. */
  ipFail: { max: 30, window: 3600 },
  /** "Is this @ free?" checks per IP (cheap, but don't let anyone list every account). */
  handleCheck: { max: 120, window: 600 },
  /** New players per IP: generous, since schools, cafés and mobile networks share one IP. */
  register: { max: 30, window: 3600 },
  registerDay: { max: 100, window: 86400 },
  /** Score submissions. */
  scorePlayer: { max: 20, window: 3600 },
  scoreIp: { max: 60, window: 3600 },
  /** Stats: finished games logged and events counted, per IP. */
  logGame: { max: 60, window: 3600 },
  event: { max: 400, window: 3600 },
  /** Results cards shared, per IP. */
  share: { max: 60, window: 3600 },
} as const;

type Kind = keyof typeof LIMITS;
const key = (kind: Kind, id: string) => `lana:rl:${kind}:${id}`;

/** True when the counter is already at its limit (no increment). */
export async function isLimited(kind: Kind, id: string): Promise<boolean> {
  const v = await redis().get(key(kind, id));
  return v !== null && Number(v) >= LIMITS[kind].max;
}

/** Counts one event. Returns true when this event goes over the limit. */
export async function hit(kind: Kind, id: string): Promise<boolean> {
  const n = await redis().incr(key(kind, id), LIMITS[kind].window);
  return n > LIMITS[kind].max;
}

/**
 * Why this IP can't create a player right now, or null. Off on the local dev server
 * (every request there comes from the same address); tests and production keep it.
 */
export async function registerBlocked(ip: string): Promise<string | null> {
  if (process.env.LANA_DEV === '1' && !process.env.VERCEL) return null;
  if (await isLimited('register', ip)) return 'Lots of new players from this network. Try again in a bit';
  if (await isLimited('registerDay', ip)) return 'Lots of new players from this network today. Try again tomorrow';
  return null;
}

/** Minutes until a counter resets (for the message). */
export async function minutesLeft(kind: Kind, id: string): Promise<number> {
  const t = await redis().ttl(key(kind, id));
  return Math.max(1, Math.ceil((t > 0 ? t : LIMITS[kind].window) / 60));
}

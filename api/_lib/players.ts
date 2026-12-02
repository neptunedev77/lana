/**
 * Player records, leaderboards and per-player stats (spec §11.6).
 * A player is a unique @handle + a 6-digit PIN. Stats and a short game history feed the public profile.
 */
import { randomUUID } from 'node:crypto';
import { redis } from './redis.js';

/** One round as the profile shows it. */
export interface Guess {
  songId: string;
  /** Accuracy 0–100, one decimal. */
  pct: number;
  /** Semitones off: + means too fast, − too slow. */
  st: number;
}
export interface GameRecord {
  at: number;
  total: number;
  rounds: Guess[];
}

export interface Player {
  id: string;
  handle: string;
  pinHash: string;
  salt: string;
  best: number;
  createdAt: number;
  games: number;
  rounds: number;
  perfects: number;
  pointsSum: number;
  bestGuess: Guess | null;
  worstGuess: Guess | null;
}

const pkey = (id: string) => `lana:player:${id}`;
const hkey = (handle: string) => `lana:handle:${handle}`;
const histKey = (id: string) => `lana:history:${id}`;
export const BOARD_ALL = 'lana:board:all';
export const HISTORY_KEEP = 50;

const num = (v: string | undefined) => Number(v ?? 0) || 0;
function guess(v: string | undefined): Guess | null {
  if (!v) return null;
  try {
    return JSON.parse(v) as Guess;
  } catch {
    return null;
  }
}

export async function getPlayer(id: string): Promise<Player | null> {
  const h = await redis().hgetall(pkey(id));
  if (!h || !h.handle) return null;
  return {
    id,
    handle: h.handle,
    pinHash: h.pinHash,
    salt: h.salt,
    best: num(h.best),
    createdAt: num(h.createdAt),
    games: num(h.games),
    rounds: num(h.rounds),
    perfects: num(h.perfects),
    pointsSum: num(h.pointsSum),
    bestGuess: guess(h.bestGuess),
    worstGuess: guess(h.worstGuess),
  };
}

export async function playerByHandle(handle: string): Promise<Player | null> {
  const id = await redis().get(hkey(handle));
  return id ? getPlayer(id) : null;
}

export const handleTaken = async (handle: string) => (await redis().get(hkey(handle))) !== null;

/** Claims the handle atomically. Returns null when someone already has it. */
export async function createPlayer(handle: string, pinHash: string, salt: string): Promise<Player | null> {
  const id = randomUUID();
  const r = redis();
  if (!(await r.set(hkey(handle), id, { nx: true }))) return null;
  const createdAt = Date.now();
  await r.hset(pkey(id), { handle, pinHash, salt, best: '0', createdAt: String(createdAt), games: '0', rounds: '0', perfects: '0', pointsSum: '0' });
  return { id, handle, pinHash, salt, best: 0, createdAt, games: 0, rounds: 0, perfects: 0, pointsSum: 0, bestGuess: null, worstGuess: null };
}

/** Adds a saved game to the player's stats and history. Returns the updated player. */
export async function recordGame(p: Player, game: GameRecord, perfects: number): Promise<Player> {
  const next: Player = {
    ...p,
    best: Math.max(p.best, game.total),
    games: p.games + 1,
    rounds: p.rounds + game.rounds.length,
    perfects: p.perfects + perfects,
    pointsSum: p.pointsSum + game.total,
  };
  for (const g of game.rounds) {
    if (!next.bestGuess || g.pct > next.bestGuess.pct) next.bestGuess = g;
    if (!next.worstGuess || g.pct < next.worstGuess.pct) next.worstGuess = g;
  }
  const r = redis();
  await r.hset(pkey(p.id), {
    best: String(next.best),
    games: String(next.games),
    rounds: String(next.rounds),
    perfects: String(next.perfects),
    pointsSum: String(next.pointsSum),
    ...(next.bestGuess ? { bestGuess: JSON.stringify(next.bestGuess) } : {}),
    ...(next.worstGuess ? { worstGuess: JSON.stringify(next.worstGuess) } : {}),
  });
  await r.lpushTrim(histKey(p.id), JSON.stringify(game), HISTORY_KEEP);
  return next;
}

export async function history(id: string, count = 20): Promise<GameRecord[]> {
  const raw = await redis().lrange(histKey(id), 0, count - 1);
  return raw.flatMap((s) => {
    try {
      return [JSON.parse(s) as GameRecord];
    } catch {
      return [];
    }
  });
}

/** ISO-8601 week of a UTC date, e.g. 2026-W49. */
export function isoWeek(d = new Date()): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((t.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export const boardWeek = (d = new Date()) => `lana:board:week:${isoWeek(d)}`;

/** What the signed-in player gets about themself: never the hash. */
export const publicPlayer = (p: Player) => ({ handle: p.handle, best: p.best });

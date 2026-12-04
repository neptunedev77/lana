/**
 * Player records, leaderboards and per-player stats (spec §11.6).
 * A player is a unique @handle tied to one email (signed in with a code sent there, or Google).
 * Stats and a short game history feed the public profile.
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
/** A guest's game, kept per device so it can move to the account they make later. */
export interface GuestGame extends GameRecord {
  perfects: number;
}

export interface Player {
  id: string;
  handle: string;
  email: string;
  /** How the account was made, and from which button. */
  via: SignInVia;
  from: string;
  best: number;
  createdAt: number;
  lastLogin: number;
  /** When their newest saved game was played (0: none yet, or saved before this was kept). */
  lastPlayed: number;
  logins: number;
  games: number;
  rounds: number;
  perfects: number;
  pointsSum: number;
  bestGuess: Guess | null;
  worstGuess: Guess | null;
}

export type SignInVia = 'email' | 'google';
/** Where the sign-in sheet was opened from (for the admin's funnel). */
export const ORIGINS = ['invite', 'chip', 'home', 'guest', 'other'] as const;
export type Origin = (typeof ORIGINS)[number];

const pkey = (id: string) => `lana:player:${id}`;
/** Every account, by when it was made (the admin lists them). */
export const ACCOUNTS = 'lana:accounts';
const hkey = (handle: string) => `lana:handle:${handle}`;
const histKey = (id: string) => `lana:history:${id}`;
const ekey = (email: string) => `lana:email:${email}`;
export const guestGamesKey = (deviceId: string) => `lana:guestgames:${deviceId}`;
export const GUEST_GAMES_KEEP = 50;
export const GUEST_GAMES_TTL = 90 * 24 * 3600;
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
    email: h.email ?? '',
    via: h.via === 'google' ? 'google' : 'email',
    from: h.from ?? '',
    best: num(h.best),
    createdAt: num(h.createdAt),
    lastLogin: num(h.lastLogin) || num(h.createdAt),
    lastPlayed: num(h.lastPlayed),
    logins: num(h.logins),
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

export async function playerByEmail(email: string): Promise<Player | null> {
  const id = await redis().get(ekey(email));
  return id ? getPlayer(id) : null;
}

export const handleTaken = async (handle: string) => (await redis().get(hkey(handle))) !== null;

/**
 * Claims the handle and the email together. 'taken' when someone has the @,
 * 'email' when the email already has an account (two tabs racing).
 */
export async function createPlayer(handle: string, email: string, via: SignInVia = 'email', from: string = 'other'): Promise<Player | 'taken' | 'email'> {
  const id = randomUUID();
  const r = redis();
  if (!(await r.set(ekey(email), id, { nx: true }))) return 'email';
  if (!(await r.set(hkey(handle), id, { nx: true }))) {
    await r.del(ekey(email));
    return 'taken';
  }
  const createdAt = Date.now();
  const t = String(createdAt);
  await r.hset(pkey(id), { handle, email, via, from, best: '0', createdAt: t, lastLogin: t, logins: '1', games: '0', rounds: '0', perfects: '0', pointsSum: '0' });
  await r.zaddGt(ACCOUNTS, createdAt, id);
  return { id, handle, email, via, from, best: 0, createdAt, lastLogin: createdAt, lastPlayed: 0, logins: 1, games: 0, rounds: 0, perfects: 0, pointsSum: 0, bestGuess: null, worstGuess: null };
}

/** A returning player signed in: when, and how many times. */
export async function noteLogin(p: Player, t = Date.now()) {
  const r = redis();
  await r.hset(pkey(p.id), { lastLogin: String(t) });
  await r.hincrby(pkey(p.id), 'logins', 1);
}

/** "an•••@gmail.com": enough to recognise, not enough to copy. */
export function maskEmail(email: string) {
  const [user, domain] = email.split('@');
  if (!domain) return '•••';
  return `${user.slice(0, Math.min(2, Math.max(1, user.length - 1)))}•••@${domain}`;
}

/** Every account's full email, by @, for the admin's "Show emails" (asked for only when needed). */
export async function accountEmails(limit = 1000): Promise<Record<string, string>> {
  const ids = await redis().zrevrange(ACCOUNTS, 0, limit - 1);
  const players = await Promise.all(ids.map(({ member }) => getPlayer(member)));
  return Object.fromEntries(players.flatMap((p) => (p ? [[p.handle, p.email]] : [])));
}

/** The newest accounts first, for the admin (emails masked). */
export async function listAccounts(limit = 1000) {
  const ids = await redis().zrevrange(ACCOUNTS, 0, limit - 1);
  const all = await Promise.all(
    ids.map(async ({ member }) => {
      const p = await getPlayer(member);
      // Accounts from before lastPlayed was kept: their newest game in the history.
      if (p && !p.lastPlayed && p.games) p.lastPlayed = (await history(p.id, 1))[0]?.at ?? 0;
      return p;
    }),
  );
  return all.flatMap((p) =>
    p
      ? [
          {
            handle: p.handle,
            email: maskEmail(p.email),
            via: p.via,
            from: p.from,
            createdAt: p.createdAt,
            lastLogin: p.lastLogin,
            lastPlayed: p.lastPlayed,
            logins: p.logins,
            games: p.games,
            best: p.best,
            avg: p.games ? Math.round(p.pointsSum / p.games) : 0,
            perfects: p.perfects,
          },
        ]
      : [],
  );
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
    lastPlayed: Math.max(p.lastPlayed, game.at),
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
    lastPlayed: String(next.lastPlayed),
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

/** What the signed-in player gets about themself. */
export const publicPlayer = (p: Player) => ({ handle: p.handle, best: p.best });

/** Keeps a guest's finished game for this device (see GuestGame). */
export async function keepGuestGame(deviceId: string, g: GuestGame) {
  const r = redis();
  const key = guestGamesKey(deviceId);
  await r.lpushTrim(key, JSON.stringify(g), GUEST_GAMES_KEEP);
  await r.expire(key, GUEST_GAMES_TTL);
}

const WEEK_TTL = 21 * 24 * 3600;

/** A returning player signed in on this device: its guest games stay off their account, and are dropped. */
export async function dropGuestGames(deviceId: string) {
  await redis().del(guestGamesKey(deviceId));
}

/**
 * Moves this device's guest games to the player: stats, history and the boards
 * (this week's board only counts games from this week). Returns how many moved.
 */
export async function claimGuestGames(p: Player, deviceId: string): Promise<{ player: Player; count: number }> {
  const r = redis();
  const key = guestGamesKey(deviceId);
  const raw = await r.lrange(key, 0, -1);
  await r.del(key);
  const games = raw
    .flatMap((s) => {
      try {
        return [JSON.parse(s) as GuestGame];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.at - b.at);
  let player = p;
  const week = boardWeek();
  for (const g of games) {
    player = await recordGame(player, { at: g.at, total: g.total, rounds: g.rounds }, g.perfects);
    await r.zaddGt(BOARD_ALL, g.total, p.id);
    if (boardWeek(new Date(g.at)) === week) {
      await r.zaddGt(week, g.total, p.id);
      await r.expire(week, WEEK_TTL);
    }
  }
  return { player, count: games.length };
}

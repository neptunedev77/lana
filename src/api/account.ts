/**
 * Who is playing, plus the account and leaderboard calls.
 * Everyone plays as someone: a guest (a name kept on this device) or an account (an @handle,
 * signed in with a code emailed to them or with Google; no passwords).
 * The signed-in account is cached in localStorage so home can greet them before /api/me answers;
 * the session cookie itself is HttpOnly.
 */
import type { RoundResult } from '../../shared/types.ts';
import { ACCOUNTS } from '../features.ts';
import { myDeviceId } from './track.ts';

/** Where the sign-in sheet was opened: the results invite, the results chip, home's "Log in", or the first Play. */
export type Origin = 'invite' | 'chip' | 'home' | 'guest' | 'other';

export interface Player {
  handle: string;
  best: number;
}
export interface Me extends Player {
  rankAll: number | null;
  rankWeek: number | null;
  weekScore: number | null;
}
/** Signed in (with how many guest games came along), or a new email that still has to pick an @. */
export type AuthReply = { status: 'in'; player: Player; claimed: number } | { status: 'new'; ticket: string; email: string };

export interface BoardRow {
  rank: number;
  handle: string;
  score: number;
}
export interface ScoreReply {
  total: number;
  best: number;
  isBest: boolean;
  rankAll: number | null;
  rankWeek: number | null;
}
/** A failed call: `code` is the server's error code, or 'offline' / 'server'. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

const PLAYER_KEY = 'lana.account';
const GUEST_KEY = 'lana.guestName';
const PENDING_KEY = 'lana.pendingScore';

/** The guest's name and this device's best and recent games: on sign-in they belong to the account now, and signed out they start over. */
function forgetGuest() {
  try {
    for (const key of [GUEST_KEY, 'lana.best', 'lana.history']) localStorage.removeItem(key);
  } catch {
    /* private mode */
  }
}

async function call<T>(path: string, body?: unknown, timeout = 8000): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  let res: Response;
  try {
    res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      signal: ctl.signal,
    });
  } catch {
    throw new ApiError('offline', 'No connection. Try again in a moment');
  } finally {
    clearTimeout(t);
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new ApiError(data?.error ?? 'server', data?.message ?? 'Something went wrong. Try again', res.status);
  if (!data) throw new ApiError('server', 'Something went wrong. Try again', res.status);
  return data;
}

type Listener = (p: Player | null) => void;
const listeners = new Set<Listener>();

function readCached(): Player | null {
  try {
    const p = JSON.parse(localStorage.getItem(PLAYER_KEY) ?? 'null') as Player | null;
    return p && typeof p.handle === 'string' ? p : null;
  } catch {
    return null;
  }
}

export const account = {
  // With accounts off, a sign-in left over from earlier is ignored: everyone plays as a guest.
  player: ACCOUNTS ? readCached() : null,

  onChange(fn: Listener) {
    listeners.add(fn);
  },

  set(p: Player | null) {
    this.player = p;
    try {
      if (p) localStorage.setItem(PLAYER_KEY, JSON.stringify({ handle: p.handle, best: p.best }));
      else localStorage.removeItem(PLAYER_KEY);
    } catch {
      /* private mode */
    }
    for (const fn of listeners) fn(p);
  },

  /** Confirms the session with the server. Offline keeps the cached player. */
  async refresh(): Promise<Me | null> {
    if (!ACCOUNTS) return null;
    try {
      const me = await call<Me>('/api/me');
      this.set(me);
      return me;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) this.set(null);
      return null;
    }
  },

  /** Where the sign-in sheet was opened from, sent along so the admin can tell which button works. */
  origin: 'other' as Origin,

  /** Emails a sign-in code. On the local dev server without email, the reply carries it. */
  sendCode(email: string) {
    return call<{ sent: true; devCode?: string }>('/api/auth', { step: 'send', email, from: this.origin });
  },

  async verifyCode(email: string, code: string) {
    return this.signedIn(await call<AuthReply>('/api/auth', { step: 'verify', email, code, deviceId: myDeviceId(), from: this.origin }));
  },

  /** An access token from Google's sign-in popup (our own "Continue with Google" button). */
  async google(accessToken: string) {
    return this.signedIn(await call<AuthReply>('/api/auth', { step: 'google', accessToken, deviceId: myDeviceId(), from: this.origin }));
  },

  /** A new email picks its @: the account is made, signed in, with this device's guest games. */
  async claim(ticket: string, handle: string) {
    return this.signedIn(await call<AuthReply>('/api/auth', { step: 'claim', ticket, handle, deviceId: myDeviceId(), from: this.origin }));
  },

  /** How many guest games the last sign-in moved to the account. */
  lastClaimed: 0,

  signedIn(r: AuthReply) {
    if (r.status === 'in') {
      this.lastClaimed = r.claimed;
      // The guest name is done with: its games moved to the account, and signing out starts fresh.
      forgetGuest();
      this.set(r.player);
      invite.reset();
    }
    return r;
  },

  /** The name a guest plays under, remembered on this device. */
  get guestName(): string | null {
    try {
      return localStorage.getItem(GUEST_KEY);
    } catch {
      return null;
    }
  },
  setGuest(name: string | null) {
    try {
      if (name) localStorage.setItem(GUEST_KEY, name);
      else localStorage.removeItem(GUEST_KEY);
    } catch {
      /* private mode */
    }
    for (const fn of listeners) fn(this.player);
  },

  /** Who the next game is played as, or null if they still have to choose. */
  get who(): { kind: 'account'; handle: string } | { kind: 'guest'; name: string } | null {
    if (this.player) return { kind: 'account', handle: this.player.handle };
    const g = this.guestName;
    return g ? { kind: 'guest', name: g } : null;
  },

  async logout() {
    // Signed out, the next Play asks who's listening again (not the old guest name).
    forgetGuest();
    this.set(null);
    await call('/api/logout', {}).catch(() => {});
  },
};

// ───────────────────────── "save your progress": after a guest's 2nd game (never the 1st), then every 5 games

const INVITE_KEY = 'lana.invite';
export const invite = {
  read(): { games: number; next: number } {
    try {
      const v = JSON.parse(localStorage.getItem(INVITE_KEY) ?? 'null') as { games: number; next: number } | null;
      if (v && Number.isFinite(v.games) && Number.isFinite(v.next)) return v;
    } catch {
      /* fall through */
    }
    return { games: 0, next: 2 };
  },
  write(v: { games: number; next: number }) {
    try {
      localStorage.setItem(INVITE_KEY, JSON.stringify(v));
    } catch {
      /* private mode */
    }
  },
  /** Counts a finished guest game. True when this one ends with the invite: the 2nd, then every 5th after. */
  countGame(): boolean {
    const v = this.read();
    v.games++;
    const show = v.games >= v.next;
    if (show) v.next = v.games + 5;
    this.write(v);
    return show;
  },
  reset() {
    try {
      localStorage.removeItem(INVITE_KEY);
    } catch {
      /* private mode */
    }
  },
};

export const checkHandle = (h: string) =>
  call<{ handle?: string; valid: boolean; taken: boolean; canRegister?: boolean; message?: string }>(`/api/handle?h=${encodeURIComponent(h)}`, undefined, 5000);
export const leaderboard = (board: 'week' | 'all') => call<{ board: string; rows: BoardRow[] }>(`/api/leaderboard?board=${board}`);
/** Where a score would land on this week's board: its place, and the % of players it's above. */
export const placeOf = (score: number) => call<{ rank: number; beats: number; players: number }>(`/api/leaderboard?board=week&place=${score}`, undefined, 2500);
export const me = () => call<Me>('/api/me');

// ───────────────────────── score submission (with one pending retry slot)

export interface PendingScore {
  gameToken: string;
  results: { finalRatio: number; durationMs: number }[];
}

export function pendingFrom(gameToken: string, results: RoundResult[]): PendingScore {
  return { gameToken, results: results.map((r) => ({ finalRatio: r.finalRatio, durationMs: Math.round(r.durationMs) })) };
}

export const pending = {
  get(): PendingScore | null {
    try {
      return JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as PendingScore | null;
    } catch {
      return null;
    }
  },
  set(p: PendingScore | null) {
    try {
      if (p) localStorage.setItem(PENDING_KEY, JSON.stringify(p));
      else localStorage.removeItem(PENDING_KEY);
    } catch {
      /* private mode */
    }
  },
};

/** Sends a score. Keeps it for a later retry only when the problem was the connection. */
export async function submitScore(s: PendingScore): Promise<ScoreReply> {
  try {
    const r = await call<ScoreReply>('/api/score', s);
    pending.set(null);
    if (account.player) account.set({ ...account.player, best: r.best });
    return r;
  } catch (e) {
    const retry = e instanceof ApiError && (e.code === 'offline' || e.code === 'server' || e.code === 'rate');
    pending.set(retry ? s : null);
    if (e instanceof ApiError && e.status === 401) account.set(null);
    throw e;
  }
}

// ───────────────────────── public profiles

export interface ProfileGuess {
  songId: string;
  pct: number;
  /** Semitones off: + too fast, − too slow. */
  st: number;
}
export interface Profile {
  handle: string;
  since: number;
  best: number;
  games: number;
  average: number;
  perfects: number;
  rounds: number;
  bestGuess: ProfileGuess | null;
  worstGuess: ProfileGuess | null;
  rankAll: number | null;
  rankWeek: number | null;
  history: { at: number; total: number; rounds: ProfileGuess[] }[];
}
export const fetchProfile = (handle: string) => call<Profile>(`/api/profile?h=${encodeURIComponent(handle)}`);

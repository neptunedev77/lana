/** API client. Falls back to local round generation when offline or the API is down (spec §11.4). */
import { generateRounds, pickSongs } from '../../shared/difficulty.ts';
import { ROUNDS } from '../../shared/scoring.ts';
import type { GameSpec, RoundResult, SharedCard } from '../../shared/types.ts';
import { SONGS, SONG_BY_ID } from '../state.ts';

const TIMEOUT_MS = 2500;

async function post<T>(path: string, body: unknown): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal,
      credentials: 'same-origin',
    });
    if (!res.ok) throw new Error(`${path} → ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

export function localGame(recent: string[]): GameSpec {
  const { songs, spares } = pickSongs(Math.random, SONGS.map((s) => s.id), recent, ROUNDS, 3);
  return { gameToken: null, rounds: generateRounds(Math.random, songs), spares };
}

export async function newGame(recent: string[]): Promise<GameSpec> {
  try {
    const g = await post<GameSpec>('/api/game', { recentSongIds: recent });
    if (g.rounds?.length === ROUNDS && g.rounds.every((r) => SONG_BY_ID.has(r.songId))) return g;
  } catch {
    /* offline or no backend yet */
  }
  return localGame(recent);
}

/**
 * Keeps this game's card on the server so its link (/r/<shareId>) works. Sent with keepalive as the
 * share sheet opens: the link is already known, so sharing never waits on this.
 */
export function sendCard(gameToken: string, results: RoundResult[], player: SharedCard['player'] | null) {
  void fetch('/api/share', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    keepalive: true,
    body: JSON.stringify({
      gameToken,
      player,
      songIds: results.map((r) => r.songId),
      results: results.map((r) => ({ finalRatio: r.finalRatio, durationMs: r.durationMs })),
    }),
  }).catch(() => {});
}

/** A shared card, or null when the link is wrong or the card has expired. */
export async function fetchCard(id: string): Promise<SharedCard | null> {
  try {
    const res = await fetch(`/api/share?id=${encodeURIComponent(id)}`);
    return res.ok ? ((await res.json()) as SharedCard) : null;
  } catch {
    return null;
  }
}

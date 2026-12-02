/** API client. Falls back to local round generation when offline or the API is down (spec §11.4). */
import { generateRounds, pickSongs } from '../../shared/difficulty.ts';
import { ROUNDS } from '../../shared/scoring.ts';
import type { GameSpec } from '../../shared/types.ts';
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

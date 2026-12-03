/** POST /api/game {recentSongIds} → five rounds, three spares, a signed game token and the game's share link id. */
import { randomInt, randomUUID } from 'node:crypto';
import { generateRounds, pickSongs } from '../shared/difficulty.js';
import { mulberry32 } from '../shared/rng.js';
import { ROUNDS } from '../shared/scoring.js';
import type { GameSpec } from '../shared/types.js';
import songs from '../src/data/songs.json' with { type: 'json' };
import { body, json } from './_lib/http.js';
import { currentPlayerId } from './_lib/session.js';
import { shareIdOf, signGame } from './_lib/token.js';

const POOL = (songs as { id: string }[]).map((s) => s.id);
const KNOWN = new Set(POOL);

export async function POST(req: Request): Promise<Response> {
  const b = await body<{ recentSongIds: unknown }>(req);
  const recent = Array.isArray(b.recentSongIds) ? b.recentSongIds.filter((id): id is string => typeof id === 'string' && KNOWN.has(id)).slice(0, 20) : [];
  const rng = mulberry32(randomInt(2 ** 31));
  const picked = pickSongs(rng, POOL, recent, ROUNDS, 3);
  const rounds = generateRounds(rng, picked.songs);
  const session = await currentPlayerId(req);
  const gameId = randomUUID();
  const gameToken = signGame({ gameId, playerId: session?.playerId ?? null, rounds, spares: picked.spares, issuedAt: Date.now() });
  const spec: GameSpec = { gameToken, shareId: shareIdOf(gameId), rounds, spares: picked.spares };
  return json(spec);
}

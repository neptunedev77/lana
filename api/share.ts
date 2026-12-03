/**
 * Share links for results cards.
 *  POST /api/share {gameToken, results, songIds, player} → {id}: keeps this game's card so /r/<id> can show it.
 *       The id is fixed by the game (the client already has it), so the link can be shared while this is sent.
 *  GET  /api/share?id=… → the card {player, total, at, rounds}, or 404.
 *  GET  /api/share?id=…&view=page  → the small page link previews read (see _lib/card-page.ts).
 *  GET  /api/share?id=…&view=image → the link-preview image (see _lib/og-image.ts).
 * One function for all three: the Hobby plan allows 12 per deployment.
 */
import { validateGuestName } from '../shared/names.js';
import { points } from '../shared/scoring.js';
import type { SharedCard } from '../shared/types.js';
import { body, clientIp, fail, json } from './_lib/http.js';
import { getPlayer } from './_lib/players.js';
import { hit } from './_lib/ratelimit.js';
import { redis } from './_lib/redis.js';
import { checkGame } from './_lib/results.js';
import { currentPlayerId } from './_lib/session.js';
import { readCard, SHARE_TTL, shareKey } from './_lib/share.js';
import { shareIdOf } from './_lib/token.js';

export async function POST(req: Request): Promise<Response> {
  const b = await body<{ gameToken: string; results: unknown; songIds: unknown; player: { kind?: string; name?: unknown } }>(req);
  const c = checkGame(b.gameToken, b.results);
  if (!c.ok) return fail(c.status, c.code, c.message);
  if (await hit('share', clientIp(req))) return fail(429, 'rate', 'Too many shares');

  // Who: the signed-in account if there is one (never taken from the client), else the guest name.
  let player: SharedCard['player'] | null = null;
  const s = await currentPlayerId(req);
  const p = s && (await getPlayer(s.playerId));
  if (p) player = { kind: 'account', handle: p.handle };
  else if (b.player?.kind === 'guest' && typeof b.player.name === 'string') {
    const v = validateGuestName(b.player.name);
    if (v.ok) player = { kind: 'guest', name: v.value };
  }
  if (!player) return fail(400, 'player', 'Who played?');

  // A round's song may have been swapped for one of the game's spares when it failed to load.
  const ids = Array.isArray(b.songIds) ? b.songIds : [];
  const allowed = new Set(c.game.spares ?? []);
  const rounds = c.results.map((x, i) => {
    const own = c.game.rounds[i].songId;
    const sent = ids[i];
    return {
      songId: typeof sent === 'string' && (sent === own || allowed.has(sent)) ? sent : own,
      finalRatio: Math.round(x.finalRatio * 1e6) / 1e6,
      durationMs: Math.round(x.durationMs),
    };
  });
  const card: SharedCard = { player, total: c.results.reduce((n, x) => n + points(x.finalRatio), 0), at: Date.now(), rounds };
  const id = shareIdOf(c.game.gameId);
  // First write wins: a card never changes once its link is out.
  await redis().set(shareKey(id), JSON.stringify(card), { ex: SHARE_TTL, nx: true });
  return json({ id });
}

export async function GET(req: Request): Promise<Response> {
  const view = new URL(req.url).searchParams.get('view');
  // Loaded only when asked for: the image renderer is heavy, the card data is not.
  if (view === 'page') return (await import('./_lib/card-page.js')).cardPage(req);
  if (view === 'image') return (await import('./_lib/og-image.js')).cardImage(req);
  const card = await readCard(new URL(req.url).searchParams.get('id') ?? '');
  if (!card) return fail(404, 'card', 'This card isn’t here any more', { 'cache-control': 'no-store' });
  return json(card, 200, { 'cache-control': 'public, max-age=300, s-maxage=86400' });
}

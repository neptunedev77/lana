/**
 * POST /api/track: play stats (see _lib/stats.ts for what is kept and for how long).
 *  {kind:'event', type, deviceId, round?, variant?, source, device} → counts one event
 *  {kind:'game', gameToken, results, player, deviceId, source, device} → logs one finished game
 * Sent with sendBeacon, so the reply is never read: it's 204 unless the input is bad.
 */
import { cleanHandle, validateGuestName } from '../shared/names.js';
import { points } from '../shared/scoring.js';
import { body, clientIp, fail } from './_lib/http.js';
import { hit } from './_lib/ratelimit.js';
import { redis } from './_lib/redis.js';
import { checkGame, roundSummary } from './_lib/results.js';
import { keepGuestGame } from './_lib/players.js';
import { isPerfect } from '../shared/scoring.js';
import { cleanDeviceId, countEvent, countryOf, DEVICES, EVENTS, type EventType, INVITE_VARIANTS, logGame, oneOf, SOURCES } from './_lib/stats.js';

const done = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

type Who = { kind: 'guest'; name: string } | { kind: 'account'; handle: string };

function nameOf(who: unknown): string | null {
  const w = who as Partial<Who> | null;
  if (w?.kind === 'guest' && typeof w.name === 'string') {
    const v = validateGuestName(w.name);
    return v.ok ? v.value : null;
  }
  if (w?.kind === 'account' && typeof w.handle === 'string') {
    const h = cleanHandle(w.handle);
    return h ? `@${h}` : null;
  }
  return null;
}

export async function POST(req: Request): Promise<Response> {
  const b = await body<{
    kind: string;
    type: string;
    round: number;
    variant: string;
    gameToken: string;
    results: unknown;
    player: unknown;
    deviceId: string;
    source: string;
    device: string;
  }>(req);
  const ip = clientIp(req);
  const ctx = {
    deviceId: cleanDeviceId(b.deviceId),
    source: oneOf(SOURCES, b.source, 'other'),
    device: oneOf(DEVICES, b.device, 'desktop'),
    country: countryOf(req),
  };

  if (b.kind === 'event') {
    if (!(EVENTS as readonly string[]).includes(b.type ?? '')) return fail(400, 'event', 'Unknown event');
    const type = b.type as EventType;
    if (await hit('event', ip)) return fail(429, 'rate', 'Too many events');
    const round = Number.isInteger(b.round) && b.round! >= 1 && b.round! <= 5 ? b.round : undefined;
    const variant = (INVITE_VARIANTS as readonly string[]).includes(b.variant ?? '') ? (b.variant as (typeof INVITE_VARIANTS)[number]) : undefined;
    await countEvent({ type, round, variant, ...ctx });
    return done();
  }

  if (b.kind === 'game') {
    const now = Date.now();
    const c = checkGame(b.gameToken, b.results, now);
    if (!c.ok) return fail(c.status, c.code, c.message);
    if (await hit('logGame', ip)) return fail(429, 'rate', 'Too many games');
    // Each game is logged once (a resent beacon, a double tap). Tokens expire within a day.
    if (!(await redis().set(`lana:logged:${c.game.gameId}`, '1', { ex: 90000, nx: true }))) return done();
    const rounds = roundSummary(c.game, c.results).map((r, i) => ({ ...r, ms: Math.round(c.results[i].durationMs) }));
    const total = c.results.reduce((sum, x) => sum + points(x.finalRatio), 0);
    const name = nameOf(b.player);
    await logGame({ at: now, gameId: c.game.gameId, name, ip, ...ctx, total, rounds });
    // A guest's game waits on this device for the account they might make (it moves over then).
    if (!c.game.playerId && !name?.startsWith('@') && ctx.deviceId !== 'none') {
      await keepGuestGame(ctx.deviceId, {
        at: now,
        total,
        rounds: rounds.map(({ songId, pct, st }) => ({ songId, pct, st })),
        perfects: c.results.filter((x) => isPerfect(x.finalRatio)).length,
      });
    }
    return done();
  }

  return fail(400, 'kind', 'Unknown kind');
}

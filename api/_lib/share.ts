/**
 * Shared results cards (lana.bleedcode.space/r/<id>).
 *  - lana:share:<id>  JSON {player, total, at, rounds[{songId, finalRatio, durationMs}]}, kept for a year.
 * Written only when a player taps Share, from a game the server has checked against its token.
 */
import type { SharedCard } from '../../shared/types.js';
import { redis } from './redis.js';

export const SHARE_TTL = 365 * 24 * 3600;
export const shareKey = (id: string) => `lana:share:${id}`;
export const isShareId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{12}$/.test(v);

export async function readCard(id: string): Promise<SharedCard | null> {
  if (!isShareId(id)) return null;
  const raw = await redis().get(shareKey(id));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SharedCard;
  } catch {
    return null;
  }
}

/** "lana girl" for a guest, "@ana" for an account. */
export const cardName = (c: SharedCard) => (c.player.kind === 'account' ? `@${c.player.handle}` : c.player.name);

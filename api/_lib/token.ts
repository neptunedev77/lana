/** Game tokens (spec §11.4): an HMAC-signed payload with the rounds the server generated. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RoundSpec } from '../../shared/types.js';
import { secret } from './http.js';

export interface GamePayload {
  gameId: string;
  playerId: string | null;
  rounds: RoundSpec[];
  /** Songs the client may swap in when one fails to load (older tokens have none). */
  spares?: string[];
  issuedAt: number;
}

/** The game's share link id (lana.bleedcode.space/r/<id>): fixed by the game, so the client knows it up front. */
export const shareIdOf = (gameId: string) => createHmac('sha256', secret()).update(`share:${gameId}`).digest('base64url').slice(0, 12);

const mac = (data: string) => createHmac('sha256', secret()).update(`game:${data}`).digest('base64url');

export function signGame(p: GamePayload): string {
  const data = Buffer.from(JSON.stringify(p)).toString('base64url');
  return `${data}.${mac(data)}`;
}

export function verifyGame(token: unknown): GamePayload | null {
  if (typeof token !== 'string') return null;
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const want = Buffer.from(mac(data));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString()) as GamePayload;
  } catch {
    return null;
  }
}

/** POST /api/register {handle, pin} → claims the @ and signs the player in. */
import { validateHandle, validatePin } from '../shared/names.js';
import { hashCode } from './_lib/codes.js';
import { body, clientIp, fail, json } from './_lib/http.js';
import { createPlayer, publicPlayer } from './_lib/players.js';
import { hit, registerBlocked } from './_lib/ratelimit.js';
import { startSession } from './_lib/session.js';

export async function POST(req: Request): Promise<Response> {
  const b = await body<{ handle: string; pin: string }>(req);
  const v = validateHandle(String(b.handle ?? ''));
  if (!v.ok) return fail(400, 'handle', v.message);
  const pinError = validatePin(b.pin);
  if (pinError) return fail(400, 'pin', pinError);

  const ip = clientIp(req);
  const blocked = await registerBlocked(ip);
  if (blocked) return fail(429, 'rate', blocked);
  const { hash, salt } = await hashCode(b.pin as string);
  const player = await createPlayer(v.value, hash, salt);
  if (!player) return fail(409, 'taken', `@${v.value} was just taken. Try another`);
  await Promise.all([hit('register', ip), hit('registerDay', ip)]);
  const cookie = await startSession(req, player.id);
  return json(publicPlayer(player), 200, { 'set-cookie': cookie });
}

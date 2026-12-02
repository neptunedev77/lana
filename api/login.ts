/** POST /api/login {handle, pin} → signs the player in. */
import { body, clientIp, fail, json } from './_lib/http.js';
import { verifyCode } from './_lib/codes.js';
import { playerByHandle, publicPlayer } from './_lib/players.js';
import { hit, isLimited, minutesLeft } from './_lib/ratelimit.js';
import { startSession } from './_lib/session.js';

export async function POST(req: Request): Promise<Response> {
  const b = await body<{ handle: string; pin: string }>(req);
  const handle = String(b.handle ?? '').trim().replace(/^@+/, '').toLowerCase();
  const pin = b.pin;
  if (!handle || typeof pin !== 'string' || !pin) return fail(400, 'missing', 'Enter your @ and PIN');

  const ip = clientIp(req);
  const later = (m: number) => fail(429, 'locked', `Too many tries. Try again in ${m} minute${m === 1 ? '' : 's'}`);
  if (await isLimited('ipFail', ip)) return later(await minutesLeft('ipFail', ip));
  if (await isLimited('handleFail', handle)) return later(await minutesLeft('handleFail', handle));
  if (await isLimited('handleDay', handle)) return fail(429, 'locked', 'Too many tries today. Try again tomorrow');

  const player = await playerByHandle(handle);
  if (!player) return fail(404, 'unknown', `There's no @${handle} yet`);
  if (!(await verifyCode(pin, player.pinHash, player.salt))) {
    await Promise.all([hit('handleFail', handle), hit('handleDay', handle), hit('ipFail', ip)]);
    return fail(401, 'wrong', 'Wrong PIN');
  }
  const cookie = await startSession(req, player.id);
  return json(publicPlayer(player), 200, { 'set-cookie': cookie });
}

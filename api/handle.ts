/**
 * GET /api/handle?h=ana → {handle, valid, taken, message?}: drives the live check while typing the @.
 * For a free @ it also says if this network can register right now, so the player hears it before the PIN.
 */
import { validateHandle } from '../shared/names.js';
import { clientIp, fail, json } from './_lib/http.js';
import { handleTaken } from './_lib/players.js';
import { hit, registerBlocked } from './_lib/ratelimit.js';

export async function GET(req: Request): Promise<Response> {
  if ((process.env.LANA_DEV !== '1' || process.env.VERCEL) && (await hit('handleCheck', clientIp(req)))) return fail(429, 'rate', 'Slow down a little');
  const v = validateHandle(new URL(req.url).searchParams.get('h') ?? '');
  if (!v.ok) return json({ valid: false, taken: false, message: v.message });
  const ip = clientIp(req);
  const taken = await handleTaken(v.value);
  const blocked = taken ? null : await registerBlocked(ip);
  return json({ handle: v.value, valid: true, taken, ...(blocked ? { canRegister: false, message: blocked } : { canRegister: true }) });
}

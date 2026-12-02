/** POST /api/logout → ends the session and clears the cookie. */
import { json } from './_lib/http.js';
import { endSession } from './_lib/session.js';

export async function POST(req: Request): Promise<Response> {
  return json({ ok: true }, 200, { 'set-cookie': await endSession(req) });
}

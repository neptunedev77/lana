/** Small helpers shared by the API handlers (Web-standard Request/Response). */

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

/** A client-facing error: `code` is stable for the UI, `message` is shown as is. */
export function fail(status: number, code: string, message: string, headers: Record<string, string> = {}): Response {
  return json({ error: code, message }, status, headers);
}

export async function body<T>(req: Request): Promise<Partial<T>> {
  try {
    const b = (await req.json()) as unknown;
    return b && typeof b === 'object' ? (b as Partial<T>) : {};
  } catch {
    return {};
  }
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  return (fwd?.split(',')[0] ?? req.headers.get('x-real-ip') ?? 'local').trim();
}

export function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function isSecure(req: Request): boolean {
  return new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https';
}

export function secret(): string {
  const s = process.env.LANA_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.VERCEL) throw new Error('LANA_SECRET must be set (32+ characters)');
  return 'dev-only-secret-dev-only-secret-dev-only'; // local dev and tests
}

/**
 * The small slice of Redis the API needs, behind one interface.
 *  - Production: Upstash Redis over its REST API (env UPSTASH_REDIS_REST_URL / _TOKEN,
 *    or the KV_REST_API_URL / _TOKEN names the Vercel Marketplace integration sets).
 *  - Local dev and tests: an in-memory store with the same behaviour (never used on Vercel).
 */

export interface Store {
  get(key: string): Promise<string | null>;
  /** SET with optional EX seconds and NX. Returns false when NX blocked the write. */
  set(key: string, value: string, opts?: { ex?: number; nx?: boolean }): Promise<boolean>;
  del(key: string): Promise<void>;
  expire(key: string, seconds: number): Promise<void>;
  ttl(key: string): Promise<number>;
  /** INCR, setting the TTL when the key is new. Returns the new count. */
  incr(key: string, ttlSeconds: number): Promise<number>;
  hset(key: string, fields: Record<string, string>): Promise<void>;
  hgetall(key: string): Promise<Record<string, string> | null>;
  /** HINCRBY. Returns the new value. */
  hincrby(key: string, field: string, by: number): Promise<number>;
  sadd(key: string, member: string): Promise<void>;
  smembers(key: string): Promise<string[]>;
  /** ZADD GT: only raises a member's score. */
  zaddGt(key: string, score: number, member: string): Promise<void>;
  zscore(key: string, member: string): Promise<number | null>;
  /** 0-based rank, highest score first. */
  zrevrank(key: string, member: string): Promise<number | null>;
  /** How many members score strictly above `score`, and how many there are in all. */
  zabove(key: string, score: number): Promise<{ above: number; total: number }>;
  /** Top entries, highest first. */
  zrevrange(key: string, start: number, stop: number): Promise<{ member: string; score: number }[]>;
  /** LPUSH then LTRIM to the newest `keep` items. */
  lpushTrim(key: string, value: string, keep: number): Promise<void>;
  lrange(key: string, start: number, stop: number): Promise<string[]>;
}

// ───────────────────────── Upstash REST

class UpstashStore implements Store {
  constructor(
    private url: string,
    private token: string,
  ) {}

  private async cmd<T>(...args: (string | number)[]): Promise<T> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args.map(String)),
    });
    const body = (await res.json()) as { result?: T; error?: string };
    if (!res.ok || body.error) throw new Error(`redis ${args[0]}: ${body.error ?? res.status}`);
    return body.result as T;
  }

  async get(key: string) {
    return this.cmd<string | null>('GET', key);
  }
  async set(key: string, value: string, opts: { ex?: number; nx?: boolean } = {}) {
    const args: (string | number)[] = ['SET', key, value];
    if (opts.ex) args.push('EX', opts.ex);
    if (opts.nx) args.push('NX');
    return (await this.cmd<string | null>(...args)) === 'OK';
  }
  async del(key: string) {
    await this.cmd('DEL', key);
  }
  async expire(key: string, seconds: number) {
    await this.cmd('EXPIRE', key, seconds);
  }
  async ttl(key: string) {
    return this.cmd<number>('TTL', key);
  }
  async incr(key: string, ttlSeconds: number) {
    const n = await this.cmd<number>('INCR', key);
    if (n === 1) await this.cmd('EXPIRE', key, ttlSeconds);
    return n;
  }
  async hset(key: string, fields: Record<string, string>) {
    await this.cmd('HSET', key, ...Object.entries(fields).flat());
  }
  async hgetall(key: string) {
    const flat = await this.cmd<string[] | Record<string, string> | null>('HGETALL', key);
    if (!flat) return null;
    if (!Array.isArray(flat)) return Object.keys(flat).length ? flat : null;
    if (flat.length === 0) return null;
    const out: Record<string, string> = {};
    for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
    return out;
  }
  async hincrby(key: string, field: string, by: number) {
    return this.cmd<number>('HINCRBY', key, field, by);
  }
  async sadd(key: string, member: string) {
    await this.cmd('SADD', key, member);
  }
  async smembers(key: string) {
    return (await this.cmd<string[]>('SMEMBERS', key)) ?? [];
  }
  async zaddGt(key: string, score: number, member: string) {
    await this.cmd('ZADD', key, 'GT', score, member);
  }
  async zscore(key: string, member: string) {
    const s = await this.cmd<string | null>('ZSCORE', key, member);
    return s === null ? null : Number(s);
  }
  async zrevrank(key: string, member: string) {
    return this.cmd<number | null>('ZREVRANK', key, member);
  }
  async zabove(key: string, score: number) {
    const [above, total] = await Promise.all([this.cmd<number>('ZCOUNT', key, `(${score}`, '+inf'), this.cmd<number>('ZCARD', key)]);
    return { above: Number(above), total: Number(total) };
  }
  async zrevrange(key: string, start: number, stop: number) {
    const flat = (await this.cmd<string[]>('ZRANGE', key, start, stop, 'REV', 'WITHSCORES')) ?? [];
    const out: { member: string; score: number }[] = [];
    for (let i = 0; i < flat.length; i += 2) out.push({ member: flat[i], score: Number(flat[i + 1]) });
    return out;
  }
  async lpushTrim(key: string, value: string, keep: number) {
    await this.cmd('LPUSH', key, value);
    await this.cmd('LTRIM', key, 0, keep - 1);
  }
  async lrange(key: string, start: number, stop: number) {
    return (await this.cmd<string[]>('LRANGE', key, start, stop)) ?? [];
  }
}

// ───────────────────────── in memory (dev + tests)

type Entry = { v: unknown; exp: number | null };

export class MemoryStore implements Store {
  private m = new Map<string, Entry>();
  now = () => Date.now();

  /** Takes over another instance's data (dev server reloads). */
  adopt(other: MemoryStore) {
    this.m = other.m;
  }

  private live(key: string): Entry | undefined {
    const e = this.m.get(key);
    if (e && e.exp !== null && e.exp <= this.now()) {
      this.m.delete(key);
      return undefined;
    }
    return e;
  }
  private put(key: string, v: unknown, keepTtl = true) {
    const old = this.live(key);
    this.m.set(key, { v, exp: keepTtl && old ? old.exp : null });
  }

  async get(key: string) {
    const e = this.live(key);
    return e ? String(e.v) : null;
  }
  async set(key: string, value: string, opts: { ex?: number; nx?: boolean } = {}) {
    if (opts.nx && this.live(key)) return false;
    this.m.set(key, { v: value, exp: opts.ex ? this.now() + opts.ex * 1000 : null });
    return true;
  }
  async del(key: string) {
    this.m.delete(key);
  }
  async expire(key: string, seconds: number) {
    const e = this.live(key);
    if (e) e.exp = this.now() + seconds * 1000;
  }
  async ttl(key: string) {
    const e = this.live(key);
    if (!e) return -2;
    return e.exp === null ? -1 : Math.ceil((e.exp - this.now()) / 1000);
  }
  async incr(key: string, ttlSeconds: number) {
    const e = this.live(key);
    const n = (e ? Number(e.v) : 0) + 1;
    this.m.set(key, { v: String(n), exp: e ? e.exp : this.now() + ttlSeconds * 1000 });
    return n;
  }
  async hset(key: string, fields: Record<string, string>) {
    const h = { ...((this.live(key)?.v as Record<string, string>) ?? {}), ...fields };
    this.put(key, h);
  }
  async hgetall(key: string) {
    const h = this.live(key)?.v as Record<string, string> | undefined;
    return h ? { ...h } : null;
  }
  async hincrby(key: string, field: string, by: number) {
    const e = this.live(key);
    const h = { ...((e?.v as Record<string, string>) ?? {}) };
    const n = Number(h[field] ?? 0) + by;
    h[field] = String(n);
    this.m.set(key, { v: h, exp: e ? e.exp : null });
    return n;
  }
  async sadd(key: string, member: string) {
    const s = new Set((this.live(key)?.v as Set<string>) ?? []);
    s.add(member);
    this.put(key, s);
  }
  async smembers(key: string) {
    return [...((this.live(key)?.v as Set<string>) ?? [])];
  }
  private zset(key: string) {
    return (this.live(key)?.v as Map<string, number>) ?? new Map<string, number>();
  }
  async zaddGt(key: string, score: number, member: string) {
    const z = new Map(this.zset(key));
    const old = z.get(member);
    if (old === undefined || score > old) z.set(member, score);
    this.put(key, z);
  }
  async zscore(key: string, member: string) {
    return this.zset(key).get(member) ?? null;
  }
  private sorted(key: string) {
    // Redis orders equal scores by member, descending for REV.
    return [...this.zset(key)].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1));
  }
  async zrevrank(key: string, member: string) {
    const i = this.sorted(key).findIndex(([m]) => m === member);
    return i < 0 ? null : i;
  }
  async zabove(key: string, score: number) {
    const z = [...this.zset(key).values()];
    return { above: z.filter((v) => v > score).length, total: z.length };
  }
  async zrevrange(key: string, start: number, stop: number) {
    return this.sorted(key)
      .slice(start, stop + 1)
      .map(([member, score]) => ({ member, score }));
  }
  async lpushTrim(key: string, value: string, keep: number) {
    const l = [value, ...((this.live(key)?.v as string[]) ?? [])].slice(0, keep);
    this.put(key, l);
  }
  async lrange(key: string, start: number, stop: number) {
    const l = (this.live(key)?.v as string[]) ?? [];
    return l.slice(start, stop < 0 ? l.length + stop + 1 : stop + 1);
  }
}

// ───────────────────────── the shared instance

let store: Store | null = null;

export function redis(): Store {
  if (store) return store;
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (url && token) store = withPrefix(new UpstashStore(url, token), process.env.LANA_REDIS_PREFIX);
  else if (process.env.VERCEL) throw new Error('Upstash Redis is not configured');
  else {
    // Local dev only: data lives until the dev server restarts (kept on globalThis so module reloads keep it).
    // A reload brings a new MemoryStore class: move the data over so new methods are there too.
    const g = globalThis as { __lanaMemoryStore?: MemoryStore };
    const fresh = new MemoryStore();
    if (g.__lanaMemoryStore) fresh.adopt(g.__lanaMemoryStore);
    store = g.__lanaMemoryStore = fresh;
  }
  return store;
}

/**
 * Every key under a prefix (e.g. "preview:"), so test deploys can share the one free database
 * without touching the live game's data: production reads "lana:…", a preview "preview:lana:…".
 */
export function withPrefix(s: Store, prefix: string | undefined): Store {
  if (!prefix) return s;
  return new Proxy(s, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== 'function') return v;
      // Every Store method takes the key first.
      return (key: string, ...rest: unknown[]) => (v as (...a: unknown[]) => unknown).call(target, `${prefix}${key}`, ...rest);
    },
  });
}

/** Tests swap in a fresh store. */
export function setStore(s: Store | null) {
  store = s;
}

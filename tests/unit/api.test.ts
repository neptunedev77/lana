import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore, setStore } from '../../api/_lib/redis.ts';
import { cleanHandle, validateGuestName, validateHandle, validatePin } from '../../shared/names.ts';
import { signGame, verifyGame } from '../../api/_lib/token.ts';
import { GET as checkHandle } from '../../api/handle.ts';
import { POST as register } from '../../api/register.ts';
import { POST as login } from '../../api/login.ts';
import { GET as me } from '../../api/me.ts';
import { POST as game } from '../../api/game.ts';
import { POST as score } from '../../api/score.ts';
import { GET as leaderboard } from '../../api/leaderboard.ts';
import { GET as profile } from '../../api/profile.ts';
import { POST as trackApi } from '../../api/track.ts';
import { redis } from '../../api/_lib/redis.ts';
import { day, gamesKey, visitorsKey } from '../../api/_lib/stats.ts';
import { semitonesToRatio } from '../../shared/scoring.ts';
import type { GameSpec } from '../../shared/types.ts';

let ipCounter = 0;
function req(path: string, body?: unknown, cookie = '', ip = `10.0.0.${++ipCounter}`): Request {
  return new Request(`http://localhost/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', cookie, 'x-forwarded-for': ip },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];

async function signUp(handle: string, pin = '480913') {
  const res = await register(req('register', { handle, pin }));
  expect(res.status).toBe(200);
  return { cookie: cookieOf(res), player: (await res.json()) as { handle: string } };
}

/** Plays a game whose rounds are all corrected to `errorSt` semitones off. */
async function play(cookie: string, errorSt = 0) {
  const spec = (await (await game(req('game', { recentSongIds: [] }, cookie))).json()) as GameSpec;
  vi.setSystemTime(Date.now() + 60_000);
  const results = spec.rounds.map(() => ({ finalRatio: semitonesToRatio(errorSt), durationMs: 10_000 }));
  return { spec, results, res: await score(req('score', { gameToken: spec.gameToken, results }, cookie)) };
}

beforeEach(() => {
  setStore(new MemoryStore());
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => vi.useRealTimers());

describe('names, handles and PINs', () => {
  it('validates guest names', () => {
    expect(validateGuestName('  Ana   Maria ')).toEqual({ ok: true, value: 'Ana Maria' });
    expect(validateGuestName('A').ok).toBe(false);
    expect(validateGuestName('x'.repeat(17)).ok).toBe(false);
    expect(validateGuestName('<script>').ok).toBe(false);
  });
  it('validates handles', () => {
    expect(cleanHandle('@Ana Maria!')).toBe('anamaria');
    expect(validateHandle('ana_del.rey')).toEqual({ ok: true, value: 'ana_del.rey' });
    expect(validateHandle('an').ok).toBe(false);
    expect(validateHandle('.ana').ok).toBe(false);
    expect(validateHandle('ana..x').ok).toBe(false);
    expect(validateHandle('admin').ok).toBe(false);
    expect(validateHandle('lana_del_rey').ok).toBe(false);
  });
  it('rejects PINs everyone tries', () => {
    for (const bad of ['12345', '1234567', 'abcdef', '000000', '123456', '987654', '123123', '121212']) expect(validatePin(bad)).not.toBeNull();
    expect(validatePin('480913')).toBeNull();
  });
});

describe('game tokens', () => {
  it('round-trips and rejects tampering', () => {
    const t = signGame({ gameId: 'g', playerId: null, rounds: [], issuedAt: 1 });
    expect(verifyGame(t)?.gameId).toBe('g');
    expect(verifyGame(t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')))).toBeNull();
    expect(verifyGame('nonsense')).toBeNull();
  });
});

describe('accounts', () => {
  it('claims a handle and signs in with it', async () => {
    expect(await (await checkHandle(req('handle?h=Ana'))).json()).toMatchObject({ handle: 'ana', valid: true, taken: false });
    const { cookie } = await signUp('ana');
    expect(await (await checkHandle(req('handle?h=@ANA'))).json()).toMatchObject({ taken: true });
    expect((await (await me(req('me', undefined, cookie))).json()).handle).toBe('ana');
    const ok = await login(req('login', { handle: '@Ana', pin: '480913' }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).handle).toBe('ana');
  });

  it('keeps handles unique', async () => {
    await signUp('ana');
    const again = await register(req('register', { handle: 'ana', pin: '739201' }));
    expect(again.status).toBe(409);
  });

  it('says when a handle has no account, and when the PIN is wrong', async () => {
    expect((await login(req('login', { handle: 'nobody', pin: '480913' }))).status).toBe(404);
    await signUp('ana');
    const wrong = await login(req('login', { handle: 'ana', pin: '111112' }));
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).message).toBe('Wrong PIN');
  });

  it('locks a handle after 5 wrong PINs, even from many IPs', async () => {
    await signUp('ana');
    for (let i = 0; i < 5; i++) expect((await login(req('login', { handle: 'ana', pin: `30000${i}` }))).status).toBe(401);
    const locked = await login(req('login', { handle: 'ana', pin: '480913' }));
    expect(locked.status).toBe(429);
    expect((await locked.json()).message).toMatch(/Try again in \d+ minutes?/);
  });
});

describe('scores', () => {
  it('needs a session', async () => {
    expect((await score(req('score', { gameToken: 'x', results: [] }))).status).toBe(401);
  });

  it('recomputes points on the server and ranks the player', async () => {
    const { cookie } = await signUp('ana');
    const { res } = await play(cookie, 0);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ total: 5000, isBest: true, rankAll: 1, rankWeek: 1 });
    const board = await (await leaderboard(req('leaderboard?board=week'))).json();
    expect(board.rows[0]).toEqual({ rank: 1, handle: 'ana', score: 5000 });
  });

  it('accepts a game only once and keeps the best score', async () => {
    const { cookie } = await signUp('ana');
    const first = await play(cookie, 0.5);
    const best = (await first.res.json()).total;
    const again = await score(req('score', { gameToken: first.spec.gameToken, results: first.results }, cookie));
    expect(again.status).toBe(409);
    const worse = await (await play(cookie, 2)).res.json();
    expect(worse.isBest).toBe(false);
    expect(worse.best).toBe(best);
    const board = await (await leaderboard(req('leaderboard?board=all'))).json();
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0].score).toBe(best);
  });

  it("rejects another player's game, impossible speeds and early submits", async () => {
    const ana = await signUp('ana');
    const bo = await signUp('bo_x', '739201');
    const spec = (await (await game(req('game', { recentSongIds: [] }, ana.cookie))).json()) as GameSpec;
    const ok = spec.rounds.map(() => ({ finalRatio: 1, durationMs: 10_000 }));
    expect((await score(req('score', { gameToken: spec.gameToken, results: ok }, ana.cookie))).status).toBe(400);
    vi.setSystemTime(Date.now() + 60_000);
    expect((await score(req('score', { gameToken: spec.gameToken, results: ok }, bo.cookie))).status).toBe(403);
    const wild = spec.rounds.map((r) => ({ finalRatio: semitonesToRatio(r.startOffset + 12), durationMs: 10_000 }));
    expect((await score(req('score', { gameToken: spec.gameToken, results: wild }, ana.cookie))).status).toBe(400);
  });

  it('lets a guest game be saved after claiming a handle at the end', async () => {
    const spec = (await (await game(req('game', { recentSongIds: [] }))).json()) as GameSpec;
    vi.setSystemTime(Date.now() + 60_000);
    const { cookie } = await signUp('ana');
    const results = spec.rounds.map(() => ({ finalRatio: 1, durationMs: 10_000 }));
    expect((await score(req('score', { gameToken: spec.gameToken, results }, cookie))).status).toBe(200);
  });
});

describe('profiles', () => {
  it('collects stats and history from saved games', async () => {
    const { cookie } = await signUp('ana');
    await play(cookie, 0); // 5 perfect rounds
    await play(cookie, -3); // 5 rounds, 3 semitones slow
    const res = await profile(req('profile?h=@Ana'));
    expect(res.status).toBe(200);
    const p = await res.json();
    expect(p).toMatchObject({ handle: 'ana', games: 2, rounds: 10, perfects: 5, best: 5000, rankAll: 1 });
    expect(p.average).toBeLessThan(5000);
    expect(p.history).toHaveLength(2);
    expect(p.history[0].total).toBeLessThan(p.history[1].total); // newest first
    expect(p.worstGuess.st).toBe(-3);
    expect(p.bestGuess.pct).toBe(100);
    expect((await profile(req('profile?h=nobody'))).status).toBe(404);
  });
});

describe('saving reliability', () => {
  it('lets a retry through when a save fails halfway', async () => {
    class Flaky extends MemoryStore {
      failNext = false;
      override async lpushTrim(key: string, value: string, keep: number) {
        if (this.failNext) {
          this.failNext = false;
          throw new Error('network');
        }
        return super.lpushTrim(key, value, keep);
      }
    }
    const store = new Flaky();
    setStore(store);
    const { cookie } = await signUp('ana');
    const spec = (await (await game(req('game', { recentSongIds: [] }, cookie))).json()) as GameSpec;
    vi.setSystemTime(Date.now() + 60_000);
    const body = { gameToken: spec.gameToken, results: spec.rounds.map(() => ({ finalRatio: 1, durationMs: 10_000 })) };
    store.failNext = true;
    await expect(score(req('score', body, cookie))).rejects.toThrow('network');
    expect((await score(req('score', body, cookie))).status).toBe(200);
  });
});

describe("register limits", () => {
  it("lets a shared network register 30 players an hour, then says so at the @ step", async () => {
    const ip = "9.9.9.9";
    for (let i = 0; i < 30; i++) {
      const res = await register(req("register", { handle: `fan_${i}`, pin: "480913" }, "", ip));
      expect(res.status).toBe(200);
    }
    const blocked = await register(req("register", { handle: "fan_late", pin: "480913" }, "", ip));
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).message).toMatch(/Try again in a bit/);
    const check = await (await checkHandle(req("handle?h=fan_late", undefined, "", ip))).json();
    expect(check).toMatchObject({ taken: false, canRegister: false });
    // Other networks are unaffected, and signing in to an existing @ still works from this one.
    expect((await register(req("register", { handle: "fan_other", pin: "480913" }, "", "8.8.8.8"))).status).toBe(200);
    expect((await login(req("login", { handle: "fan_1", pin: "480913" }, "", ip))).status).toBe(200);
  });
});

describe('play stats', () => {
  const ctx = { deviceId: 'abc12345-device', source: 'instagram', device: 'mobile' };

  it('counts events per day, with where visits came from', async () => {
    expect((await trackApi(req('track', { kind: 'event', type: 'visit', ...ctx }))).status).toBe(204);
    await trackApi(req('track', { kind: 'event', type: 'play', ...ctx }));
    await trackApi(req('track', { kind: 'event', type: 'quit', round: 3, ...ctx }));
    const stats = await redis().hgetall(`lana:stats:${day()}`);
    expect(stats).toMatchObject({ visit: '1', play: '1', quit: '1', quit_r3: '1', 'src:instagram': '1', 'device:mobile': '1', 'country:??': '1' });
    expect(await redis().smembers(visitorsKey(day()))).toEqual(['abc12345-device']);
  });

  it('refuses unknown events and buckets unknown sources', async () => {
    expect((await trackApi(req('track', { kind: 'event', type: 'hack', ...ctx }))).status).toBe(400);
    await trackApi(req('track', { kind: 'event', type: 'visit', ...ctx, source: 'evil.example' }));
    expect(await redis().hgetall(`lana:stats:${day()}`)).toMatchObject({ 'src:other': '1' });
  });

  it('logs a finished guest game once, with name, score and IP', async () => {
    const spec = (await (await game(req('game', { recentSongIds: [] }))).json()) as GameSpec;
    vi.setSystemTime(Date.now() + 60_000);
    const results = spec.rounds.map(() => ({ finalRatio: 1, durationMs: 10_000 }));
    const body = { kind: 'game', gameToken: spec.gameToken, results, player: { kind: 'guest', name: ' Ana ' }, ...ctx };
    expect((await trackApi(req('track', body, '', '81.20.1.9'))).status).toBe(204);
    expect((await trackApi(req('track', body, '', '81.20.1.9'))).status).toBe(204); // resent: not logged twice
    const logged = (await redis().lrange(gamesKey(day()), 0, -1)).map((x) => JSON.parse(x));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ name: 'Ana', ip: '81.20.1.9', total: 5000, deviceId: 'abc12345-device', source: 'instagram', device: 'mobile' });
    expect(logged[0].rounds).toHaveLength(5);
    expect(logged[0].rounds[0]).toMatchObject({ pct: 100, st: 0, ms: 10_000 });
    expect(await redis().hgetall(`lana:stats:${day()}`)).toMatchObject({ finish: '1' });
  });

  it('refuses a game without a valid token', async () => {
    const results = Array.from({ length: 5 }, () => ({ finalRatio: 1, durationMs: 10_000 }));
    expect((await trackApi(req('track', { kind: 'game', gameToken: 'x.y', results, ...ctx }))).status).toBe(400);
    expect(await redis().lrange(gamesKey(day()), 0, -1)).toEqual([]);
  });
});


describe('admin stats', () => {
  const call = async (method: 'GET' | 'POST' | 'DELETE', opts: { body?: unknown; cookie?: string; ip?: string } = {}) => {
    const mod = await import('../../api/admin.ts');
    return mod[method](
      new Request('https://lana.example/api/admin?days=2', {
        method,
        headers: { 'content-type': 'application/json', cookie: opts.cookie ?? '', 'x-forwarded-for': opts.ip ?? '10.9.9.9' },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      }),
    );
  };
  afterEach(() => {
    delete process.env.LANA_ADMIN_PASSWORD;
  });

  it('does not exist without a password set', async () => {
    expect((await call('GET')).status).toBe(404);
    expect((await call('POST', { body: { password: 'anything-at-all' } })).status).toBe(404);
  });

  it('signs in with the password and remembers it in a cookie', async () => {
    process.env.LANA_ADMIN_PASSWORD = 'my own password';
    expect((await call('GET')).status).toBe(401);
    expect((await call('POST', { body: { password: 'not my password' } })).status).toBe(401);
    const ok = await call('POST', { body: { password: 'my own password' } });
    expect(ok.status).toBe(200);
    const setCookie = ok.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    expect(setCookie).toMatch(/Secure/);
    const cookie = setCookie.split(';')[0];

    await trackApi(req('track', { kind: 'event', type: 'visit', deviceId: 'abc12345-device', source: 'reddit', device: 'mobile' }));
    const res = await call('GET', { cookie });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { days: { day: string; stats: Record<string, number>; visitors: number; games: unknown[] }[] };
    expect(data.days).toHaveLength(2);
    expect(data.days[0]).toMatchObject({ day: day(), visitors: 1, stats: { visit: 1, 'src:reddit': 1 }, games: [] });

    // A new password signs every browser out.
    process.env.LANA_ADMIN_PASSWORD = 'a different password';
    expect((await call('GET', { cookie })).status).toBe(401);
  });

  it('blocks an IP after too many wrong passwords', async () => {
    process.env.LANA_ADMIN_PASSWORD = 'my own password';
    for (let i = 0; i < 30; i++) await call('POST', { body: { password: `guess ${i}` }, ip: '10.7.7.7' });
    expect((await call('POST', { body: { password: 'my own password' }, ip: '10.7.7.7' })).status).toBe(429);
    expect((await call('POST', { body: { password: 'my own password' }, ip: '10.7.7.8' })).status).toBe(200);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore, setStore, withPrefix } from '../../api/_lib/redis.ts';
import { cleanHandle, validateEmail, validateGuestName, validateHandle } from '../../shared/names.ts';
import { signGame, verifyGame } from '../../api/_lib/token.ts';
import { GET as checkHandle } from '../../api/handle.ts';
import { POST as auth } from '../../api/auth.ts';
import { setGoogleVerifier, setMailer } from '../../api/_lib/auth.ts';
import { GET as me } from '../../api/me.ts';
import { POST as game } from '../../api/game.ts';
import { POST as score } from '../../api/score.ts';
import { GET as leaderboard } from '../../api/leaderboard.ts';
import { GET as profile } from '../../api/profile.ts';
import { POST as trackApi } from '../../api/track.ts';
import { GET as getShare, POST as postShare } from '../../api/share.ts';
import { redis } from '../../api/_lib/redis.ts';
import { day, gamesKey, visitorsKey } from '../../api/_lib/stats.ts';
import { points, semitonesToRatio } from '../../shared/scoring.ts';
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

/** The last code "emailed" to each address. */
const inbox = new Map<string, string>();

/** Asks for a code and types it in. Returns the reply (signed in, or a ticket for a new email). */
async function emailIn(email: string, ip?: string) {
  expect((await auth(req('auth', { step: 'send', email }, '', ip))).status).toBe(200);
  return auth(req('auth', { step: 'verify', email, code: inbox.get(email.trim().toLowerCase()) }, '', ip));
}

/** A new account: email code, then the @. */
async function signUp(handle: string, email = `${handle}@example.com`, deviceId = '', ip?: string) {
  const first = await (await emailIn(email, ip)).json();
  expect(first.status).toBe('new');
  const res = await auth(req('auth', { step: 'claim', ticket: first.ticket, handle, deviceId }, '', ip));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { player: { handle: string }; claimed: number };
  return { cookie: cookieOf(res), player: body.player, claimed: body.claimed };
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
  inbox.clear();
  setMailer(async (to, code) => void inbox.set(to, code));
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => vi.useRealTimers());

describe('names, handles and emails', () => {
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
  it('validates emails', () => {
    expect(validateEmail('  Ana@Mail.COM ')).toEqual({ ok: true, value: 'ana@mail.com' });
    for (const bad of ['', 'ana', 'ana@', 'ana@mail', '@mail.com', 'a b@mail.com']) expect(validateEmail(bad).ok).toBe(false);
  });
});

describe('redis prefix', () => {
  it('keeps a preview deploy’s keys apart from the live ones', async () => {
    const base = new MemoryStore();
    const preview = withPrefix(base, 'preview:');
    await preview.set('lana:x', '1');
    await preview.hset('lana:h', { a: '2' });
    expect(await base.get('lana:x')).toBeNull();
    expect(await base.get('preview:lana:x')).toBe('1');
    expect(await preview.get('lana:x')).toBe('1');
    expect(await preview.hgetall('lana:h')).toEqual({ a: '2' });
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
  it('signs up with an email code and an @, then signs in with the email alone', async () => {
    expect(await (await checkHandle(req('handle?h=Ana'))).json()).toMatchObject({ handle: 'ana', valid: true, taken: false });
    const { cookie } = await signUp('ana', 'Ana@Example.com');
    expect(await (await checkHandle(req('handle?h=@ANA'))).json()).toMatchObject({ taken: true });
    expect((await (await me(req('me', undefined, cookie))).json()).handle).toBe('ana');
    const again = await emailIn('ana@example.com');
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ status: 'in', player: { handle: 'ana' } });
    expect(cookieOf(again)).toMatch(/^lana_session=/);
  });

  it('keeps handles unique and one account per email', async () => {
    await signUp('ana');
    const other = await (await emailIn('bo@example.com')).json();
    expect((await auth(req('auth', { step: 'claim', ticket: other.ticket, handle: 'ana' }))).status).toBe(409);
    // A second claim with the same verified email just signs in to the account it already has.
    const first = await (await emailIn('cy@example.com')).json();
    await auth(req('auth', { step: 'claim', ticket: first.ticket, handle: 'cy_1' }));
    const twice = await auth(req('auth', { step: 'claim', ticket: first.ticket, handle: 'cy_2' }));
    expect(await twice.json()).toMatchObject({ status: 'in', player: { handle: 'cy_1' } });
  });

  it('refuses wrong, reused and forged codes and tickets', async () => {
    await auth(req('auth', { step: 'send', email: 'ana@example.com' }));
    const code = inbox.get('ana@example.com')!;
    const wrong = await auth(req('auth', { step: 'verify', email: 'ana@example.com', code: code === '000000' ? '000001' : '000000' }));
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).message).toMatch(/isn’t right/);
    expect((await auth(req('auth', { step: 'verify', email: 'ana@example.com', code }))).status).toBe(200);
    expect((await auth(req('auth', { step: 'verify', email: 'ana@example.com', code }))).status).toBe(401); // used up
    expect((await auth(req('auth', { step: 'claim', ticket: 'x.y', handle: 'ana' }))).status).toBe(401);
  });

  it('drops a code after 5 wrong tries, and codes expire', async () => {
    await auth(req('auth', { step: 'send', email: 'ana@example.com' }));
    const code = inbox.get('ana@example.com')!;
    const bad = code === '111111' ? '222222' : '111111';
    for (let i = 0; i < 4; i++) await auth(req('auth', { step: 'verify', email: 'ana@example.com', code: bad }));
    const fifth = await auth(req('auth', { step: 'verify', email: 'ana@example.com', code: bad }));
    expect((await fifth.json()).error).toBe('locked');
    expect((await auth(req('auth', { step: 'verify', email: 'ana@example.com', code }))).status).toBe(401);
  });

  it('limits codes per email', async () => {
    for (let i = 0; i < 5; i++) expect((await auth(req('auth', { step: 'send', email: 'ana@example.com' }))).status).toBe(200);
    expect((await auth(req('auth', { step: 'send', email: 'ana@example.com' }))).status).toBe(429);
  });

  it('signs in with Google to the same account as the email', async () => {
    setGoogleVerifier(async (t) => (t.token === 'good-token' ? 'ana@example.com' : null));
    try {
      await signUp('ana');
      const g = await auth(req('auth', { step: 'google', accessToken: 'good-token' }));
      expect(await g.json()).toMatchObject({ status: 'in', player: { handle: 'ana' } });
      expect((await auth(req('auth', { step: 'google', credential: 'forged' }))).status).toBe(401);
    } finally {
      setGoogleVerifier(null);
    }
  });

  it('records how accounts are made and used, for the admin', async () => {
    setGoogleVerifier(async (t) => (t.token === 'g-token' ? 'gil@example.com' : null));
    try {
      // An email account from the results invite, then a returning sign-in.
      await auth(req('auth', { step: 'send', email: 'ana@example.com', from: 'invite' }));
      const first = await (await auth(req('auth', { step: 'verify', email: 'ana@example.com', code: inbox.get('ana@example.com'), from: 'invite' }))).json();
      await auth(req('auth', { step: 'claim', ticket: first.ticket, handle: 'ana', from: 'invite' }));
      await emailIn('ana@example.com');
      // A Google account from home; a made-up origin is kept as 'other'.
      vi.setSystemTime(Date.now() + 1000);
      const g = await (await auth(req('auth', { step: 'google', accessToken: 'g-token', from: 'home' }))).json();
      await auth(req('auth', { step: 'claim', ticket: g.ticket, handle: 'gil', from: 'somewhere' }));
      await auth(req('auth', { step: 'verify', email: 'ana@example.com', code: '000000' }));

      const stats = await redis().hgetall(`lana:stats:${day()}`);
      expect(stats).toMatchObject({ 'acct_new:email': '1', 'acct_new:google': '1', 'login:email': '1', 'acct_from:invite': '1', 'acct_from:other': '1', code_sent: '2', code_ok: '2' });

      const { listAccounts } = await import('../../api/_lib/players.ts');
      const list = await listAccounts();
      expect(list.map((a) => a.handle)).toEqual(['gil', 'ana']);
      expect(list[0]).toMatchObject({ via: 'google', from: 'other', logins: 1 });
      expect(list[1]).toMatchObject({ via: 'email', from: 'invite', logins: 2, email: 'an•••@example.com' });
    } finally {
      setGoogleVerifier(null);
    }
  });

  it("moves this device's guest games to the new account", async () => {
    const deviceId = 'device-1234-abcd';
    for (const err of [0, -2]) {
      const spec = (await (await game(req('game', { recentSongIds: [] }))).json()) as GameSpec;
      vi.setSystemTime(Date.now() + 60_000);
      const results = spec.rounds.map(() => ({ finalRatio: semitonesToRatio(err), durationMs: 10_000 }));
      await trackApi(req('track', { kind: 'game', gameToken: spec.gameToken, results, player: { kind: 'guest', name: 'Ana' }, deviceId, source: 'reddit', device: 'mobile' }));
    }
    const { claimed } = await signUp('ana', 'ana@example.com', deviceId);
    expect(claimed).toBe(2);
    const p = await (await profile(req('profile?h=ana'))).json();
    expect(p).toMatchObject({ games: 2, best: 5000, perfects: 5, rankAll: 1, rankWeek: 1 });
    // Claimed once: another account made on the same device gets nothing.
    expect((await signUp('bo_x', 'bo@example.com', deviceId)).claimed).toBe(0);
  });

  it('leaves guest games off an account that already existed', async () => {
    await signUp('ana', 'ana@example.com');
    const deviceId = 'device-5678-efgh';
    const spec = (await (await game(req('game', { recentSongIds: [] }))).json()) as GameSpec;
    vi.setSystemTime(Date.now() + 60_000);
    const results = spec.rounds.map(() => ({ finalRatio: 1, durationMs: 10_000 }));
    await trackApi(req('track', { kind: 'game', gameToken: spec.gameToken, results, player: { kind: 'guest', name: 'Visitor' }, deviceId, source: 'direct', device: 'mobile' }));
    expect((await auth(req('auth', { step: 'send', email: 'ana@example.com' }))).status).toBe(200);
    const back = await (await auth(req('auth', { step: 'verify', email: 'ana@example.com', code: inbox.get('ana@example.com'), deviceId }))).json();
    expect(back).toMatchObject({ status: 'in', claimed: 0 });
    expect(await (await profile(req('profile?h=ana'))).json()).toMatchObject({ games: 0 });
    // Dropped, not kept for later: a new account made on this device doesn't get them either.
    expect((await signUp('bo_x', 'bo@example.com', deviceId)).claimed).toBe(0);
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
    const bo = await signUp('bo_x');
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

describe('register limits', () => {
  it('lets a shared network make 30 accounts an hour, then says so at the @ step', async () => {
    const ip = '9.9.9.9';
    for (let i = 0; i < 30; i++) {
      const t = await (await emailIn(`fan${i}@example.com`)).json();
      expect((await auth(req('auth', { step: 'claim', ticket: t.ticket, handle: `fan_${i}` }, '', ip))).status).toBe(200);
    }
    const late = await (await emailIn('late@example.com', '8.8.4.4')).json();
    const blocked = await auth(req('auth', { step: 'claim', ticket: late.ticket, handle: 'fan_late' }, '', ip));
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).message).toMatch(/Try again in a bit/);
    const check = await (await checkHandle(req('handle?h=fan_late', undefined, '', ip))).json();
    expect(check).toMatchObject({ taken: false, canRegister: false });
    // Other networks are unaffected.
    expect((await auth(req('auth', { step: 'claim', ticket: late.ticket, handle: 'fan_late' }, '', '8.8.8.8'))).status).toBe(200);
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
  it('counts how far games get into round 1, per device', async () => {
    for (const type of ['play', 'r1_heard', 'r1_touch']) await trackApi(req('track', { kind: 'event', type, ...ctx }));
    await trackApi(req('track', { kind: 'event', type: 'play', ...ctx, device: 'desktop' }));
    expect(await redis().hgetall(`lana:stats:${day()}`)).toMatchObject({
      play: '2',
      'play:mobile': '1',
      'play:desktop': '1',
      'r1_heard:mobile': '1',
      'r1_touch:mobile': '1',
    });
  });

  it('counts which line the save invite used', async () => {
    await trackApi(req('track', { kind: 'event', type: 'invite_shown', variant: 'rank', ...ctx }));
    await trackApi(req('track', { kind: 'event', type: 'invite_yes', variant: 'rank', ...ctx }));
    await trackApi(req('track', { kind: 'event', type: 'invite_shown', variant: 'nonsense', ...ctx }));
    expect(await redis().hgetall(`lana:stats:${day()}`)).toMatchObject({ invite_shown: '2', 'invite_shown:rank': '1', 'invite_yes:rank': '1' });
  });
});

describe('where a score would land', () => {
  it("gives a guest's score its place on this week's board", async () => {
    for (const [h, err] of [['ana', 0], ['bea', 1], ['cid', 2]] as const) await play((await signUp(h)).cookie, err);
    const totals = (await (await leaderboard(req('leaderboard?board=week'))).json()).rows.map((r: { score: number }) => r.score);
    const place = async (n: number) => (await leaderboard(req(`leaderboard?board=week&place=${n}`))).json();
    expect(await place(totals[1] + 1)).toEqual({ rank: 2, beats: 67, players: 3 });
    expect(await place(totals[1])).toEqual({ rank: 2, beats: 33, players: 3 }); // a tie shares the place
    expect(await place(0)).toEqual({ rank: 4, beats: 0, players: 3 });
    expect((await leaderboard(req('leaderboard?board=week&place=9999'))).status).toBe(400);
  });
});

describe('shared cards', () => {
  async function guestGame() {
    const spec = (await (await game(req('game', { recentSongIds: [] }))).json()) as GameSpec;
    vi.setSystemTime(Date.now() + 60_000);
    const results = spec.rounds.map(() => ({ finalRatio: semitonesToRatio(0.3), durationMs: 10_000 }));
    return { spec, results };
  }

  it('keeps a checked game as a card under the id the game came with', async () => {
    const { spec, results } = await guestGame();
    expect(spec.shareId).toMatch(/^[A-Za-z0-9_-]{12}$/);
    const songIds = spec.rounds.map((r) => r.songId);
    songIds[2] = spec.spares[0]; // round 3's song failed to load and a spare took its place
    songIds[3] = 'not-in-this-game';
    const res = await postShare(req('share', { gameToken: spec.gameToken, results, songIds, player: { kind: 'guest', name: ' Ana ' } }));
    expect(await res.json()).toEqual({ id: spec.shareId });
    const card = await (await getShare(req(`share?id=${spec.shareId}`))).json();
    expect(card.player).toEqual({ kind: 'guest', name: 'Ana' });
    expect(card.total).toBe(5 * points(semitonesToRatio(0.3)));
    expect(card.rounds.map((r: { songId: string }) => r.songId)).toEqual([spec.rounds[0].songId, spec.rounds[1].songId, spec.spares[0], spec.rounds[3].songId, spec.rounds[4].songId]);
  });

  it('names an account from its session, never from the request', async () => {
    const { cookie } = await signUp('ana');
    const spec = (await (await game(req('game', { recentSongIds: [] }, cookie))).json()) as GameSpec;
    vi.setSystemTime(Date.now() + 60_000);
    const results = spec.rounds.map(() => ({ finalRatio: 1, durationMs: 10_000 }));
    await postShare(req('share', { gameToken: spec.gameToken, results, player: { kind: 'guest', name: 'Someone' } }, cookie));
    expect((await (await getShare(req(`share?id=${spec.shareId}`))).json()).player).toEqual({ kind: 'account', handle: 'ana' });
  });

  it('never changes a card once shared, and refuses made-up games', async () => {
    const { spec, results } = await guestGame();
    await postShare(req('share', { gameToken: spec.gameToken, results, player: { kind: 'guest', name: 'Ana' } }));
    const better = results.map((r) => ({ ...r, finalRatio: 1 }));
    await postShare(req('share', { gameToken: spec.gameToken, results: better, player: { kind: 'guest', name: 'Ana' } }));
    expect((await (await getShare(req(`share?id=${spec.shareId}`))).json()).total).toBe(5 * points(semitonesToRatio(0.3)));
    expect((await postShare(req('share', { gameToken: 'x.y', results, player: { kind: 'guest', name: 'Ana' } }))).status).toBe(400);
    expect((await getShare(req('share?id=nope'))).status).toBe(404);
  });

  it('gives link previews the name and score', async () => {
    const { spec, results } = await guestGame();
    await postShare(req('share', { gameToken: spec.gameToken, results, player: { kind: 'guest', name: "Ana's" } }));
    const html = await (await getShare(req(`share?id=${spec.shareId}&view=page`))).text();
    expect(html).toContain(`<meta property="og:title" content="Ana&#39;s scored ${5 * points(semitonesToRatio(0.3))} on lana" />`);
    expect(html).toContain(`/api/share?id=${spec.shareId}&#38;view=image`);
    const missing = await getShare(req('share?id=AAAAAAAAAAAA&view=page'));
    expect(await missing.text()).toContain('/og.png');
    expect(missing.headers.get('cache-control')).toBe('no-store');
  });
});


describe('admin stats', () => {
  const call = async (method: 'GET' | 'POST' | 'DELETE', opts: { body?: unknown; cookie?: string; ip?: string; query?: string } = {}) => {
    const mod = await import('../../api/admin.ts');
    return mod[method](
      new Request(`https://lana.example/api/admin?${opts.query ?? 'days=2'}`, {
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

  it('gives full emails only when asked, and only when signed in', async () => {
    process.env.LANA_ADMIN_PASSWORD = 'my own password';
    await signUp('ana', 'ana@example.com');
    expect((await call('GET', { query: 'emails=1' })).status).toBe(401);
    const cookie = ((await call('POST', { body: { password: 'my own password' } })).headers.get('set-cookie') ?? '').split(';')[0];
    const list = (await (await call('GET', { cookie })).json()) as { accounts: { handle: string; email: string }[] };
    expect(list.accounts.find((a) => a.handle === 'ana')?.email).toBe('an•••@example.com');
    const full = await call('GET', { cookie, query: 'emails=1' });
    expect(full.headers.get('cache-control')).toBe('no-store');
    expect(((await full.json()) as { emails: Record<string, string> }).emails).toEqual({ ana: 'ana@example.com' });
  });

  it('blocks an IP after too many wrong passwords', async () => {
    process.env.LANA_ADMIN_PASSWORD = 'my own password';
    for (let i = 0; i < 30; i++) await call('POST', { body: { password: `guess ${i}` }, ip: '10.7.7.7' });
    expect((await call('POST', { body: { password: 'my own password' }, ip: '10.7.7.7' })).status).toBe(429);
    expect((await call('POST', { body: { password: 'my own password' }, ip: '10.7.7.8' })).status).toBe(200);
  });
});

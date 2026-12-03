/**
 * /admin: the owner's view of the play stats (see api/admin.ts and api/_lib/stats.ts).
 * Plain DOM. Signing in sets an HttpOnly cookie (90 days), so the password is typed once per device.
 */
import '@fontsource-variable/fraunces/full.css';
import '@fontsource/literata/500.css';
import '@fontsource/literata/600.css';
import '../styles/tokens.css';
import './admin.css';
import songs from '../data/songs.json';

interface Round {
  songId: string;
  pct: number;
  st: number;
  ms: number;
}
interface Game {
  at: number;
  gameId: string;
  name: string | null;
  deviceId: string;
  ip: string;
  country: string;
  device: string;
  source: string;
  total: number;
  rounds: Round[];
}
interface Day {
  day: string;
  stats: Record<string, number>;
  visitors: number;
  games: Game[];
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const TITLE = new Map((songs as { id: string; title: string }[]).map((s) => [s.id, s.title]));
const songTitle = (id: string) => TITLE.get(id) ?? id;

type Range = 'today' | 'yesterday' | '7' | '30';
let range: Range = 'today';
let days: Day[] = [];
let sort: { by: 'at' | 'name' | 'total'; dir: 1 | -1 } = { by: 'at', dir: -1 };
let query = '';

// ───────────────────────── signing in (an HttpOnly cookie the server sets; nothing kept in JS)

async function load() {
  const want = range === 'today' ? 1 : range === 'yesterday' ? 2 : Number(range);
  $('status').textContent = 'Loading…';
  $<HTMLButtonElement>('refresh').disabled = true;
  try {
    const res = await fetch(`/api/admin?days=${want}`, { cache: 'no-store', credentials: 'same-origin' });
    if (res.status === 401) return showGate();
    if (res.status === 404) return showGate('', true);
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? `Error ${res.status}`);
    const data = (await res.json()) as { days: Day[] };
    days = range === 'yesterday' ? data.days.slice(1, 2) : data.days;
    $('status').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · days are UTC`;
    $('gate').hidden = true;
    $('top').hidden = $('controls').hidden = $('dash').hidden = false;
    render();
  } catch (e) {
    $('status').textContent = `Couldn’t load: ${(e as Error).message}`;
  } finally {
    $<HTMLButtonElement>('refresh').disabled = false;
  }
}

function showGate(error = '', unavailable = false) {
  $('top').hidden = $('controls').hidden = $('dash').hidden = true;
  $('gate').hidden = false;
  $('status').textContent = '';
  $('gate-err').textContent = unavailable ? 'This page isn’t available.' : error;
  $<HTMLInputElement>('key').disabled = $<HTMLButtonElement>('gate-go').disabled = unavailable;
  if (!unavailable) $<HTMLInputElement>('key').focus();
}

function shake() {
  const f = $('pw-field');
  f.classList.remove('shake');
  void f.offsetWidth;
  f.classList.add('shake');
}

$('gate').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('key');
  const go = $<HTMLButtonElement>('gate-go');
  if (!input.value) return input.focus();
  go.disabled = true;
  go.textContent = 'Signing in…';
  $('gate-err').textContent = '';
  try {
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: input.value }),
      credentials: 'same-origin',
    });
    if (res.ok) {
      input.value = '';
      return void load();
    }
    const m = ((await res.json().catch(() => null)) as { message?: string } | null)?.message;
    $('gate-err').textContent = res.status === 404 ? 'This page isn’t available.' : (m ?? 'Something went wrong');
    shake();
    input.select();
  } catch {
    $('gate-err').textContent = 'No connection';
  } finally {
    go.disabled = false;
    go.textContent = 'Sign in';
  }
});
$('key').addEventListener('input', () => ($('gate-err').textContent = ''));
$('pw-eye').addEventListener('click', () => {
  const input = $<HTMLInputElement>('key');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('pw-eye').setAttribute('aria-pressed', String(show));
  $('pw-eye').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  input.focus();
});
$('signout').addEventListener('click', async () => {
  await fetch('/api/admin', { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
  showGate();
});
$('refresh').addEventListener('click', () => void load());
document.querySelectorAll<HTMLButtonElement>('[data-range]').forEach((b) =>
  b.addEventListener('click', () => {
    range = b.dataset.range as Range;
    document.querySelectorAll('[data-range]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    void load();
  }),
);

// ───────────────────────── numbers

const sum = (k: string) => days.reduce((n, d) => n + (d.stats[k] ?? 0), 0);
const allGames = () => days.flatMap((d) => d.games);
const fmt = (n: number) => n.toLocaleString('en-GB');
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function tile(label: string, value: string, note = '') {
  const t = el('div', 'tile');
  t.append(el('span', 'tile-label', label), el('span', 'tile-value', value));
  if (note) t.append(el('span', 'tile-note', note));
  return t;
}

/** A horizontal bar list: one measure, one hue, the value written beside each bar. */
function bars(target: HTMLElement, rows: [string, number][], empty = 'Nothing yet') {
  target.replaceChildren();
  const max = Math.max(0, ...rows.map((r) => r[1]));
  if (!max) return target.append(el('p', 'sub', empty));
  const total = rows.reduce((n, r) => n + r[1], 0);
  for (const [label, n] of rows) {
    const row = el('div', 'bar-row');
    row.title = `${label}: ${fmt(n)} (${pct(n, total)})`;
    const track = el('div', 'bar-track');
    const fill = el('div', 'bar-fill');
    // Zero draws no bar at all; anything else at least a sliver, so it reads as 'some'.
    fill.style.width = n ? `max(3px, ${(n / max) * 100}%)` : '0';
    track.append(fill);
    row.append(el('span', 'bar-label', label), track, el('span', 'bar-value', fmt(n)));
    target.append(row);
  }
}

function prefixed(prefix: string): [string, number][] {
  const m = new Map<string, number>();
  for (const d of days) for (const [k, v] of Object.entries(d.stats)) if (k.startsWith(prefix)) m.set(k.slice(prefix.length), (m.get(k.slice(prefix.length)) ?? 0) + v);
  return [...m].sort((a, b) => b[1] - a[1]);
}

const SOURCE_NAMES: Record<string, string> = { x: 'X / Twitter', direct: 'Direct / unknown' };
const label = (s: string) => SOURCE_NAMES[s] ?? s.charAt(0).toUpperCase() + s.slice(1);

function render() {
  const games = allGames();
  const started = sum('play');
  const finished = sum('finish');
  const visitors = days.reduce((n, d) => n + d.visitors, 0);
  const avg = games.length ? Math.round(games.reduce((n, g) => n + g.total, 0) / games.length) : 0;
  const best = games.reduce((m, g) => Math.max(m, g.total), 0);
  const players = new Set(games.map((g) => g.deviceId)).size;
  $('tiles').replaceChildren(
    tile('Visitors', fmt(visitors), range === '7' || range === '30' ? 'unique per day, added up' : 'unique'),
    tile('Games started', fmt(started), `${fmt(sum('again'))} were “Play again”`),
    tile('Finished', fmt(finished), `${pct(finished, started)} of started · ${fmt(players)} players`),
    tile('Average score', games.length ? fmt(avg) : '–', best ? `best ${fmt(best)}` : ''),
    tile('Saved / shared', `${fmt(sum('save'))} / ${fmt(sum('share'))}`, `${pct(sum('save') + sum('share'), finished)} of finished`),
    tile('Audio errors', fmt(sum('audio_error'))),
  );

  bars(
    $('drop'),
    [1, 2, 3, 4, 5].map((r) => [`Round ${r}`, sum(`quit_r${r}`) + sum(`leave_r${r}`)] as [string, number]),
    'Nobody stopped mid-game',
  );
  bars($('sources'), prefixed('src:').map(([k, v]) => [label(k), v]));
  bars($('countries'), prefixed('country:').slice(0, 10).map(([k, v]) => [k === '??' ? 'Unknown' : k, v]));
  const buckets: [string, number][] = [
    ['4500+', 0],
    ['4000–4499', 0],
    ['3000–3999', 0],
    ['2000–2999', 0],
    ['under 2000', 0],
  ];
  for (const g of games) buckets[g.total >= 4500 ? 0 : g.total >= 4000 ? 1 : g.total >= 3000 ? 2 : g.total >= 2000 ? 3 : 4][1]++;
  bars($('scores'), buckets, 'No finished games yet');

  // Songs, hardest first.
  const per = new Map<string, { n: number; sum: number; perfect: number }>();
  for (const g of games)
    for (const r of g.rounds) {
      const s = per.get(r.songId) ?? { n: 0, sum: 0, perfect: 0 };
      s.n++;
      s.sum += r.pct;
      if (r.pct >= 98) s.perfect++;
      per.set(r.songId, s);
    }
  const songRows = [...per].sort((a, b) => a[1].sum / a[1].n - b[1].sum / b[1].n);
  const tbody = $('songs').querySelector('tbody')!;
  tbody.replaceChildren(
    ...songRows.map(([id, s]) => {
      const tr = el('tr');
      tr.append(el('td', '', songTitle(id)), el('td', 'num', fmt(s.n)), el('td', 'num', `${(s.sum / s.n).toFixed(1)}%`), el('td', 'num', fmt(s.perfect)));
      return tr;
    }),
  );
  if (!songRows.length) {
    const tr = el('tr');
    const td = el('td', 'sub', 'No finished games yet');
    td.colSpan = 4;
    tr.append(td);
    tbody.append(tr);
  }

  renderGames();
}

// ───────────────────────── games table

function filtered() {
  const q = query.toLowerCase();
  const list = allGames().filter((g) => !q || [g.name ?? '', g.country, g.ip, g.source, g.device].some((v) => v.toLowerCase().includes(q)));
  const { by, dir } = sort;
  return list.sort((a, b) => {
    const x = by === 'name' ? (a.name ?? '').localeCompare(b.name ?? '') : a[by] - b[by];
    return x * dir;
  });
}

const when = (t: number) => {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return today ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
};
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const way = (st: number) => (Math.abs(st) < 0.05 ? 'spot on' : st > 0 ? `${st.toFixed(2)} st fast` : `${(-st).toFixed(2)} st slow`);

function renderGames() {
  const list = filtered();
  const total = allGames().length;
  $('games-sub').textContent = query ? `${fmt(list.length)} of ${fmt(total)} games` : `${fmt(total)} games · tap a row for the five rounds`;
  $('games-empty').hidden = total > 0;
  document.querySelectorAll<HTMLButtonElement>('[data-sort]').forEach((b) => {
    b.dataset.dir = b.dataset.sort === sort.by ? (sort.dir === 1 ? 'asc' : 'desc') : '';
  });
  const tbody = $('games').querySelector('tbody')!;
  tbody.replaceChildren();
  for (const g of list) {
    const tr = el('tr', 'game');
    tr.tabIndex = 0;
    const name = el('td', g.name ? '' : 'sub', g.name ?? '(no name)');
    tr.append(el('td', 'nowrap', when(g.at)), name, el('td', 'num strong', fmt(g.total)), el('td', '', g.country), el('td', '', g.device), el('td', '', label(g.source)), el('td', 'mono', g.ip));
    const detail = el('tr', 'detail');
    detail.hidden = true;
    const td = el('td');
    td.colSpan = 7;
    const ol = el('ol', 'rounds');
    for (const r of g.rounds) {
      const li = el('li');
      li.append(el('span', 'r-song', songTitle(r.songId)), el('span', 'r-pct', `${r.pct.toFixed(1)}%`), el('span', 'r-meta', `${way(r.st)} · ${secs(r.ms)}`));
      ol.append(li);
    }
    td.append(ol, el('p', 'sub mono', `device ${g.deviceId} · game ${g.gameId}`));
    detail.append(td);
    const toggle = () => {
      detail.hidden = !detail.hidden;
      tr.classList.toggle('open', !detail.hidden);
    };
    tr.addEventListener('click', toggle);
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle();
      }
    });
    tbody.append(tr, detail);
  }
}

$<HTMLInputElement>('search').addEventListener('input', (e) => {
  query = (e.target as HTMLInputElement).value.trim();
  renderGames();
});
document.querySelectorAll<HTMLButtonElement>('[data-sort]').forEach((b) =>
  b.addEventListener('click', () => {
    const by = b.dataset.sort as typeof sort.by;
    sort = sort.by === by ? { by, dir: (sort.dir * -1) as 1 | -1 } : { by, dir: by === 'name' ? 1 : -1 };
    renderGames();
  }),
);

$('csv').addEventListener('click', () => {
  const head = ['time_utc', 'name', 'score', 'country', 'device', 'source', 'ip', 'device_id'];
  for (let i = 1; i <= 5; i++) head.push(`song_${i}`, `pct_${i}`, `semitones_${i}`, `seconds_${i}`);
  const cell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = filtered().map((g) => {
    const row: (string | number)[] = [new Date(g.at).toISOString(), g.name ?? '', g.total, g.country, g.device, g.source, g.ip, g.deviceId];
    for (const r of g.rounds) row.push(songTitle(r.songId), r.pct, r.st, (r.ms / 1000).toFixed(1));
    return row.map(cell).join(',');
  });
  const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lana-games-${days.at(-1)?.day ?? 'x'}_${days[0]?.day ?? 'x'}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

// ───────────────────────── start

void load();

/**
 * /admin: the owner's view of the play stats (see api/admin.ts and api/_lib/stats.ts).
 * Plain DOM. Signing in sets an HttpOnly cookie (90 days), so the password is typed once per device.
 * Four tabs: Overview (totals and charts), Players (games grouped by name + IP), Games, Songs.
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
interface Player {
  key: string;
  name: string | null;
  ip: string;
  games: Game[]; // newest first
  best: number;
  avg: number;
  last: number;
  country: string;
  device: string;
  source: string;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const SONGS = songs as { id: string; title: string; album: string }[];
const TITLE = new Map(SONGS.map((s) => [s.id, s.title]));
const songTitle = (id: string) => TITLE.get(id) ?? id;

type Range = 'today' | 'yesterday' | '7' | '30';
type Tab = 'overview' | 'players' | 'games' | 'songs';
const TABS: Tab[] = ['overview', 'players', 'games', 'songs'];
let range: Range = 'today';
let tab: Tab = TABS.includes(location.hash.slice(1) as Tab) ? (location.hash.slice(1) as Tab) : 'overview';
let days: Day[] = [];

// ───────────────────────── signing in (an HttpOnly cookie the server sets; nothing kept in JS)

let loading = false;
async function load(quiet = false) {
  if (loading) return;
  loading = true;
  const want = range === 'today' ? 1 : range === 'yesterday' ? 2 : Number(range);
  if (!quiet) $('status').textContent = 'Loading…';
  $('refresh').classList.add('spin');
  try {
    const res = await fetch(`/api/admin?days=${want}`, { cache: 'no-store', credentials: 'same-origin' });
    if (res.status === 401) return showGate();
    if (res.status === 404) return showGate('', true);
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? `Error ${res.status}`);
    const data = (await res.json()) as { days: Day[] };
    days = range === 'yesterday' ? data.days.slice(1, 2) : data.days;
    $('status').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · refreshes every minute · days are UTC, times are yours`;
    $('gate').hidden = true;
    $('top').hidden = $('controls').hidden = $('dash').hidden = false;
    render();
  } catch (e) {
    $('status').textContent = `Couldn’t load: ${(e as Error).message}`;
  } finally {
    loading = false;
    $('refresh').classList.remove('spin');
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
    document.querySelectorAll('[data-range]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    gamesShown = PAGE;
    void load();
  }),
);
// Quietly keeps itself current while the page is open and in view.
setInterval(() => {
  if (!document.hidden && !$('dash').hidden) void load(true);
}, 60_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !$('dash').hidden) void load(true);
});

// ───────────────────────── tabs

function showTab(t: Tab, focus = false) {
  tab = t;
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
    const on = b.dataset.tab === t;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focus) b.focus();
  });
  for (const x of TABS) $(`panel-${x}`).hidden = x !== t;
  history.replaceState(null, '', t === 'overview' ? location.pathname : `#${t}`);
}
document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab as Tab)));
$('tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const i = TABS.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1);
  showTab(TABS[(i + TABS.length) % TABS.length], true);
});
document.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.go as Tab)));
showTab(tab);

// ───────────────────────── helpers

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

/** Vertical columns (activity over time), the count on hover and above the tallest. */
function columns(target: HTMLElement, rows: [string, number, string][]) {
  target.replaceChildren();
  const max = Math.max(1, ...rows.map((r) => r[1]));
  target.style.setProperty('--n', String(rows.length));
  for (const [label, n, tip] of rows) {
    const c = el('div', 'col');
    c.title = tip;
    const bar = el('div', 'col-bar');
    bar.style.height = n ? `max(3px, ${(n / max) * 100}%)` : '0';
    if (n === max && n > 0) bar.dataset.v = fmt(n);
    c.append(bar, el('span', 'col-label', label));
    target.append(c);
  }
}

function prefixed(prefix: string): [string, number][] {
  const m = new Map<string, number>();
  for (const d of days) for (const [k, v] of Object.entries(d.stats)) if (k.startsWith(prefix)) m.set(k.slice(prefix.length), (m.get(k.slice(prefix.length)) ?? 0) + v);
  return [...m].sort((a, b) => b[1] - a[1]);
}

const SOURCE_NAMES: Record<string, string> = { x: 'X / Twitter', direct: 'Direct / unknown', youtube: 'YouTube', tiktok: 'TikTok', whatsapp: 'WhatsApp' };
const label = (s: string) => SOURCE_NAMES[s] ?? s.charAt(0).toUpperCase() + s.slice(1);
const DEVICE_NAMES: Record<string, string> = { mobile: 'Phone', desktop: 'Computer' };
const deviceLabel = (d: string) => DEVICE_NAMES[d] ?? label(d);

const REGIONS = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
})();
/** 'PT' → 'Portugal (PT)'; unknown codes stay as they are. */
function country(code: string) {
  if (!code || code === '??') return 'Unknown';
  let name: string | undefined;
  try {
    name = REGIONS?.of(code.toUpperCase());
  } catch {
    name = undefined;
  }
  return name && name !== code ? `${name} (${code.toUpperCase()})` : code;
}

const when = (t: number) => {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return today ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
};
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return when(t);
};
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const way = (st: number) => (Math.abs(st) < 0.05 ? 'spot on' : st > 0 ? `${st.toFixed(2)} st fast` : `${(-st).toFixed(2)} st slow`);

/** The five rounds of one game, as a list. */
function roundsList(g: Game) {
  const ol = el('ol', 'rounds');
  for (const r of g.rounds) {
    const li = el('li');
    li.append(el('span', 'r-song', songTitle(r.songId)), el('span', `r-pct ${r.pct >= 98 ? 'hit' : ''}`, `${r.pct.toFixed(1)}%`), el('span', 'r-meta', `${way(r.st)} · ${secs(r.ms)}`));
    ol.append(li);
  }
  return ol;
}

/** Makes a table row open and close the row after it (click, Enter or Space). */
function expandable(tr: HTMLTableRowElement, detail: HTMLTableRowElement, key: string, open: Set<string>) {
  tr.tabIndex = 0;
  tr.setAttribute('aria-expanded', String(open.has(key)));
  detail.hidden = !open.has(key);
  tr.classList.toggle('open', open.has(key));
  const toggle = () => {
    detail.hidden = !detail.hidden;
    if (detail.hidden) open.delete(key);
    else open.add(key);
    tr.classList.toggle('open', !detail.hidden);
    tr.setAttribute('aria-expanded', String(!detail.hidden));
  };
  tr.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    toggle();
  });
  tr.addEventListener('keydown', (e) => {
    if (e.target !== tr) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  });
}

/** Sortable header buttons: clicking the active one flips the direction. */
function sortHeaders<K extends string>(attr: string, get: () => { by: K; dir: 1 | -1 }, set: (s: { by: K; dir: 1 | -1 }) => void, asc: K[], redraw: () => void) {
  document.querySelectorAll<HTMLButtonElement>(`[data-${attr}]`).forEach((b) =>
    b.addEventListener('click', () => {
      const by = b.dataset[attr] as K;
      const s = get();
      set(s.by === by ? { by, dir: (s.dir * -1) as 1 | -1 } : { by, dir: asc.includes(by) ? 1 : -1 });
      redraw();
    }),
  );
}
function markSort(attr: string, s: { by: string; dir: 1 | -1 }) {
  document.querySelectorAll<HTMLButtonElement>(`[data-${attr}]`).forEach((b) => {
    b.dataset.dir = b.dataset[attr] === s.by ? (s.dir === 1 ? 'asc' : 'desc') : '';
  });
}

function emptyRow(tbody: HTMLElement, cols: number, text: string) {
  const tr = el('tr');
  const td = el('td', 'sub', text);
  td.colSpan = cols;
  tr.append(td);
  tbody.append(tr);
}

const matches = (q: string, ...vals: string[]) => !q || vals.some((v) => v.toLowerCase().includes(q));

// ───────────────────────── players: one row per name + IP (someone who plays twice is one player)

let players: Player[] = [];
const playerOf = new Map<string, Player>(); // gameId → player

function groupPlayers() {
  const m = new Map<string, Player>();
  playerOf.clear();
  for (const g of allGames().sort((a, b) => b.at - a.at)) {
    const name = g.name?.trim() || null;
    const key = `${name ? name.toLowerCase() : `~${g.deviceId}`}|${g.ip}`;
    let p = m.get(key);
    if (!p) {
      // The newest game sets the details shown on the row.
      p = { key, name, ip: g.ip, games: [], best: 0, avg: 0, last: g.at, country: g.country, device: g.device, source: g.source };
      m.set(key, p);
    }
    p.games.push(g);
    p.best = Math.max(p.best, g.total);
    playerOf.set(g.gameId, p);
  }
  for (const p of m.values()) p.avg = Math.round(p.games.reduce((n, g) => n + g.total, 0) / p.games.length);
  players = [...m.values()];
}

// ───────────────────────── overview

let countriesAll = false;

function renderOverview() {
  const games = allGames();
  const started = sum('play');
  const finished = sum('finish');
  const visitors = days.reduce((n, d) => n + d.visitors, 0);
  const avg = games.length ? Math.round(games.reduce((n, g) => n + g.total, 0) / games.length) : 0;
  const best = games.reduce((m, g) => Math.max(m, g.total), 0);
  const returning = players.filter((p) => p.games.length > 1).length;
  const multi = days.length > 1;
  $('tiles').replaceChildren(
    tile('Visitors', fmt(visitors), multi ? 'unique per day, added up' : 'unique today'),
    tile('Players', fmt(players.length), players.length ? `${fmt(returning)} played more than once` : 'name + IP'),
    tile('Games finished', fmt(finished), `${pct(finished, started)} of ${fmt(started)} started`),
    tile('Average score', games.length ? fmt(avg) : '–', best ? `best ${fmt(best)}` : ''),
    tile('Saved / shared', `${fmt(sum('save'))} / ${fmt(sum('share'))}`, `${pct(sum('save') + sum('share'), finished)} of finished`),
    tile('Audio errors', fmt(sum('audio_error')), sum('audio_error') ? 'a song didn’t play' : 'none'),
  );

  // Activity: games per day over a range, per hour (your time) for a single day.
  if (multi) {
    const rows = [...days].reverse().map((d): [string, number, string] => {
      const dt = new Date(`${d.day}T12:00:00Z`);
      const short = dt.toLocaleDateString([], { day: 'numeric', month: 'short' });
      return [days.length > 10 ? String(dt.getUTCDate()) : short, d.games.length, `${short}: ${fmt(d.games.length)} games · ${fmt(d.visitors)} visitors`];
    });
    $('activity-sub').textContent = 'Finished games per day';
    columns($('activity'), rows);
  } else {
    const hours = Array.from({ length: 24 }, () => 0);
    for (const g of games) hours[new Date(g.at).getHours()]++;
    $('activity-sub').textContent = 'Finished games by hour, your time';
    columns(
      $('activity'),
      hours.map((n, h): [string, number, string] => [h % 3 === 0 ? String(h).padStart(2, '0') : '', n, `${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59: ${fmt(n)} games`]),
    );
  }

  bars(
    $('drop'),
    [1, 2, 3, 4, 5].map((r) => [`Round ${r}`, sum(`quit_r${r}`) + sum(`leave_r${r}`)] as [string, number]),
    'Nobody stopped mid-game',
  );
  bars($('sources'), prefixed('src:').map(([k, v]) => [label(k), v]));
  const cs = prefixed('country:');
  const LIMIT = 8;
  bars($('countries'), (countriesAll ? cs : cs.slice(0, LIMIT)).map(([k, v]) => [country(k), v]));
  const more = $<HTMLButtonElement>('countries-more');
  more.hidden = cs.length <= LIMIT;
  more.textContent = countriesAll ? 'Show fewer' : `Show all ${cs.length} countries`;
  bars($('devices'), prefixed('device:').map(([k, v]) => [deviceLabel(k), v]));

  const buckets: [string, number][] = [
    ['4500+', 0],
    ['4000–4499', 0],
    ['3000–3999', 0],
    ['2000–2999', 0],
    ['under 2000', 0],
  ];
  for (const g of games) buckets[g.total >= 4500 ? 0 : g.total >= 4000 ? 1 : g.total >= 3000 ? 2 : g.total >= 2000 ? 3 : 4][1]++;
  bars($('scores'), buckets, 'No finished games yet');

  const top = $('top-players');
  top.replaceChildren();
  const ranked = [...players].sort((a, b) => b.best - a.best).slice(0, 5);
  if (!ranked.length) top.append(el('li', 'sub', 'No finished games yet'));
  for (const p of ranked) {
    const li = el('li');
    const who = el('span', 'mini-name', p.name ?? '(no name)');
    if (!p.name) who.classList.add('sub');
    li.append(who, el('span', 'mini-meta', `${country(p.country)}${p.games.length > 1 ? ` · ${p.games.length} games` : ''}`), el('span', 'mini-score', fmt(p.best)));
    top.append(li);
  }
}
$('countries-more').addEventListener('click', () => {
  countriesAll = !countriesAll;
  renderOverview();
});

// ───────────────────────── players tab

type PSort = 'name' | 'games' | 'best' | 'avg' | 'last';
let pSort: { by: PSort; dir: 1 | -1 } = { by: 'last', dir: -1 };
let pQuery = '';
const openPlayers = new Set<string>();

function renderPlayers() {
  const q = pQuery.toLowerCase();
  const list = players.filter((p) => matches(q, p.name ?? '', p.ip, p.country, country(p.country), p.source, p.device));
  const { by, dir } = pSort;
  list.sort((a, b) => (by === 'name' ? (a.name ?? '').localeCompare(b.name ?? '') : by === 'games' ? a.games.length - b.games.length || a.last - b.last : a[by] - b[by]) * dir);
  const returning = players.filter((p) => p.games.length > 1).length;
  $('players-sub').textContent = pQuery
    ? `${fmt(list.length)} of ${fmt(players.length)} players`
    : `${fmt(players.length)} players · ${fmt(returning)} played more than once · same name + IP counts as one · tap a row for their games`;
  $('players-empty').hidden = players.length > 0;
  markSort('psort', pSort);
  const tbody = $('players').querySelector('tbody')!;
  tbody.replaceChildren();
  if (players.length && !list.length) emptyRow(tbody, 9, 'No players match');
  for (const p of list) {
    const tr = el('tr', 'row');
    const name = el('td', p.name ? 'strong' : 'sub', p.name ?? '(no name)');
    const n = el('td', 'num');
    n.append(p.games.length > 1 ? el('span', 'pill', `×${p.games.length}`) : document.createTextNode('1'));
    tr.append(
      name,
      n,
      el('td', 'num strong', fmt(p.best)),
      el('td', 'num', fmt(p.avg)),
      el('td', 'nowrap', ago(p.last)),
      el('td', 'nowrap', country(p.country)),
      el('td', '', deviceLabel(p.device)),
      el('td', '', label(p.source)),
      el('td', 'mono', p.ip),
    );
    const detail = el('tr', 'detail');
    const td = el('td');
    td.colSpan = 9;
    const list2 = el('div', 'p-games');
    p.games.forEach((g, i) => {
      const box = el('div', 'p-game');
      const head = el('div', 'p-game-head');
      head.append(el('span', 'strong', `Game ${p.games.length - i}`), el('span', 'sub', when(g.at)), el('span', 'p-score', fmt(g.total)));
      box.append(head, roundsList(g));
      list2.append(box);
    });
    const devices = [...new Set(p.games.map((g) => g.deviceId))];
    td.append(list2, el('p', 'sub mono', `device ${devices.join(', ')}`));
    detail.append(td);
    expandable(tr, detail, p.key, openPlayers);
    tbody.append(tr, detail);
  }
}
$<HTMLInputElement>('p-search').addEventListener('input', (e) => {
  pQuery = (e.target as HTMLInputElement).value.trim();
  renderPlayers();
});
sortHeaders<PSort>('psort', () => pSort, (s) => (pSort = s), ['name'], renderPlayers);

// ───────────────────────── games tab

type GSort = 'at' | 'name' | 'total';
let sort: { by: GSort; dir: 1 | -1 } = { by: 'at', dir: -1 };
let query = '';
const PAGE = 100;
let gamesShown = PAGE;
const openGames = new Set<string>();

function filtered() {
  const q = query.toLowerCase();
  const list = allGames().filter((g) => matches(q, g.name ?? '', g.country, country(g.country), g.ip, g.source, g.device));
  const { by, dir } = sort;
  return list.sort((a, b) => (by === 'name' ? (a.name ?? '').localeCompare(b.name ?? '') : a[by] - b[by]) * dir);
}

function renderGames() {
  const list = filtered();
  const total = allGames().length;
  $('games-sub').textContent = query ? `${fmt(list.length)} of ${fmt(total)} games` : `${fmt(total)} games · tap a row for the five rounds`;
  $('games-empty').hidden = total > 0;
  markSort('sort', sort);
  const tbody = $('games').querySelector('tbody')!;
  tbody.replaceChildren();
  if (total && !list.length) emptyRow(tbody, 7, 'No games match');
  for (const g of list.slice(0, gamesShown)) {
    const tr = el('tr', 'row');
    const name = el('td', g.name ? '' : 'sub', g.name ?? '(no name)');
    const p = playerOf.get(g.gameId);
    if (p && p.games.length > 1) {
      // Which of this player's games it was; tap to see them all.
      const b = el('button', 'pill', `${p.games.length - p.games.indexOf(g)} of ${p.games.length}`);
      b.type = 'button';
      b.title = 'See this player';
      b.addEventListener('click', () => {
        openPlayers.add(p.key);
        pQuery = p.name ?? p.ip;
        $<HTMLInputElement>('p-search').value = pQuery;
        renderPlayers();
        showTab('players');
      });
      name.append(' ', b);
    }
    tr.append(el('td', 'nowrap', when(g.at)), name, el('td', 'num strong', fmt(g.total)), el('td', 'nowrap', country(g.country)), el('td', '', deviceLabel(g.device)), el('td', '', label(g.source)), el('td', 'mono', g.ip));
    const detail = el('tr', 'detail');
    const td = el('td');
    td.colSpan = 7;
    td.append(roundsList(g), el('p', 'sub mono', `device ${g.deviceId} · game ${g.gameId}`));
    detail.append(td);
    expandable(tr, detail, g.gameId, openGames);
    tbody.append(tr, detail);
  }
  const more = $<HTMLButtonElement>('games-more');
  more.hidden = list.length <= gamesShown;
  more.textContent = `Show more (${fmt(Math.min(PAGE, list.length - gamesShown))} of ${fmt(list.length - gamesShown)} left)`;
}
$('games-more').addEventListener('click', () => {
  gamesShown += PAGE;
  renderGames();
});
$<HTMLInputElement>('search').addEventListener('input', (e) => {
  query = (e.target as HTMLInputElement).value.trim();
  gamesShown = PAGE;
  renderGames();
});
sortHeaders<GSort>('sort', () => sort, (s) => (sort = s), ['name'], renderGames);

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

// ───────────────────────── songs tab

type SSort = 'title' | 'n' | 'avg' | 'perfect';
let sSort: { by: SSort; dir: 1 | -1 } = { by: 'avg', dir: 1 };
let songsAll = false;
const SONGS_SHOWN = 10;
let songsPlayed = 0;

function renderSongs() {
  const per = new Map<string, { n: number; sum: number; perfect: number }>();
  for (const g of allGames())
    for (const r of g.rounds) {
      const s = per.get(r.songId) ?? { n: 0, sum: 0, perfect: 0 };
      s.n++;
      s.sum += r.pct;
      if (r.pct >= 98) s.perfect++;
      per.set(r.songId, s);
    }
  songsPlayed = per.size;
  const rows = [...per].map(([id, s]) => ({ id, title: songTitle(id), n: s.n, avg: s.sum / s.n, perfect: s.perfect }));
  const { by, dir } = sSort;
  rows.sort((a, b) => (by === 'title' ? a.title.localeCompare(b.title) : a[by] - b[by] || b.n - a.n) * dir);
  const order = by === 'avg' ? (dir === 1 ? 'hardest first' : 'easiest first') : by === 'n' ? (dir === -1 ? 'most played first' : 'least played first') : by === 'perfect' ? 'by perfect rounds' : 'A–Z';
  $('songs-sub').textContent = rows.length ? `${fmt(rows.length)} of ${SONGS.length} songs played · ${order} · average accuracy across finished games` : 'Average accuracy across finished games';
  markSort('ssort', sSort);
  const tbody = $('songs').querySelector('tbody')!;
  tbody.replaceChildren();
  if (!rows.length) emptyRow(tbody, 4, 'No finished games yet');
  for (const s of songsAll ? rows : rows.slice(0, SONGS_SHOWN)) {
    const tr = el('tr');
    const acc = el('td', 'acc');
    const track = el('span', 'acc-track');
    const fill = el('span', 'acc-fill');
    fill.style.width = `${Math.max(0, Math.min(100, s.avg))}%`;
    track.append(fill);
    acc.append(track, el('span', 'acc-v', `${s.avg.toFixed(1)}%`));
    tr.append(el('td', '', s.title), el('td', 'num', fmt(s.n)), acc, el('td', 'num', `${fmt(s.perfect)} · ${pct(s.perfect, s.n)}`));
    tbody.append(tr);
  }
  const more = $<HTMLButtonElement>('songs-more');
  more.hidden = rows.length <= SONGS_SHOWN;
  more.textContent = songsAll ? 'Show fewer' : `Show all ${rows.length} songs`;
}
$('songs-more').addEventListener('click', () => {
  songsAll = !songsAll;
  renderSongs();
});
sortHeaders<SSort>('ssort', () => sSort, (s) => (sSort = s), ['title', 'avg'], renderSongs);

// ───────────────────────── render everything

function render() {
  groupPlayers();
  renderOverview();
  renderPlayers();
  renderGames();
  renderSongs();
  $('n-players').textContent = players.length ? fmt(players.length) : '';
  $('n-games').textContent = allGames().length ? fmt(allGames().length) : '';
  $('n-songs').textContent = songsPlayed ? fmt(songsPlayed) : '';
}

void load();

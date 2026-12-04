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
/** An account, as /api/admin lists it (the email is masked there). */
interface Account {
  handle: string;
  email: string;
  via: 'email' | 'google';
  from: string;
  createdAt: number;
  lastLogin: number;
  lastPlayed: number;
  logins: number;
  games: number;
  best: number;
  avg: number;
  perfects: number;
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
type Tab = 'overview' | 'players' | 'accounts' | 'games' | 'songs';
const TABS: Tab[] = ['overview', 'players', 'accounts', 'games', 'songs'];
let range: Range = 'today';
let tab: Tab = TABS.includes(location.hash.slice(1) as Tab) ? (location.hash.slice(1) as Tab) : 'overview';
let days: Day[] = [];
/** The same length of time just before, to compare with (empty when the API doesn't go back that far). */
let prevDays: Day[] = [];
/** Every account (not just this range's), newest first. */
let accounts: Account[] = [];

// ───────────────────────── signing in (an HttpOnly cookie the server sets; nothing kept in JS)

let loading = false;
async function load(quiet = false) {
  if (loading) return;
  loading = true;
  const span = range === 'today' || range === 'yesterday' ? 1 : Number(range);
  const offset = range === 'yesterday' ? 1 : 0;
  const want = Math.min(60, offset + span * 2);
  if (!quiet) $('status').textContent = 'Loading…';
  $('refresh').classList.add('spin');
  try {
    const res = await fetch(`/api/admin?days=${want}`, { cache: 'no-store', credentials: 'same-origin' });
    if (res.status === 401) return showGate();
    if (res.status === 404) return showGate('', true);
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? `Error ${res.status}`);
    const data = (await res.json()) as { days: Day[]; accounts?: Account[] };
    accounts = data.accounts ?? [];
    days = data.days.slice(offset, offset + span);
    const before = data.days.slice(offset + span, offset + span * 2);
    prevDays = before.length === span ? before : [];
    $('status').textContent = `${rangeLabel()} · updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    $('status').title = 'Refreshes every minute. Days are UTC; times are your own.';
    $('gate').hidden = true;
    $('shell').hidden = false;
    render();
  } catch (e) {
    const msg = `Couldn’t load: ${(e as Error).message}`;
    if ($('shell').hidden) showGate(msg);
    else $('status').textContent = msg;
  } finally {
    loading = false;
    $('refresh').classList.remove('spin');
  }
}

function showGate(error = '', unavailable = false) {
  $('shell').hidden = true;
  $('gate').hidden = false;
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
  if (!document.hidden && !$('shell').hidden) void load(true);
}, 60_000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !$('shell').hidden) void load(true);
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
  $('title').textContent = t.charAt(0).toUpperCase() + t.slice(1);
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

/** A horizontal bar list: one measure, one hue, the value written beside each bar. */
function bars(target: HTMLElement, rows: [string, number][], empty = 'Nothing yet', unit = '') {
  target.replaceChildren();
  const max = Math.max(0, ...rows.map((r) => r[1]));
  if (!max) return target.append(el('p', 'sub', empty));
  const total = rows.reduce((n, r) => n + r[1], 0);
  for (const [label, n] of rows) {
    const row = el('div', 'bar-row');
    row.title = `${label}: ${fmt(n)}${unit} (${pct(n, total)})`;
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
const way = (st: number) => (Math.abs(st) < 0.1 ? 'spot on' : st > 0 ? `${st.toFixed(2)} st fast` : `${(-st).toFixed(2)} st slow`);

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

// ───────────────────────── soft open / close

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(0.22, 0.8, 0.24, 1)';

/** Eases a block open or shut (height and a light fade), from wherever it is now. `done` runs at the end. */
function slide(box: HTMLElement, open: boolean, done?: () => void) {
  const running = box.getAnimations();
  const cur = box.getBoundingClientRect().height;
  const curOpacity = getComputedStyle(box).opacity;
  running.forEach((a) => a.cancel());
  if (calm.matches) return done?.();
  const full = box.scrollHeight;
  const from = running.length ? cur : open ? 0 : full;
  const to = open ? full : 0;
  box.style.overflow = 'hidden';
  const a = box.animate(
    [
      { height: `${from}px`, opacity: running.length ? curOpacity : open ? 0 : 1 },
      { height: `${to}px`, opacity: open ? 1 : 0 },
    ],
    { duration: open ? 280 : 200, easing: open ? EASE : 'cubic-bezier(0.4, 0, 0.6, 1)' },
  );
  a.onfinish = () => {
    box.style.overflow = '';
    done?.();
  };
}

/** Makes a table row open and close the row after it (click, Enter or Space). */
function expandable(tr: HTMLTableRowElement, detail: HTMLTableRowElement, key: string, open: Set<string>) {
  tr.tabIndex = 0;
  tr.setAttribute('aria-expanded', String(open.has(key)));
  detail.hidden = !open.has(key);
  tr.classList.toggle('open', open.has(key));
  // The row's content sits in one box, so it can ease open (table rows can't).
  const td = detail.firstElementChild as HTMLElement;
  const inner = el('div', 'detail-in');
  inner.append(...td.childNodes);
  td.append(inner);
  const toggle = () => {
    const opening = !open.has(key);
    if (opening) open.add(key);
    else open.delete(key);
    tr.classList.toggle('open', opening);
    tr.setAttribute('aria-expanded', String(opening));
    if (opening) {
      detail.hidden = false;
      slide(inner, true);
    } else slide(inner, false, () => (detail.hidden = true));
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

/** A <details> whose body eases open and shut instead of jumping. */
function softDetails(box: HTMLDetailsElement, summary: HTMLElement, body: HTMLElement) {
  summary.addEventListener('click', (e) => {
    e.preventDefault();
    if (!box.open || box.classList.contains('closing')) {
      box.classList.remove('closing');
      box.open = true;
      slide(body, true);
    } else {
      box.classList.add('closing');
      slide(body, false, () => {
        box.classList.remove('closing');
        box.open = false;
      });
    }
  });
}

/** Newly shown items drift in, one after another. */
function reveal(nodes: HTMLElement[]) {
  if (calm.matches) return;
  nodes.forEach((n, i) => n.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: Math.min(i, 8) * 25, easing: EASE, fill: 'backwards' }));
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
    const key = keyOf(g);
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

const SVG = 'http://www.w3.org/2000/svg';
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function rangeLabel() {
  return range === 'today' ? 'Today' : range === 'yesterday' ? 'Yesterday' : `Last ${range} days`;
}
const vsLabel = () => (range === 'today' ? 'vs yesterday' : range === 'yesterday' ? 'vs the day before' : `vs the ${range} days before`);

/** A guest is a name + IP; an account is its @ wherever it plays. */
const isAccount = (name: string | null | undefined) => !!name?.startsWith('@');
const keyOf = (g: Game) => (isAccount(g.name) ? g.name!.toLowerCase() : `${g.name?.trim() ? g.name.trim().toLowerCase() : `~${g.deviceId}`}|${g.ip}`);
const playerCount = (games: Game[]) => new Set(games.map(keyOf)).size;
const avgScore = (games: Game[]) => (games.length ? Math.round(games.reduce((n, g) => n + g.total, 0) / games.length) : 0);

/** A smooth line through the points that never overshoots between two of them. */
function smooth(pts: [number, number][]) {
  if (!pts.length) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const p = pts[i - 2] ?? pts[i - 1];
    const n = pts[i + 1] ?? pts[i];
    const lo = Math.min(y0, y1);
    const hi = Math.max(y0, y1);
    const c1y = Math.min(hi, Math.max(lo, y0 + (y1 - p[1]) / 6));
    const c2y = Math.min(hi, Math.max(lo, y1 - (n[1] - y0) / 6));
    d += ` C${x0 + (x1 - x0) / 3},${c1y} ${x1 - (x1 - x0) / 3},${c2y} ${x1},${y1}`;
  }
  return d;
}

/** Line + soft fill in a 100×H box stretched to its container. */
let gradN = 0;
function linePlot(values: number[], max: number, color: string, h: number, fill = true) {
  const g = svg('g');
  if (!values.length) return g;
  const step = values.length > 1 ? 100 / (values.length - 1) : 0;
  const pts = values.map((v, i): [number, number] => [values.length > 1 ? i * step : 50, h - (max ? (v / max) * h : 0)]);
  const line = smooth(pts);
  if (fill) {
    const id = `fade${++gradN}`;
    const grad = svg('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(svg('stop', { offset: 0, 'stop-color': color, 'stop-opacity': 0.32 }), svg('stop', { offset: 1, 'stop-color': color, 'stop-opacity': 0 }));
    const defs = svg('defs');
    defs.append(grad);
    g.append(defs, svg('path', { d: `${line} L${pts.at(-1)![0]},${h} L${pts[0][0]},${h} Z`, fill: `url(#${id})` }));
  }
  g.append(svg('path', { d: line, fill: 'none', stroke: color, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  return g;
}

function spark(values: number[] | null) {
  const box = el('div', 'spark');
  if (!values || values.length < 2 || !values.some((v) => v > 0)) return box;
  const min = Math.min(...values);
  const lift = min > 0 ? min * 0.8 : 0; // averages hover far above zero: show their movement
  const s = svg('svg', { viewBox: '0 0 100 32', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  s.append(linePlot(values.map((v) => v - lift), Math.max(...values) - lift, 'var(--candle)', 32));
  box.append(s);
  return box;
}

function change(cur: number, prev: number | null, absolute = false) {
  if (prev === null || (!cur && !prev)) return null;
  const chip = el('span', 'chg');
  if (!prev) {
    chip.textContent = 'new';
    chip.classList.add('up');
    return chip;
  }
  const diff = cur - prev;
  const shown = absolute ? `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${fmt(Math.abs(diff))}` : `${Math.round(Math.abs(diff / prev) * 100)}%`;
  chip.classList.add(diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat');
  chip.textContent = `${diff > 0 ? '↑' : diff < 0 ? '↓' : ''} ${shown}`.trim();
  chip.title = `Was ${fmt(prev)} ${vsLabel().replace('vs ', '')}`;
  return chip;
}

function kpi(labelText: string, value: string, chg: HTMLElement | null, series: number[] | null, note: string) {
  const c = el('article', 'kpi');
  const top = el('div', 'kpi-top');
  top.append(el('span', 'kpi-label', labelText));
  if (chg) top.append(chg);
  const body = el('div', 'kpi-body');
  const left = el('div');
  left.append(el('span', 'kpi-value', value), el('span', 'kpi-note', note));
  body.append(left, spark(series));
  c.append(top, body);
  return c;
}

/** Hours 0…now (today) or 0…23 of the one day shown, in the viewer's time. */
function hourly(games: Game[], f: (gs: Game[]) => number) {
  const until = range === 'today' ? new Date().getHours() + 1 : 24;
  const by: Game[][] = Array.from({ length: until }, () => []);
  for (const g of games) {
    const h = new Date(g.at).getHours();
    if (h < until) by[h].push(g);
  }
  return by.map(f);
}

function niceMax(v: number) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return v;
}

interface Series {
  name: string;
  color: string;
  values: number[];
}
/** The big activity chart: gridlines, smooth lines, labels, and a hover readout. */
function areaChart(target: HTMLElement, labels: string[], tips: string[], series: Series[]) {
  target.replaceChildren();
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const plot = el('div', 'plot');
  for (const f of [1, 0.5, 0]) {
    const line = el('div', 'grid-line');
    line.style.bottom = `${f * 100}%`;
    line.append(el('span', 'grid-v', fmt(Math.round(max * f))));
    plot.append(line);
  }
  const H = 100;
  const s = svg('svg', { viewBox: `0 0 100 ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  series.forEach((x, i) => s.append(linePlot(x.values, max, x.color, H, i === series.length - 1 || series.length === 1)));
  plot.append(s);

  const n = labels.length;
  const xAt = (i: number) => (n > 1 ? (i / (n - 1)) * 100 : 50);
  const guide = el('div', 'guide');
  guide.hidden = true;
  const dots = series.map((x) => {
    const d = el('div', 'dot');
    d.style.setProperty('--c', x.color);
    guide.append(d);
    return d;
  });
  const tip = el('div', 'tip');
  guide.append(tip);
  plot.append(guide);
  plot.addEventListener('pointermove', (e) => {
    const r = plot.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1))));
    guide.hidden = false;
    guide.style.left = `${xAt(i)}%`;
    guide.classList.toggle('flip', xAt(i) > 70);
    series.forEach((x, k) => (dots[k].style.bottom = `${(x.values[i] / max) * 100}%`));
    tip.replaceChildren(el('strong', '', tips[i]), ...series.map((x) => {
      const row = el('span', 'tip-row');
      const sw = el('i');
      sw.style.background = x.color;
      row.append(sw, `${x.name} `, el('b', '', fmt(x.values[i])));
      return row;
    }));
  });
  plot.addEventListener('pointerleave', () => (guide.hidden = true));

  const axis = el('div', 'x-axis');
  const every = Math.ceil(n / (target.clientWidth < 520 ? 6 : 10));
  labels.forEach((l, i) => {
    if (i % every !== 0 && i !== n - 1) return;
    if (i === n - 1 && i % every !== 0 && (n - 1) % every < every / 2) return;
    const t = el('span', '', l);
    t.style.left = `${xAt(i)}%`;
    axis.append(t);
  });
  target.append(plot, axis);
  $('activity-legend').replaceChildren(
    ...(series.length > 1
      ? series.map((x) => {
          const k = el('span', 'key');
          const sw = el('i');
          sw.style.background = x.color;
          k.append(sw, x.name);
          return k;
        })
      : []),
  );
}

function ring(target: HTMLElement, done: number, total: number, rows: [string, number, string?][]) {
  target.replaceChildren();
  const f = total ? Math.min(1, done / total) : 0;
  const R = 40;
  const C = 2 * Math.PI * R;
  const s = svg('svg', { viewBox: '0 0 100 100', class: 'ring', 'aria-hidden': 'true' });
  s.append(
    svg('circle', { cx: 50, cy: 50, r: R, class: 'ring-bg' }),
    svg('circle', { cx: 50, cy: 50, r: R, class: 'ring-fg', 'stroke-dasharray': `${C * f} ${C}`, transform: 'rotate(-90 50 50)' }),
  );
  const fig = el('div', 'ring-fig');
  fig.append(s);
  const mid = el('div', 'ring-mid');
  mid.append(el('span', 'ring-v', total ? `${Math.round(f * 100)}%` : '–'), el('span', 'ring-l', 'finished'));
  fig.append(mid);
  const list = el('dl', 'facts');
  for (const [k, v, cls] of rows) {
    const d = el('div', cls ?? '');
    d.append(el('dt', '', k), el('dd', '', fmt(v)));
    list.append(d);
  }
  target.append(fig, list);
}

let countriesAll = false;

const SAGE = '#a9b98f';
const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const VIA_NAMES: Record<string, string> = { email: 'Email code', google: 'Google' };
const FROM_NAMES: Record<string, string> = { invite: 'Save invite (results)', chip: '“Sign up to save” (results)', home: 'Log in (home)', guest: 'First Play', other: 'Other' };

/** The three account cards: new accounts, the sign-up funnel, where they start (and who plays). */
function renderAccountCards(made: Account[], games: Game[], prevMade: number | null) {
  const byEmail = made.filter((a) => a.via === 'email').length;
  const big = $('acct-big');
  big.replaceChildren();
  const v = el('span', 'kpi-value', fmt(made.length));
  big.append(v);
  const chg = change(made.length, prevMade);
  if (chg) big.append(chg);
  $('acct-sub').textContent = `Made ${rangeLabel().toLowerCase()} · ${fmt(accounts.length)} in all`;
  const facts = $('acct-facts');
  facts.replaceChildren();
  const signins = sum('login:email') + sum('login:google');
  const rows: [string, string][] = [
    ['With an email code', fmt(byEmail)],
    ['With Google', fmt(made.length - byEmail)],
    ['Sign-ins by returning players', fmt(signins)],
    ['Guest games saved to accounts', fmt(sum('claimed_games'))],
  ];
  for (const [k, val] of rows) {
    const d = el('div');
    d.append(el('dt', '', k), el('dd', '', val));
    facts.append(d);
  }

  // The funnel: each step out of the one before, so the leaky step stands out.
  bars(
    $('funnel'),
    [
      ['Invite shown', sum('invite_shown')],
      ['Invite accepted', sum('invite_yes')],
      ['Other log-in taps', sum('chip_click') + sum('login_click')],
      ['Codes sent', sum('code_sent')],
      ['Codes right', sum('code_ok')],
      ['Google sign-ins', sum('acct_new:google') + sum('login:google')],
      ['New accounts', sum('acct_new:email') + sum('acct_new:google')],
    ],
    'Nobody has tried to sign in yet',
  );
  // Which invite line works: accepted out of shown, per line (counted since the lines were added).
  const lines = ([['rank', 'Top-10 place'], ['beats', 'Beats %'], ['improve', 'Improve']] as const)
    .map(([k, name]) => [name, sum(`invite_yes:${k}`), sum(`invite_shown:${k}`)] as const)
    .filter(([, , shown]) => shown);
  const linesBox = $('invite-lines');
  linesBox.hidden = !lines.length;
  linesBox.replaceChildren('Saved by invite line: ');
  lines.forEach(([name, yes, shown], i) => {
    if (i) linesBox.append(' · ');
    linesBox.append(`${name} `, el('b', '', `${fmt(yes)} of ${fmt(shown)}`));
  });
  const warn = $('funnel-warn');
  const problems = [
    sum('mail_fail') ? `${fmt(sum('mail_fail'))} email${sum('mail_fail') === 1 ? '' : 's'} failed to send` : '',
    sum('code_bad') ? `${fmt(sum('code_bad'))} wrong or expired code${sum('code_bad') === 1 ? '' : 's'}` : '',
    sum('google_fail') ? `${fmt(sum('google_fail'))} Google sign-in${sum('google_fail') === 1 ? '' : 's'} failed` : '',
    sum('invite_no') ? `${fmt(sum('invite_no'))} closed the invite` : '',
  ].filter(Boolean);
  warn.hidden = !problems.length;
  warn.textContent = problems.join(' · ');

  bars($('acct-from'), prefixed('acct_from:').map(([k, n]) => [FROM_NAMES[k] ?? label(k), n]), 'No new accounts in this range');

  // Finished games played signed in vs as a guest.
  const mine = games.filter((g) => isAccount(g.name)).length;
  const share = $('acct-share');
  share.replaceChildren();
  if (games.length) {
    const bar = el('div', 'split-bar');
    const keys = el('div', 'split-keys');
    ([['Accounts', mine], ['Guests', games.length - mine]] as [string, number][]).forEach(([k, n], i) => {
      const seg = el('span', `seg-${i}`);
      seg.style.flex = String(n);
      seg.title = `${k}: ${fmt(n)} games`;
      bar.append(seg);
      const key = el('span', 'key');
      key.append(el('i', `seg-${i}`), `${k} `, el('b', '', pct(n, games.length)));
      keys.append(key);
    });
    share.append(bar, keys);
  } else share.append(el('p', 'sub', 'No finished games yet'));
}

function renderOverview() {
  const games = allGames();
  const prevGames = prevDays.flatMap((d) => d.games);
  const has = prevDays.length > 0;
  const multi = days.length > 1;
  const chrono = [...days].reverse();
  const visitors = days.reduce((n, d) => n + d.visitors, 0);
  const finished = sum('finish');
  const started = sum('play');
  const avg = avgScore(games);
  const best = games.reduce((m, g) => Math.max(m, g.total), 0);
  const returning = players.filter((p) => p.games.length > 1).length;
  const psum = (k: string) => prevDays.reduce((n, d) => n + (d.stats[k] ?? 0), 0);
  const inRange = new Set(days.map((d) => d.day));
  const made = accounts.filter((a) => inRange.has(utcDay(a.createdAt)));

  $('kpis').replaceChildren(
    kpi('Visitors', fmt(visitors), change(visitors, has ? prevDays.reduce((n, d) => n + d.visitors, 0) : null), multi ? chrono.map((d) => d.visitors) : null, multi ? 'daily uniques, summed' : 'unique devices'),
    kpi('Players', fmt(players.length), change(players.length, has ? playerCount(prevGames) : null), multi ? chrono.map((d) => playerCount(d.games)) : hourly(games, playerCount), `${fmt(returning)} returning`),
    kpi('Games finished', fmt(finished), change(finished, has ? psum('finish') : null), multi ? chrono.map((d) => d.games.length) : hourly(games, (g) => g.length), `of ${fmt(started)} started`),
    kpi('Average score', games.length ? fmt(avg) : '–', games.length ? change(avg, has && prevGames.length ? avgScore(prevGames) : null, true) : null, multi ? chrono.filter((d) => d.games.length).map((d) => avgScore(d.games)) : [...games].sort((a, b) => a.at - b.at).map((g) => g.total), best ? `best ${fmt(best)}` : 'no games yet'),
  );

  if (multi) {
    const fmtDay = (d: Day) => new Date(`${d.day}T12:00:00Z`).toLocaleDateString([], { day: 'numeric', month: 'short' });
    $('activity-sub').textContent = `Per day · ${rangeLabel().toLowerCase()}`;
    areaChart($('activity'), chrono.map(fmtDay), chrono.map(fmtDay), [
      { name: 'Visitors', color: 'var(--rose)', values: chrono.map((d) => d.visitors) },
      { name: 'Games', color: 'var(--candle)', values: chrono.map((d) => d.games.length) },
      ...(accounts.length ? [{ name: 'New accounts', color: SAGE, values: chrono.map((d) => made.filter((a) => utcDay(a.createdAt) === d.day).length) }] : []),
    ]);
  } else {
    const hrs = hourly(games, (g) => g.length);
    const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
    $('activity-sub').textContent = 'Finished games per hour, your time';
    const acctHrs = hrs.map((_, h) => made.filter((a) => new Date(a.createdAt).getHours() === h).length);
    $('activity-sub').textContent = accounts.length ? 'Finished games and new accounts per hour, your time' : 'Finished games per hour, your time';
    areaChart($('activity'), hrs.map((_, h) => hh(h)), hrs.map((_, h) => `${hh(h)}–${String(h).padStart(2, '0')}:59`), [
      { name: 'Games', color: 'var(--candle)', values: hrs },
      ...(accounts.length ? [{ name: 'New accounts', color: SAGE, values: acctHrs }] : []),
    ]);
  }

  const audio = sum('audio_error');
  ring($('completion'), finished, started, [
    ['Started', started],
    ['Play again', sum('again')],
    ['Saved', sum('save')],
    ['Shared', sum('share')],
    ['Shared cards opened', sum('card_view')],
    ['Played from a shared card', sum('card_play')],
    ['Audio errors', audio, audio ? 'warn' : ''],
  ]);

  const prevSet = new Set(prevDays.map((d) => d.day));
  renderAccountCards(made, games, has ? accounts.filter((a) => prevSet.has(utcDay(a.createdAt))).length : null);

  const top = $('top-players');
  top.replaceChildren();
  const ranked = [...players].sort((a, b) => b.best - a.best).slice(0, 5);
  if (!ranked.length) top.append(el('li', 'sub', 'No finished games yet'));
  for (const p of ranked) {
    const li = el('li');
    const who = el('div', 'mini-who');
    who.append(el('span', `mini-name${p.name ? '' : ' sub'}`, p.name ?? '(no name)'), el('span', 'mini-meta', `${country(p.country)}${p.games.length > 1 ? ` · ${p.games.length} games` : ''}`));
    li.append(who, el('span', 'mini-score', fmt(p.best)));
    top.append(li);
  }

  const cs = prefixed('country:');
  const LIMIT = 6;
  bars($('countries'), (countriesAll ? cs : cs.slice(0, LIMIT)).map(([k, v]) => [country(k), v]), 'Nothing yet', ' opens');
  const more = $<HTMLButtonElement>('countries-more');
  more.hidden = cs.length <= LIMIT;
  more.textContent = countriesAll ? 'Fewer' : `All ${cs.length}`;

  // Audience: phone vs computer as one split bar, then the top sources.
  const dev = prefixed('device:');
  const devTotal = dev.reduce((n, d) => n + d[1], 0);
  const split = $('devices');
  split.replaceChildren();
  if (devTotal) {
    const bar = el('div', 'split-bar');
    const keys = el('div', 'split-keys');
    dev.forEach(([k, v], i) => {
      const seg = el('span');
      seg.style.flex = String(v);
      seg.className = `seg-${i % 3}`;
      seg.title = `${deviceLabel(k)}: ${fmt(v)} opens`;
      bar.append(seg);
      const key = el('span', 'key');
      const sw = el('i', `seg-${i % 3}`);
      key.append(sw, `${deviceLabel(k)} `, el('b', '', pct(v, devTotal)));
      keys.append(key);
    });
    split.append(bar, keys);
  }
  bars($('sources'), prefixed('src:').slice(0, 4).map(([k, v]) => [label(k), v]), 'Nothing yet', ' opens');

  renderRound1();
  bars(
    $('drop'),
    [1, 2, 3, 4, 5].map((r) => [`Round ${r}`, sum(`quit_r${r}`) + sum(`leave_r${r}`)] as [string, number]),
    'Nobody stopped mid-game',
  );
  const buckets: [string, number][] = [
    ['4500+', 0],
    ['4000–4499', 0],
    ['3000–3999', 0],
    ['2000–2999', 0],
    ['Under 2000', 0],
  ];
  for (const g of games) buckets[g.total >= 4500 ? 0 : g.total >= 4000 ? 1 : g.total >= 3000 ? 2 : g.total >= 2000 ? 3 : 4][1]++;
  bars($('scores'), buckets, 'No finished games yet');
}

// ───────────────────────── round 1: how far games get
const R1_STEPS: [field: string, label: string, leak: string][] = [
  ['play', 'Started', ''],
  ['r1_heard', 'Heard the music', 'never hear the music start (sound or loading)'],
  ['r1_touch', 'Moved the fader', 'hear the song but never move the fader'],
  ['r1_lock', 'Locked in', 'move the fader but never lock in'],
  ['r2_start', 'Reached round 2', 'see their first result and leave'],
];
let r1Device: 'all' | 'mobile' | 'desktop' = 'all';

function renderRound1() {
  // Only the per-device counters: they start with this card, so every step counts the same games.
  const count = (f: string) => (r1Device === 'all' ? sum(`${f}:mobile`) + sum(`${f}:desktop`) : sum(`${f}:${r1Device}`));
  const n = R1_STEPS.map(([f]) => count(f));
  const box = $('r1-funnel');
  const verdict = $('r1-verdict');
  box.replaceChildren();
  if (!n[0]) {
    box.append(el('p', 'sub', 'No games counted yet in this range.'));
    verdict.textContent = '';
    return;
  }
  // Out of the games started. Steps aren't strictly nested (you can lock in without touching the fader).
  const share = n.map((v) => Math.min(1, v / n[0]));
  R1_STEPS.forEach(([, labelText], i) => {
    const row = el('div', 'bar-row');
    row.title = `${labelText}: ${fmt(n[i])} of ${fmt(n[0])} games`;
    const track = el('div', 'bar-track');
    const fill = el('div', 'bar-fill');
    fill.style.width = share[i] ? `max(3px, ${share[i] * 100}%)` : '0';
    track.append(fill);
    row.append(el('span', 'bar-label', labelText), track, el('span', 'bar-value', `${Math.round(share[i] * 100)}%`));
    box.append(row);
  });
  let worst = 1;
  for (let i = 2; i < share.length; i++) if (share[i - 1] - share[i] > share[worst - 1] - share[worst]) worst = i;
  const lost = Math.round((share[worst - 1] - share[worst]) * 100);
  verdict.replaceChildren();
  if (lost < 1) verdict.textContent = 'Nobody drops out in round 1.';
  else verdict.append('Biggest drop: ', el('b', '', `${lost}%`), ` ${R1_STEPS[worst][2]}.`);
}
$('r1-device').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-device]');
  if (!b) return;
  r1Device = b.dataset.device as typeof r1Device;
  for (const x of $('r1-device').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
  renderRound1();
});

$('countries-more').addEventListener('click', () => {
  countriesAll = !countriesAll;
  renderOverview();
});
// The chart picks how many labels fit, so redraw it when the width changes a lot.
let lastW = 0;
window.addEventListener('resize', () => {
  const w = $('activity').clientWidth;
  if (days.length && Math.abs(w - lastW) > 80) {
    lastW = w;
    renderOverview();
  }
});

// ───────────────────────── players tab

/** A small mark before a name: the sign-in method for an account, "guest" otherwise. */
function whoBadge(name: string | null) {
  if (!isAccount(name)) return el('span', 'who guest', 'guest');
  const a = accounts.find((x) => `@${x.handle}` === name!.toLowerCase());
  const b = el('span', `who acct ${a?.via ?? ''}`, a?.via === 'google' ? 'G' : '@');
  b.title = a ? `Account · signs in with ${VIA_NAMES[a.via]}` : 'Account';
  return b;
}

let pKind: 'all' | 'account' | 'guest' = 'all';
document.querySelectorAll<HTMLButtonElement>('#p-kind [data-kind]').forEach((b) =>
  b.addEventListener('click', () => {
    pKind = b.dataset.kind as typeof pKind;
    document.querySelectorAll<HTMLButtonElement>('#p-kind [data-kind]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderPlayers();
  }),
);

type PSort = 'name' | 'games' | 'best' | 'avg' | 'last';
let pSort: { by: PSort; dir: 1 | -1 } = { by: 'last', dir: -1 };
let pQuery = '';
const openPlayers = new Set<string>();

function renderPlayers() {
  const q = pQuery.toLowerCase();
  const list = players.filter((p) => (pKind === 'all' || (pKind === 'account') === isAccount(p.name)) && matches(q, p.name ?? '', p.ip, p.country, country(p.country), p.source, p.device));
  const { by, dir } = pSort;
  list.sort((a, b) => (by === 'name' ? (a.name ?? '').localeCompare(b.name ?? '') : by === 'games' ? a.games.length - b.games.length || a.last - b.last : a[by] - b[by]) * dir);
  const returning = players.filter((p) => p.games.length > 1).length;
  $('players-sub').textContent = pQuery || pKind !== 'all'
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
    name.prepend(whoBadge(p.name));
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
    // One line per game (its five rounds as small chips); tap a line for the song names.
    const list2 = el('div', 'p-games');
    const SHOWN = 5;
    p.games.forEach((g, i) => {
      const box = el('details', 'p-game');
      if (i >= SHOWN) box.hidden = true;
      const line = el('summary', 'p-line');
      const chips = el('span', 'p-chips');
      for (const r of g.rounds) {
        const c = el('span', `chip${r.pct >= 98 ? ' hit' : r.pct < 80 ? ' low' : ''}`, `${Math.round(r.pct)}`);
        c.title = `${songTitle(r.songId)}: ${r.pct.toFixed(1)}%`;
        chips.append(c);
      }
      line.append(el('span', 'p-n', `Game ${p.games.length - i}`), el('span', 'sub nowrap', when(g.at)), chips, el('span', 'p-score', fmt(g.total)));
      const body = el('div', 'p-body');
      body.append(roundsList(g));
      box.append(line, body);
      softDetails(box as HTMLDetailsElement, line, body);
      list2.append(box);
    });
    if (p.games.length > SHOWN) {
      const more = el('button', 'more', `Show all ${p.games.length} games`);
      more.type = 'button';
      more.addEventListener('click', () => {
        const shown = [...list2.querySelectorAll<HTMLElement>('.p-game[hidden]')];
        shown.forEach((x) => (x.hidden = false));
        more.remove();
        reveal(shown);
      });
      list2.append(more);
    }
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
  const before = gamesShown;
  gamesShown += PAGE;
  renderGames();
  reveal([...$('games').querySelectorAll<HTMLElement>('tbody tr.row')].slice(before));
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
  if (songsAll) reveal([...$('songs').querySelectorAll<HTMLElement>('tbody tr')].slice(SONGS_SHOWN));
});
sortHeaders<SSort>('ssort', () => sSort, (s) => (sSort = s), ['title', 'avg'], renderSongs);

// ───────────────────────── accounts tab

type ASort = 'handle' | 'createdAt' | 'lastLogin' | 'lastPlayed' | 'logins' | 'games' | 'best' | 'avg';
let aSort: { by: ASort; dir: 1 | -1 } = { by: 'createdAt', dir: -1 };
let aQuery = '';
/** Full emails by @, only while "Show emails" is on: fetched each time, never kept after a reload. */
let fullEmails: Record<string, string> | null = null;
const emailOf = (a: Account) => fullEmails?.[a.handle] ?? a.email;

function renderAccounts() {
  const q = aQuery.toLowerCase();
  const list = accounts.filter((a) => matches(q, a.handle, `@${a.handle}`, emailOf(a), VIA_NAMES[a.via] ?? a.via));
  const { by, dir } = aSort;
  list.sort((a, b) => (by === 'handle' ? a.handle.localeCompare(b.handle) : a[by] - b[by]) * dir);
  const google = accounts.filter((a) => a.via === 'google').length;
  const played = accounts.filter((a) => a.games > 0).length;
  $('accounts-sub').textContent = aQuery
    ? `${fmt(list.length)} of ${fmt(accounts.length)} accounts`
    : `${fmt(accounts.length)} accounts, all time · ${fmt(accounts.length - google)} email, ${fmt(google)} Google · ${fmt(played)} have saved games${fullEmails ? '' : ' · emails are partly hidden'}`;
  $('accounts-empty').hidden = accounts.length > 0;
  markSort('asort', aSort);
  const tbody = $('accounts').querySelector('tbody')!;
  tbody.replaceChildren();
  if (accounts.length && !list.length) emptyRow(tbody, 10, 'No accounts match');
  for (const a of list) {
    const tr = el('tr');
    const who = el('td', 'acct-cell');
    const full = fullEmails?.[a.handle];
    let mail: HTMLElement;
    if (full) {
      // A mailto link, to write to them from your own email app.
      mail = el('a', 'sub mono mail', full);
      (mail as HTMLAnchorElement).href = `mailto:${full}`;
    } else mail = el('span', 'sub mono', a.email);
    who.append(el('span', 'strong', `@${a.handle}`), mail);
    const via = el('td');
    via.append(el('span', `via ${a.via}`, VIA_NAMES[a.via] ?? a.via));
    tr.append(
      who,
      via,
      el('td', 'nowrap sub', FROM_NAMES[a.from] ?? (a.from ? label(a.from) : '–')),
      el('td', 'nowrap', when(a.createdAt)),
      el('td', 'nowrap', a.lastPlayed ? ago(a.lastPlayed) : '–'),
      el('td', 'nowrap sub', ago(a.lastLogin)),
      el('td', 'num', fmt(a.logins)),
      el('td', 'num', fmt(a.games)),
      el('td', 'num strong', a.games ? fmt(a.best) : '–'),
      el('td', 'num', a.games ? fmt(a.avg) : '–'),
    );
    tbody.append(tr);
  }
}
const emailsBtn = $<HTMLButtonElement>('show-emails');
function setEmails(list: Record<string, string> | null) {
  fullEmails = list;
  emailsBtn.textContent = list ? 'Hide emails' : 'Show emails';
  emailsBtn.setAttribute('aria-pressed', String(!!list));
  renderAccounts();
}
emailsBtn.addEventListener('click', async () => {
  if (fullEmails) return setEmails(null);
  emailsBtn.disabled = true;
  emailsBtn.textContent = 'Loading…';
  try {
    const res = await fetch('/api/admin?emails=1', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error(String(res.status));
    setEmails(((await res.json()) as { emails: Record<string, string> }).emails);
  } catch {
    setEmails(null);
    emailsBtn.textContent = 'Couldn’t load emails · try again';
  } finally {
    emailsBtn.disabled = false;
  }
});
$<HTMLInputElement>('a-search').addEventListener('input', (e) => {
  aQuery = (e.target as HTMLInputElement).value.trim();
  renderAccounts();
});
sortHeaders<ASort>('asort', () => aSort, (s) => (aSort = s), ['handle'], renderAccounts);

// ───────────────────────── render everything

function render() {
  groupPlayers();
  renderOverview();
  renderPlayers();
  renderAccounts();
  renderGames();
  renderSongs();
  $('n-accounts').textContent = accounts.length ? fmt(accounts.length) : '';
  $('n-players').textContent = players.length ? fmt(players.length) : '';
  $('n-games').textContent = allGames().length ? fmt(allGames().length) : '';
  $('n-songs').textContent = songsPlayed ? fmt(songsPlayed) : '';
}

void load();

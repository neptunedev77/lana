/**
 * Public profile at lana.bleedcode.space/@handle: the record of your closest song, stats,
 * closest and furthest guesses, and recent games (tap one to see its five rounds).
 */
import { gameGrade, roundGrade, roundVerdict, semitonesToRatio } from '../../shared/scoring.ts';
import { ApiError, fetchProfile, type Profile, type ProfileGuess } from '../api/account.ts';
import { ensureCover, placeCover } from '../render/covers.ts';
import { SONG_BY_ID } from '../state.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const el = {
  body: $('prof-body'),
  label: $('prof-label'),
  handle: $('prof-handle'),
  since: $('prof-since'),
  ranks: $('prof-ranks'),
  best: $('ps-best'),
  avg: $('ps-avg'),
  games: $('ps-games'),
  perfect: $('ps-perfect'),
  high: $('prof-high'),
  bestGuess: $('pg-best'),
  worstGuess: $('pg-worst'),
  list: $('prof-games'),
  share: $<HTMLButtonElement>('prof-share'),
  toast: $('prof-toast'),
};

let seq = 0;
let current = '';

/** The @handle in a /@handle path, or null. */
export function handleFromPath(path = location.pathname): string | null {
  const m = /^\/@([a-z0-9_.]{1,30})\/?$/i.exec(decodeURIComponent(path));
  return m ? m[1].toLowerCase() : null;
}

export async function renderProfile(handle: string) {
  const mine = ++seq;
  current = handle;
  el.body.dataset.state = 'loading';
  el.handle.textContent = `@${handle}`;
  el.since.innerHTML = '&nbsp;';
  el.ranks.textContent = '';
  el.label.replaceChildren();
  el.label.style.backgroundColor = '';
  el.toast.textContent = '';
  document.title = `@${handle} · lana`;
  try {
    const p = await fetchProfile(handle);
    if (mine !== seq) return;
    fill(p);
    el.body.dataset.state = 'ready';
  } catch (e) {
    if (mine !== seq) return;
    if (e instanceof ApiError && e.status === 404) {
      el.body.dataset.state = 'missing';
    } else {
      el.body.dataset.state = 'error';
      el.since.textContent = e instanceof ApiError ? e.message : 'Couldn’t load this profile';
    }
  }
}

const fmt = (n: number) => n.toLocaleString('en-US');

function fill(p: Profile) {
  el.handle.textContent = `@${p.handle}`;
  el.since.textContent = `listening since ${new Date(p.since).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`;
  const ranks = [p.rankAll && `#${p.rankAll} all-time`, p.rankWeek && `#${p.rankWeek} this week`].filter(Boolean);
  el.ranks.textContent = ranks.join(' · ');
  el.best.textContent = p.games ? fmt(p.best) : '–';
  el.avg.textContent = p.games ? fmt(p.average) : '–';
  el.games.textContent = fmt(p.games);
  el.perfect.textContent = fmt(p.perfects);

  // The record label: the song they know best.
  const labelSong = p.bestGuess && SONG_BY_ID.get(p.bestGuess.songId);
  if (labelSong) {
    el.label.style.backgroundColor = labelSong.cover.color;
    void ensureCover(labelSong).then((img) => {
      if (current !== p.handle) return;
      placeCover(el.label, img, labelSong);
    });
  }

  el.high.hidden = !p.bestGuess || !p.worstGuess || p.games === 0;
  if (p.bestGuess) guessCard(el.bestGuess, p.bestGuess);
  if (p.worstGuess) guessCard(el.worstGuess, p.worstGuess);

  el.list.replaceChildren(...p.history.map(gameRow));
  el.body.classList.toggle('no-games', p.history.length === 0);
}

function guessCard(card: HTMLElement, g: ProfileGuess) {
  const song = SONG_BY_ID.get(g.songId);
  const slot = card.querySelector<HTMLElement>('.cover-slot')!;
  card.querySelector('b')!.textContent = song?.title ?? 'A song';
  card.querySelector('small')!.textContent = roundVerdict(semitonesToRatio(g.st));
  card.querySelector('.prof-guess-pct')!.textContent = `${g.pct.toFixed(1)}%`;
  if (song) {
    placeCover(slot, undefined, song);
    void ensureCover(song).then((img) => placeCover(slot, img, song));
  }
}

function when(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const day = (x: Date) => Math.floor((x.getTime() - x.getTimezoneOffset() * 60000) / 86400000);
  const diff = day(today) - day(d);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

function gameRow(g: Profile['history'][number], i: number) {
  const li = document.createElement('li');
  li.className = 'prof-game';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('aria-expanded', 'false');
  const id = `prof-game-${i}`;
  btn.setAttribute('aria-controls', id);
  const date = document.createElement('span');
  date.className = 'pg-date';
  date.textContent = when(g.at);
  const covers = document.createElement('span');
  covers.className = 'pg-covers';
  covers.setAttribute('aria-hidden', 'true');
  for (const r of g.rounds) {
    const song = SONG_BY_ID.get(r.songId);
    const dot = document.createElement('i');
    if (song) dot.style.backgroundColor = song.cover.color;
    covers.appendChild(dot);
  }
  const score = document.createElement('span');
  score.className = 'pg-score';
  score.textContent = fmt(g.total);
  const grade = document.createElement('span');
  grade.className = 'pg-grade';
  grade.dataset.grade = gameGrade(g.total);
  grade.textContent = gameGrade(g.total);
  btn.append(date, covers, score, grade);

  const rounds = document.createElement('ol');
  rounds.className = 'pg-rounds';
  rounds.id = id;
  rounds.hidden = true;
  let filled = false;
  btn.addEventListener('click', () => {
    const open = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', String(open));
    rounds.hidden = !open;
    if (open && !filled) {
      filled = true;
      rounds.replaceChildren(...g.rounds.map(roundRow));
    }
  });
  li.append(btn, rounds);
  return li;
}

function roundRow(r: ProfileGuess) {
  const song = SONG_BY_ID.get(r.songId);
  const li = document.createElement('li');
  const slot = document.createElement('div');
  slot.className = 'cover-slot';
  if (song) {
    placeCover(slot, undefined, song);
    void ensureCover(song).then((img) => placeCover(slot, img, song));
  }
  const t = document.createElement('span');
  t.className = 'pr-title';
  t.textContent = song?.title ?? 'A song';
  const grade = document.createElement('span');
  grade.className = 'pr-grade';
  grade.textContent = roundGrade(semitonesToRatio(r.st));
  const pct = document.createElement('span');
  pct.className = 'pr-pct';
  pct.textContent = `${r.pct.toFixed(1)}%`;
  li.append(slot, t, grade, pct);
  return li;
}

// ───────────────────────── share

let toastTimer = 0;
function toast(text: string) {
  el.toast.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.toast.textContent = ''), 2200);
}

el.share.addEventListener('click', async () => {
  if (!current) return;
  const url = `${location.origin}/@${current}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title: `@${current} on lana`, url });
      return;
    } catch {
      /* cancelled */
      return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied');
  } catch {
    toast(url);
  }
});

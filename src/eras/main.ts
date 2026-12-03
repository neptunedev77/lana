/**
 * A preview-only page: ten designs for the top of the results page (score, era, next era).
 * Pick one, then it goes into the real results screen and this page is removed.
 */
import '@fontsource-variable/fraunces/full.css';
import '@fontsource/literata/500.css';
import '@fontsource/literata/600.css';
import '@fontsource/ibm-plex-mono/latin-700.css';
import '../styles/tokens.css';
import './eras.css';
import { RANKS } from '../../shared/scoring.ts';

/** Lowest era first. */
const ERAS = [...RANKS].reverse().map(([min, title]) => ({ min, title }));

interface Era {
  score: number;
  title: string;
  index: number; // 0 = Sad Girl … 6 = Born to Die
  next: { title: string; points: number } | null;
  /** How far through this era (0–1), toward the next. */
  within: number;
  /** The score as a share of the whole ladder, 0–1. */
  overall: number;
}

function eraOf(score: number): Era {
  let index = 0;
  ERAS.forEach((e, i) => {
    if (score >= e.min) index = i;
  });
  const cur = ERAS[index];
  const nxt = ERAS[index + 1];
  const top = nxt ? nxt.min : 5000;
  return {
    score,
    title: cur.title,
    index,
    next: nxt ? { title: nxt.title, points: nxt.min - score } : null,
    within: top > cur.min ? (score - cur.min) / (top - cur.min) : 1,
    overall: score / 5000,
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const nextLine = (e: Era, to = 'to') => (e.next ? `${e.next.points} points ${to} ${esc(e.next.title)}` : 'the highest era there is');
const score = (e: Era) => `<p class="s-label">your score</p><p class="s-total">${e.score}<small>/5000</small></p>`;

interface Design {
  name: string;
  note: string;
  render: (e: Era) => string;
}

const designs: Design[] = [
  {
    name: 'Sleeve sticker',
    note: 'The era is a round sticker slapped on the record sleeve, tilted, overlapping the score.',
    render: (e) => `
      <div class="d-sticker">
        ${score(e)}
        <div class="sticker" style="--tilt:${-6 + e.index * 2}deg">
          <span class="sticker-k">your era</span>
          <span class="sticker-t">${esc(e.title)}</span>
        </div>
      </div>
      <p class="d-foot">${nextLine(e)}</p>`,
  },
  {
    name: 'Tracklist',
    note: 'The eras as a back-cover tracklist. Yours is playing; the next one says how far it is.',
    render: (e) => {
      const from = Math.max(0, Math.min(e.index - 1, ERAS.length - 3));
      const rows = ERAS.slice(from, from + 3)
        .map((r, k) => {
          const i = from + k;
          const state = i === e.index ? 'now' : i < e.index ? 'past' : 'ahead';
          const right = i === e.index ? '<span class="tl-eq" aria-hidden="true"><i></i><i></i><i></i></span>' : i === e.index + 1 && e.next ? `${e.next.points} pts` : i < e.index ? '✓' : `${r.min}`;
          return `<li class="${state}"><span class="tl-n">${String(i + 1).padStart(2, '0')}</span><span class="tl-t">${esc(r.title)}</span><span class="tl-r">${right}</span></li>`;
        })
        .reverse()
        .join('');
      return `${score(e)}<p class="tl-head">side B · your era</p><ol class="tracklist">${rows}</ol>`;
    },
  },
  {
    name: 'Brass line',
    note: 'Seven stops on a thin brass line, lit up to where you are. The era name sits under your stop.',
    render: (e) => {
      const stops = ERAS.map((_, i) => `<span class="bl-stop ${i <= e.index ? 'lit' : ''} ${i === e.index ? 'here' : ''}" style="left:${(i / (ERAS.length - 1)) * 100}%"></span>`).join('');
      const pos = ((e.index + (e.next ? e.within : 0)) / (ERAS.length - 1)) * 100;
      return `${score(e)}
        <div class="brassline">
          <div class="bl-track"><span class="bl-fill" style="width:${pos}%"></span>${stops}</div>
          <div class="bl-ends"><span>Sad Girl</span><span>Born to Die</span></div>
        </div>
        <p class="bl-era"><em>${esc(e.title)}</em> era</p>
        <p class="d-foot">${nextLine(e)}</p>`;
    },
  },
  {
    name: 'Record label',
    note: 'A small spinning record, the era printed around its label. The score sits beside it.',
    render: (e) => `
      <div class="d-label">
        <div class="rec" aria-hidden="true">
          <svg viewBox="0 0 200 200">
            <defs><path id="arc-${e.index}" d="M100,100 m-58,0 a58,58 0 1,1 116,0 a58,58 0 1,1 -116,0" /></defs>
            <circle cx="100" cy="100" r="98" class="rec-vinyl" />
            <circle cx="100" cy="100" r="84" class="rec-groove" /><circle cx="100" cy="100" r="76" class="rec-groove" />
            <circle cx="100" cy="100" r="68" class="rec-label" />
            <text class="rec-text"><textPath href="#arc-${e.index}" textLength="356" lengthAdjust="spacing">${esc(e.title.toUpperCase())} · YOUR ERA ·</textPath></text>
            <circle cx="100" cy="100" r="5" class="rec-hole" />
          </svg>
        </div>
        <div class="dl-side">
          ${score(e)}
          <p class="dl-era">${esc(e.title)}</p>
          <p class="d-foot left">${nextLine(e)}</p>
        </div>
      </div>`,
  },
  {
    name: 'Ticket stub',
    note: 'A concert ticket for your era, with a torn-off stub for the next one.',
    render: (e) => `
      ${score(e)}
      <div class="ticket">
        <div class="tk-main">
          <span class="tk-k">admit one · your era</span>
          <span class="tk-t">${esc(e.title)}</span>
        </div>
        <div class="tk-stub">
          ${e.next ? `<span class="tk-k">next</span><span class="tk-n">${e.next.points}</span><span class="tk-k">pts</span>` : '<span class="tk-k">sold</span><span class="tk-n">out</span>'}
        </div>
      </div>`,
  },
  {
    name: 'Neon',
    note: 'The era glows like a sign in a motel window, with a slow flicker.',
    render: (e) => `
      ${score(e)}
      <p class="neon-k">now showing</p>
      <p class="neon">${esc(e.title)}</p>
      <p class="d-foot">${nextLine(e)}</p>`,
  },
  {
    name: 'Liner notes',
    note: 'Typed like the credits inside a record sleeve. Plain, a little nerdy.',
    render: (e) => `
      <div class="liner">
        <p><span>score</span><i></i><b>${e.score} / 5000</b></p>
        <p class="hl"><span>era</span><i></i><b>${esc(e.title)}</b></p>
        <p><span>next</span><i></i><b>${e.next ? `${esc(e.next.title)}, in ${e.next.points}` : '—'}</b></p>
      </div>`,
  },
  {
    name: 'One sentence',
    note: 'No labels, just a line you could tweet: the era is the headline, the score is the footnote.',
    render: (e) => `
      <p class="sent-score">${e.score} <small>/ 5000</small></p>
      <p class="sentence">you're in your<br /><em>${esc(e.title)}</em><br />era</p>
      <p class="d-foot">${nextLine(e, 'from')}</p>`,
  },
  {
    name: 'Circled in pen',
    note: 'Someone circled your era in a notebook and scribbled a note beside it.',
    render: (e) => `
      ${score(e)}
      <div class="pen">
        <span class="pen-note">your era ↓</span>
        <span class="pen-t">${esc(e.title)}
          <svg class="pen-ring" viewBox="0 0 300 80" preserveAspectRatio="none" aria-hidden="true"><path d="M150 8 C 60 6, 8 22, 10 42 C 12 66, 90 76, 160 73 C 236 70, 294 58, 290 36 C 286 14, 220 4, 128 10" /></svg>
        </span>
        ${e.next ? `<span class="pen-next">${e.next.points} more for ${esc(e.next.title)} →</span>` : '<span class="pen-next">top of the list ✓</span>'}
      </div>`,
  },
  {
    name: 'Pitch fader',
    note: 'Ties to the game: a fader with the eras as tick marks, the handle sitting at your score.',
    render: (e) => {
      const ticks = ERAS.map((r, i) => `<span class="pf-tick ${i === e.index ? 'here' : ''}" style="left:${(r.min / 5000) * 100}%"></span>`).join('');
      return `${score(e)}
        <div class="pf">
          <span class="pf-flag" style="left:${e.overall * 100}%">${esc(e.title)}</span>
          <div class="pf-track">${ticks}<span class="pf-handle" style="left:${e.overall * 100}%"></span></div>
          ${e.next ? `<span class="pf-next" style="left:${(ERAS[e.index + 1].min / 5000) * 100}%">${esc(e.next.title)}</span>` : ''}
        </div>
        <p class="d-foot">${nextLine(e)}</p>`;
    },
  },
];

const grid = document.getElementById('grid')!;
const input = document.getElementById('score') as HTMLInputElement;
const out = document.getElementById('score-out')!;

grid.innerHTML = designs
  .map(
    (d, i) => `
    <article class="opt">
      <header><span class="num">${i + 1}</span><div><h2>${d.name}</h2><p>${d.note}</p></div></header>
      <div class="stage"><div class="stage-in" data-i="${i}"></div></div>
    </article>`,
  )
  .join('');
const stages = [...grid.querySelectorAll<HTMLElement>('.stage-in')];

function draw() {
  const e = eraOf(Number(input.value));
  out.textContent = String(e.score);
  stages.forEach((s, i) => (s.innerHTML = designs[i].render(e)));
}
input.addEventListener('input', draw);
draw();

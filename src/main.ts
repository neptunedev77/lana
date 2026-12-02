/**
 * Boot + game flow. An explicit, guarded state machine (spec §12):
 *   home → loading → intro → playing → revealing → result → … → final
 * One requestAnimationFrame loop drives every visual; input handlers only write state.
 */
import '@fontsource-variable/fraunces/full.css';
import '@fontsource/literata/500.css';
import '@fontsource/literata/600.css';
import './styles/tokens.css';
import './styles/base.css';

import { accuracy, isPerfect, points, rankTitle, ROUND_SECONDS, ROUNDS, speedDetail } from '../shared/scoring.ts';
import type { RoundResult, Song } from '../shared/types.ts';
import { newGame } from './api/client.ts';
import { engine } from './audio/engine.ts';
import { sourceFor } from './audio/sources.ts';
import { bindFader, renderFader } from './input/fader.ts';
import { bindKeyboard } from './input/keyboard.ts';
import { Speed } from './input/speed.ts';
import { bindSpin } from './input/spin.ts';
import { type CoverImage, ensureCover } from './render/covers.ts';
import { recapBlob, renderRecap } from './render/recap.ts';
import { Scene } from './render/scene.ts';
import { Turntable } from './render/turntable.ts';
import { HOME_SONG, local, SONG_BY_ID, store } from './state.ts';

type Phase = 'home' | 'loading' | 'intro' | 'playing' | 'revealing' | 'result' | 'final';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ───────────────────────── elements
const screens = { home: $('home'), game: $('game'), final: $('final') };
const ui = {
  play: $<HTMLButtonElement>('play'),
  homeBest: $('home-best'),
  homeHint: $('home-hint'),
  dots: [...$('dots').children] as HTMLElement[],
  timer: $('timer'),
  total: $('total'),
  fader: $('fader'),
  handle: $('fader-handle'),
  lock: $<HTMLButtonElement>('lock'),
  introRound: $('intro-round'),
  introBadge: $('intro-badge'),
  introMode: $('intro-mode'),
  introTitle: $('intro-title'),
  intro: $('intro'),
  ringFill: $('ring-fill'),
  ringPct: $('ring-pct'),
  perfect: $('perfect'),
  detail: $('detail'),
  points: $('points'),
  resultCover: $('result-cover'),
  resultTitle: $('result-title'),
  resultAlbum: $('result-album'),
  resultApple: $<HTMLAnchorElement>('result-apple'),
  next: $<HTMLButtonElement>('next'),
  cont: $('continue'),
  contBtn: $<HTMLButtonElement>('continue-btn'),
  finalTotal: $('final-total'),
  finalRank: $('final-rank'),
  finalList: $('final-list'),
  finalStatus: $('final-status'),
  recapPreview: $<HTMLCanvasElement>('recap-preview'),
  save: $<HTMLButtonElement>('save'),
  share: $<HTMLButtonElement>('share'),
  saveHint: $('save-hint'),
  again: $<HTMLButtonElement>('again'),
  homeBtn: $<HTMLButtonElement>('home-btn'),
  how: $('how'),
};

// ───────────────────────── render objects
const scene = new Scene($<HTMLCanvasElement>('scene'));
const tableCanvas = document.createElement('canvas');
tableCanvas.setAttribute('aria-hidden', 'true');
const table = new Turntable(tableCanvas);
const speed = new Speed();

// ───────────────────────── state
let phase: Phase = 'home';
let roundIdx = 0;
let roundStartedAt = 0; // performance.now() when the timer started
let pausedAt = 0; // > 0 while paused
let lockedAt = 0;
let revealFrom = 1;
let revealStart = 0;
let total = 0;
let buffers: (Promise<AudioBuffer> | null)[] = [];
let covers: CoverImage[] = [];
let swaps: { round: number; songId: string }[] = [];
let recapCanvas: HTMLCanvasElement | null = null;
let recapFile: File | null = null;
let gameSeq = 0; // invalidates async work of an abandoned game
const tweens = new Set<(now: number) => boolean>();

const ALLOWED: Record<Phase, Phase[]> = {
  home: ['loading'],
  loading: ['intro', 'home'],
  intro: ['playing'],
  playing: ['revealing'],
  revealing: ['result'],
  result: ['intro', 'final'],
  final: ['loading', 'home'],
};

function go(next: Phase): boolean {
  if (!ALLOWED[phase].includes(next)) return false;
  phase = next;
  const screen = next === 'home' || next === 'loading' ? 'home' : next === 'final' ? 'final' : 'game';
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('active', k === screen);
  screens.game.dataset.phase = next;
  const slot = document.querySelector(screen === 'home' ? '.slot-home' : '.slot-game');
  if (slot && tableCanvas.parentElement !== slot && screen !== 'final') slot.appendChild(tableCanvas);
  return true;
}

// ───────────────────────── speed → audio + visuals
speed.onChange = () => {
  engine.setRatio(speed.ratio);
};
bindFader(ui.fader, ui.handle, speed);
bindSpin(tableCanvas, table, speed);
bindKeyboard(speed, () => lockIn());

// ───────────────────────── home
function renderHome() {
  const best = local.best;
  ui.homeBest.innerHTML = best > 0 ? `personal best <strong>${best}</strong>` : 'listen closely';
  table.cat.setMood('idle');
}

ui.play.addEventListener('click', () => startGame());
$('how-open').addEventListener('click', () => (ui.how.hidden = false));
$('how-close').addEventListener('click', () => (ui.how.hidden = true));
ui.how.addEventListener('click', (e) => {
  if (e.target === ui.how) ui.how.hidden = true;
});
tableCanvas.addEventListener('click', (e) => {
  if (phase !== 'home') return;
  const r = tableCanvas.getBoundingClientRect();
  const { w, h } = table.geo;
  // Tap the cat → slow blink.
  if (e.clientX - r.left < w * 0.3 && e.clientY - r.top > h * 0.7) table.cat.poke();
});
$<HTMLCanvasElement>('scene').addEventListener('click', (e) => {
  if (phase === 'home') scene.flareAt(e.clientX, e.clientY);
});

// ───────────────────────── game start + preloading
async function startGame() {
  if (phase !== 'home' && phase !== 'final') return;
  engine.unlock(); // inside the tap (spec §7.1)
  if (!go('loading')) return;
  const seq = ++gameSeq;
  ui.play.disabled = true;
  ui.homeHint.textContent = '';
  table.loading = true;
  total = 0;
  swaps = [];
  const spec = await newGame(local.recentSongs);
  if (seq !== gameSeq) return;
  const songs = spec.rounds.map((r) => SONG_BY_ID.get(r.songId)!);
  store.game = { spec, songs, results: [], round: 0 };
  buffers = new Array(ROUNDS).fill(null);
  // Preload all five covers (decided within 1.5s each, never swapped later).
  const coverPromises = songs.map((s) => ensureCover(s));
  preload(0);
  preload(1);
  try {
    await buffers[0];
    covers[0] = await coverPromises[0];
  } catch (e) {
    console.error(e);
    table.loading = false;
    ui.play.disabled = false;
    ui.homeHint.textContent = 'The record player needs a connection. Try again.';
    go('home');
    return;
  }
  void Promise.all(coverPromises).then((c) => {
    if (seq === gameSeq) covers = c;
  });
  if (seq !== gameSeq) return;
  table.loading = false;
  ui.play.disabled = false;
  startRound(0);
}

/** Load round i's audio. On failure, swap in a spare song without the player noticing (spec §7.4). */
function preload(i: number) {
  const game = store.game;
  if (!game || i >= ROUNDS || buffers[i]) return;
  const ctl = new AbortController();
  const attempt = async (): Promise<AudioBuffer> => {
    for (;;) {
      try {
        return await sourceFor(game.songs[i]).load(ctl.signal);
      } catch (e) {
        const spare = game.spec.spares.shift();
        if (!spare) throw e;
        console.warn(`Round ${i + 1}: ${game.songs[i].id} failed, using spare ${spare}`);
        const song = SONG_BY_ID.get(spare)!;
        game.songs[i] = song;
        game.spec.rounds[i] = { ...game.spec.rounds[i], songId: spare };
        swaps.push({ round: i, songId: spare });
        covers[i] = await ensureCover(song);
      }
    }
  };
  buffers[i] = attempt();
  buffers[i]!.catch(() => {});
}

// ───────────────────────── rounds
async function startRound(i: number) {
  const game = store.game!;
  if (!go('intro')) return;
  roundIdx = i;
  game.round = i;
  const r = game.spec.rounds[i];
  const song = game.songs[i];
  covers[i] = await ensureCover(song);
  table.setLabel(covers[i]); // pre-rendered before the round is visible (spec §8.5)
  speed.enabled = false;
  speed.reset(r.startOffset, r.mode);
  table.visualRatio = speed.ratio * r.hiddenFactor;
  table.wobble = 0;
  table.cat.setMood('listening');
  ui.dots.forEach((d, k) => {
    d.classList.toggle('done', k < i);
    d.classList.toggle('current', k === i);
  });
  ui.timer.textContent = String(ROUND_SECONDS);
  ui.timer.classList.remove('low');
  ui.total.textContent = String(total);
  ui.lock.disabled = true;
  ui.introRound.textContent = `Round ${i + 1} / ${ROUNDS}`;
  ui.introBadge.textContent = r.mode === 'vinyl' ? 'VINYL' : 'TEMPO';
  ui.introBadge.classList.toggle('tempo', r.mode === 'tempo');
  ui.introMode.textContent = r.mode === 'vinyl' ? 'pitch follows speed' : 'pitch stays, only tempo changes';
  ui.introTitle.textContent = song.title;
  ui.fader.setAttribute('aria-disabled', 'true');

  const skip = new Promise<void>((res) => {
    const t = setTimeout(res, 1200);
    ui.intro.addEventListener(
      'pointerdown',
      () => {
        clearTimeout(t);
        res();
      },
      { once: true },
    );
  });
  preload(i);
  const [buffer] = await Promise.all([buffers[i]!, skip]);
  if (phase !== 'intro' || roundIdx !== i) return;
  go('playing');
  await engine.start(buffer, r.mode, speed.ratio);
  speed.enabled = true;
  ui.lock.disabled = false;
  ui.fader.removeAttribute('aria-disabled');
  roundStartedAt = performance.now();
  pausedAt = 0;
  watchdog.last = engine.ctx?.currentTime ?? 0;
  watchdog.stuckFor = 0;
  preload(i + 2);
}

function elapsedMs(now = performance.now()) {
  return (pausedAt || now) - roundStartedAt;
}

function lockIn() {
  if (phase !== 'playing' || pausedAt) return;
  const game = store.game!;
  speed.enabled = false;
  ui.lock.disabled = true;
  ui.fader.setAttribute('aria-disabled', 'true');
  const finalRatio = speed.ratio;
  const r = game.spec.rounds[roundIdx];
  const pct = accuracy(finalRatio);
  const result: RoundResult = {
    songId: r.songId,
    mode: r.mode,
    startOffset: r.startOffset,
    finalRatio,
    durationMs: Math.round(Math.min(elapsedMs(), ROUND_SECONDS * 1000)),
    pct,
    points: points(finalRatio),
  };
  game.results[roundIdx] = result;
  total += result.points;
  go('revealing');
  engine.setRatio(finalRatio);
  lockedAt = performance.now();
  revealFrom = finalRatio;
  revealStart = 0;
  // Hold the guess for 300ms, then glide to the true speed over 1.5s.
  setTimeout(() => {
    if (phase !== 'revealing') return;
    engine.glideToTrue(finalRatio, 1.5);
    revealStart = performance.now();
    setTimeout(() => showResult(result), 1500);
  }, 300);
}

function showResult(res: RoundResult) {
  if (!go('result')) return;
  const game = store.game!;
  const song = game.songs[roundIdx];
  const perfect = isPerfect(res.finalRatio);
  ui.perfect.classList.toggle('on', perfect);
  ui.detail.textContent = perfect ? 'Right on the groove' : `You were ${speedDetail(res.finalRatio)}`;
  ui.resultTitle.textContent = song.title;
  ui.resultAlbum.textContent = `${song.album} · ${song.year}`;
  ui.resultApple.href = song.trackViewUrl;
  placeCover(ui.resultCover, covers[roundIdx], song);
  ui.next.textContent = roundIdx < ROUNDS - 1 ? 'Next round' : 'See results';
  ui.total.textContent = String(total);
  ui.dots[roundIdx].classList.add('done');
  table.cat.setMood(res.pct >= 90 ? 'happy' : res.pct >= 60 ? 'meh' : 'sad');
  const C = 276.46;
  countUp(800, (t) => {
    ui.ringPct.textContent = `${(res.pct * t).toFixed(1)}%`;
    ui.ringFill.style.strokeDashoffset = String(C * (1 - (res.pct / 100) * t));
    ui.points.textContent = String(Math.round(res.points * t));
  });
  ui.next.focus({ preventScroll: true });
}

ui.lock.addEventListener('click', () => lockIn());
ui.next.addEventListener('click', () => {
  if (phase !== 'result') return;
  engine.stop(0.25);
  if (roundIdx < ROUNDS - 1) void startRound(roundIdx + 1);
  else void showFinal();
});

// ───────────────────────── final
async function showFinal() {
  const game = store.game!;
  if (!go('final')) return;
  table.cat.setMood('idle');
  const isBest = local.recordGame(game.results, total);
  ui.finalRank.textContent = rankTitle(total);
  countUp(1200, (t) => (ui.finalTotal.textContent = String(Math.round(total * t))));
  ui.finalStatus.textContent = isBest ? 'A new personal best · Guest game – not on the leaderboard' : 'Guest game – not on the leaderboard';
  // Per-round list (built once per game; the list is the only dynamic DOM here).
  ui.finalList.replaceChildren(
    ...game.results.map((r, i) => {
      const li = document.createElement('li');
      const cs = document.createElement('div');
      cs.className = 'cover-slot';
      placeCover(cs, covers[i], game.songs[i]);
      const t = document.createElement('div');
      t.className = 't';
      const title = document.createElement('span');
      title.textContent = game.songs[i].title;
      t.appendChild(title);
      const a = document.createElement('a');
      a.href = game.songs[i].trackViewUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'Listen on Apple Music';
      t.appendChild(a);
      const p = document.createElement('span');
      p.className = 'p';
      p.textContent = `${r.pct.toFixed(1)}%`;
      li.append(cs, t, p);
      return li;
    }),
  );
  const prev = ui.recapPreview.getContext('2d')!;
  prev.fillStyle = '#2E2126';
  prev.fillRect(0, 0, ui.recapPreview.width, ui.recapPreview.height);
  recapCanvas = await renderRecap({ name: 'Your recap', total, results: game.results, songs: game.songs, covers });
  prev.drawImage(recapCanvas, 0, 0, ui.recapPreview.width, ui.recapPreview.height);
  const blob = await recapBlob(recapCanvas);
  recapFile = new File([blob], 'lana-recap.png', { type: 'image/png' });
  ui.share.hidden = !(navigator.canShare && navigator.canShare({ files: [recapFile] }));
}

ui.save.addEventListener('click', async () => {
  if (!recapFile) return;
  const isMobile = matchMedia('(pointer: coarse)').matches;
  if (isMobile && navigator.canShare?.({ files: [recapFile] })) {
    try {
      await navigator.share({ files: [recapFile] });
      return;
    } catch {
      /* cancelled */
    }
  }
  const url = URL.createObjectURL(recapFile);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'lana-recap.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  if (/iP(hone|ad|od)/.test(navigator.userAgent)) ui.saveHint.hidden = false;
});
ui.share.addEventListener('click', async () => {
  if (!recapFile) return;
  try {
    await navigator.share({ files: [recapFile], text: `I scored ${total} on lana — lana.bleedcode.space` });
  } catch {
    /* cancelled */
  }
});
ui.again.addEventListener('click', () => startGame());
ui.homeBtn.addEventListener('click', () => {
  if (go('home')) {
    table.setLabel(homeCover);
    table.visualRatio = 1;
    renderHome();
  }
});

function placeCover(slot: HTMLElement, img: CoverImage | undefined, song: Song) {
  slot.style.backgroundColor = song.cover.color;
  slot.replaceChildren();
  if (!img) return;
  if (img instanceof HTMLImageElement) {
    const el = new Image();
    el.src = img.src; // already decoded and cached: same image as the record label
    el.alt = '';
    slot.appendChild(el);
  } else {
    const c = document.createElement('canvas');
    c.width = c.height = 160;
    c.getContext('2d')!.drawImage(img, 0, 0, 160, 160);
    slot.appendChild(c);
  }
}

function countUp(ms: number, apply: (t: number) => void) {
  const start = performance.now();
  if (reducedMotion.matches) {
    apply(1);
    return;
  }
  tweens.add((now) => {
    const t = Math.min(1, (now - start) / ms);
    apply(1 - (1 - t) ** 3); // ease-out
    return t < 1;
  });
}

// ───────────────────────── robustness: visibility + watchdog (spec §7.6)
const watchdog = { last: 0, stuckFor: 0 };
const AUDIO_PHASES: Phase[] = ['intro', 'playing', 'revealing', 'result'];

function pauseForInterruption() {
  if (!AUDIO_PHASES.includes(phase)) return;
  if (phase === 'playing' && !pausedAt) pausedAt = performance.now();
  engine.duck(true);
  setTimeout(() => void engine.suspend(), 160);
  ui.cont.hidden = false;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseForInterruption();
  else if (engine.ctx && engine.ctx.state !== 'running' && ui.cont.hidden && AUDIO_PHASES.includes(phase)) ui.cont.hidden = false;
});
ui.contBtn.addEventListener('click', async () => {
  await engine.resume();
  engine.duck(false);
  if (pausedAt) {
    roundStartedAt += performance.now() - pausedAt;
    pausedAt = 0;
  }
  watchdog.stuckFor = 0;
  ui.cont.hidden = true;
});
// Re-resume on any later gesture if the context isn't running.
window.addEventListener('pointerdown', () => {
  if (engine.ctx && engine.ctx.state === 'suspended' && ui.cont.hidden) void engine.resume();
});

// ───────────────────────── the one rAF loop
let lastFrame = performance.now();
function frame(now: number) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const reduced = reducedMotion.matches;
  const game = store.game;

  if (phase === 'playing' && game) {
    const r = game.spec.rounds[roundIdx];
    table.visualRatio = speed.ratio * r.hiddenFactor;
    table.wobble = Math.min(1, Math.abs(speed.relative) / 6);
    if (!pausedAt) {
      const left = Math.max(0, ROUND_SECONDS - elapsedMs(now) / 1000);
      const shown = String(Math.ceil(left));
      if (ui.timer.textContent !== shown) ui.timer.textContent = shown;
      ui.timer.classList.toggle('low', left <= 10);
      if (left <= 0) lockIn(); // auto-lock at 0, no extra penalty
      // Watchdog: audio clock must advance.
      const ct = engine.ctx?.currentTime ?? 0;
      if (ct === watchdog.last) {
        watchdog.stuckFor += dt;
        if (watchdog.stuckFor > 1) {
          void engine.resume();
          if (watchdog.stuckFor > 1.5) pauseForInterruption();
        }
      } else watchdog.stuckFor = 0;
      watchdog.last = ct;
    }
  } else if (phase === 'revealing' && game) {
    const r = game.spec.rounds[roundIdx];
    const t = revealStart ? Math.min(1, (now - revealStart) / 1500) : 0;
    const ratio = revealFrom * (1 / revealFrom) ** t; // log-linear, matches the audio ramp
    table.visualRatio = ratio * r.hiddenFactor;
    table.wobble *= 0.97;
    void lockedAt;
  } else if (phase === 'result' && game) {
    table.visualRatio = game.spec.rounds[roundIdx].hiddenFactor;
  }

  renderFader(ui.fader, ui.handle, speed);
  for (const tw of tweens) if (!tw(now)) tweens.delete(tw);
  scene.frame(dt, now / 1000, reduced);
  table.frame(dt, now / 1000, reduced);
  requestAnimationFrame(frame);
}

// ───────────────────────── boot
let homeCover: CoverImage | null = null;
async function boot() {
  go('home');
  screens.home.classList.add('active');
  screens.game.dataset.phase = 'home';
  document.querySelector('.slot-home')!.appendChild(tableCanvas);
  table.visualRatio = 1;
  renderHome();
  const fontsReady = Promise.all([
    document.fonts.load("700 40px 'Fraunces Variable'"),
    document.fonts.load('600 16px Literata'),
    document.fonts.load('500 16px Literata'),
  ]).catch(() => {});
  // Home record always shows the same fixed cover (Born to Die).
  const coverReady = ensureCover(HOME_SONG).then((c) => {
    homeCover = c;
    table.setLabel(c);
  });
  // Start rendering right away (the app stays at opacity 0): image decoding needs frames to run.
  requestAnimationFrame((t) => {
    lastFrame = t;
    frame(t);
  });
  await Promise.race([Promise.all([fontsReady, coverReady]), new Promise((r) => setTimeout(r, 2000))]);
  requestAnimationFrame(() => document.documentElement.classList.add('ready'));
}

void boot();

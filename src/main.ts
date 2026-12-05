/**
 * Boot + game flow. An explicit, guarded state machine (spec §12):
 *   home → loading → intro → playing → revealing → result → … → final
 * One requestAnimationFrame loop drives every visual; input handlers only write state.
 */
import '@fontsource-variable/fraunces/full.css';
import '@fontsource/literata/500.css';
import '@fontsource/literata/600.css';
import '@fontsource/ibm-plex-mono/latin-700.css';
import './styles/tokens.css';
import './styles/base.css';

import { accuracy, eraPosition, nextRank, points, RANKS, rankTitle, ROUND_SECONDS, ROUNDS, roundGrade, roundVerdict } from '../shared/scoring.ts';
import type { GameSpec, RoundResult, Song } from '../shared/types.ts';
import { fetchCard, localGame, newGame, sendCard } from './api/client.ts';
import { account, ApiError, invite, pending, pendingFrom, type PendingScore, placeOf, submitScore } from './api/account.ts';
import { invalidateBoards, nav, openAuth, openBoard, renderWho } from './screens/account.ts';
import { handleFromPath, renderProfile } from './screens/profile.ts';
import { ACCOUNTS } from './features.ts';
import { type InviteVariant, track, trackGame } from './api/track.ts';
import { engine } from './audio/engine.ts';
import { prefetch, sourceFor } from './audio/sources.ts';
import { bindFader, renderFader } from './input/fader.ts';
import { FADER_RANGE_ST } from '../shared/difficulty.ts';
import { bindKeyboard, STEP as NUDGE_ST } from './input/keyboard.ts';
import { Speed } from './input/speed.ts';
import { type CoverImage, ensureCover, placeCover, warmCovers } from './render/covers.ts';
import { recapBlob, renderRecap } from './render/recap.ts';
import { Scene } from './render/scene.ts';
import { Turntable } from './render/turntable.ts';
import { HOME_SONG, local, SONG_BY_ID, SONGS, store } from './state.ts';

type Phase = 'home' | 'loading' | 'intro' | 'playing' | 'revealing' | 'result' | 'final' | 'profile';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ───────────────────────── elements
const screens = { home: $('home'), game: $('game'), final: $('final'), profile: $('profile') };
const ui = {
  play: $<HTMLButtonElement>('play'),
  homeBest: $('home-best'),
  homeHint: $('home-hint'),
  dots: [...$('dots').children] as HTMLElement[],
  timer: $('timer'),
  timerNum: $('timer-num'),
  playLabel: $('play-label'),
  introSub: $('intro-sub'),
  total: $('total'),
  fader: $('fader'),
  handle: $('fader-handle'),
  lock: $<HTMLButtonElement>('lock'),
  introRound: $('intro-round'),
  chip: $('chip'),
  nowCover: $('now-cover'),
  nowTitle: $('now-title'),
  nowAlbum: $('now-album'),
  bars: [...$('bars').children] as HTMLElement[],
  intro: $('intro'),
  resultCover: $('result-cover'),
  resultRound: $('result-round'),
  resultTitle: $('result-title'),
  resultPct: $('result-pct'),
  grade: $('grade'),
  stamp: $('stamp'),
  detail: $('detail'),
  points: $('points'),
  resultApple: $<HTMLAnchorElement>('result-apple'),
  next: $<HTMLButtonElement>('next'),
  pauseBtn: $<HTMLButtonElement>('pause-btn'),
  pause: $('pause'),
  pauseRound: $('pause-round'),
  pauseSub: $('pause-sub'),
  pauseTime: $('pause-time'),
  pauseTotal: $('pause-total'),
  resume: $<HTMLButtonElement>('resume'),
  restart: $<HTMLButtonElement>('restart'),
  quit: $<HTMLButtonElement>('quit'),
  finalTotal: $('final-total'),
  finalRank: $('final-rank'),
  finalEra: $('final-era'),
  finalTrack: $('final-track'),
  finalFill: $('final-fill'),
  finalList: $('final-list'),
  finalStatus: $('final-status'),
  finalSignin: $<HTMLButtonElement>('final-signin'),
  finalRetry: $<HTMLButtonElement>('final-retry'),
  recapPreview: $<HTMLCanvasElement>('recap-preview'),
  save: $<HTMLButtonElement>('save'),
  share: $<HTMLButtonElement>('share'),
  saveHint: $('save-hint'),
  again: $<HTMLButtonElement>('again'),
  homeBtn: $<HTMLButtonElement>('home-btn'),
  how: $('how'),
  recapOpenArea: $('recap-open-area'),
  recapModal: $('recap-modal'),
  recapImg: $<HTMLImageElement>('recap-img'),
  recapClose: $<HTMLButtonElement>('recap-close'),
  modalSave: $<HTMLButtonElement>('modal-save'),
  modalPlay: $<HTMLButtonElement>('modal-play'),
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
/** Reveal sub-steps after lock-in: hold the guess → brake → silence → original speed. */
type RevealStep = 'hold' | 'brake' | 'gap' | 'original';
let reveal: { step: RevealStep; at: number; from: number } = { step: 'hold', at: 0, from: 1 };
let roundBuffer: AudioBuffer | null = null;
let roundAudioOffset = 0;
/** ms: guess lingers → brake → the result card is up while the record sits still → original plays. */
const REVEAL = { hold: 250, brake: 420, silence: 1100 };
let total = 0;
let buffers: (Promise<AudioBuffer> | null)[] = [];
let covers: CoverImage[] = [];
let swaps: { round: number; songId: string }[] = [];
let recapCanvas: HTMLCanvasElement | null = null;
let recapFile: File | null = null;
let gameSeq = 0; // invalidates async work of an abandoned game
const tweens = new Set<(now: number) => boolean>();

const ALLOWED: Record<Phase, Phase[]> = {
  home: ['loading', 'profile', 'final'], // final: the results again after a refresh
  loading: ['intro', 'home'],
  intro: ['playing', 'home'],
  playing: ['revealing', 'home'],
  revealing: ['result', 'home'],
  result: ['intro', 'final', 'home'],
  final: ['loading', 'home', 'profile'],
  profile: ['home', 'final', 'loading', 'profile'],
};

function go(next: Phase): boolean {
  if (!ALLOWED[phase].includes(next)) return false;
  phase = next;
  const screen = next === 'home' || next === 'loading' ? 'home' : next === 'final' || next === 'profile' ? next : 'game';
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('active', k === screen);
  screens.game.dataset.phase = next;
  if (next !== 'final') ui.recapModal.hidden = true;
  const slot = document.querySelector(screen === 'home' ? '.slot-home' : '.slot-game');
  if (slot && tableCanvas.parentElement !== slot && screen !== 'final' && screen !== 'profile') slot.appendChild(tableCanvas);
  return true;
}

// ───────────────────────── speed → audio + visuals
speed.onChange = () => {
  engine.setRatio(speed.ratio);
  // Only the player moves the speed while a round is playing (fader, arrows or keys).
  if (phase === 'playing' && roundIdx === 0 && !funnel.touched) {
    funnel.touched = true;
    track('r1_touch');
  }
};
bindFader(ui.fader, {
  range: FADER_RANGE_ST,
  get: () => speed.relative,
  set: (v) => speed.setRelative(v),
  enabled: () => speed.enabled,
});
bindKeyboard(speed, () => lockIn());
// The small arrows above and below the fader: the same quarter-semitone step as the arrow keys,
// so phones can fine-tune too. The steps line up with the true speed, so 100% is reachable by tapping;
// knowing when to stop is still down to the ear.
for (const [id, dir] of [['nudge-up', 1], ['nudge-down', -1]] as const) {
  $(id).addEventListener('click', () => speed.nudge(dir, NUDGE_ST));
}

// ───────────────────────── results: the era line
/** Seven stops on a brass line, lit up to the player's era; the line fills toward the next one. */
function drawEraLine(total: number) {
  const { index, at } = eraPosition(total);
  const steps = RANKS.length - 1;
  ui.finalTrack.querySelectorAll('.era-stop').forEach((n) => n.remove());
  for (let i = 0; i <= steps; i++) {
    const stop = document.createElement('span');
    stop.className = `era-stop${i <= index ? ' lit' : ''}${i === index ? ' here' : ''}`;
    stop.style.left = `${(i / steps) * 100}%`;
    ui.finalTrack.append(stop);
  }
  ui.finalFill.style.width = '0%';
  requestAnimationFrame(() => requestAnimationFrame(() => (ui.finalFill.style.width = `${at * 100}%`)));
  const next = nextRank(total);
  ui.finalEra.textContent = next ? `${next.points} points to ${next.title}` : 'the highest era there is';
}

// ───────────────────────── home
function renderHome() {
  // Signed in, the account's best (it includes the guest games it took over); as a guest, this device's.
  // Nobody yet (a first visit, or just signed out), no best: an old one left on the device isn't theirs.
  const best = account.player ? account.player.best : account.who ? local.best : 0;
  ui.homeBest.innerHTML = best > 0 ? `your best <strong>${best}</strong> / 5000` : 'five songs · one record · listen closely';
  table.cat.setMood('idle');
  renderWho();
}

$('board-open').addEventListener('click', () => openBoard());
$('final-board').addEventListener('click', () => openBoard());
if (!ACCOUNTS) {
  // The leaderboard is built but not live yet: home says so, results doesn't link to it.
  const b = $<HTMLButtonElement>('board-open');
  b.disabled = true;
  b.classList.add('soon');
  b.innerHTML = 'Leaderboard <span class="soon-tag">soon</span>';
  $('final-board').hidden = true;
}
// A game picked for one player can't be saved by another, so a new sign-in picks a fresh one.
// Only a change of account counts (a guest typing their name keeps the game already loading).
let preparedFor = account.player?.handle ?? null;
account.onChange((p) => {
  if (phase === 'home') renderHome();
  const handle = p?.handle ?? null;
  if (handle === preparedFor) return;
  preparedFor = handle;
  if (phase === 'home' || phase === 'final') prepareNextGame();
});

// Everyone plays as someone: the first Play asks "Who's listening?" (a guest name or an @).
ui.play.addEventListener('click', () => {
  engine.unlock(); // inside the tap, even if a sign-in comes first (iOS)
  if (account.who) startGame();
  else openAuth({ then: () => startGame() });
});
$('how-open').addEventListener('click', () => (ui.how.hidden = false));
$('how-close').addEventListener('click', () => (ui.how.hidden = true));
ui.how.addEventListener('click', (e) => {
  if (e.target === ui.how) ui.how.hidden = true;
});
tableCanvas.addEventListener('click', (e) => {
  if (phase !== 'home') return;
  const r = tableCanvas.getBoundingClientRect();
  const { px, py, pw, ph } = table.geo;
  // Tap the cat (bottom-left corner of the base) → slow blink.
  if (e.clientX - r.left < px + pw * 0.35 && e.clientY - r.top > py + ph * 0.7) table.cat.poke();
});
$<HTMLCanvasElement>('scene').addEventListener('click', (e) => {
  if (phase === 'home') scene.flareAt(e.clientX, e.clientY);
});

// ───────────────────────── game start + preloading
/**
 * The next game is picked ahead of time (on the home screen and on the final screen),
 * and its first songs and covers start downloading, so Play starts almost instantly.
 */
let nextGame: Promise<GameSpec> | null = null;
function prepareNextGame() {
  nextGame = newGame(local.recentSongs).then((spec) => {
    spec.rounds.slice(0, 2).forEach((r) => prefetch(SONG_BY_ID.get(r.songId)!));
    warmCovers(spec.rounds.map((r) => SONG_BY_ID.get(r.songId)!));
    return spec;
  });
  nextGame.catch(() => (nextGame = null));
}

/** Longest wait for round 1's song before Play comes back with "try again". */
const FIRST_ROUND_MS = 30_000;

/** How far this game got into round 1, so each step is counted once (see the admin's "Round 1" card). */
const funnel = { heard: false, touched: false };

/** While round 1's song downloads, Play says so: greyed out with no word looked broken on slow phones. */
function playLoading(on: boolean) {
  ui.play.disabled = on;
  ui.play.classList.toggle('is-loading', on);
  ui.playLabel.textContent = on ? 'Loading the record…' : 'Play';
}

async function startGame() {
  if (phase !== 'home' && phase !== 'final' && phase !== 'profile') return;
  engine.unlock(); // inside the tap (spec §7.1)
  if (!go('loading')) return;
  lastFinal.clear();
  track('play');
  funnel.heard = funnel.touched = false;
  const seq = ++gameSeq;
  playLoading(true);
  ui.homeHint.textContent = '';
  table.loading = true;
  total = 0;
  swaps = [];
  let spec: GameSpec;
  try {
    spec = await (nextGame ?? newGame(local.recentSongs));
  } catch {
    spec = localGame(local.recentSongs);
  }
  nextGame = null;
  if (seq !== gameSeq) return;
  const songs = spec.rounds.map((r) => SONG_BY_ID.get(r.songId)!);
  store.game = { spec, songs, results: [], round: 0 };
  buffers = new Array(ROUNDS).fill(null);
  // Preload all five covers (decided within 1.5s each, never swapped later).
  const coverPromises = songs.map((s) => ensureCover(s));
  preload(0);
  preload(1);
  spec.rounds.slice(2).forEach((r) => prefetch(SONG_BY_ID.get(r.songId)!));
  try {
    // However the download goes, Play never stays greyed out: past this, it's "try again".
    await Promise.race([
      buffers[0],
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('round 1 took too long')), FIRST_ROUND_MS)),
    ]);
    covers[0] = await coverPromises[0];
  } catch (e) {
    console.error(e);
    track('audio_error');
    table.loading = false;
    playLoading(false);
    ui.homeHint.textContent = 'The record player needs a connection. Try again.';
    go('home');
    return;
  }
  void Promise.all(coverPromises).then((c) => {
    if (seq === gameSeq) covers = c;
  });
  if (seq !== gameSeq) return;
  table.loading = false;
  playLoading(false);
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
  if (i === 1) track('r2_start');
  const seq = gameSeq;
  roundIdx = i;
  game.round = i;
  const r = game.spec.rounds[i];
  const song = game.songs[i];
  covers[i] = await ensureCover(song);
  if (seq !== gameSeq) return;
  table.setLabel(covers[i]); // pre-rendered before the round is visible (spec §8.5)
  speed.enabled = false;
  speed.reset(r.startOffset);
  table.visualRatio = speed.ratio * r.hiddenFactor;
  table.wobble = 0;
  table.cat.setMood('listening');
  ui.dots.forEach((d, k) => {
    d.classList.toggle('done', k < i);
    d.classList.toggle('current', k === i);
  });
  ui.timerNum.textContent = String(ROUND_SECONDS);
  ui.timer.classList.remove('low');
  ui.total.textContent = String(total);
  ui.lock.disabled = true;
  ui.introRound.textContent = `Round ${i + 1} of ${ROUNDS}`;
  ui.lock.textContent = 'Lock it in';
  ui.chip.classList.remove('on');
  table.armLiftTarget = 0;
  ui.nowTitle.textContent = song.title;
  ui.nowAlbum.textContent = song.album;
  placeCover(ui.nowCover, covers[i], song);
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
  // Past the intro with the song still on its way: say so, so locked controls don't look broken.
  ui.introSub.textContent = 'listen closely';
  ui.intro.classList.remove('is-loading');
  let ready = false;
  void buffers[i]!.then(() => (ready = true), () => {});
  void skip.then(() => {
    if (!ready && phase === 'intro' && roundIdx === i && seq === gameSeq) {
      ui.introSub.textContent = 'loading the song…';
      ui.intro.classList.add('is-loading');
    }
  });
  const [buffer] = await Promise.all([buffers[i]!, skip]);
  if (phase !== 'intro' || roundIdx !== i || seq !== gameSeq) return;
  go('playing');
  roundBuffer = buffer;
  roundAudioOffset = engine.start(buffer, speed.ratio);
  speed.enabled = !paused;
  ui.lock.disabled = false;
  ui.fader.removeAttribute('aria-disabled');
  roundStartedAt = performance.now();
  pausedAt = paused ? roundStartedAt : 0; // the menu was opened during the intro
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
    startOffset: r.startOffset,
    finalRatio,
    durationMs: Math.round(Math.min(elapsedMs(), ROUND_SECONDS * 1000)),
    pct,
    points: points(finalRatio),
  };
  game.results[roundIdx] = result;
  total += result.points;
  if (roundIdx === 0) track('r1_lock');
  go('revealing');
  ui.lock.textContent = 'Locked in';
  engine.setRatio(finalRatio);
  table.cat.setMood('idle');
  const seq = gameSeq;
  const alive = () => phase === 'revealing' && seq === gameSeq;
  const step = (s: RevealStep) => (reveal = { step: s, at: performance.now(), from: finalRatio });
  step('hold');
  // 1. Your guess keeps playing for a moment, so the change never feels sudden.
  setTimeout(() => {
    if (!alive()) return;
    // 2. Vinyl brake: the record slows to a stop and the arm lifts.
    step('brake');
    engine.brake(finalRatio, REVEAL.brake / 1000);
    table.armLiftTarget = 1;
    setTimeout(() => {
      if (!alive()) return;
      // 3. The result card comes up right away; the record stays still for a breath.
      step('gap');
      showResult(result);
      const round = roundIdx;
      setTimeout(() => {
        if (phase !== 'result' || seq !== gameSeq || roundIdx !== round || !roundBuffer) return;
        // 4. Needle drops: the same passage at the original speed.
        step('original');
        table.armLiftTarget = 0;
        ui.chip.classList.add('on');
        engine.start(roundBuffer, 1, roundAudioOffset, 0.35);
      }, REVEAL.silence);
    }, REVEAL.brake);
  }, REVEAL.hold);
}

function showResult(res: RoundResult) {
  if (!go('result')) return;
  const game = store.game!;
  const song = game.songs[roundIdx];
  const grade = roundGrade(res.finalRatio);
  ui.grade.textContent = grade;
  ui.grade.dataset.grade = grade[0];
  ui.detail.textContent = roundVerdict(res.finalRatio);
  ui.resultTitle.textContent = song.title;
  ui.resultRound.textContent = `ROUND ${roundIdx + 1}/${ROUNDS}`;
  placeCover(ui.resultCover, covers[roundIdx], song);
  ui.resultApple.href = song.trackViewUrl;
  // Restart the stamp animation for every round.
  ui.stamp.classList.remove('in');
  void ui.stamp.offsetWidth;
  ui.stamp.classList.add('in');
  ui.next.textContent = roundIdx < ROUNDS - 1 ? 'Next round' : 'See results';
  ui.total.textContent = String(total);
  ui.dots[roundIdx].classList.add('done');
  table.cat.setMood(res.pct >= 90 ? 'happy' : res.pct >= 60 ? 'meh' : 'sad');
  countUp(800, (t) => {
    ui.resultPct.textContent = (res.pct * t).toFixed(1);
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
  const isBest = local.recordGame(game.results, total);
  localBest = isBest;
  const token = game.spec.gameToken;
  submission = token ? pendingFrom(token, game.results) : null;
  if (token) trackGame(token, game.results, account.who);
  ui.finalSignin.hidden = ui.finalRetry.hidden = true;
  inviteCard.hidden = true;
  lastFinal.save({ spec: game.spec, results: game.results, total, best: isBest, status: '', at: Date.now() });
  if (!ACCOUNTS) setStatus('Leaderboard coming soon');
  else if (!token) setStatus('Played offline – not on the leaderboard');
  else if (!account.player) {
    // A guest: the invite to keep their scores after the 2nd game, then every 5 (never after the 1st).
    setStatus('Guest game – not on the leaderboard');
    if (invite.countGame()) void showInvite(total, gameSeq);
    else ui.finalSignin.hidden = false;
  } else void sendScore();
  await renderFinal();
}

/** The results screen for store.game: era, songs, recap. Shared by a finished game and a refresh. */
async function renderFinal() {
  const game = store.game!;
  table.cat.setMood('idle');
  prepareNextGame(); // for "Play again"
  ui.finalRank.textContent = rankTitle(total);
  drawEraLine(total);
  countUp(1200, (t) => (ui.finalTotal.textContent = String(Math.round(total * t))));
  // Share sends a link to this card (/r/<id>); a game made offline has none.
  ui.share.hidden = !(game.spec.gameToken && game.spec.shareId);
  ui.share.textContent = 'Share link';
  // Per-round list (built once per game; the list is the only dynamic DOM here).
  ui.finalList.replaceChildren(
    ...game.results.map((r, i) => {
      const li = document.createElement('li');
      const cs = document.createElement('div');
      cs.className = 'cover-slot';
      placeCover(cs, covers[i], game.songs[i]);
      // The cover links to the song too: on phones the title column is hidden to give the recap room.
      const coverLink = document.createElement('a');
      coverLink.className = 'cover-link';
      coverLink.href = game.songs[i].trackViewUrl;
      coverLink.target = '_blank';
      coverLink.rel = 'noopener';
      coverLink.setAttribute('aria-label', `${game.songs[i].title} on Apple Music`);
      coverLink.appendChild(cs);
      const t = document.createElement('div');
      t.className = 't';
      const title = document.createElement('span');
      title.textContent = game.songs[i].title;
      t.appendChild(title);
      const a = document.createElement('a');
      a.href = game.songs[i].trackViewUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'Apple Music ↗';
      t.appendChild(a);
      const p = document.createElement('span');
      p.className = 'p';
      p.textContent = `${r.pct.toFixed(1)}%`;
      li.append(coverLink, t, p);
      return li;
    }),
  );
  setSongsOpen(false);
  recapCanvas = null;
  await drawRecap();
}

// Phones: the song list opens under the recap on demand.
const songsToggle = $<HTMLButtonElement>('songs-toggle');
function setSongsOpen(open: boolean) {
  songsToggle.setAttribute('aria-expanded', String(open));
  document.querySelector('.final-body')!.classList.toggle('songs-open', open);
}
songsToggle.addEventListener('click', () => setSongsOpen(songsToggle.getAttribute('aria-expanded') !== 'true'));

async function drawRecap() {
  const game = store.game!;
  const seq = ++recapSeq;
  const prev = ui.recapPreview.getContext('2d')!;
  if (!recapCanvas) {
    // A new game: the last game's image must not be opened or saved while this one renders.
    recapFile = null;
    ui.recapModal.hidden = true;
    prev.fillStyle = '#2E2126';
    prev.fillRect(0, 0, ui.recapPreview.width, ui.recapPreview.height);
  }
  const canvas = await renderRecap({ player: account.who ?? { kind: 'guest', name: 'Listener' }, total, results: game.results, songs: game.songs, covers });
  if (seq !== recapSeq) return;
  recapCanvas = canvas;
  prev.clearRect(0, 0, ui.recapPreview.width, ui.recapPreview.height);
  prev.drawImage(recapCanvas, 0, 0, ui.recapPreview.width, ui.recapPreview.height);
  const blob = await recapBlob(recapCanvas);
  if (seq !== recapSeq) return;
  recapFile = new File([blob], 'lana-recap.png', { type: 'image/png' });
  if (ui.recapImg.src.startsWith('blob:')) URL.revokeObjectURL(ui.recapImg.src);
  ui.recapImg.src = URL.createObjectURL(blob);
}

// ───────────────────────── saving the score
let submission: PendingScore | null = null;
let localBest = false;
let recapSeq = 0;

function setStatus(text: string) {
  ui.finalStatus.textContent = localBest && !/best/i.test(text) ? `A new personal best · ${text}` : text;
  lastFinal.update({ status: text });
}

/**
 * The last results, kept for this tab so a refresh lands back on them instead of home.
 * Only what's needed to draw the screen again: the game is already counted, tracked and sent.
 */
interface LastFinal {
  spec: GameSpec;
  results: RoundResult[];
  total: number;
  best: boolean;
  status: string;
  at: number;
}
const lastFinal = {
  KEY: 'lana.lastFinal',
  MAX_AGE: 60 * 60 * 1000,
  save(v: LastFinal) {
    try {
      sessionStorage.setItem(this.KEY, JSON.stringify(v));
    } catch {
      /* private mode */
    }
  },
  update(patch: Partial<LastFinal>) {
    const v = this.get();
    if (v && phase === 'final') this.save({ ...v, ...patch });
  },
  get(): LastFinal | null {
    try {
      const v = JSON.parse(sessionStorage.getItem(this.KEY) ?? 'null') as LastFinal | null;
      return v && Date.now() - v.at < this.MAX_AGE ? v : null;
    } catch {
      return null;
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(this.KEY);
    } catch {
      /* private mode */
    }
  },
};

/** After a refresh on the results: the same screen again, with the status it had. */
async function restoreFinal(v: LastFinal): Promise<boolean> {
  const songs = v.spec.rounds.map((r) => SONG_BY_ID.get(r.songId));
  if (songs.length !== ROUNDS || songs.some((s) => !s) || v.results.length !== ROUNDS) return false;
  store.game = { spec: v.spec, songs: songs as Song[], results: v.results, round: ROUNDS - 1 };
  total = v.total;
  localBest = v.best;
  submission = null;
  covers = await Promise.all((songs as Song[]).map((s) => ensureCover(s)));
  if (phase !== 'home' || !go('final')) return false;
  inviteCard.hidden = ui.finalRetry.hidden = true;
  // A guest can still save it: signing in moves this device's guest games, this one included.
  ui.finalSignin.hidden = !(ACCOUNTS && v.spec.gameToken && !account.player);
  // Refreshed mid-save: that request is gone, and a score that didn't make it goes out with the pending ones.
  setStatus(v.status.startsWith('Saving') ? '' : v.status);
  await renderFinal();
  return true;
}
const ordinal = (n: number | null) => (n === null ? '–' : `#${n}`);

async function sendScore() {
  const sub = submission;
  if (!sub) return;
  ui.finalSignin.hidden = ui.finalRetry.hidden = true;
  setStatus('Saving your score…');
  try {
    const r = await submitScore(sub);
    if (submission !== sub) return;
    submission = null;
    invalidateBoards();
    setStatus(`${r.isBest ? 'Your best yet · ' : ''}${ordinal(r.rankAll)} all-time · ${ordinal(r.rankWeek)} this week`);
  } catch (e) {
    if (submission !== sub) return;
    const err = e instanceof ApiError ? e : new ApiError('server', 'Couldn’t save your score');
    if (err.status === 401) {
      setStatus('Sign in again to save this score');
      ui.finalSignin.hidden = false;
    } else if (err.code === 'offline' || err.code === 'server') {
      setStatus('Couldn’t reach the leaderboard. We’ll keep trying');
      ui.finalRetry.hidden = false;
    } else {
      submission = null;
      setStatus(err.message);
    }
  }
}
ui.finalRetry.addEventListener('click', () => void sendScore());

// Signing in from the results: the server moves this device's guest games, this one included, to the account.
const inviteCard = $('invite');
let inviteVariant: InviteVariant = 'improve';
/**
 * The save invite, with a line about this score: its place on this week's board if that's top 10,
 * else the share of players it beats, else a gentler "watch yourself improve".
 */
async function showInvite(score: number, seq: number) {
  let v: InviteVariant = 'improve';
  let title = 'Keep your scores';
  let sub = 'Watch yourself get better, game by game. Just an email.';
  try {
    const p = await placeOf(score);
    if (p.players && p.rank <= 10) {
      v = 'rank';
      title = `${score} would be #${p.rank} this week`;
      sub = 'Save it to the leaderboard. Just an email.';
    } else if (p.players >= 5 && p.beats >= 30) {
      v = 'beats';
      title = `${score} beats ${p.beats}% of players this week`;
      sub = 'Save it to the leaderboard. Just an email.';
    }
  } catch {
    /* offline or slow: the gentle line */
  }
  if (seq !== gameSeq || phase !== 'final' || account.player) return;
  inviteVariant = v;
  $('invite-title').textContent = title;
  $('invite-sub').textContent = sub;
  inviteCard.hidden = false;
  track('invite_shown', undefined, v);
}
function signInFromResults(from: 'invite' | 'chip') {
  if (from === 'invite') track('invite_yes', undefined, inviteVariant);
  else track('chip_click');
  openAuth({
    start: 'email',
    reason: 'save',
    from,
    then: (signedIn) => {
      if (!signedIn || !account.player) return;
      submission = null;
      inviteCard.hidden = ui.finalSignin.hidden = ui.finalRetry.hidden = true;
      invalidateBoards();
      // Only a new account takes the guest games (and only ones the server could check); an existing one takes none.
      setStatus(account.lastClaimed ? `Saved to @${account.player.handle}` : `Signed in as @${account.player.handle} · guest games only go to new accounts`);
      void drawRecap();
    },
  });
}
ui.finalSignin.addEventListener('click', () => signInFromResults('chip'));
$('invite-yes').addEventListener('click', () => signInFromResults('invite'));
$('invite-no').addEventListener('click', () => {
  track('invite_no');
  inviteCard.hidden = true;
  ui.finalSignin.hidden = false;
});

/** A score that couldn't be sent last time (no connection) goes out on the next visit. */
async function flushPending() {
  const p = pending.get();
  if (!p || !account.player) return;
  try {
    await submitScore(p);
    invalidateBoards();
  } catch {
    /* kept for later, or dropped if the server refused it */
  }
}

async function saveRecap() {
  if (!recapFile) return;
  track('save');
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
}
ui.save.addEventListener('click', () => void saveRecap());
ui.modalSave.addEventListener('click', () => void saveRecap());

// Recap preview → full-size modal over a dimmed background.
function openRecap(open: boolean) {
  if (!open && viewingShared) return showShared(false);
  if (open && !recapFile) return;
  ui.recapModal.hidden = !open;
  if (open) ui.recapClose.focus({ preventScroll: true });
}
ui.recapOpenArea.addEventListener('click', () => openRecap(true));
document.getElementById('recap-view')!.addEventListener('click', () => openRecap(true));
ui.recapClose.addEventListener('click', () => openRecap(false));
ui.recapModal.addEventListener('click', (e) => {
  if (e.target === ui.recapModal || (e.target as HTMLElement).classList.contains('recap-modal-inner')) openRecap(false);
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !ui.recapModal.hidden) openRecap(false);
});
ui.share.addEventListener('click', async () => {
  const game = store.game;
  const id = game?.spec.shareId;
  const token = game?.spec.gameToken;
  if (!game || !id || !token) return;
  track('share');
  // Sent first and not awaited: the share sheet has to open inside the tap (iPhone).
  sendCard(token, game.results, account.who ?? { kind: 'guest', name: 'Listener' });
  const url = `${location.origin}/r/${id}`;
  if (matchMedia('(pointer: coarse)').matches && navigator.share) {
    try {
      await navigator.share({ title: 'lana', text: `I scored ${total} on lana 🕯️ Can you beat it?`, url });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return; // closed the sheet
    }
  }
  ui.share.textContent = (await copyText(url)) ? 'Link copied' : 'Couldn’t copy';
  setTimeout(() => (ui.share.textContent = 'Share link'), 1800);
});

/** Copies text: the Clipboard API, or the old select-and-copy where that's blocked. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    t.setAttribute('readonly', '');
    t.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(t);
    t.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      /* nothing left to try */
    }
    t.remove();
    return ok;
  }
}

// ───────────────────────── a shared card (/r/<id>)
const CARD_PATH = /^\/r\/([A-Za-z0-9_-]{12})\/?$/;
let viewingShared = false;

/** Someone opened a shared link: their card over home, with Play underneath for a game of your own. */
async function openSharedCard(id: string) {
  // The card's frame shows straight away, so the link never seems to land on the wrong page.
  if (ui.recapImg.src.startsWith('blob:')) URL.revokeObjectURL(ui.recapImg.src);
  // A blank frame (a 1×1 transparent image) glows in its place until the card is drawn.
  ui.recapImg.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  ui.recapImg.alt = '';
  ui.recapModal.classList.add('is-loading');
  showShared(true);
  const card = await fetchCard(id);
  const songs = card ? card.rounds.map((r) => SONG_BY_ID.get(r.songId)) : [];
  if (!card || songs.length !== ROUNDS || songs.some((s) => !s)) {
    ui.recapModal.classList.remove('is-loading');
    if (viewingShared) showShared(false);
    return;
  }
  track('card_view');
  const results: RoundResult[] = card.rounds.map((r) => ({
    songId: r.songId,
    startOffset: 0,
    finalRatio: r.finalRatio,
    durationMs: r.durationMs,
    pct: accuracy(r.finalRatio),
    points: points(r.finalRatio),
  }));
  const ready = songs as Song[];
  const cardCovers = await Promise.all(ready.map((s) => ensureCover(s)));
  const canvas = await renderRecap({ player: card.player, total: card.total, results, songs: ready, covers: cardCovers, date: new Date(card.at) });
  if (!viewingShared) return; // closed, or they pressed Play meanwhile
  // Shown as drawn: turning it into an image file first can take seconds on a phone, and nobody saves it here.
  canvas.className = 'shared-card';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${card.player.kind === 'account' ? `@${card.player.handle}` : card.player.name}’s results card`);
  ui.recapImg.hidden = true;
  ui.recapImg.after(canvas);
  ui.recapModal.classList.remove('is-loading');
}
function showShared(on: boolean) {
  viewingShared = on;
  ui.modalSave.hidden = on;
  ui.modalPlay.hidden = !on;
  ui.recapModal.hidden = !on;
  if (!on) {
    ui.recapModal.classList.remove('is-loading');
    ui.recapModal.querySelector('.shared-card')?.remove();
    ui.recapImg.hidden = false;
    ui.recapImg.alt = 'Your recap image';
    if (CARD_PATH.test(location.pathname)) history.replaceState(null, '', '/');
  }
}
ui.modalPlay.addEventListener('click', () => {
  track('card_play');
  showShared(false);
  ui.play.click();
});
ui.again.addEventListener('click', () => {
  track('again');
  void startGame();
});
function goHome() {
  if (go('home')) {
    lastFinal.clear();
    table.setLabel(homeCover);
    table.visualRatio = 1;
    renderHome();
  }
}
ui.homeBtn.addEventListener('click', goHome);

// ───────────────────────── profiles (/@handle)
/** Where Back leaves a profile to: the screen it was opened from. */
let profileReturn: 'home' | 'final' = 'home';
const TITLE = document.title;

function openProfile(handle: string, push = true) {
  if (!ACCOUNTS) return;
  if (phase !== 'home' && phase !== 'final' && phase !== 'profile') return;
  if (phase !== 'profile') profileReturn = phase === 'final' ? 'final' : 'home';
  if (push && handleFromPath() !== handle) history.pushState({ lanaProfile: true }, '', `/@${handle}`);
  go('profile');
  screens.profile.scrollTop = 0;
  void renderProfile(handle);
}

function leaveProfile() {
  document.title = TITLE;
  if (profileReturn === 'final' && go('final')) return;
  goHome();
}

nav.openProfile = (h) => openProfile(h);
$('prof-back').addEventListener('click', () => {
  // Opened inside the app: step back through history. Landed straight on /@x: go to home.
  if (history.state?.lanaProfile) history.back();
  else {
    history.replaceState(null, '', '/');
    leaveProfile();
  }
});
$('prof-home').addEventListener('click', (e) => {
  e.preventDefault();
  history.pushState(null, '', '/');
  profileReturn = 'home';
  leaveProfile();
});
$('prof-play').addEventListener('click', () => {
  engine.unlock();
  history.pushState(null, '', '/');
  document.title = TITLE;
  if (account.who) startGame();
  else openAuth({ then: () => startGame() });
});
window.addEventListener('popstate', () => {
  const h = handleFromPath();
  if (h) openProfile(h, false);
  else if (phase === 'profile') leaveProfile();
});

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

// ───────────────────────── pause menu (button, Esc, or the tab going to the background)
let paused = false;

function openPause(reason: 'user' | 'away' = 'user') {
  if (!AUDIO_PHASES.includes(phase)) return;
  if (!paused) {
    paused = true;
    if (phase === 'playing' && !pausedAt) pausedAt = performance.now();
    speed.enabled = false;
    engine.duck(true);
    setTimeout(() => paused && void engine.suspend(), 160);
  }
  const left = phase === 'playing' || phase === 'intro' ? Math.ceil(Math.max(0, ROUND_SECONDS - elapsedMs() / 1000)) : null;
  ui.pauseRound.textContent = `Round ${roundIdx + 1} of ${ROUNDS}`;
  ui.pauseSub.textContent = reason === 'away' ? 'We paused while you were away.' : 'The clock is stopped. Take your time.';
  ui.pauseTime.textContent = left === null ? '–' : String(phase === 'intro' ? ROUND_SECONDS : left);
  ui.pauseTotal.textContent = String(total);
  ui.pause.hidden = false;
  ui.resume.focus({ preventScroll: true });
}

async function resumeGame() {
  if (!paused) return;
  paused = false;
  ui.pause.hidden = true;
  await engine.resume();
  engine.duck(false);
  if (pausedAt) {
    roundStartedAt += performance.now() - pausedAt;
    pausedAt = 0;
  }
  if (phase === 'playing') speed.enabled = true;
  watchdog.stuckFor = 0;
}

/** Leaves the current game for the home screen. Async work of the old game is ignored (gameSeq). */
function quitGame() {
  paused = false;
  ui.pause.hidden = true;
  gameSeq++;
  speed.enabled = false;
  pausedAt = 0;
  engine.stop(0.15);
  void engine.resume();
  ui.chip.classList.remove('on');
  table.armLiftTarget = 0;
  table.loading = false;
  if (go('home')) {
    table.setLabel(homeCover);
    table.visualRatio = 1;
    renderHome();
  }
  if (!nextGame) prepareNextGame();
}

// Closing the tab mid-game counts as leaving at that round.
window.addEventListener('pagehide', () => {
  if (phase === 'loading' || phase === 'intro' || phase === 'playing' || phase === 'revealing' || phase === 'result') track('leave', roundIdx + 1);
});

function pauseForInterruption() {
  openPause('away');
}

// Volume (pause menu): remembered on this device; the speaker toggles mute and back.
const volInput = $<HTMLInputElement>('volume');
const volMute = $<HTMLButtonElement>('vol-mute');
let volBeforeMute = engine.volume || 1;
function showVolume() {
  const v = Math.round(engine.volume * 100);
  volInput.value = String(v);
  volInput.style.setProperty('--fill', `${v}%`);
  $('vol-value').textContent = String(v);
  volMute.dataset.level = v === 0 ? 'mute' : v < 50 ? 'low' : 'high';
  volMute.setAttribute('aria-pressed', String(v === 0));
  volMute.setAttribute('aria-label', v === 0 ? 'Unmute' : 'Mute');
}
volInput.addEventListener('input', () => {
  engine.setVolume(Number(volInput.value) / 100);
  if (engine.volume > 0) volBeforeMute = engine.volume;
  showVolume();
});
volMute.addEventListener('click', () => {
  engine.setVolume(engine.volume > 0 ? 0 : volBeforeMute || 1);
  showVolume();
});
showVolume();

ui.pauseBtn.addEventListener('click', () => openPause('user'));
ui.resume.addEventListener('click', () => void resumeGame());
ui.quit.addEventListener('click', () => {
  track('quit', roundIdx + 1);
  quitGame();
});
ui.restart.addEventListener('click', () => {
  quitGame();
  void startGame();
});
ui.pause.addEventListener('click', (e) => {
  if (e.target === ui.pause) void resumeGame();
});
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || screens.game.classList.contains('active') === false) return;
  if (paused) void resumeGame();
  else openPause('user');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseForInterruption();
});
// Re-resume on any later gesture if the context isn't running.
window.addEventListener('pointerdown', () => {
  if (engine.ctx && engine.ctx.state === 'suspended' && !paused) void engine.resume();
});

// ───────────────────────── now-playing bars (loudness only, never speed)
let level = 0;
const barState = ui.bars.map(() => 0.15);
function renderBars(dt: number, t: number, reduced: boolean) {
  if (phase === 'home' || phase === 'final' || phase === 'loading') return;
  const target = engine.level();
  level += (target - level) * (1 - Math.exp(-dt * 14));
  ui.bars.forEach((b, k) => {
    // Fixed-rate shimmer per bar, scaled by loudness: lively, but carries no tempo information.
    const wobble = reduced ? 0.7 : 0.55 + 0.45 * Math.abs(Math.sin(t * (2.3 + k * 0.7) + k * 1.7));
    const v = Math.max(0.12, Math.min(1, level * wobble * (0.8 + (k % 3) * 0.12)));
    barState[k] += (v - barState[k]) * (1 - Math.exp(-dt * 20));
    b.style.transform = `scaleY(${barState[k].toFixed(3)})`;
  });
}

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
      if (ui.timerNum.textContent !== shown) ui.timerNum.textContent = shown;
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
      } else {
        watchdog.stuckFor = 0;
        // The audio clock moved: the music really is playing.
        if (roundIdx === 0 && !funnel.heard && ct > 0) {
          funnel.heard = true;
          track('r1_heard');
        }
      }
      watchdog.last = ct;
    }
  } else if ((phase === 'revealing' || phase === 'result') && game) {
    const hf = game.spec.rounds[roundIdx].hiddenFactor;
    const t = (now - reveal.at) / 1000;
    let target: number;
    if (reveal.step === 'original') target = hf;
    else if (reveal.step === 'hold') target = reveal.from * hf;
    else if (reveal.step === 'brake') target = reveal.from * hf * Math.max(0, 1 - t / (REVEAL.brake / 1000)) ** 1.6;
    else target = 0;
    // Spin-up/down eases like a real platter.
    const k = reveal.step === 'original' ? 0.25 : 0.08;
    table.visualRatio += (target - table.visualRatio) * (1 - Math.exp(-dt / k));
    table.wobble *= 0.95;
  }

  renderFader(ui.fader, ui.handle, speed.relative, FADER_RANGE_ST);
  renderBars(dt, now / 1000, reduced);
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
  track('visit');
  const landing = handleFromPath(); // opened straight on lana.bleedcode.space/@handle
  if (landing && ACCOUNTS) openProfile(landing, false);
  else if (landing) history.replaceState(null, '', '/'); // profiles aren't live yet
  const cardId = CARD_PATH.exec(location.pathname)?.[1];
  if (cardId) void openSharedCard(cardId);
  // Refreshed on the results: back to them (not on a profile or someone's card).
  const last = !landing && !cardId ? lastFinal.get() : null;
  if (last) void restoreFinal(last).then((ok) => ok || lastFinal.clear());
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
  prepareNextGame();
  // Then every other album cover, quietly, once the first game's song has had a head start.
  setTimeout(() => warmCovers(SONGS), 2500);
  // Confirm the cached player with the server, then send anything left from last time.
  void account.refresh().then(() => {
    if (phase === 'home') renderWho();
    void flushPending();
  });
}

void boot();

/**
 * "Who's listening?": the sheet that picks who plays (a guest name, or an @handle + 6-digit PIN),
 * one short step at a time; plus the leaderboard sheet and the "Playing as …" line on home.
 */
import { cleanHandle, validateGuestName, validateHandle, validatePin } from '../../shared/names.ts';
import { ApiError, account, type BoardRow, checkHandle, leaderboard, me, type Me } from '../api/account.ts';
import { ACCOUNTS } from '../features.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Step = 'choose' | 'guest' | 'handle' | 'pin' | 'done';
type PinMode = 'login' | 'new' | 'confirm';

const el = {
  wrap: $('auth'),
  stage: $('auth-stage'),
  backs: [...document.querySelectorAll<HTMLButtonElement>('#auth .auth-back')],
  steps: [...document.querySelectorAll<HTMLElement>('#auth .auth-step')],
  chooseHandle: $<HTMLButtonElement>('choose-handle'),
  chooseGuest: $<HTMLButtonElement>('choose-guest'),
  guestForm: $<HTMLFormElement>('guest-form'),
  guestName: $<HTMLInputElement>('guest-name'),
  guestError: $('guest-error'),
  handleForm: $<HTMLFormElement>('handle-form'),
  handleField: $('handle-field'),
  handleInput: $<HTMLInputElement>('handle-input'),
  handleStatus: $('handle-status'),
  handleNext: $<HTMLButtonElement>('handle-next'),
  pinForm: $<HTMLFormElement>('pin-form'),
  pinKicker: $('pin-kicker'),
  pinTitle: $('pin-title'),
  pinBoxes: $('pin-boxes'),
  pinInput: $<HTMLInputElement>('pin-input'),
  pinError: $('pin-error'),
  doneHandle: $('done-handle'),
  doneUrl: $('done-url'),
  doneOk: $<HTMLButtonElement>('done-ok'),
  who: $('who'),
  board: $('board'),
  boardList: $('board-list'),
  boardMe: $('board-me'),
  boardNote: $('board-note'),
  boardTabs: [...document.querySelectorAll<HTMLButtonElement>('#board [data-board]')],
  boardRefresh: $<HTMLButtonElement>('board-refresh'),
  boardClose: $<HTMLButtonElement>('board-close'),
};

const HINT = {
  guest: 'It goes on your results card.',
  handle: 'Letters, numbers, _ and .',
  pinNew: 'Six digits you’ll remember. It can’t be recovered.',
};
type Tone = '' | 'ok' | 'back' | 'error';
function msg(node: HTMLElement, text: string, tone: Tone = '') {
  node.textContent = text;
  node.dataset.tone = tone;
}

/** Set by main: opens a player's profile page. */
export const nav = { openProfile: (_handle: string) => {} };

let trail: Step[] = [];
let then: (() => void) | null = null;
let busy = false;
let handle = ''; // the @ being signed in to or claimed
let handleCheck: { handle: string; taken: boolean } | null = null;
let pinMode: PinMode = 'login';
let firstPin = '';

// ───────────────────────── on-screen keyboard
// Phones draw the keyboard over the page without moving fixed elements, so a bottom sheet ends up
// under it. --kb is how much of the page the keyboard covers; sheets sit on top of it.
const vv = window.visualViewport;
if (vv) {
  const fit = () => {
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--kb', `${kb}px`);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
}

// ───────────────────────── steps

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let heightAnim: Animation | null = null;

function show(step: Step, dir: 'fwd' | 'back' = 'fwd', animate = true) {
  const from = animate ? el.stage.getBoundingClientRect().height : 0;
  heightAnim?.cancel();
  for (const s of el.steps) {
    const on = s.dataset.step === step;
    s.hidden = !on;
    s.classList.remove('in-fwd', 'in-back');
    if (on && animate) {
      void s.offsetWidth; // restart the slide
      s.classList.add(dir === 'fwd' ? 'in-fwd' : 'in-back');
    }
  }
  const to = el.stage.getBoundingClientRect().height;
  if (from && Math.abs(to - from) > 1 && !reduced.matches) {
    heightAnim = el.stage.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 340, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
  }
  const focus = step === 'guest' ? el.guestName : step === 'handle' ? el.handleInput : step === 'pin' ? el.pinInput : null;
  focus?.focus({ preventScroll: true });
}

function go(step: Step) {
  const cur = el.steps.find((s) => !s.hidden)?.dataset.step as Step | undefined;
  if (cur && cur !== step) trail.push(cur);
  show(step, 'fwd');
}

const goBack = () => {
  if (busy) return;
  const prev = trail.pop();
  if (!prev) return;
  if (prev === 'pin' || prev === 'handle') setPinMode(handleCheck?.taken ? 'login' : 'new');
  show(prev, 'back');
};
el.backs.forEach((b) => b.addEventListener('click', goBack));

/**
 * Opens the sheet. `then` runs once someone is chosen (a guest name saved, or signed in).
 * `start: 'handle'` skips the choice, for "Save it with your @" on the results screen.
 */
export function openAuth(opts: { start?: 'choose' | 'handle'; then?: () => void } = {}) {
  then = opts.then ?? null;
  trail = [];
  busy = false;
  el.guestName.value = account.guestName ?? '';
  msg(el.guestError, HINT.guest);
  el.handleInput.value = '';
  setHandleStatus('');
  el.handleNext.disabled = true;
  el.handleNext.textContent = 'Continue';
  handleCheck = null;
  el.wrap.hidden = false;
  // Accounts off: the sheet is just the name step, with nothing to go back to.
  el.guestForm.querySelector<HTMLElement>('.auth-back')!.hidden = !ACCOUNTS;
  el.guestForm.querySelector<HTMLElement>('.auth-kicker')!.textContent = ACCOUNTS ? 'playing as a guest' : 'before you play';
  show(ACCOUNTS ? (opts.start ?? 'choose') : 'guest', 'fwd', false);
}

function close() {
  if (busy) return;
  el.wrap.hidden = true;
  then = null;
}

function finish() {
  const t = then;
  then = null;
  busy = false;
  el.wrap.hidden = true;
  t?.();
}

el.wrap.addEventListener('click', (e) => {
  if (e.target === el.wrap) close();
});
el.chooseGuest.addEventListener('click', () => go('guest'));
el.chooseHandle.addEventListener('click', () => go('handle'));

// ───────────────────────── guest

el.guestForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = validateGuestName(el.guestName.value);
  if (!v.ok) {
    msg(el.guestError, v.message, 'error');
    el.guestName.focus();
    return;
  }
  account.setGuest(v.value);
  finish();
});
el.guestName.addEventListener('input', () => msg(el.guestError, HINT.guest));

// ───────────────────────── @handle (live check while typing)

let checkTimer = 0;
let checkSeq = 0;

function setHandleStatus(text: string, tone: Tone | 'checking' = '') {
  msg(el.handleStatus, text || HINT.handle, tone === 'checking' ? '' : tone);
  el.handleField.dataset.state = tone;
}

el.handleInput.addEventListener('input', () => {
  const clean = cleanHandle(el.handleInput.value);
  if (clean !== el.handleInput.value) el.handleInput.value = clean;
  handleCheck = null;
  el.handleNext.disabled = true;
  el.handleNext.textContent = 'Continue';
  clearTimeout(checkTimer);
  const seq = ++checkSeq;
  if (!clean) return setHandleStatus('');
  const v = validateHandle(clean);
  if (!v.ok) return setHandleStatus(clean.length < 3 ? '' : v.message, clean.length < 3 ? '' : 'error');
  setHandleStatus('Checking…', 'checking');
  checkTimer = window.setTimeout(async () => {
    try {
      const r = await checkHandle(clean);
      if (seq !== checkSeq) return;
      if (!r.valid) return setHandleStatus(r.message ?? 'That @ isn’t available', 'error');
      if (!r.taken && r.canRegister === false) return setHandleStatus(r.message ?? 'Try again in a bit', 'error');
      handleCheck = { handle: r.handle ?? clean, taken: r.taken };
      el.handleNext.disabled = false;
      el.handleNext.textContent = r.taken ? `Sign in as @${handleCheck.handle}` : `Register with @${handleCheck.handle}`;
      setHandleStatus(r.taken ? 'Welcome back' : 'It’s free', r.taken ? 'back' : 'ok');
    } catch (err) {
      if (seq === checkSeq) setHandleStatus(err instanceof ApiError ? err.message : 'No connection', 'error');
    }
  }, 280);
});

el.handleForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!handleCheck || handleCheck.handle !== el.handleInput.value) return;
  handle = handleCheck.handle;
  setPinMode(handleCheck.taken ? 'login' : 'new');
  go('pin');
});

// ───────────────────────── PIN (6 boxes over one numeric input)

const boxes = [...el.pinBoxes.querySelectorAll('span')];

function setPinMode(m: PinMode, error = '') {
  pinMode = m;
  el.pinKicker.textContent = `@${handle}`;
  el.pinTitle.textContent = m === 'login' ? 'Enter your PIN' : m === 'new' ? 'Pick a 6-digit PIN' : 'Type it once more';
  el.pinInput.autocomplete = m === 'login' ? 'current-password' : 'new-password';
  if (error) msg(el.pinError, error, 'error');
  else msg(el.pinError, m === 'new' ? HINT.pinNew : '');
  el.pinInput.value = '';
  renderPin();
}

function renderPin() {
  const v = el.pinInput.value;
  boxes.forEach((b, i) => {
    b.classList.toggle('filled', i < v.length);
    b.classList.toggle('active', i === v.length || (i === 5 && v.length === 6));
  });
}

function shake(text: string) {
  msg(el.pinError, text, 'error');
  el.pinBoxes.classList.remove('shake');
  void el.pinBoxes.offsetWidth;
  el.pinBoxes.classList.add('shake');
  if (navigator.vibrate) navigator.vibrate(60);
}

el.pinInput.addEventListener('input', () => {
  el.pinInput.value = el.pinInput.value.replace(/\D/g, '').slice(0, 6);
  if (el.pinInput.value && el.pinError.dataset.tone === 'error') msg(el.pinError, pinMode === 'new' ? HINT.pinNew : '');
  renderPin();
  if (el.pinInput.value.length === 6) void pinComplete(el.pinInput.value);
});
el.pinInput.addEventListener('focus', () => el.pinBoxes.classList.add('focus'));
el.pinInput.addEventListener('blur', () => el.pinBoxes.classList.remove('focus'));
el.pinForm.addEventListener('submit', (e) => e.preventDefault());

async function pinComplete(pin: string) {
  if (busy) return;
  if (pinMode === 'new') {
    const err = validatePin(pin);
    if (err) {
      shake(err);
      el.pinInput.value = '';
      renderPin();
      return;
    }
    firstPin = pin;
    setPinMode('confirm');
    return;
  }
  if (pinMode === 'confirm' && pin !== firstPin) {
    setPinMode('new');
    shake('Those didn’t match. Pick one again');
    return;
  }
  busy = true;
  el.pinInput.disabled = true;
  el.pinBoxes.classList.add('busy');
  try {
    if (pinMode === 'login') {
      await account.login(handle, pin);
      finish();
    } else {
      await account.register(handle, pin);
      el.doneHandle.textContent = `@${handle}`;
      el.doneUrl.textContent = `lana.bleedcode.space/@${handle}`;
      busy = false;
      go('done');
      el.doneOk.focus({ preventScroll: true });
    }
  } catch (err) {
    const ae = err instanceof ApiError ? err : new ApiError('server', 'Something went wrong. Try again');
    if (pinMode === 'confirm') setPinMode('new');
    else {
      el.pinInput.value = '';
      renderPin();
    }
    shake(ae.message);
  } finally {
    busy = false;
    el.pinInput.disabled = false;
    el.pinBoxes.classList.remove('busy');
    if (!el.wrap.hidden && !el.pinForm.hidden) el.pinInput.focus({ preventScroll: true });
  }
}

el.doneOk.addEventListener('click', finish);

// ───────────────────────── home line

function at(handle: string) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'link inline handle-link';
  b.textContent = `@${handle}`;
  b.setAttribute('aria-label', `Your profile, @${handle}`);
  b.addEventListener('click', () => nav.openProfile(handle));
  return b;
}

function linkButton(text: string, onClick: () => void) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'link inline';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

export function renderWho() {
  const who = account.who;
  el.who.replaceChildren();
  if (!who) return;
  if (who.kind === 'account') el.who.append('Playing as ', at(who.handle), ' · ', linkButton('Sign out', () => void account.logout()));
  else {
    const b = document.createElement('b');
    b.textContent = who.name;
    el.who.append('Playing as ', b, ' · ', linkButton('Change', () => openAuth()));
  }
}

// ───────────────────────── leaderboard

let board: 'week' | 'all' = 'week';
let boardSeq = 0;
const cache = new Map<string, { rows: BoardRow[]; at: number }>();

export function openBoard(which: 'week' | 'all' = board) {
  if (!ACCOUNTS) return;
  el.board.hidden = false;
  void loadBoard(which);
}

function row(r: { rank: number | null; handle: string; score: number | null }, mine = false) {
  const li = document.createElement('li');
  li.className = 'board-row' + (mine ? ' mine' : '');
  // The whole row opens that player's profile.
  li.tabIndex = 0;
  li.setAttribute('role', 'link');
  li.setAttribute('aria-label', `@${r.handle}, ${r.rank === null ? 'unranked' : `rank ${r.rank}`}, ${r.score ?? 'no score'}`);
  const open = () => {
    el.board.hidden = true;
    nav.openProfile(r.handle);
  };
  li.addEventListener('click', open);
  li.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  });
  if (r.rank !== null && r.rank <= 3) li.dataset.top = String(r.rank);
  const rank = document.createElement('span');
  rank.className = 'rank';
  rank.textContent = r.rank === null ? '–' : String(r.rank);
  const who = document.createElement('span');
  who.className = 'who-cell';
  who.textContent = `@${r.handle}`;
  const score = document.createElement('span');
  score.className = 'score';
  score.textContent = r.score === null ? '–' : String(r.score);
  li.append(rank, who, score);
  return li;
}

async function loadBoard(which: 'week' | 'all', force = false) {
  board = which;
  const seq = ++boardSeq;
  for (const t of el.boardTabs) t.setAttribute('aria-selected', String(t.dataset.board === which));
  const cached = cache.get(which);
  if (cached) draw(cached.rows, null);
  else {
    el.boardList.replaceChildren();
    el.boardNote.textContent = 'Loading…';
    el.boardMe.hidden = true;
  }
  if (cached && !force && Date.now() - cached.at < 15_000) {
    if (account.player) void me().then((m) => seq === boardSeq && draw(cached.rows, m)).catch(() => {});
    return;
  }
  el.boardRefresh.classList.add('spin');
  try {
    const [b, m] = await Promise.all([leaderboard(which), account.player ? me().catch(() => null) : Promise.resolve(null)]);
    cache.set(which, { rows: b.rows, at: Date.now() });
    if (seq === boardSeq) draw(b.rows, m);
  } catch (e) {
    if (seq !== boardSeq) return;
    if (!cached) el.boardNote.textContent = e instanceof ApiError ? e.message : 'Couldn’t load the leaderboard';
  } finally {
    if (seq === boardSeq) el.boardRefresh.classList.remove('spin');
  }
}

function draw(rows: BoardRow[], m: Me | null) {
  const p = account.player;
  const isMe = (r: BoardRow) => !!p && r.handle === p.handle;
  el.boardList.replaceChildren(...rows.map((r) => row(r, isMe(r))));
  el.boardNote.textContent = rows.length
    ? board === 'week'
      ? 'Best score per player · resets every Monday'
      : 'Best score per player'
    : board === 'week'
      ? 'No scores yet this week. Be the first.'
      : 'No scores yet. Be the first.';
  // Pinned own row, when the player isn't in the visible top 100.
  el.boardMe.hidden = true;
  if (p && !rows.some(isMe)) {
    const rank = m ? (board === 'week' ? m.rankWeek : m.rankAll) : null;
    const score = m ? (board === 'week' ? m.weekScore : m.best || null) : null;
    el.boardMe.replaceChildren(row({ rank, handle: p.handle, score }, true));
    if (rank === null) {
      const hint = document.createElement('p');
      hint.className = 'board-me-hint';
      hint.textContent = board === 'week' ? 'Play a game to get on this week’s board' : 'Play a game to get on the board';
      el.boardMe.append(hint);
    }
    el.boardMe.hidden = false;
  }
  el.boardList.querySelector('.mine')?.scrollIntoView({ block: 'nearest' });
}

el.boardTabs.forEach((t) => t.addEventListener('click', () => void loadBoard(t.dataset.board as 'week' | 'all')));
el.boardRefresh.addEventListener('click', () => void loadBoard(board, true));
el.boardClose.addEventListener('click', () => (el.board.hidden = true));
el.board.addEventListener('click', (e) => {
  if (e.target === el.board) el.board.hidden = true;
});
/** A new score makes the cached boards stale. */
export const invalidateBoards = () => cache.clear();

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!el.board.hidden) el.board.hidden = true;
  else if (!el.wrap.hidden) close();
});

account.onChange(renderWho);

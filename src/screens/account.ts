/**
 * "Who's listening?": the sheet that picks who plays, one short step at a time.
 *  - A guest: just a name (the first Play asks for it; nothing else stands in the way).
 *  - An account: an email gets a 6-digit code (or Google), and a new email then picks its @.
 *    Signing in brings along the games this device played as a guest.
 * Also the leaderboard sheet and the "Playing as …" line on home.
 */
import { cleanHandle, validateEmail, validateGuestName, validateHandle } from '../../shared/names.ts';
import { ApiError, account, type AuthReply, type BoardRow, checkHandle, leaderboard, me, type Me, type Origin } from '../api/account.ts';
import { track } from '../api/track.ts';
import { ACCOUNTS } from '../features.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Step = 'guest' | 'email' | 'code' | 'handle' | 'done';

const el = {
  wrap: $('auth'),
  stage: $('auth-stage'),
  steps: [...document.querySelectorAll<HTMLElement>('#auth .auth-step')],
  guestForm: $<HTMLFormElement>('guest-form'),
  guestName: $<HTMLInputElement>('guest-name'),
  guestError: $('guest-error'),
  guestAlt: $('guest-alt'),
  guestLogin: $<HTMLButtonElement>('guest-login'),
  emailForm: $<HTMLFormElement>('email-form'),
  emailKicker: $('email-kicker'),
  emailTitle: $('email-title'),
  emailLead: $('email-lead'),
  emailInput: $<HTMLInputElement>('email-input'),
  emailError: $('email-error'),
  emailNext: $<HTMLButtonElement>('email-next'),
  googleOr: $('google-or'),
  googleBtn: $<HTMLButtonElement>('google-btn'),
  codeForm: $<HTMLFormElement>('code-form'),
  codeEmail: $('code-email'),
  codeBoxes: $('code-boxes'),
  codeInput: $<HTMLInputElement>('code-input'),
  codeError: $('code-error'),
  codeResend: $<HTMLButtonElement>('code-resend'),
  handleForm: $<HTMLFormElement>('handle-form'),
  handleField: $('handle-field'),
  handleInput: $<HTMLInputElement>('handle-input'),
  handleStatus: $('handle-status'),
  handleNext: $<HTMLButtonElement>('handle-next'),
  doneHandle: $('done-handle'),
  doneUrl: $('done-url'),
  doneNote: $('done-note'),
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
};
type Tone = '' | 'ok' | 'back' | 'error';
function msg(node: HTMLElement, text: string, tone: Tone = '') {
  node.textContent = text;
  node.dataset.tone = tone;
}

/** A button that's working: a small spinner in place of its label (same size, so nothing jumps). */
function setBusy(b: HTMLButtonElement, on: boolean) {
  b.classList.toggle('is-busy', on);
  b.disabled = on;
  b.setAttribute('aria-busy', String(on));
}

/** Set by main: opens a player's profile page. */
export const nav = { openProfile: (_handle: string) => {} };

let trail: Step[] = [];
let then: ((signedIn: boolean) => void) | null = null;
let busy = false;
let email = ''; // the address a code went to
let ticket = ''; // a new email's pass to pick its @
let handleCheck: { handle: string; taken: boolean } | null = null;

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
let leaving: { node: HTMLElement; timer: number } | null = null;

function dropLeaving() {
  if (!leaving) return;
  clearTimeout(leaving.timer);
  leaving.node.hidden = true;
  leaving.node.classList.remove('out-fwd', 'out-back');
  leaving = null;
}

/** Shows one step. The old one fades out on top while the new one slides in, and the sheet eases to its height. */
function show(step: Step, dir: 'fwd' | 'back' = 'fwd', animate = true) {
  dropLeaving();
  const motion = animate && !reduced.matches;
  const from = motion ? el.stage.getBoundingClientRect().height : 0;
  heightAnim?.cancel();
  const cur = el.steps.find((s) => !s.hidden);
  for (const s of el.steps) {
    const on = s.dataset.step === step;
    s.classList.remove('in-fwd', 'in-back');
    if (s === cur && !on && motion) continue; // fades out below
    s.hidden = !on;
    if (on && motion && cur && cur !== s) {
      void s.offsetWidth; // restart the slide
      s.classList.add(dir === 'fwd' ? 'in-fwd' : 'in-back');
    }
    // Back only where there is somewhere to go back to.
    const back = s.querySelector<HTMLElement>('.auth-back');
    if (on && back) back.hidden = trail.length === 0;
  }
  if (cur && cur.dataset.step !== step && motion) {
    cur.classList.add(dir === 'fwd' ? 'out-fwd' : 'out-back');
    leaving = { node: cur, timer: window.setTimeout(dropLeaving, 220) };
  }
  const to = el.stage.getBoundingClientRect().height;
  if (from && Math.abs(to - from) > 1) {
    heightAnim = el.stage.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 320, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' });
  }
  const focus = { guest: el.guestName, email: el.emailInput, code: el.codeInput, handle: el.handleInput, done: el.doneOk }[step];
  focus?.focus({ preventScroll: true });
  if (step === 'email') void showGoogle();
}

function go(step: Step) {
  const cur = el.steps.find((s) => !s.hidden)?.dataset.step as Step | undefined;
  if (cur && cur !== step) trail.push(cur);
  show(step, 'fwd');
}

const goBack = () => {
  if (busy) return;
  const prev = trail.pop();
  if (prev) show(prev, 'back');
};
document.querySelectorAll<HTMLButtonElement>('#auth .auth-back').forEach((b) => b.addEventListener('click', goBack));

type Reason = 'play' | 'login' | 'save';
const EMAIL_COPY: Record<Reason, [string, string, string]> = {
  play: ['log in or sign up', 'Your email', 'We’ll email you a code. No password to remember.'],
  login: ['log in or sign up', 'Your email', 'We’ll email you a code. No password to remember.'],
  save: ['save your progress', 'Your email', 'A new account keeps the games you just played. We’ll email you a code, no password.'],
};

/**
 * Opens the sheet.
 *  - start 'guest' (the first Play): a name, with "Have an account? Log in" under it.
 *  - start 'email' ("Log in", or "Save my progress" after a game): straight to the email.
 * `then` runs when it closes having done its job: a guest name saved, or signed in (true).
 */
export function openAuth(opts: { start?: 'guest' | 'email'; reason?: Reason; from?: Origin; then?: (signedIn: boolean) => void } = {}) {
  const start = ACCOUNTS ? (opts.start ?? 'guest') : 'guest';
  account.origin = opts.from ?? (start === 'guest' ? 'guest' : 'other');
  then = opts.then ?? null;
  trail = [];
  busy = false;
  el.guestName.value = account.guestName ?? '';
  msg(el.guestError, HINT.guest);
  el.guestAlt.hidden = !ACCOUNTS;
  setEmailCopy(opts.reason ?? (start === 'email' ? 'login' : 'play'));
  el.emailInput.value = email;
  msg(el.emailError, '');
  el.wrap.hidden = false;
  show(start, 'fwd', false);
}

function setEmailCopy(r: Reason) {
  const [kicker, title, lead] = EMAIL_COPY[r];
  el.emailKicker.textContent = kicker;
  el.emailTitle.textContent = title;
  el.emailLead.textContent = lead;
}

function close() {
  if (busy) return;
  el.wrap.hidden = true;
  then = null;
}

function finish(signedIn: boolean) {
  const t = then;
  then = null;
  busy = false;
  el.wrap.hidden = true;
  t?.(signedIn);
}

el.wrap.addEventListener('click', (e) => {
  if (e.target === el.wrap) close();
});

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
  finish(false);
});
el.guestName.addEventListener('input', () => msg(el.guestError, HINT.guest));
el.guestLogin.addEventListener('click', () => {
  setEmailCopy('play');
  go('email');
});

// ───────────────────────── email → code

async function sendCode(to: string) {
  const r = await account.sendCode(to);
  email = to;
  el.codeEmail.textContent = to;
  el.codeInput.value = '';
  renderCode();
  msg(el.codeError, '');
  // Local dev without an email service: the code comes back in the reply (also in the terminal).
  if (r.devCode) msg(el.codeError, `Dev: your code is ${r.devCode}`, 'ok');
}

el.emailForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  const v = validateEmail(el.emailInput.value);
  if (!v.ok) {
    msg(el.emailError, v.message, 'error');
    el.emailInput.focus();
    return;
  }
  busy = true;
  setBusy(el.emailNext, true);
  try {
    await sendCode(v.value);
    busy = false;
    go('code');
  } catch (err) {
    msg(el.emailError, err instanceof ApiError ? err.message : 'Something went wrong. Try again', 'error');
  } finally {
    busy = false;
    setBusy(el.emailNext, false);
  }
});
el.emailInput.addEventListener('input', () => msg(el.emailError, ''));

const boxes = [...el.codeBoxes.querySelectorAll('span')];
function renderCode() {
  const v = el.codeInput.value;
  boxes.forEach((b, i) => {
    b.textContent = v[i] ?? '';
    b.classList.toggle('filled', i < v.length);
    b.classList.toggle('active', i === v.length || (i === 5 && v.length === 6));
  });
}

function shake(text: string) {
  msg(el.codeError, text, 'error');
  el.codeBoxes.classList.remove('shake');
  void el.codeBoxes.offsetWidth;
  el.codeBoxes.classList.add('shake');
  if (navigator.vibrate) navigator.vibrate(60);
}

el.codeInput.addEventListener('input', () => {
  el.codeInput.value = el.codeInput.value.replace(/\D/g, '').slice(0, 6);
  if (el.codeInput.value && el.codeError.dataset.tone === 'error') msg(el.codeError, '');
  renderCode();
  if (el.codeInput.value.length === 6) void codeComplete(el.codeInput.value);
});
el.codeInput.addEventListener('focus', () => el.codeBoxes.classList.add('focus'));
el.codeInput.addEventListener('blur', () => el.codeBoxes.classList.remove('focus'));
el.codeForm.addEventListener('submit', (e) => e.preventDefault());

async function codeComplete(code: string) {
  if (busy) return;
  busy = true;
  el.codeInput.disabled = true;
  el.codeBoxes.classList.add('busy');
  try {
    await afterAuth(await account.verifyCode(email, code));
  } catch (err) {
    el.codeInput.value = '';
    renderCode();
    shake(err instanceof ApiError ? err.message : 'Something went wrong. Try again');
  } finally {
    busy = false;
    el.codeInput.disabled = false;
    el.codeBoxes.classList.remove('busy');
    if (!el.wrap.hidden && !el.codeForm.hidden) el.codeInput.focus({ preventScroll: true });
  }
}

el.codeResend.addEventListener('click', async () => {
  if (busy) return;
  el.codeResend.disabled = true;
  try {
    await sendCode(email);
    if (el.codeError.dataset.tone !== 'ok') msg(el.codeError, 'A new code is on its way', 'ok');
  } catch (err) {
    msg(el.codeError, err instanceof ApiError ? err.message : 'Couldn’t send it. Try again', 'error');
  } finally {
    // A short wait before another, so it isn't tapped twice by mistake.
    setTimeout(() => (el.codeResend.disabled = false), 15_000);
    el.codeInput.focus({ preventScroll: true });
  }
});

/** Signed in → done (or straight back to the game); a new email → pick an @. */
async function afterAuth(r: AuthReply) {
  if (r.status === 'new') {
    ticket = r.ticket;
    // Suggest the guest name (or the start of the email) as the @.
    const guess = cleanHandle((account.guestName ?? r.email.split('@')[0]).replace(/\s+/g, ''));
    el.handleInput.value = guess;
    busy = false;
    go('handle');
    el.handleInput.dispatchEvent(new Event('input'));
    return;
  }
  done(r.player.handle, r.claimed, false);
}

function done(handle: string, claimed: number, isNew: boolean) {
  if (!isNew && !claimed) return finish(true); // a returning player: nothing to show, back to it
  el.doneHandle.textContent = `@${handle}`;
  el.doneUrl.textContent = `lana.bleedcode.space/@${handle}`;
  const saved = claimed ? ` ${claimed === 1 ? 'Your game is' : `Your ${claimed} games are`} saved to your profile.` : '';
  el.doneNote.textContent = `${isNew ? 'Welcome!' : 'Welcome back.'}${saved} Every score counts from now on.`;
  busy = false;
  go('done');
}
el.doneOk.addEventListener('click', () => finish(true));

// ───────────────────────── Google ("Continue with Google", when it's set up)
// Our own button (so it matches the rest of the sheet); Google's token client opens its popup on
// click and hands back an access token, which the server checks with Google for a verified email.

const GOOGLE_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
type TokenReply = { access_token?: string; error?: string };
interface TokenClient {
  requestAccessToken(o?: { prompt?: string }): void;
}
interface Gis {
  accounts: {
    oauth2: {
      initTokenClient(o: { client_id: string; scope: string; callback: (r: TokenReply) => void; error_callback?: (e: { type?: string }) => void }): TokenClient;
    };
  };
}
let gis: Promise<Gis | null> | null = null;
function loadGis(): Promise<Gis | null> {
  gis ??= new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve((window as unknown as { google?: Gis }).google ?? null);
    s.onerror = () => resolve(null);
    document.head.append(s);
  });
  return gis;
}

let tokenClient: TokenClient | null = null;
async function showGoogle() {
  if (!GOOGLE_ID || tokenClient) return;
  const g = await loadGis();
  if (!g?.accounts?.oauth2 || tokenClient) return;
  tokenClient = g.accounts.oauth2.initTokenClient({
    client_id: GOOGLE_ID,
    scope: 'openid email',
    callback: (r) => {
      if (r.access_token) void onGoogle(r.access_token);
      else googleFailed(r.error === 'access_denied' ? '' : 'Google sign-in didn’t work. Try your email');
    },
    // Closing the popup isn't an error worth a message.
    error_callback: (e) => googleFailed(e.type === 'popup_closed' ? '' : 'Google sign-in didn’t open. Try your email'),
  });
  el.googleBtn.classList.remove('is-loading');
}

// The button is there from the start (so nothing shifts when Google's script arrives) and wakes up
// once the script is ready; the script loads in the background soon after the page does.
if (ACCOUNTS && GOOGLE_ID) {
  el.googleOr.hidden = el.googleBtn.hidden = false;
  el.googleBtn.classList.add('is-loading');
  const early = () => void showGoogle();
  if ('requestIdleCallback' in window) requestIdleCallback(early, { timeout: 4000 });
  else setTimeout(early, 1500);
}

function googleFailed(text: string) {
  busy = false;
  setBusy(el.googleBtn, false);
  if (text) msg(el.emailError, text, 'error');
}

el.googleBtn.addEventListener('click', () => {
  if (busy) return;
  if (!tokenClient) {
    // Still loading (slow connection): try again in a moment rather than lose the tap.
    void showGoogle();
    return msg(el.emailError, 'Google is still loading. Tap again in a second');
  }
  busy = true;
  msg(el.emailError, '');
  setBusy(el.googleBtn, true);
  // Must run inside the click, or the browser blocks the popup.
  tokenClient.requestAccessToken({ prompt: 'select_account' });
});

async function onGoogle(accessToken: string) {
  busy = true;
  setBusy(el.googleBtn, true);
  try {
    await afterAuth(await account.google(accessToken));
  } catch (err) {
    msg(el.emailError, err instanceof ApiError ? err.message : 'Google sign-in didn’t work. Try your email', 'error');
  } finally {
    busy = false;
    setBusy(el.googleBtn, false);
  }
}

// ───────────────────────── a new email picks its @ (live check while typing)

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
      if (r.taken) return setHandleStatus('Someone has that one. Try another', 'error');
      if (r.canRegister === false) return setHandleStatus(r.message ?? 'Try again in a bit', 'error');
      handleCheck = { handle: r.handle ?? clean, taken: false };
      el.handleNext.disabled = false;
      el.handleNext.textContent = `Create @${handleCheck.handle}`;
      setHandleStatus('It’s free', 'ok');
    } catch (err) {
      if (seq === checkSeq) setHandleStatus(err instanceof ApiError ? err.message : 'No connection', 'error');
    }
  }, 280);
});

el.handleForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy || !handleCheck || handleCheck.handle !== el.handleInput.value) return;
  busy = true;
  setBusy(el.handleNext, true);
  try {
    const r = await account.claim(ticket, handleCheck.handle);
    if (r.status === 'in') done(r.player.handle, r.claimed, true);
  } catch (err) {
    const ae = err instanceof ApiError ? err : new ApiError('server', 'Something went wrong. Try again');
    if (ae.code === 'ticket') {
      // Too long on this step: start over from the email.
      trail = [];
      show('email', 'back');
      msg(el.emailError, ae.message, 'error');
    } else setHandleStatus(ae.message, 'error');
  } finally {
    setBusy(el.handleNext, false);
    busy = false;
  }
});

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

function linkButton(text: string, onClick: () => void, extra = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `link inline ${extra}`.trim();
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

/** Signing out is one tap away on home, so a small sheet asks first. */
const signout = {
  wrap: $('signout'),
  handle: $('signout-handle'),
  yes: $<HTMLButtonElement>('signout-yes'),
  cancel: $<HTMLButtonElement>('signout-cancel'),
};
function closeSignOut() {
  signout.wrap.hidden = true;
}
function askSignOut(handle: string) {
  signout.handle.textContent = `@${handle}`;
  signout.wrap.hidden = false;
  signout.cancel.focus();
}
signout.cancel.addEventListener('click', closeSignOut);
signout.yes.addEventListener('click', () => {
  closeSignOut();
  void account.logout();
});
signout.wrap.addEventListener('click', (e) => {
  if (e.target === signout.wrap) closeSignOut();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !signout.wrap.hidden) closeSignOut();
});

export function renderWho() {
  const who = account.who;
  el.who.replaceChildren();
  const login = () =>
    linkButton('Log in', () => {
      track('login_click');
      openAuth({ start: 'email', reason: 'login', from: 'home' });
    });
  if (!who) {
    if (ACCOUNTS) el.who.append('Have an account? ', login());
    return;
  }
  if (who.kind === 'account') el.who.append('Playing as ', at(who.handle), ' · ', linkButton('Sign out', () => askSignOut(who.handle), 'danger'));
  else {
    const b = document.createElement('b');
    b.textContent = who.name;
    el.who.append('Playing as ', b, ' · ', linkButton('Change', () => openAuth()));
    if (ACCOUNTS) el.who.append(' · ', login());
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

/**
 * Guest names and @handles. Shared so the client checks the same rules the server enforces.
 *  - Guest name: what a guest types to play (2–16 chars, spaces ok). Lives only on their device.
 *  - Handle: an account's unique @, also its profile URL (lana.bleedcode.space/@ana).
 */

// A short blocklist, matched as substrings of a letters-only, de-leeted form. Kept deliberately small.
const BLOCK = [
  'nigg', 'faggot', 'fagot', 'retard', 'kike', 'chink', 'tranny', 'whore', 'slut', 'cunt',
  'rapist', 'hitler', 'nazi', 'kkk', 'caralho', 'foda', 'cabrao', 'paneleiro', 'viado', 'buceta',
];
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };

function blocked(s: string): boolean {
  const f = s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[013457@$]/g, (c) => LEET[c] ?? c)
    .replace(/[^a-z]/g, '');
  return BLOCK.some((w) => f.includes(w));
}

export type Checked = { ok: true; value: string } | { ok: false; message: string };

/** Trim, collapse spaces, NFC. */
export const cleanGuestName = (raw: string) => raw.normalize('NFC').replace(/\s+/g, ' ').trim();

export function validateGuestName(raw: string): Checked {
  const name = cleanGuestName(raw);
  const len = [...name].length;
  if (len < 2) return { ok: false, message: 'Your name needs at least 2 characters' };
  if (len > 16) return { ok: false, message: 'Names are at most 16 characters' };
  if (!/^[\p{L}\p{N} ._'-]+$/u.test(name)) return { ok: false, message: 'Use letters, numbers and spaces' };
  if (blocked(name)) return { ok: false, message: 'Please choose another name' };
  return { ok: true, value: name };
}

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 15;

/** What the handle field keeps while typing: lowercase, no leading @, only allowed characters. */
export const cleanHandle = (raw: string) =>
  raw
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, HANDLE_MAX);

/** Words that would collide with pages or look official. */
const RESERVED = new Set([
  'admin', 'administrator', 'api', 'app', 'assets', 'bleedcode', 'help', 'home', 'lana', 'lanadelrey', 'leaderboard',
  'login', 'logout', 'me', 'mod', 'moderator', 'null', 'official', 'play', 'profile', 'root', 'settings', 'signin',
  'signup', 'staff', 'support', 'system', 'undefined', 'www',
  // Paths the dev server or the site itself uses (/@vite, /@fs, /@id, /covers …).
  'vite', 'fs', 'id', 'covers', 'src', 'nodemodules', 'favicon',
]);

export function validateHandle(raw: string): Checked {
  const h = raw.trim().replace(/^@+/, '').toLowerCase();
  if (h.length < HANDLE_MIN) return { ok: false, message: `At least ${HANDLE_MIN} characters` };
  if (h.length > HANDLE_MAX) return { ok: false, message: `At most ${HANDLE_MAX} characters` };
  if (!/^[a-z0-9_.]+$/.test(h)) return { ok: false, message: 'Only letters, numbers, _ and .' };
  if (h.startsWith('.') || h.endsWith('.') || h.includes('..')) return { ok: false, message: 'Dots go between letters' };
  if (RESERVED.has(h.replace(/[._]/g, '')) || blocked(h)) return { ok: false, message: 'That @ isn’t available' };
  return { ok: true, value: h };
}

/** 6 digits, not something everyone tries first. */
export function validatePin(pin: unknown): string | null {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return 'Your PIN is 6 digits';
  const d = [...pin].map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]);
  if (steps.every((s) => s === 0)) return 'Too easy to guess. Try another';
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return 'Too easy to guess. Try another';
  if (pin.slice(0, 3) === pin.slice(3) || pin.slice(0, 2).repeat(3) === pin) return 'Too easy to guess. Try another';
  return null;
}

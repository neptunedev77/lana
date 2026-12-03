/**
 * Play stats: a few counted events and each finished game, sent to /api/track.
 * Fire and forget (sendBeacon): stats never slow the game down or show an error.
 */
import type { RoundResult } from '../../shared/types.ts';

type EventType =
  | 'visit'
  | 'play'
  | 'again'
  | 'quit'
  | 'leave'
  | 'save'
  | 'share'
  | 'audio_error'
  | 'invite_shown'
  | 'invite_yes'
  | 'invite_no'
  | 'chip_click'
  | 'login_click'
  | 'r1_heard'
  | 'r1_touch'
  | 'r1_lock'
  | 'r2_start'
  | 'card_view'
  | 'card_play';
export type InviteVariant = 'rank' | 'beats' | 'improve';
type Who = { kind: 'guest'; name: string } | { kind: 'account'; handle: string };

/** A random id for this browser, so unique and returning players can be counted without knowing who they are. */
const deviceId = (() => {
  const KEY = 'lana.device';
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return 'none';
  }
})();

/** This browser's id, so signing in can bring along the games it played as a guest. */
export const myDeviceId = () => deviceId;

const SOURCE_HOSTS: [RegExp, string][] = [
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)(x\.com|twitter\.com|t\.co)$/, 'x'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'facebook'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp'],
  [/(^|\.)google\.[a-z.]+$/, 'google'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)reddit\.com$/, 'reddit'],
  [/(^|\.)(discord\.com|discord\.gg|discordapp\.com)$/, 'discord'],
  [/(^|\.)bleedcode\.space$/, 'bleedcode'],
];
const NAMES = new Set(['instagram', 'tiktok', 'x', 'facebook', 'whatsapp', 'google', 'youtube', 'reddit', 'discord', 'bleedcode']);

/** Where this visit came from: ?utm_source=…, else the referrer, else direct. Kept for the tab's lifetime. */
const source = (() => {
  const KEY = 'lana.source';
  try {
    const kept = sessionStorage.getItem(KEY);
    if (kept) return kept;
  } catch {
    /* private mode */
  }
  let s = 'direct';
  const utm = new URLSearchParams(location.search).get('utm_source')?.toLowerCase().trim();
  if (utm) s = utm === 'twitter' ? 'x' : utm === 'ig' ? 'instagram' : NAMES.has(utm) ? utm : 'other';
  else if (document.referrer) {
    try {
      const host = new URL(document.referrer).hostname;
      if (host !== location.hostname) s = SOURCE_HOSTS.find(([re]) => re.test(host))?.[1] ?? 'other';
    } catch {
      s = 'other';
    }
  }
  try {
    sessionStorage.setItem(KEY, s);
  } catch {
    /* private mode */
  }
  return s;
})();

const device = matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop';

function send(payload: Record<string, unknown>) {
  const data = JSON.stringify({ ...payload, deviceId, source, device });
  try {
    // text/plain keeps the beacon a "simple" request; the server reads the body as JSON.
    if (navigator.sendBeacon?.('/api/track', new Blob([data], { type: 'text/plain' }))) return;
  } catch {
    /* fall through */
  }
  void fetch('/api/track', { method: 'POST', body: data, keepalive: true }).catch(() => {});
}

export function track(type: EventType, round?: number, variant?: InviteVariant) {
  send({ kind: 'event', type, round, variant });
}

/** Logs a finished game (the server checks it against the game token, like a leaderboard score). */
export function trackGame(gameToken: string, results: RoundResult[], player: Who | null) {
  send({
    kind: 'game',
    gameToken,
    player,
    results: results.map((r) => ({ finalRatio: r.finalRatio, durationMs: r.durationMs })),
  });
}

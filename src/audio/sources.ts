/** AudioSource abstraction (spec §7.7). v1: iTunes previews streamed from Apple at runtime. */
import type { Song } from '../../shared/types.ts';
import { engine } from './engine.ts';
import { buildLoopBuffer } from './loop.ts';

export interface AudioSource {
  id: string;
  load(signal: AbortSignal): Promise<AudioBuffer>;
  attribution: { label: string; url?: string };
}

/**
 * Session cache of the compressed preview bytes (~0.5 MB each), keyed by URL.
 * Kept in memory only for this visit: nothing is stored or re-hosted.
 */
const bytes = new Map<string, Promise<ArrayBuffer>>();
const MAX_CACHED = 24;
/**
 * A stalled download or decode gives up instead of waiting forever (a weak mobile signal can leave a
 * request hanging with no error). The cached attempt is dropped, so the next try starts afresh.
 */
const FETCH_MS = 15_000;
const DECODE_MS = 10_000;

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t = 0;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => (t = window.setTimeout(() => reject(new Error(`${what} timed out`)), ms))),
  ]).finally(() => clearTimeout(t));
}

function fetchBytes(url: string): Promise<ArrayBuffer> {
  let p = bytes.get(url);
  if (!p) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), FETCH_MS);
    p = fetch(url, { mode: 'cors', signal: ctl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`audio HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .finally(() => clearTimeout(t));
    p.catch(() => bytes.delete(url));
    bytes.set(url, p);
    while (bytes.size > MAX_CACHED) bytes.delete(bytes.keys().next().value!);
  }
  return p;
}

/** Start downloading a song in the background (home screen, before Play). */
export function prefetch(song: Song) {
  if (song.previewUrl) void fetchBytes(song.previewUrl).catch(() => {});
}

async function fetchDecode(url: string, signal: AbortSignal): Promise<AudioBuffer> {
  const data = await fetchBytes(url);
  if (signal.aborted) throw new DOMException('aborted', 'AbortError');
  const ctx = engine.ctx ?? new OfflineAudioContext(2, 44100, 44100);
  // Decode detaches its input: keep the cached copy.
  return withTimeout(ctx.decodeAudioData(data.slice(0)), DECODE_MS, 'audio decode');
}

/** Fresh preview URL for the same pinned track (spec §7.4). Our API first, then iTunes directly. */
async function freshPreviewUrl(song: Song, signal: AbortSignal): Promise<string | null> {
  const tries = [`/api/lookup?id=${song.itunesTrackId}`, `https://itunes.apple.com/lookup?id=${song.itunesTrackId}&country=US`];
  for (const url of tries) {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) continue;
      const json = await res.json();
      const preview: string | undefined = json.previewUrl ?? json.results?.[0]?.previewUrl;
      if (preview && preview !== song.previewUrl) return preview;
    } catch (e) {
      if (signal.aborted) throw e;
    }
  }
  return null;
}

export class ItunesPreviewSource implements AudioSource {
  id: string;
  attribution: { label: string; url?: string };
  constructor(private song: Song) {
    this.id = song.id;
    this.attribution = { label: 'Listen on Apple Music', url: song.trackViewUrl };
  }

  async load(signal: AbortSignal): Promise<AudioBuffer> {
    let raw: AudioBuffer;
    try {
      raw = await fetchDecode(this.song.previewUrl, signal);
    } catch (e) {
      if (signal.aborted) throw e;
      const fresh = await freshPreviewUrl(this.song, signal);
      if (!fresh) throw e;
      raw = await fetchDecode(fresh, signal);
    }
    const ctx = engine.ctx ?? new OfflineAudioContext(raw.numberOfChannels, 1, raw.sampleRate);
    return buildLoopBuffer(ctx, raw);
  }
}

export function sourceFor(song: Song): AudioSource {
  return new ItunesPreviewSource(song);
}

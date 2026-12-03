/**
 * Cover loading with the stability rules of spec §8.4:
 * webp600 → jpg600 → remoteUrl → generated label. Decided before showing, never swapped mid-round.
 * The same resolved image is reused by the record label, result card, final list and recap.
 */
import type { Song } from '../../shared/types.ts';

export type CoverImage = HTMLImageElement | HTMLCanvasElement;

/** How long a cover may take when it is about to be shown, before the generated label stands in. */
const DECIDE_MS = 6000;

function loadImg(url: string, crossOrigin = false): Promise<HTMLImageElement> {
  const img = new Image();
  if (crossOrigin) img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  img.src = url;
  return img.decode().then(() => img);
}

async function chain(song: Song): Promise<HTMLImageElement> {
  const c = song.cover;
  const attempts: [string, boolean][] = [
    [c.webp600, false],
    [c.jpg600, false],
    [c.remoteUrl, true],
  ];
  let last: unknown;
  for (const [url, cors] of attempts) {
    if (!url) continue;
    try {
      return await loadImg(url, cors);
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new Error('no cover');
}

/** Deterministic generated label: cover colour, title and album in the display font, brass ring. */
export function generatedLabel(song: Song, size = 600): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d')!;
  g.fillStyle = song.cover.color || '#3B2A2E';
  g.fillRect(0, 0, size, size);
  const grad = g.createRadialGradient(size / 2, size / 2, size * 0.1, size / 2, size / 2, size * 0.7);
  grad.addColorStop(0, 'rgba(255,230,190,0.10)');
  grad.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  g.strokeStyle = '#B8925A';
  g.lineWidth = size * 0.012;
  g.beginPath();
  g.arc(size / 2, size / 2, size * 0.44, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#EADBC8';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const lines = wrap(g, song.title, size * 0.62, `700 ${size * 0.085}px Fraunces Variable, Georgia, serif`);
  const lh = size * 0.095;
  lines.forEach((l, i) => g.fillText(l, size / 2, size / 2 - ((lines.length - 1) * lh) / 2 + i * lh - size * 0.04));
  g.fillStyle = '#A8968C';
  g.font = `600 ${size * 0.045}px Literata, Georgia, serif`;
  g.fillText(song.album.toUpperCase(), size / 2, size / 2 + ((lines.length + 1) * lh) / 2, size * 0.7);
  return cv;
}

function wrap(g: CanvasRenderingContext2D, text: string, max: number, font: string): string[] {
  g.font = font;
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? cur + ' ' + w : w;
    if (g.measureText(next).width > max && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

/**
 * Loads an album's cover once (songs on the same album share it). Only a real failure gives the
 * generated label for good; a slow network never locks it in, since the image keeps loading.
 */
const loading = new Map<string, Promise<CoverImage>>();
function loadCover(song: Song): Promise<CoverImage> {
  const key = song.albumKey || song.id;
  let p = loading.get(key);
  if (!p) {
    p = chain(song).catch(() => generatedLabel(song));
    loading.set(key, p);
  }
  return p;
}

/**
 * The cover to show. Waits for the real image (it's local and small), but never longer than
 * DECIDE_MS while the page is visible: then the generated label stands in for this one call,
 * and the next call gets the real image once it has arrived.
 */
export function resolveCover(song: Song): Promise<CoverImage> {
  const real = loadCover(song);
  return new Promise<CoverImage>((resolve) => {
    let timer = 0;
    // The deadline only runs while the page is visible: background tabs don't decode.
    const arm = () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', arm);
      timer = window.setTimeout(() => resolve(generatedLabel(song)), DECIDE_MS);
    };
    document.addEventListener('visibilitychange', arm);
    arm();
    void real.then((img) => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', arm);
      resolve(img);
    });
  });
}

/** Starts loading every album cover in the background (a few hundred KB, all local). */
export function warmCovers(songs: Song[]) {
  for (const s of songs) void loadCover(s);
}

/** Synchronous access once resolved (for the recap and lists). */
export const coverCache = new Map<string, CoverImage>();
export async function ensureCover(song: Song): Promise<CoverImage> {
  const img = await resolveCover(song);
  coverCache.set(song.id, img);
  return img;
}

/** Puts a resolved cover into a .cover-slot (the cover colour shows while it loads). */
export function placeCover(slot: HTMLElement, img: CoverImage | undefined, song: Song) {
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

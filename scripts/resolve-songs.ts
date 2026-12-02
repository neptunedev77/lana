/**
 * Resolves the song pool against the iTunes Search API and self-hosts the covers (spec §8.2).
 *
 *   npm run resolve-songs            # resolve new songs, refresh preview URLs of pinned ones
 *
 * Rules:
 *  - A song already in songs.json keeps its itunesTrackId and albumKey forever (pinned).
 *    Only previewUrl / trackViewUrl are refreshed, via lookup of the SAME track id.
 *  - scripts/overrides.json can pin { "<songId>": { "itunesTrackId": 123, "albumKey": "..." } }.
 *    Editing an override on purpose is the only way to change a pinned song.
 *  - Covers: 600 webp, 600 jpg, 160 webp + dominant colour, content-hashed, in public/covers/.
 *  - Fails if fewer than 45 songs resolve or any cover is missing.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { RESERVES, SONG_LIST, type SongSeed } from './song-list.ts';
import type { Song } from '../shared/types.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SONGS_PATH = join(ROOT, 'src/data/songs.json');
const OVERRIDES_PATH = join(ROOT, 'scripts/overrides.json');
const COVERS_DIR = join(ROOT, 'public/covers');
const CACHE_DIR = join(ROOT, 'scripts/.cache');
const TARGET = 50;
const MIN_OK = 45;

interface ItunesTrack {
  wrapperType: string;
  trackCensoredName?: string;
  kind?: string;
  trackId: number;
  artistName: string;
  collectionName: string;
  collectionId: number;
  trackName: string;
  previewUrl?: string;
  artworkUrl100?: string;
  trackViewUrl?: string;
  releaseDate?: string;
  collectionArtistName?: string;
}

type Override = { itunesTrackId?: number; albumKey?: string; album?: string; title?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const report: string[] = [];
const warn = (s: string) => {
  report.push(s);
  console.warn('  ! ' + s);
};

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/f\*+g/g, 'fucking')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’'`]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function slug(s: string): string {
  return normalize(s).replace(/ /g, '-');
}

/** Strip "(feat. …)", "- Single", "[Remastered]" etc. for title comparison. */
function baseTitle(s: string): string {
  return normalize(s.replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, ''));
}

const BAD = /\b(remix|live|acoustic|demo|instrumental|karaoke|mix|version|edit|session|cover|tribute|sped|slowed|reverb)\b/i;

let lastRequest = 0;
async function itunes(url: string): Promise<ItunesTrack[]> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const key = join(CACHE_DIR, createHash('sha1').update(url).digest('hex').slice(0, 16) + '.json');
  if (existsSync(key)) return JSON.parse(readFileSync(key, 'utf8')).results;
  // iTunes allows ~20 requests/minute.
  const wait = lastRequest + 3200 - Date.now();
  if (wait > 0) await sleep(wait);
  for (let attempt = 0; attempt < 4; attempt++) {
    lastRequest = Date.now();
    const res = await fetch(url);
    if (res.ok) {
      const text = await res.text();
      writeFileSync(key, text);
      return JSON.parse(text).results;
    }
    console.warn(`  HTTP ${res.status}, retrying…`);
    await sleep(15000 * (attempt + 1));
  }
  throw new Error('iTunes request failed: ' + url);
}

function search(term: string, country: string) {
  const q = new URLSearchParams({ term, entity: 'song', country, limit: '25' });
  return itunes(`https://itunes.apple.com/search?${q}`);
}

async function lookup(id: number, country = 'US'): Promise<ItunesTrack | undefined> {
  const r = await itunes(`https://itunes.apple.com/lookup?id=${id}&country=${country}`);
  return r.find((t) => t.wrapperType === 'track');
}

async function albumTracks(collectionId: number): Promise<{ album?: ItunesTrack; tracks: ItunesTrack[] }> {
  const r = await itunes(`https://itunes.apple.com/lookup?id=${collectionId}&entity=song&country=US&limit=200`);
  return { album: r.find((t) => t.wrapperType === 'collection'), tracks: r.filter((t) => t.wrapperType === 'track') };
}

function findInAlbum(seed: SongSeed, tracks: ItunesTrack[]): ItunesTrack | undefined {
  const want = baseTitle(seed.title);
  return tracks.find(
    (t) => (baseTitle(t.trackName) === want || baseTitle(t.trackCensoredName ?? '') === want) && !!t.previewUrl,
  );
}

function pick(seed: SongSeed, results: ItunesTrack[]): { track?: ItunesTrack; ambiguous: boolean } {
  const want = baseTitle(seed.title);
  const wantAlbum = normalize(seed.album);
  const candidates = results.filter(
    (t) =>
      t.wrapperType === 'track' &&
      t.kind === 'song' &&
      /^lana del rey/i.test(t.artistName) &&
      baseTitle(t.trackName) === want &&
      !BAD.test(t.trackName) &&
      !/\bremix|\blive\b/i.test(t.collectionName) &&
      !!t.previewUrl,
  );
  if (!candidates.length) return { ambiguous: false };
  const score = (t: ItunesTrack) => {
    const album = normalize(t.collectionName);
    let s = 0;
    if (album === wantAlbum) s += 100;
    else if (album.startsWith(wantAlbum)) s += 60;
    else if (album.includes(wantAlbum) || wantAlbum.includes(album)) s += 40;
    if (/edition|deluxe|complete|collection|essentials|greatest|best of/i.test(t.collectionName)) s -= 25;
    if (/single|\bep\b/i.test(t.collectionName) && !/single/i.test(seed.album)) s -= 5;
    if (/^lana del rey$/i.test(t.artistName)) s += 10; // Lana-led, no features
    if (normalize(t.trackName) === want) s += 5; // no "(feat …)"
    return s;
  };
  candidates.sort((a, b) => score(b) - score(a));
  const best = candidates[0];
  const ambiguous = score(best) < 40;
  return { track: best, ambiguous };
}

const coverCache = new Map<string, Song['cover']>();
async function buildCover(albumKey: string, artworkUrl100: string | undefined, existing?: Song['cover']): Promise<Song['cover'] | undefined> {
  if (coverCache.has(albumKey)) return coverCache.get(albumKey);
  // A committed cover for this albumKey stays the same forever.
  if (existing && existsSync(join(ROOT, 'public', existing.webp600))) {
    coverCache.set(albumKey, existing);
    return existing;
  }
  if (!artworkUrl100) return undefined;
  const remoteUrl = artworkUrl100.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/600x600bb.jpg');
  const res = await fetch(remoteUrl);
  if (!res.ok) return undefined;
  const src = Buffer.from(await res.arrayBuffer());
  const hash = createHash('sha1').update(src).digest('hex').slice(0, 6);
  mkdirSync(COVERS_DIR, { recursive: true });
  const base = `${albumKey}.${hash}`;
  const img = sharp(src).resize(600, 600, { fit: 'cover' });
  await img.clone().webp({ quality: 80 }).toFile(join(COVERS_DIR, `${base}.webp`));
  await img.clone().jpeg({ quality: 82, mozjpeg: true }).toFile(join(COVERS_DIR, `${base}.jpg`));
  await sharp(src).resize(160, 160).webp({ quality: 78 }).toFile(join(COVERS_DIR, `${base}.160.webp`));
  // Dominant colour: average of a heavily downsampled, slightly darkened image.
  const { dominant } = await sharp(src).resize(32, 32).stats();
  const hex = (n: number) => Math.round(n * 0.8).toString(16).padStart(2, '0');
  const cover: Song['cover'] = {
    webp600: `/covers/${base}.webp`,
    jpg600: `/covers/${base}.jpg`,
    webp160: `/covers/${base}.160.webp`,
    color: `#${hex(dominant.r)}${hex(dominant.g)}${hex(dominant.b)}`.toUpperCase(),
    remoteUrl,
  };
  coverCache.set(albumKey, cover);
  return cover;
}

async function main() {
  const existing: Song[] = existsSync(SONGS_PATH) ? JSON.parse(readFileSync(SONGS_PATH, 'utf8')) : [];
  const overrides: Record<string, Override> = existsSync(OVERRIDES_PATH)
    ? JSON.parse(readFileSync(OVERRIDES_PATH, 'utf8'))
    : {};
  const byId = new Map(existing.map((s) => [s.id, s]));
  const out: Song[] = [];
  const queue = [...SONG_LIST, ...RESERVES];

  for (const seed of queue) {
    if (out.length >= TARGET) break;
    const id = slug(seed.title);
    const ov = overrides[id] ?? {};
    const prev = byId.get(id);
    console.log(`· ${seed.title}`);

    let track: ItunesTrack | undefined;
    const pinnedId = ov.itunesTrackId ?? prev?.itunesTrackId;
    if (pinnedId) {
      if (prev && ov.itunesTrackId && ov.itunesTrackId !== prev.itunesTrackId) {
        console.log(`  override: track ${prev.itunesTrackId} → ${ov.itunesTrackId}`);
      }
      track = (await lookup(pinnedId)) ?? (await lookup(pinnedId, 'PT'));
      if (!track) {
        warn(`${seed.title}: pinned track ${pinnedId} not found; keeping old data`);
        if (prev) out.push(prev);
        continue;
      }
    } else if (seed.collectionId) {
      const { tracks } = await albumTracks(seed.editionId ?? seed.collectionId);
      track = findInAlbum(seed, tracks);
      if (!track) {
        warn(`${seed.title}: not found in album ${seed.editionId ?? seed.collectionId} — skipped`);
        continue;
      }
    } else {
      let r = pick(seed, await search(`lana del rey ${seed.title}`, 'US'));
      if (!r.track) r = pick(seed, await search(`lana del rey ${seed.title}`, 'PT'));
      if (!r.track) {
        warn(`${seed.title}: no preview found — skipped`);
        continue;
      }
      if (r.ambiguous) warn(`${seed.title}: ambiguous album match → "${r.track.collectionName}" (pin it in overrides.json)`);
      track = r.track;
    }

    const albumKey = ov.albumKey ?? prev?.albumKey ?? slug(seed.album);
    // Cover + year come from the standard album edition, so every song on it shares one cover.
    let art = track.artworkUrl100;
    let year = Number((track.releaseDate ?? '').slice(0, 4));
    if (seed.collectionId) {
      const { album } = await albumTracks(seed.collectionId);
      if (album?.artworkUrl100) art = album.artworkUrl100;
      if (album?.releaseDate) year = Number(album.releaseDate.slice(0, 4));
    }
    if (prev && prev.albumKey !== albumKey && !ov.albumKey) warn(`${seed.title}: refusing to change pinned albumKey`);
    const cover = await buildCover(albumKey, art, prev?.cover);
    if (!cover) {
      warn(`${seed.title}: cover missing`);
      continue;
    }
    const song: Song = {
      id,
      title: ov.title ?? prev?.title ?? seed.title,
      album: ov.album ?? prev?.album ?? seed.album,
      year: prev?.year ?? (year || 0),
      itunesTrackId: track.trackId,
      previewUrl: track.previewUrl ?? prev?.previewUrl ?? '',
      albumKey,
      cover,
      trackViewUrl: track.trackViewUrl?.replace(/[?&]uo=\d+/, '') ?? prev?.trackViewUrl ?? '',
      source: 'itunes',
    };
    if (prev) {
      for (const k of ['previewUrl', 'trackViewUrl'] as const) {
        if (prev[k] !== song[k]) console.log(`  ${k} refreshed`);
      }
    } else {
      console.log(`  + ${track.trackName} — ${track.collectionName} (${track.trackId}) → ${albumKey}`);
    }
    out.push(song);
  }

  writeFileSync(SONGS_PATH, JSON.stringify(out, null, 2) + '\n');
  console.log(`\nResolved ${out.length} songs, ${coverCache.size} covers.`);
  if (report.length) console.log('Report:\n' + report.map((r) => ' - ' + r).join('\n'));
  if (out.length < MIN_OK) {
    console.error(`FAIL: only ${out.length} songs resolved (need ${MIN_OK}).`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

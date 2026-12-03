/**
 * 9:16 recap image (spec §10), 1080×1920, drawn with the same decoded covers used in the game.
 * A page from a warm, dark journal: grain, candle glow, a thin brass frame. The game's letter
 * grade sits on the label of a record; below it the score, the rank and the five songs.
 */
import { eraPosition, gameGrade, isPerfect, RANKS, rankTitle, roundGrade } from '../../shared/scoring.ts';
import type { RoundResult, Song } from '../../shared/types.ts';
import { Cat } from './cat.ts';
import type { CoverImage } from './covers.ts';

export const RECAP_W = 1080;
export const RECAP_H = 1920;
const DISPLAY = "'Fraunces Variable', Fraunces, Georgia, serif";
const BODY = 'Literata, Georgia, serif';
const MONO = "'IBM Plex Mono', ui-monospace, monospace";
const CREAM = '#EADBC8';
const MUTED = '#A8968C';
const CANDLE = '#E8B062';

/** Who played: a guest with the name they typed, or an account (shown as its profile link). */
export type RecapPlayer = { kind: 'guest'; name: string } | { kind: 'account'; handle: string };

export interface RecapInput {
  player: RecapPlayer;
  total: number;
  results: RoundResult[];
  songs: Song[];
  covers: CoverImage[];
  date?: Date;
}

export async function renderRecap(input: RecapInput): Promise<HTMLCanvasElement> {
  await Promise.all([
    document.fonts.load("700 30px 'IBM Plex Mono'"),
    document.fonts.load("700 60px 'Fraunces Variable'"),
    document.fonts.load("italic 600 60px 'Fraunces Variable'"),
  ]).catch(() => {});
  await document.fonts.ready;
  const c = document.createElement('canvas');
  c.width = RECAP_W;
  c.height = RECAP_H;
  const g = c.getContext('2d')!;
  const W = RECAP_W;
  const H = RECAP_H;
  const { results, total } = input;

  // Paper: plum-brown, grain, two candle glows, soft vignette.
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#22171C');
  bg.addColorStop(1, '#160F12');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  glowAt(g, W / 2, 600, 620, 0.2);
  glowAt(g, W - 150, 1800, 420, 0.16);
  const vig = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.75);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.45)');
  g.fillStyle = vig;
  g.fillRect(0, 0, W, H);
  grain(g, W, H);

  // Thin brass frame.
  g.strokeStyle = 'rgba(184,146,90,0.45)';
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(40, 40, W - 80, H - 80, 48);
  g.stroke();

  // 1. Header.
  g.textBaseline = 'alphabetic';
  g.fillStyle = CREAM;
  g.font = `700 96px ${DISPLAY}`;
  g.fillText('lana', 96, 180);
  g.fillStyle = MUTED;
  g.font = `600 24px ${BODY}`;
  g.fillText('a game by', 100, 226);
  bleedcode(g, 100 + g.measureText('a game by ').width, 226, 28);
  const date = (input.date ?? new Date()).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  g.textAlign = 'right';
  g.font = `italic 600 32px ${DISPLAY}`;
  g.fillText(date, W - 96, 180);
  g.textAlign = 'left';

  // 2. Who played: "lana.bleedcode.space/@ana" for accounts, "Guest (Ana)" for guests.
  const p = input.player;
  if (p.kind === 'account') twoTone(g, ['lana.bleedcode.space/', `700 28px ${MONO}`, MUTED], [`@${p.handle}`, `700 50px ${DISPLAY}`, CREAM], 322);
  else twoTone(g, ['Guest ', `italic 600 40px ${DISPLAY}`, MUTED], [`(${p.name})`, `700 50px ${DISPLAY}`, CREAM], 322);

  // 3. The record: the best round's cover on the label, the grade as a sticker.
  let best = 0;
  results.forEach((r, i) => {
    if (r.pct > results[best].pct) best = i;
  });
  record(g, W / 2, 610, 230, input.covers[best]);
  gradeSticker(g, W / 2 + 190, 610 + 170, gameGrade(total));
  g.textAlign = 'center';
  g.fillStyle = MUTED;
  g.font = `italic 600 28px ${DISPLAY}`;
  g.fillText(`on the record: ${input.songs[best]?.title ?? ''}`, W / 2, 898, W - 240);

  // 4. Score + rank.
  g.fillStyle = CREAM;
  g.font = `800 176px ${DISPLAY}`;
  g.fillText(String(total), W / 2, 1062);
  g.fillStyle = MUTED;
  g.font = `italic 600 34px ${DISPLAY}`;
  g.fillText('out of 5000', W / 2, 1108);
  // The era: seven stops on a brass line, lit up to where this score sits, then its name.
  eraLine(g, total, 1160);
  const rank = rankTitle(total);
  g.font = `italic 650 52px ${DISPLAY}`;
  const rankW = g.measureText(rank).width;
  g.font = `600 34px ${DISPLAY}`;
  const eraW = g.measureText(' era').width;
  const x0 = W / 2 - (rankW + eraW) / 2;
  g.textAlign = 'left';
  g.fillStyle = CANDLE;
  g.font = `italic 650 52px ${DISPLAY}`;
  g.fillText(rank, x0, 1248);
  g.fillStyle = MUTED;
  g.font = `600 34px ${DISPLAY}`;
  g.fillText(' era', x0 + rankW, 1248);
  g.textAlign = 'center';
  const perfects = results.filter((r) => isPerfect(r.finalRatio)).length;
  if (perfects > 0) {
    g.fillStyle = MUTED;
    g.font = `italic 600 28px ${DISPLAY}`;
    g.fillText(perfects === 1 ? 'with one perfect round' : `with ${perfects} perfect rounds`, W / 2, 1302);
  }
  g.textAlign = 'left';

  divider(g, 1332);

  // 5. The five songs, journal style: cover, title, dotted leader, grade and accuracy.
  results.forEach((r, i) => songLine(g, input, i, r, 1366 + i * 76));

  // 6. Footer: the cat curled up on the left, a candle on the right, the address between.
  const cat = new Cat();
  cat.setPose(total >= 3000 ? 'happy' : 'sad');
  cat.draw(g, 200, 1858, 170, 0, true);
  candle(g, W - 150, 1852);
  g.fillStyle = MUTED;
  g.textAlign = 'center';
  g.font = `600 28px ${BODY}`;
  g.fillText('lana.bleedcode.space', W / 2 + 40, 1830);
  g.textAlign = 'left';
  return c;
}

/** The text, cut with "…" so it fits in `max` pixels at the current font. */
function clip(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t.trimEnd()}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function songLine(g: CanvasRenderingContext2D, input: RecapInput, i: number, r: RoundResult, y: number) {
  const W = RECAP_W;
  cover(g, input.covers[i], 96, y, 60);
  const pct = `${r.pct.toFixed(1)}%`;
  const grade = roundGrade(r.finalRatio);
  g.font = `700 40px ${DISPLAY}`;
  const pw = g.measureText(pct).width;
  g.font = `700 36px ${DISPLAY}`;
  const gw = g.measureText(grade).width;
  const right = W - 96;
  // A long title is cut with "…" rather than squeezed (squeezed letters look broken).
  g.fillStyle = CREAM;
  g.font = `600 34px ${BODY}`;
  const title = clip(g, input.songs[i].title, right - pw - gw - 60 - 180);
  g.fillText(title, 180, y + 42);
  const tw = g.measureText(title).width;
  // dotted leader between the title and the numbers
  const from = 180 + tw + 18;
  const to = right - pw - gw - 40;
  g.fillStyle = 'rgba(184,146,90,0.4)';
  for (let x = from; x < to; x += 12) {
    g.beginPath();
    g.arc(x, y + 34, 1.6, 0, Math.PI * 2);
    g.fill();
  }
  g.textAlign = 'right';
  g.fillStyle = CREAM;
  g.font = `700 40px ${DISPLAY}`;
  g.fillText(pct, right, y + 46);
  g.fillStyle = gradeColor(grade);
  g.font = `italic 700 36px ${DISPLAY}`;
  g.fillText(grade, right - pw - 20, y + 45);
  g.textAlign = 'left';
}

function gradeColor(grade: string) {
  if (grade === 'S' || grade[0] === 'A' || grade === 'B') return CANDLE;
  if (grade === 'C') return CREAM;
  return '#9C8A90';
}

/** A record seen from above, with a wine label carrying the grade. */
/** A record seen from above. Its label is an album cover, like the one on the turntable. */
function record(g: CanvasRenderingContext2D, cx: number, cy: number, R: number, art: CoverImage | undefined) {
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.6)';
  g.shadowBlur = 50;
  g.shadowOffsetY = 18;
  g.fillStyle = '#0E0B0C';
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.fill();
  g.restore();
  // grooves
  g.lineWidth = 1.2;
  for (let r = R * 0.4; r < R * 0.97; r += 5) {
    g.strokeStyle = `rgba(255,240,225,${r % 40 < 5 ? 0.07 : 0.03})`;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
  }
  // soft sheen from the candle
  if ('createConicGradient' in g) {
    const sh = g.createConicGradient(-0.6, cx, cy);
    sh.addColorStop(0, 'rgba(255,220,170,0)');
    sh.addColorStop(0.08, 'rgba(255,220,170,0.1)');
    sh.addColorStop(0.18, 'rgba(255,220,170,0)');
    sh.addColorStop(0.5, 'rgba(255,220,170,0)');
    sh.addColorStop(0.58, 'rgba(255,220,170,0.07)');
    sh.addColorStop(0.68, 'rgba(255,220,170,0)');
    sh.addColorStop(1, 'rgba(255,220,170,0)');
    g.fillStyle = sh;
    g.beginPath();
    g.arc(cx, cy, R * 0.97, 0, Math.PI * 2);
    g.fill();
  }
  // label: the cover, clipped round, with a soft inner ring and the spindle hole
  const L = R * 0.4;
  g.save();
  g.beginPath();
  g.arc(cx, cy, L, 0, Math.PI * 2);
  g.clip();
  if (art) g.drawImage(art, cx - L, cy - L, L * 2, L * 2);
  else {
    g.fillStyle = '#84263A';
    g.fillRect(cx - L, cy - L, L * 2, L * 2);
  }
  const shade = g.createRadialGradient(cx, cy, L * 0.55, cx, cy, L);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = shade;
  g.fillRect(cx - L, cy - L, L * 2, L * 2);
  g.restore();
  g.strokeStyle = 'rgba(0,0,0,0.5)';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(cx, cy, L, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#C49A5E';
  g.beginPath();
  g.arc(cx, cy, 9, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#1A1214';
  g.beginPath();
  g.arc(cx, cy, 5, 0, Math.PI * 2);
  g.fill();
}

/** The game's grade, as a round wine sticker stuck on the record's sleeve. */
function gradeSticker(g: CanvasRenderingContext2D, x: number, y: number, grade: string) {
  const r = 78;
  g.save();
  g.translate(x, y);
  g.rotate(-0.14);
  g.shadowColor = 'rgba(0,0,0,0.55)';
  g.shadowBlur = 22;
  g.shadowOffsetY = 8;
  const fill = g.createRadialGradient(-r * 0.3, -r * 0.4, 0, 0, 0, r);
  fill.addColorStop(0, '#A33A4D');
  fill.addColorStop(1, '#6A1D2C');
  g.fillStyle = fill;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = 'rgba(234,219,200,0.35)';
  g.lineWidth = 2;
  g.setLineDash([5, 5]);
  g.beginPath();
  g.arc(0, 0, r - 9, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  g.textAlign = 'center';
  g.fillStyle = 'rgba(234,219,200,0.8)';
  g.font = `700 13px ${MONO}`;
  spacedCenter(g, 'GRADE', 0, -r * 0.42, 3);
  g.fillStyle = CREAM;
  g.textBaseline = 'middle';
  g.font = `800 ${grade.length > 1 ? 60 : 74}px ${DISPLAY}`;
  g.fillText(grade, 0, 10);
  g.textBaseline = 'alphabetic';
  g.restore();
}

/** A small lit candle (same look as the room's candles). */
function candle(g: CanvasRenderingContext2D, x: number, base: number) {
  const w = 34;
  const h = 96;
  const top = base - h;
  glowAt(g, x, top - 18, 130, 0.35);
  const wax = g.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
  wax.addColorStop(0, '#CDBB9C');
  wax.addColorStop(0.45, '#F3E8D3');
  wax.addColorStop(1, '#C9B593');
  g.fillStyle = wax;
  g.beginPath();
  g.roundRect(x - w / 2, top, w, h, [6, 6, 3, 3]);
  g.fill();
  g.fillStyle = '#B08848';
  g.beginPath();
  g.roundRect(x - w / 2 - 12, base - 4, w + 24, 10, 5);
  g.fill();
  g.strokeStyle = '#3A2A22';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x, top);
  g.lineTo(x, top - 8);
  g.stroke();
  const fl = g.createRadialGradient(x, top - 16, 0, x, top - 18, 16);
  fl.addColorStop(0, '#FFF6D6');
  fl.addColorStop(0.4, '#FFD27A');
  fl.addColorStop(1, 'rgba(232,144,46,0)');
  g.fillStyle = fl;
  g.beginPath();
  g.ellipse(x, top - 20, 9, 18, 0, 0, Math.PI * 2);
  g.fill();
}

function glowAt(g: CanvasRenderingContext2D, x: number, y: number, r: number, a: number) {
  const gl = g.createRadialGradient(x, y, 0, x, y, r);
  gl.addColorStop(0, `rgba(232,176,98,${a})`);
  gl.addColorStop(1, 'rgba(232,176,98,0)');
  g.fillStyle = gl;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** The era line from the results page: a thin brass line, seven stops, the player's one glowing. */
function eraLine(g: CanvasRenderingContext2D, total: number, y: number) {
  const { index, at } = eraPosition(total);
  const steps = RANKS.length - 1;
  const x0 = 1080 / 2 - 300;
  const w = 600;
  g.fillStyle = 'rgba(196,154,94,0.25)';
  g.beginPath();
  g.roundRect(x0, y - 2, w, 4, 2);
  g.fill();
  const fill = g.createLinearGradient(x0, 0, x0 + w * at, 0);
  fill.addColorStop(0, 'rgba(196,154,94,0.5)');
  fill.addColorStop(1, CANDLE);
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x0, y - 2, Math.max(4, w * at), 4, 2);
  g.fill();
  for (let i = 0; i <= steps; i++) {
    const x = x0 + (i / steps) * w;
    const here = i === index;
    g.beginPath();
    g.arc(x, y, here ? 14 : 8, 0, Math.PI * 2);
    if (here) {
      g.shadowColor = 'rgba(232,176,98,0.8)';
      g.shadowBlur = 24;
    }
    g.fillStyle = here ? CANDLE : i < index ? '#C49A5E' : '#3a2a2f';
    g.fill();
    g.shadowBlur = 0;
    if (!here && i > index) {
      g.strokeStyle = 'rgba(196,154,94,0.5)';
      g.lineWidth = 2;
      g.stroke();
    }
  }
}

function divider(g: CanvasRenderingContext2D, y: number) {
  g.fillStyle = 'rgba(184,146,90,0.55)';
  g.beginPath();
  g.roundRect(96, y, 1080 - 192, 2, 1);
  g.fill();
  g.beginPath();
  g.arc(540, y + 1, 8, 0, Math.PI * 2);
  g.fillStyle = '#C49A5E';
  g.fill();
}

function cover(g: CanvasRenderingContext2D, img: CoverImage | undefined, x: number, y: number, s: number) {
  g.save();
  g.beginPath();
  g.roundRect(x, y, s, s, s * 0.16);
  g.clip();
  if (img) g.drawImage(img, x, y, s, s);
  else {
    g.fillStyle = '#2E2126';
    g.fillRect(x, y, s, s);
  }
  g.restore();
}

/** The bleedcode wordmark: "bleed" cream + "code" red, IBM Plex Mono 700. */
function bleedcode(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  g.save();
  g.textAlign = 'left';
  g.font = `700 ${size}px 'IBM Plex Mono', ui-monospace, monospace`;
  if ('letterSpacing' in g) (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${-size * 0.04}px`;
  g.fillStyle = '#F4F0EA';
  g.fillText('bleed', x, y);
  g.fillStyle = '#B8304A';
  g.fillText('code', x + g.measureText('bleed').width, y);
  g.restore();
}

function letterWidth(g: CanvasRenderingContext2D, text: string, spacing: number) {
  let w = 0;
  for (const ch of text) w += g.measureText(ch).width + spacing;
  return w - spacing;
}

/** Letter-spaced text, drawn left to right from x. */
function spaced(g: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number) {
  const align = g.textAlign;
  g.textAlign = 'left';
  let cx = x;
  for (const ch of text) {
    g.fillText(ch, cx, y);
    cx += g.measureText(ch).width + spacing;
  }
  g.textAlign = align;
}
function spacedCenter(g: CanvasRenderingContext2D, text: string, cx: number, y: number, spacing: number) {
  spaced(g, text, cx - letterWidth(g, text, spacing) / 2, y, spacing);
}

function grain(g: CanvasRenderingContext2D, w: number, h: number) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 256;
  const t = tile.getContext('2d')!;
  const img = t.createImageData(256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 10;
  }
  t.putImageData(img, 0, 0);
  g.fillStyle = g.createPattern(tile, 'repeat')!;
  g.fillRect(0, 0, w, h);
}

export function recapBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'));
}

/** Two runs of text on one baseline, centred together and shrunk to fit the card. */
function twoTone(g: CanvasRenderingContext2D, a: [string, string, string], b: [string, string, string], y: number) {
  const W = RECAP_W;
  const maxW = W - 220;
  g.save();
  g.font = a[1];
  const aw = g.measureText(a[0]).width;
  g.font = b[1];
  const bw = g.measureText(b[0]).width;
  const k = Math.min(1, maxW / (aw + bw));
  g.translate(W / 2 - ((aw + bw) * k) / 2, y);
  g.scale(k, k);
  g.textAlign = 'left';
  g.font = a[1];
  g.fillStyle = a[2];
  g.fillText(a[0], 0, 0);
  g.font = b[1];
  g.fillStyle = b[2];
  g.fillText(b[0], aw, 0);
  g.restore();
}

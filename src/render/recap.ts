/**
 * 9:16 recap image (spec §10), 1080×1920, drawn with the same decoded covers used in the game.
 * Looks like a page from a dark, warm journal: plum-brown, grain, candle glow, brass dividers.
 */
import { rankTitle, speedDetail } from '../../shared/scoring.ts';
import type { RoundResult, Song } from '../../shared/types.ts';
import { Cat } from './cat.ts';
import type { CoverImage } from './covers.ts';

export const RECAP_W = 1080;
export const RECAP_H = 1920;
const DISPLAY = "'Fraunces Variable', Fraunces, Georgia, serif";
const BODY = 'Literata, Georgia, serif';

export interface RecapInput {
  name: string;
  total: number;
  results: RoundResult[];
  songs: Song[];
  covers: CoverImage[];
  date?: Date;
}

export async function renderRecap(input: RecapInput): Promise<HTMLCanvasElement> {
  await document.fonts.ready;
  const c = document.createElement('canvas');
  c.width = RECAP_W;
  c.height = RECAP_H;
  const g = c.getContext('2d')!;
  const W = RECAP_W;

  // Background + grain.
  const bg = g.createLinearGradient(0, 0, 0, RECAP_H);
  bg.addColorStop(0, '#21161B');
  bg.addColorStop(1, '#150E11');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, RECAP_H);
  grain(g, W, RECAP_H);

  // Candle glow behind the score.
  const glow = g.createRadialGradient(W / 2, 470, 0, W / 2, 470, 560);
  glow.addColorStop(0, 'rgba(232,176,98,0.22)');
  glow.addColorStop(1, 'rgba(232,176,98,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, 1100);

  // Frame.
  g.strokeStyle = 'rgba(184,146,90,0.45)';
  g.lineWidth = 2;
  g.strokeRect(40, 40, W - 80, RECAP_H - 80);

  // 1. Wordmark + date.
  g.fillStyle = '#EADBC8';
  g.textBaseline = 'alphabetic';
  g.font = `700 96px ${DISPLAY}`;
  g.fillText('lana', 96, 190);
  const lw = g.measureText('lana').width;
  g.fillStyle = '#E8B062';
  g.font = `700 48px ${DISPLAY}`;
  g.fillText('*', 96 + lw + 4, 140);
  g.fillStyle = '#A8968C';
  g.font = `600 24px ${BODY}`;
  spaced(g, 'BY BLEEDCODE', 100, 232, 5);
  const date = (input.date ?? new Date()).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  g.textAlign = 'right';
  g.font = `600 30px ${BODY}`;
  g.fillText(date, W - 96, 190);
  g.textAlign = 'left';

  // 2. Name + score.
  g.textAlign = 'center';
  g.fillStyle = '#EADBC8';
  g.font = `700 64px ${DISPLAY}`;
  g.fillText(input.name, W / 2, 380, W - 200);
  g.font = `800 260px ${DISPLAY}`;
  g.fillText(String(input.total), W / 2, 640);
  g.fillStyle = '#A8968C';
  g.font = `600 36px ${BODY}`;
  g.fillText('out of 5000', W / 2, 700);

  // 3. Rank ribbon.
  const rank = rankTitle(input.total);
  g.font = `700 54px ${DISPLAY}`;
  const rw = Math.min(W - 160, g.measureText(rank).width + 120);
  const ry = 750;
  g.fillStyle = '#7A2234';
  g.beginPath();
  g.moveTo(W / 2 - rw / 2 - 30, ry);
  g.lineTo(W / 2 + rw / 2 + 30, ry);
  g.lineTo(W / 2 + rw / 2 + 6, ry + 48);
  g.lineTo(W / 2 + rw / 2 + 30, ry + 96);
  g.lineTo(W / 2 - rw / 2 - 30, ry + 96);
  g.lineTo(W / 2 - rw / 2 - 6, ry + 48);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(184,146,90,0.6)';
  g.lineWidth = 2;
  g.strokeRect(W / 2 - rw / 2, ry + 8, rw, 80);
  g.fillStyle = '#EADBC8';
  g.fillText(rank, W / 2, ry + 66, rw - 40);
  g.textAlign = 'left';

  divider(g, 920);

  // 4. Best / worst cards.
  const idx = input.results.map((_, i) => i);
  const best = idx.reduce((a, b) => (input.results[b].pct > input.results[a].pct ? b : a), 0);
  const worst = idx.reduce((a, b) => (input.results[b].pct < input.results[a].pct ? b : a), 0);
  highlight(g, input, best, 'BEST ROUND', 96, 970);
  highlight(g, input, worst, 'WORST ROUND', W / 2 + 12, 970);

  divider(g, 1370);

  // 5. All five rounds.
  input.results.forEach((r, i) => {
    const y = 1410 + i * 74;
    cover(g, input.covers[i], 96, y, 60);
    g.fillStyle = '#EADBC8';
    g.font = `600 34px ${BODY}`;
    g.fillText(input.songs[i].title, 180, y + 42, 560);
    g.font = `600 22px ${BODY}`;
    const badge = r.mode === 'vinyl' ? 'V' : 'T';
    g.strokeStyle = r.mode === 'vinyl' ? '#B8925A' : '#C9879A';
    g.fillStyle = r.mode === 'vinyl' ? '#E8B062' : '#C9879A';
    g.lineWidth = 2;
    g.strokeRect(770, y + 12, 38, 38);
    g.textAlign = 'center';
    g.fillText(badge, 789, y + 40);
    g.textAlign = 'right';
    g.fillStyle = '#EADBC8';
    g.font = `700 42px ${DISPLAY}`;
    g.fillText(`${r.pct.toFixed(1)}%`, W - 96, y + 46);
    g.textAlign = 'left';
  });

  // 6. Cat + URL.
  const cat = new Cat();
  cat.setPose(input.total >= 3000 ? 'happy' : 'sad');
  cat.draw(g, 230, 1850, 240, 0, true);
  g.fillStyle = '#A8968C';
  g.textAlign = 'right';
  g.font = `600 32px ${BODY}`;
  g.fillText('lana.bleedcode.space', W - 96, 1830);
  g.textAlign = 'left';
  return c;
}

function highlight(g: CanvasRenderingContext2D, input: RecapInput, i: number, label: string, x: number, y: number) {
  const w = 1080 / 2 - 108;
  const r = input.results[i];
  g.fillStyle = '#241A1E';
  g.fillRect(x, y, w, 360);
  g.strokeStyle = '#47333A';
  g.lineWidth = 2;
  g.strokeRect(x, y, w, 360);
  g.fillStyle = '#A8968C';
  g.font = `600 22px ${BODY}`;
  spaced(g, label, x + 24, y + 44, 4);
  cover(g, input.covers[i], x + 24, y + 70, 150);
  g.fillStyle = '#EADBC8';
  g.font = `700 60px ${DISPLAY}`;
  g.fillText(`${r.pct.toFixed(1)}%`, x + 192, y + 150, w - 210);
  g.fillStyle = '#A8968C';
  g.font = `600 26px ${BODY}`;
  const d = speedDetail(r.finalRatio);
  g.fillText(d === 'Perfect' ? 'Perfect' : `${r.finalRatio > 1 ? '+' : '−'}${d}`, x + 192, y + 196, w - 210);
  g.fillStyle = '#EADBC8';
  g.font = `700 34px ${DISPLAY}`;
  g.fillText(input.songs[i].title, x + 24, y + 284, w - 48);
  g.fillStyle = '#A8968C';
  g.font = `600 24px ${BODY}`;
  g.fillText(input.songs[i].album, x + 24, y + 322, w - 48);
}

function cover(g: CanvasRenderingContext2D, img: CoverImage | undefined, x: number, y: number, s: number) {
  if (img) g.drawImage(img, x, y, s, s);
  else {
    g.fillStyle = '#2E2126';
    g.fillRect(x, y, s, s);
  }
}

function divider(g: CanvasRenderingContext2D, y: number) {
  g.fillStyle = 'rgba(184,146,90,0.55)';
  g.fillRect(96, y, 1080 - 192, 2);
  g.save();
  g.translate(540, y + 1);
  g.rotate(Math.PI / 4);
  g.fillStyle = '#B8925A';
  g.fillRect(-7, -7, 14, 14);
  g.restore();
}

function spaced(g: CanvasRenderingContext2D, text: string, x: number, y: number, spacing: number) {
  let cx = x;
  for (const ch of text) {
    g.fillText(ch, cx, y);
    cx += g.measureText(ch).width + spacing;
  }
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

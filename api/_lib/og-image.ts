/**
 * The 1200×630 link-preview image for a shared card, served by GET /api/share?id=…&view=image:
 * name, score, grade and the five rounds.
 * Simpler than the card itself, on purpose: it only has to read well as a small thumbnail.
 * A card never changes, so the image is cached at the edge for a year and drawn about once per share.
 */
import { readFileSync } from 'node:fs';
import { ImageResponse } from '@vercel/og';
import { gameGrade, roundGrade } from '../../shared/scoring.js';
import { cardName, readCard } from './share.js';

const font = (f: string) => readFileSync(new URL(`./fonts/${f}`, import.meta.url));
let fonts: { name: string; data: Buffer; weight: 400 | 600; style: 'normal' | 'italic' }[] | null = null;
const loadFonts = () =>
  (fonts ??= [
    { name: 'Fraunces', data: font('fraunces-latin-600-normal.woff'), weight: 600, style: 'normal' },
    { name: 'Literata', data: font('literata-latin-600-normal.woff'), weight: 600, style: 'normal' },
    { name: 'Literata', data: font('literata-latin-400-italic.woff'), weight: 400, style: 'italic' },
  ]);

type Node = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (Node | string)[]): Node => ({
  type,
  props: { style: { display: 'flex', ...style }, children: children.length === 1 ? children[0] : children },
});

const CREAM = '#F4E8D6';
const MUTED = '#B5A194';
const CANDLE = '#E8B062';

/** Round chips: gold for a Perfect, warm for A, quieter below. */
function chip(grade: string) {
  const [bg, fg] =
    grade === 'S' ? [CANDLE, '#2A1A20'] : grade.startsWith('A') ? ['#6B4A3A', CREAM] : grade === 'B' || grade === 'C' ? ['#3E2C33', CREAM] : ['#2C2126', '#9C8A90'];
  return h('div', { width: 92, height: 92, borderRadius: 26, background: bg, color: fg, alignItems: 'center', justifyContent: 'center', fontFamily: 'Fraunces', fontSize: 40 }, grade);
}

export async function cardImage(req: Request): Promise<Response> {
  const card = await readCard(new URL(req.url).searchParams.get('id') ?? '');
  if (!card) return Response.redirect(new URL('/og.png', req.url), 302);
  const grade = gameGrade(card.total);
  const tree = h(
    'div',
    {
      width: '100%',
      height: '100%',
      padding: '56px 72px',
      flexDirection: 'column',
      justifyContent: 'space-between',
      background: '#1B1216',
      backgroundImage: 'radial-gradient(circle at 78% 18%, rgba(232,176,98,0.20), rgba(27,18,22,0) 55%), radial-gradient(circle at 10% 100%, rgba(132,38,58,0.28), rgba(27,18,22,0) 50%)',
      color: CREAM,
      fontFamily: 'Literata',
    },
    h(
      'div',
      { justifyContent: 'space-between', alignItems: 'flex-start' },
      h('div', { flexDirection: 'column' }, h('div', { fontFamily: 'Fraunces', fontSize: 64, lineHeight: 1 }, 'lana'), h('div', { fontStyle: 'italic', fontSize: 24, color: MUTED, marginTop: 6 }, 'spin it back to the right speed')),
      h('div', { fontStyle: 'italic', fontSize: 30, color: MUTED, marginTop: 10 }, cardName(card)),
    ),
    h(
      'div',
      { alignItems: 'center', justifyContent: 'space-between' },
      h(
        'div',
        { alignItems: 'baseline' },
        h('div', { fontFamily: 'Fraunces', fontSize: 168, lineHeight: 1, letterSpacing: -4 }, String(card.total)),
        h('div', { fontStyle: 'italic', fontSize: 34, color: MUTED, marginLeft: 18 }, 'out of 5000'),
      ),
      h(
        'div',
        { width: 168, height: 168, borderRadius: 84, background: '#84263A', border: `4px dashed rgba(244,232,214,0.35)`, alignItems: 'center', justifyContent: 'center', flexDirection: 'column' },
        h('div', { fontSize: 18, letterSpacing: 4, color: 'rgba(244,232,214,0.75)' }, 'GRADE'),
        h('div', { fontFamily: 'Fraunces', fontSize: 76, lineHeight: 1 }, grade),
      ),
    ),
    h(
      'div',
      { alignItems: 'center', justifyContent: 'space-between' },
      h('div', { gap: 16 }, ...card.rounds.map((r) => chip(roundGrade(r.finalRatio)))),
      h('div', { flexDirection: 'column', alignItems: 'flex-end' }, h('div', { fontFamily: 'Fraunces', fontSize: 38, color: CANDLE }, 'Can you beat it?'), h('div', { fontSize: 24, color: MUTED, marginTop: 4 }, 'lana.bleedcode.space')),
    ),
  );
  return new ImageResponse(tree as unknown as ConstructorParameters<typeof ImageResponse>[0], {
    width: 1200,
    height: 630,
    fonts: loadFonts(),
    headers: { 'cache-control': 'public, max-age=86400, s-maxage=31536000, immutable' },
  });
}

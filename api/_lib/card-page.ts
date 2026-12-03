/**
 * A tiny page for link previews (WhatsApp, Discord, iMessage, X…), served by GET /api/share?id=…&view=page.
 * vercel.json sends /r/<id> there only for those bots; people get the game, which shows the card itself.
 */
import { cardName, isShareId, readCard } from './share.js';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function cardPage(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const id = url.searchParams.get('id') ?? '';
  const site = url.origin;
  const card = isShareId(id) ? await readCard(id) : null;
  const title = card ? `${cardName(card)} scored ${card.total} on lana` : 'lana: spin it back to the right speed';
  const description = card
    ? 'Five Lana Del Rey songs, playing at the wrong speed. Fix them by ear: can you beat it?'
    : 'The record is playing at the wrong speed. Five Lana Del Rey songs, one fader: how close can you get?';
  const image = card ? `${site}/api/share?id=${id}&view=image` : `${site}/og.png`;
  const page = card ? `${site}/r/${id}` : `${site}/`;
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="lana by bleedcode" />
<meta property="og:url" content="${esc(page)}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${esc(image)}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${esc(card ? `${title}, out of 5000` : 'A record player in a candlelit room at night')}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${esc(image)}" />
</head><body><a href="${esc(page)}">${esc(title)}</a></body></html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // A card never changes; a missing one might appear a second later (the share is sent as the link goes out).
      'cache-control': card ? 'public, max-age=3600, s-maxage=86400' : 'no-store',
    },
  });
}
